/**
 * Beágyazott kommunikáció — csak ismert féllel.
 *
 * Ez a modul az `AUD-P0-005` hibára válasz. Az eredeti demonstrátor mind az
 * öt kimenő üzenetet helyettesítő karakterrel küldte:
 *
 *   parentWin.postMessage({type:'RA_REQUEST_CAR',source:'anvelope'},'*');
 *
 * Bejövő oldalon pedig nem volt `event.origin` / `event.source` ellenőrzés.
 * Így bármely beágyazó oldal olvashatta a járműadatokat, és bármely keret
 * küldhetett `RA_*` üzenetet.
 *
 * Szabályok (11. szabály):
 *
 *   >>> Nincs '*' célorigin. Az origin ÉS a source ellenőrzött.        <<<
 *   >>> Verziózott boríték, whitelistelt típus, ismeretlen elutasítva. <<<
 */

// ─────────────────────────────────────────────────────────────────────────
// Boríték
// ─────────────────────────────────────────────────────────────────────────

export const ENVELOPE_VERSION = 1;

/** Az egyetlen elfogadott üzenetalak. */
export interface Envelope {
    readonly v: number;
    readonly type: string;
    readonly source: string;
    readonly correlationId: string;
    readonly payload: unknown;
}

/** Kimenő üzenettípusok — az anvelope modultól a beágyazó RED felé. */
export const OUTBOUND_TYPES = [
    'RA_ANVELOPE_READY',
    'RA_REQUEST_CAR',
    'RA_RECURRENCE',
    'RA_SET_STATE_CHANGED',
] as const;

/** Bejövő üzenettípusok — a beágyazó RED-től. */
export const INBOUND_TYPES = ['RA_OPEN_CAR', 'RA_CLOSE', 'RA_PING'] as const;

export type OutboundType = (typeof OUTBOUND_TYPES)[number];
export type InboundType = (typeof INBOUND_TYPES)[number];

// ─────────────────────────────────────────────────────────────────────────
// Konfiguráció
// ─────────────────────────────────────────────────────────────────────────

export interface ChannelConfig {
    /** Pontos originek. Sem '*', sem minta, sem részleges egyezés. */
    readonly allowedOrigins: readonly string[];
    /** Akitől üzenetet fogadunk (a `source` mező várt értéke). */
    readonly expectedPeer: string;
    /** A mi azonosítónk a kimenő üzenetekben. */
    readonly selfId: string;
}

export type RejectCode =
    | 'WILDCARD_ORIGIN'
    | 'ORIGIN_NOT_ALLOWED'
    | 'SOURCE_MISMATCH'
    | 'UNTRUSTED_WINDOW'
    | 'MALFORMED'
    | 'UNSUPPORTED_VERSION'
    | 'TYPE_NOT_ALLOWED'
    | 'PAYLOAD_INVALID';

export type InboundResult =
    | { readonly ok: true; readonly envelope: Envelope }
    | { readonly ok: false; readonly code: RejectCode; readonly message: string };

// ─────────────────────────────────────────────────────────────────────────
// Kimenő irány
// ─────────────────────────────────────────────────────────────────────────

/**
 * A célorigin meghatározása. Soha nem ad `'*'`-ot: ha nincs pontosan egy
 * ismert cél, inkább dobunk, mint hogy mindenkinek szóljunk.
 */
export function targetOriginFor(config: ChannelConfig, peerOrigin: string): string {
    if (peerOrigin === '*') {
        throw new Error("célorigin nem lehet '*' — a 11. szabály tiltja");
    }
    if (!config.allowedOrigins.includes(peerOrigin)) {
        throw new Error(`ismeretlen célorigin: ${peerOrigin}`);
    }
    return peerOrigin;
}

/** Kimenő boríték összeállítása. Ismeretlen típust nem küldünk. */
export function buildOutbound(
    config: ChannelConfig,
    type: string,
    payload: unknown,
    correlationId: string,
): Envelope {
    if (!(OUTBOUND_TYPES as readonly string[]).includes(type)) {
        throw new Error(`nem engedélyezett kimenő üzenettípus: ${type}`);
    }
    if (!correlationId) {
        throw new Error('a korrelációs azonosító kötelező');
    }
    return {
        v: ENVELOPE_VERSION,
        type,
        source: config.selfId,
        correlationId,
        payload,
    };
}

