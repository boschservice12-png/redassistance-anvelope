/**
 * Hitelesítés — zárj, ne nyiss.
 *
 * Ez a modul az `AUD-P0-001` hibára válasz. Az eredeti demonstrátorban:
 *
 *   }catch(e){ /* rețea → demo *\/ }
 *   // 2) Fără backend / indisponibil → mod demo (orice cont nenul intră).
 *   setTimeout(()=>enter(u),250);
 *
 * Hálózati hiba vagy 5xx esetén bármely nem üres jelszó beengedett. Aki a
 * backendet elérhetetlenné tette, tetszőleges azonosítóval belépett.
 *
 * Az itt következő szabály:
 *
 *   >>> Belépés CSAK bizonyított sikerből származhat. Minden más DENIED. <<<
 *
 * A hiba nem enyhítő körülmény, hanem tiltó ok. Nincs demo tartalék,
 * nincs helyi felhasználó, nincs automatikus adminjog.
 */

// ─────────────────────────────────────────────────────────────────────────
// Munkamenet
// ─────────────────────────────────────────────────────────────────────────

/**
 * A munkamenet. A `tenantId` és a `roles` KIZÁRÓLAG innen származhat —
 * soha nem a kliens által küldött értékből (1. és 10. szabály).
 */
export interface Session {
    readonly sessionId: string;
    readonly userId: string;
    readonly tenantId: string;
    readonly roles: readonly string[];
    /** UTC ISO. */
    readonly issuedAt: string;
    readonly expiresAt: string;
}

export type DenyReason =
    | 'INVALID_CREDENTIALS' // a kiszolgáló elutasította
    | 'BACKEND_UNAVAILABLE' // hálózat, időtúllépés, 5xx
    | 'RATE_LIMITED' // 429 — nem belépési ok
    | 'INVALID_RESPONSE' // 2xx, de nem szerződésszerű
    | 'NO_SESSION' // védett útvonal munkamenet nélkül
    | 'EXPIRED'
    | 'REVOKED'
    | 'TENANT_MISMATCH';

export type AuthOutcome =
    | { readonly kind: 'GRANTED'; readonly session: Session }
    | { readonly kind: 'DENIED'; readonly reason: DenyReason; readonly retryable: boolean };

/** Rövidítés — hogy a tiltó ágak ne térhessenek el egymástól. */
function deny(reason: DenyReason, retryable = false): AuthOutcome {
    return { kind: 'DENIED', reason, retryable };
}

// ─────────────────────────────────────────────────────────────────────────
// Belépési válasz osztályozása
// ─────────────────────────────────────────────────────────────────────────

/**
 * A belépési válasz értelmezése. **Egyetlen** ág ad `GRANTED`-et: a 2xx,
 * amelyben szerződésszerű munkamenet érkezett.
 *
 * @param status HTTP státusz, vagy `null` hálózati hiba / időtúllépés esetén
 * @param body   értelmezett törzs, vagy `null`
 */
export function classifyLoginResponse(status: number | null, body: unknown): AuthOutcome {
    // Hálózati hiba. Az eredeti kód itt lépett demo módba.
    if (status === null) return deny('BACKEND_UNAVAILABLE', true);

    // A kiszolgáló nem tud dönteni → nem döntünk helyette igennel.
    if (status >= 500) return deny('BACKEND_UNAVAILABLE', true);
    if (status === 429) return deny('RATE_LIMITED', true);

    if (status === 401 || status === 403) return deny('INVALID_CREDENTIALS');
    if (status >= 400) return deny('INVALID_CREDENTIALS');

    // 2xx — a státusz önmagában nem elég, a törzsnek is szerződésszerűnek
    // kell lennie. Egy üres 200 nem belépés.
    const session = parseSession(body);
    if (!session) return deny('INVALID_RESPONSE');

    return { kind: 'GRANTED', session };
}

