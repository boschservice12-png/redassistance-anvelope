/**
 * Supabase Auth — hitelesítés külső könyvtár nélkül.
 *
 * Ez a modul az `AUD-LIVE-P0-001` bezárásának első fele. Az éles
 * projektben jelenleg `auth.users = 0`: hitelesítés nem létezik, és az RLS
 * minden szabálya `USING(true)` a `public` szerepre. Amíg nincs kihez kötni
 * a szabályt, a szigorítás nem futtatható.
 *
 * A `supabase-js` helyett a nyers Auth REST-et használjuk, mert a CDN-függés
 * a friss offline indítást töri — és mert így ugyanaz a kód fut a
 * böngészőben és a tesztben.
 *
 * ══ FIGYELMEZTETÉS A JWT-OLVASÁSRÓL ═══════════════════════════════════
 * A `decodeJwtClaims` **nem ellenőriz aláírást**, és nem is tud: a kliens
 * nem birtokolja a kulcsot. Amit kiolvas, az KIZÁRÓLAG megjelenítésre és
 * a felület felépítésére való.
 *
 *   >>> Jogosultságot ebből SOHA nem vezetünk le. <<<
 *
 * A tényleges döntést az RLS és az Edge Function hozza, a szerveren
 * ellenőrzött tokenből. A felületi szerep csak azt szabja meg, mit
 * mutatunk — nem azt, mi engedélyezett.
 * ══════════════════════════════════════════════════════════════════════
 */

import type { AuthOutcome, Session } from '../security/session.ts';

// ─────────────────────────────────────────────────────────────────────────
// Token
// ─────────────────────────────────────────────────────────────────────────

export interface TokenSet {
    readonly accessToken: string;
    readonly refreshToken: string;
    /** UTC ISO — mikor jár le a hozzáférési token. */
    readonly expiresAt: string;
}

/** A tokenből kiolvasott, NEM ellenőrzött állítások. Csak megjelenítéshez. */
export interface JwtClaims {
    readonly sub: string;
    readonly exp: number;
    readonly role: string | null;
    readonly tenantId: string | null;
    readonly email: string | null;
}

/**
 * A JWT középső szakaszának dekódolása. Base64url, aláírás-ellenőrzés
 * nélkül — lásd a fenti figyelmeztetést.
 */
export function decodeJwtClaims(token: string): JwtClaims | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    let json: string;
    try {
        const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
        const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
        // atob böngészőben, Buffer Node alatt — mindkettő elérhető a futtatóban.
        const raw =
            typeof atob === 'function'
                ? atob(b64 + pad)
                : Buffer.from(b64 + pad, 'base64').toString('binary');
        json = decodeURIComponent(
            raw
                .split('')
                .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                .join(''),
        );
    } catch {
        return null;
    }

    let payload: Record<string, unknown>;
    try {
        payload = JSON.parse(json) as Record<string, unknown>;
    } catch {
        return null;
    }

    const sub = typeof payload['sub'] === 'string' ? payload['sub'] : null;
    const exp = typeof payload['exp'] === 'number' ? payload['exp'] : null;
    if (!sub || exp === null) return null;

    const meta = payload['app_metadata'];
    const m = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>) : {};

    return {
        sub,
        exp,
        role: typeof m['role'] === 'string' ? m['role'] : null,
        tenantId: typeof m['tenant_id'] === 'string' ? m['tenant_id'] : null,
        email: typeof payload['email'] === 'string' ? payload['email'] : null,
    };
}

// ─────────────────────────────────────────────────────────────────────────
// Belépési válasz
// ─────────────────────────────────────────────────────────────────────────

export interface SupabaseTokenBody {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
}

/**
 * A Supabase `/auth/v1/token` válaszának értelmezése.
 *
 * Ugyanaz a szabály, mint a `security/session.ts`-ben: **egyetlen** ág enged
 * be, a 2xx, amelyben használható tokenkészlet érkezett. Hálózati hiba,
 * 5xx és 429 mind elutasítás — a hiba nem enyhítő körülmény.
 */
export function classifySupabaseLogin(
    status: number | null,
    body: unknown,
    now: Date,
): AuthOutcome & { readonly tokens?: TokenSet } {
    if (status === null) return { kind: 'DENIED', reason: 'BACKEND_UNAVAILABLE', retryable: true };
    if (status >= 500) return { kind: 'DENIED', reason: 'BACKEND_UNAVAILABLE', retryable: true };
    if (status === 429) return { kind: 'DENIED', reason: 'RATE_LIMITED', retryable: true };
    if (status >= 400) return { kind: 'DENIED', reason: 'INVALID_CREDENTIALS', retryable: false };

    if (typeof body !== 'object' || body === null) {
        return { kind: 'DENIED', reason: 'INVALID_RESPONSE', retryable: false };
    }
    const b = body as SupabaseTokenBody;

    const accessToken = typeof b.access_token === 'string' ? b.access_token : '';
    const refreshToken = typeof b.refresh_token === 'string' ? b.refresh_token : '';
    const expiresIn = typeof b.expires_in === 'number' ? b.expires_in : 0;
    if (!accessToken || !refreshToken || expiresIn <= 0) {
        return { kind: 'DENIED', reason: 'INVALID_RESPONSE', retryable: false };
    }

    const claims = decodeJwtClaims(accessToken);
    if (!claims) return { kind: 'DENIED', reason: 'INVALID_RESPONSE', retryable: false };

    /* A bérlő és a szerep hiánya nem részletkérdés: enélkül az RLS nem tud
       dönteni, tehát a felhasználó úgysem érne el semmit. Jobb itt, érthető
       üzenettel elbukni, mint egy üres képernyőn. */
    if (!claims.tenantId || !claims.role) {
        return { kind: 'DENIED', reason: 'INVALID_RESPONSE', retryable: false };
    }

    const session: Session = {
        sessionId: accessToken.slice(-24),
        userId: claims.sub,
        tenantId: claims.tenantId,
        roles: [claims.role],
        issuedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
    };

    return {
        kind: 'GRANTED',
        session,
        tokens: {
            accessToken,
            refreshToken,
            expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
        },
    };
}

// ─────────────────────────────────────────────────────────────────────────
// Frissítés
// ─────────────────────────────────────────────────────────────────────────

/** Ennyivel a lejárat előtt már frissítünk, hogy ne fusson ki alólunk. */
export const REFRESH_MARGIN_SECONDS = 60;

/**
 * Frissítendő-e a token. A margó azért kell, mert a lejárat pillanatában
 * indított kérés már 401-et kapna — és a kimenő sor akkor feleslegesen
 * félretenné a munkát.
 */
export function needsRefresh(tokens: TokenSet, now: Date): boolean {
    const expires = Date.parse(tokens.expiresAt);
    if (Number.isNaN(expires)) return true;
    return now.getTime() >= expires - REFRESH_MARGIN_SECONDS * 1000;
}

/** Lejárt-e véglegesen (a margón túl is). */
export function isExpired(tokens: TokenSet, now: Date): boolean {
    const expires = Date.parse(tokens.expiresAt);
    if (Number.isNaN(expires)) return true;
    return now.getTime() >= expires;
}
