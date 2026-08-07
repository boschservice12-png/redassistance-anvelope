/**
 * PostgREST-adapter — a Supabase adatelérés a kimenő sor nyelvén.
 *
 * A `supabase-js` kliens **nem dob** HTTP-hibára: `{ data, error }` alakkal
 * oldódik fel. Pontosan ez okozta az `AUD-LIVE-P0-003` adatvesztést — a
 * felület `await`-elt, majd törölte a kimenő sor elemét, mert nem történt
 * kivétel.
 *
 * Ez a modul a nyers választ képezi le a `sync/outbox.ts`
 * `TransportOutcome` típusára, ahol az egyetlen ürítő ág az `ACK`.
 */

import type { TransportOutcome } from '../sync/outbox.ts';

// ─────────────────────────────────────────────────────────────────────────
// Kérésépítés
// ─────────────────────────────────────────────────────────────────────────

export interface RestConfig {
    /** pl. `https://xutdieglcjpnqajqhtmy.supabase.co` */
    readonly url: string;
    /** A nyilvános anon kulcs. Nem titok — a böngészőben utazik. */
    readonly anonKey: string;
}

export interface RestRequest {
    readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    readonly path: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: string;
}

/**
 * Írási kérés összeállítása optimista zárolással.
 *
 * A `version` szűrő teszi a felülírást láthatóvá: ha a kiszolgálón időközben
 * változott a sor, a `PATCH` **nulla sort** érint, és ezt 409-ként kezeljük.
 * Enélkül az utolsó írás csendben nyerne (9. szabály).
 */
export function buildUpsertSet(
    cfg: RestConfig,
    accessToken: string,
    row: { id: string; data: unknown; version: number },
    idempotencyKey: string,
): RestRequest {
    return {
        method: 'PATCH',
        path: `/rest/v1/gum_sets?id=eq.${encodeURIComponent(row.id)}&version=eq.${row.version}`,
        headers: {
            apikey: cfg.anonKey,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            /* A `representation` azért kell, hogy a válaszból lássuk az új
               verziót — visszaigazolás nélkül nem üríthetjük a sort. */
            Prefer: 'return=representation',
            'X-Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ data: row.data, updated_at: new Date().toISOString() }),
    };
}

export function buildInsertLog(
    cfg: RestConfig,
    accessToken: string,
    row: { set_id: string; ev: string; detail?: string; flag?: string },
    idempotencyKey: string,
): RestRequest {
    return {
        method: 'POST',
        path: '/rest/v1/gum_log',
        headers: {
            apikey: cfg.anonKey,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
            'X-Idempotency-Key': idempotencyKey,
        },
        /* by_user, role és tenant_id szándékosan HIÁNYZIK: a 002 migráció
           triggere írja őket a hitelesített tokenből. Amit a kliens küldene,
           azt a szerver úgyis eldobja. */
        body: JSON.stringify(row),
    };
}

export function buildSelectSets(cfg: RestConfig, accessToken: string): RestRequest {
    return {
        method: 'GET',
        path: '/rest/v1/gum_sets?select=id,data,version',
        headers: {
            apikey: cfg.anonKey,
            Authorization: `Bearer ${accessToken}`,
        },
    };
}

// ─────────────────────────────────────────────────────────────────────────
// Válasz-osztályozás
// ─────────────────────────────────────────────────────────────────────────

/**
 * A PostgREST válasz leképezése a kimenő sor kimeneteleire.
 *
 * @param status  HTTP státusz, `null` hálózati hiba / időtúllépés esetén
 * @param body    értelmezett törzs (tömb vagy objektum), vagy `null`
 * @param method  a kérés metódusa — a nulla érintett sor csak írásnál 409
 */
export function classifyRest(
    status: number | null,
    body: unknown,
    method: RestRequest['method'] = 'PATCH',
): TransportOutcome {
    if (status === null) {
        return { kind: 'RETRYABLE', status: null, message: 'hálózati hiba vagy időtúllépés' };
    }

    if (status === 401 || status === 403) return { kind: 'AUTH', status };
    if (status === 409) {
        return { kind: 'CONFLICT', serverVersion: -1, serverPayload: null };
    }
    if (status === 429 || status >= 500) {
        return { kind: 'RETRYABLE', status, message: 'a kiszolgáló átmenetileg nem tud írni' };
    }
    if (status >= 400) {
        const msg = extractPostgrestMessage(body) ?? 'elutasított törzs';
        return { kind: 'REJECTED', status, message: msg };
    }

    /* 2xx — de a `representation` miatt üres tömb azt jelenti, hogy a
       verziószűrő NEM talált sort: közben más írta felül. Ez ütközés, nem
       siker. Sikernek venni pontosan a csendes felülírás lenne. */
    if (method !== 'GET') {
        if (!Array.isArray(body)) {
            return { kind: 'INVALID_RESPONSE', message: 'a válasz nem reprezentáció' };
        }
        if (body.length === 0) {
            return {
                kind: 'CONFLICT',
                serverVersion: -1,
                serverPayload: null,
            };
        }
        const first = body[0] as Record<string, unknown> | undefined;
        const serverVersion = typeof first?.['version'] === 'number' ? first['version'] : 0;
        return { kind: 'ACK', serverVersion };
    }

    if (!Array.isArray(body)) {
        return { kind: 'INVALID_RESPONSE', message: 'a válasz nem lista' };
    }
    return { kind: 'ACK', serverVersion: 0 };
}

function extractPostgrestMessage(body: unknown): string | null {
    if (typeof body !== 'object' || body === null) return null;
    const b = body as Record<string, unknown>;
    if (typeof b['message'] === 'string') return b['message'];
    if (typeof b['error'] === 'string') return b['error'];
    return null;
}