/** Szigorú alakellenőrzés. Hiányos munkamenet nem munkamenet. */
function parseSession(body: unknown): Session | null {
    if (typeof body !== 'object' || body === null) return null;
    const b = body as Record<string, unknown>;

    const sessionId = str(b['sessionId']);
    const userId = str(b['userId']);
    const tenantId = str(b['tenantId']);
    const issuedAt = str(b['issuedAt']);
    const expiresAt = str(b['expiresAt']);
    if (!sessionId || !userId || !tenantId || !issuedAt || !expiresAt) return null;

    const rawRoles = b['roles'];
    if (!Array.isArray(rawRoles) || rawRoles.length === 0) return null;
    const roles: string[] = [];
    for (const r of rawRoles) {
        const v = str(r);
        if (!v) return null; // részben hibás szereplista nem fogadható el
        roles.push(v);
    }

    if (Number.isNaN(Date.parse(issuedAt)) || Number.isNaN(Date.parse(expiresAt))) return null;

    return { sessionId, userId, tenantId, roles, issuedAt, expiresAt };
}

function str(v: unknown): string | null {
    return typeof v === 'string' && v.trim().length > 0 ? v : null;
}

// ─────────────────────────────────────────────────────────────────────────
// Munkamenet érvényessége
// ─────────────────────────────────────────────────────────────────────────

export interface SessionCheckContext {
    readonly now: Date;
    /** Visszavont munkamenet-azonosítók (kijelentkezés, kizárás). */
    readonly revoked?: ReadonlySet<string>;
    /**
     * Ha meg van adva, a munkamenet bérlőjének egyeznie kell vele.
     * Így a bérlőváltás nem lehet kliensoldali trükk.
     */
    readonly expectedTenantId?: string;
}

/**
 * Védett útvonal ellenőrzése. Hiányzó, lejárt vagy visszavont munkamenet
 * esetén zárunk — nincs „még belefér" tolerancia.
 */
export function checkSession(
    session: Session | null | undefined,
    ctx: SessionCheckContext,
): AuthOutcome {
    if (!session) return deny('NO_SESSION');

    if (ctx.revoked?.has(session.sessionId)) return deny('REVOKED');

    const expires = Date.parse(session.expiresAt);
    if (Number.isNaN(expires)) return deny('INVALID_RESPONSE');
    // A lejárat pillanatában már nem érvényes.
    if (ctx.now.getTime() >= expires) return deny('EXPIRED');

    if (ctx.expectedTenantId !== undefined && ctx.expectedTenantId !== session.tenantId) {
        return deny('TENANT_MISMATCH');
    }

    return { kind: 'GRANTED', session };
}

// ─────────────────────────────────────────────────────────────────────────
// PIN — nyers erő elleni védelem
// ─────────────────────────────────────────────────────────────────────────

export interface PinAttemptState {
    failures: number;
    /** UTC ISO; `null`, ha nincs zárolás. */
    lockedUntil: string | null;
}

export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;

export type PinOutcome =
    | { readonly kind: 'ACCEPTED' }
    | { readonly kind: 'REJECTED'; readonly remaining: number }
    | { readonly kind: 'LOCKED'; readonly until: string };

/**
 * A dolgozói PIN ellenőrzése zárolással.
 *
 * A hívó **állandó idejű** összehasonlítást használjon, és a rossz PIN
 * soha ne árulja el, hogy a felhasználó létezik-e (felsorolás elleni
 * védelem): a `REJECTED` ugyanaz ismeretlen és ismert dolgozónál.
 */
export function evaluatePin(
    state: PinAttemptState,
    correct: boolean,
    now: Date,
): { outcome: PinOutcome; state: PinAttemptState } {
    if (state.lockedUntil && now.getTime() < Date.parse(state.lockedUntil)) {
        // Zárolás alatt a helyes PIN sem nyit — különben a zárolás
        // csak találgatási lassítás lenne, nem védelem.
        return { outcome: { kind: 'LOCKED', until: state.lockedUntil }, state };
    }

    // A lejárt zárolás törlődik, a számláló nullázódik.
    const base: PinAttemptState =
        state.lockedUntil && now.getTime() >= Date.parse(state.lockedUntil)
            ? { failures: 0, lockedUntil: null }
            : state;

    if (correct) {
        return { outcome: { kind: 'ACCEPTED' }, state: { failures: 0, lockedUntil: null } };
    }

    const failures = base.failures + 1;
    if (failures >= PIN_MAX_FAILURES) {
        const until = new Date(now.getTime() + PIN_LOCK_MS).toISOString();
        return { outcome: { kind: 'LOCKED', until }, state: { failures, lockedUntil: until } };
    }

    return {
        outcome: { kind: 'REJECTED', remaining: PIN_MAX_FAILURES - failures },
        state: { failures, lockedUntil: null },
    };
}