// ─────────────────────────────────────────────────────────────────────────
// Bejövő irány
// ─────────────────────────────────────────────────────────────────────────

export interface InboundContext {
    readonly origin: string;
    /**
     * Az `event.source` és a várt ablak azonossága. A hívó a
     * `event.source === expectedWindow` eredményét adja át — az objektum-
     * azonosságot itt nem tudjuk elvégezni.
     */
    readonly sourceIsExpectedWindow: boolean;
}

/**
 * Bejövő üzenet ellenőrzése. A sorrend szándékos: előbb ki küldte,
 * csak azután mit küldött. Ismeretlen féltől érkező üzenetet nem
 * elemzünk tovább.
 */
export function validateInbound(
    config: ChannelConfig,
    ctx: InboundContext,
    raw: unknown,
): InboundResult {
    // 1. Origin. A '*' bejövő oldalon értelmetlen — támadásra utal.
    if (ctx.origin === '*' || ctx.origin === '' || ctx.origin === 'null') {
        return { ok: false, code: 'WILDCARD_ORIGIN', message: `érvénytelen origin: ${ctx.origin}` };
    }
    // Pontos egyezés. A `startsWith` itt hiba lenne:
    // a "https://red.example.com.evil.tld" átcsúszna rajta.
    if (!config.allowedOrigins.includes(ctx.origin)) {
        return { ok: false, code: 'ORIGIN_NOT_ALLOWED', message: `nem engedélyezett origin: ${ctx.origin}` };
    }

    // 2. Az ablak azonossága. Az engedélyezett origin önmagában kevés:
    //    egy megnyitott felugró ablak is hordozhatja ugyanazt az origint.
    if (!ctx.sourceIsExpectedWindow) {
        return { ok: false, code: 'UNTRUSTED_WINDOW', message: 'az üzenet nem a várt ablakból érkezett' };
    }

    // 3. Alak.
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return { ok: false, code: 'MALFORMED', message: 'az üzenet nem objektum' };
    }
    const m = raw as Record<string, unknown>;

    if (m['v'] !== ENVELOPE_VERSION) {
        return {
            ok: false,
            code: 'UNSUPPORTED_VERSION',
            message: `nem támogatott borítékverzió: ${String(m['v'])}`,
        };
    }

    const type = m['type'];
    if (typeof type !== 'string' || !(INBOUND_TYPES as readonly string[]).includes(type)) {
        return { ok: false, code: 'TYPE_NOT_ALLOWED', message: `nem engedélyezett típus: ${String(type)}` };
    }

    if (m['source'] !== config.expectedPeer) {
        return {
            ok: false,
            code: 'SOURCE_MISMATCH',
            message: `váratlan küldő: ${String(m['source'])}`,
        };
    }

    const correlationId = m['correlationId'];
    if (typeof correlationId !== 'string' || correlationId.length === 0) {
        return { ok: false, code: 'MALFORMED', message: 'hiányzó korrelációs azonosító' };
    }

    // 4. Törzs — típusonként.
    const payloadError = validatePayload(type, m['payload']);
    if (payloadError) {
        return { ok: false, code: 'PAYLOAD_INVALID', message: payloadError };
    }

    return {
        ok: true,
        envelope: { v: ENVELOPE_VERSION, type, source: config.expectedPeer, correlationId, payload: m['payload'] },
    };
}

/** `null`, ha a törzs rendben; egyébként a hiba szövege. */
function validatePayload(type: string, payload: unknown): string | null {
    switch (type) {
        case 'RA_OPEN_CAR': {
            if (typeof payload !== 'object' || payload === null) return 'a törzs nem objektum';
            const plate = (payload as Record<string, unknown>)['plate'];
            if (typeof plate !== 'string') return 'a rendszám hiányzik vagy nem szöveg';
            // Szűk halmaz: a rendszám később DOM-ba és lekérdezésbe kerül.
            if (!/^[A-Z0-9-]{4,12}$/.test(plate)) return `érvénytelen rendszám alak: ${plate}`;
            return null;
        }
        case 'RA_CLOSE':
        case 'RA_PING':
            // Törzs nélküli üzenetek. Bármit küldenek, figyelmen kívül marad.
            return null;
        default:
            return `ismeretlen típus: ${type}`;
    }
}
