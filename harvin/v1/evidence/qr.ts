/**
 * QR-bizonyíték — valódi dekódolt érték, nem kattintás.
 *
 * Ez a modul az `AUD-P0-004` hibára válasz. Az eredeti felületen:
 *
 *   function scanSet(){ RS.set=true; … }      // ez volt a teljes „szkennelés"
 *   function scanLoc(){ RS.loc=true; … }
 *
 * Se kamera, se dekóder, se összehasonlítás. A `scanSet` ráadásul a SAJÁT
 * `curSet.sid` értékét írta ki „beolvasottként" — így sosem térhetett el,
 * tehát eltérést sem tudott jelezni. A szerveroldali „invariáns" pedig
 * ugyanezeket a kliens által küldött boolean mezőket fogadta el.
 *
 * Itt a dekódolt érték maga a bizonyíték, és minden ellenőrzés rajta
 * történik: bérlő, azonosság, párosítás, időablak, ismétlés.
 */

// ─────────────────────────────────────────────────────────────────────────
// A kódformátum
// ─────────────────────────────────────────────────────────────────────────

/**
 * `RA1:SET:<tenant>:<setId>:<nonce>` vagy `RA1:LOC:<tenant>:<slot>:<nonce>`
 *
 * A bérlő a kódba van sütve. Ez zárja ki, hogy egy másik szerviz matricája
 * véletlenül vagy szándékosan érvényes legyen itt — a bérlőellenőrzés nem
 * múlhat azon, hogy a hívó emlékszik-e rá.
 *
 * A nonce teszi megkülönböztethetővé az egyes leolvasásokat, így az
 * ismétlés (replay) felismerhető.
 */
export const QR_PREFIX = 'RA1';

export type QrKind = 'SET' | 'LOC';

export interface QrValue {
    readonly kind: QrKind;
    readonly tenantId: string;
    /** SET esetén a szett azonosítója, LOC esetén a tárolóhely. */
    readonly ref: string;
    readonly nonce: string;
    /** A nyers, dekódolt szöveg — ez kerül a bizonyítékba. */
    readonly raw: string;
}

export type QrParseError =
    | 'EMPTY'
    | 'BAD_PREFIX'
    | 'BAD_SHAPE'
    | 'BAD_KIND'
    | 'BAD_FIELD';

export type QrParseResult =
    | { readonly ok: true; readonly value: QrValue }
    | { readonly ok: false; readonly code: QrParseError; readonly message: string };

// Szűk halmaz: a mezők azonosítóba és lekérdezésbe kerülnek.
const FIELD = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A dekóder által visszaadott szöveg értelmezése. Szándékosan szigorú:
 * ami nem pontosan a mi formátumunk, az nem a mi kódunk.
 */
export function parseQr(raw: unknown): QrParseResult {
    if (typeof raw !== 'string' || raw.length === 0) {
        return { ok: false, code: 'EMPTY', message: 'üres vagy nem szöveges kód' };
    }
    // A trim itt megengedett: a dekóderek gyakran hoznak záró újsort.
    const text = raw.trim();

    const parts = text.split(':');
    if (parts.length !== 5) {
        return { ok: false, code: 'BAD_SHAPE', message: `váratlan mezőszám: ${parts.length}` };
    }
    const [prefix, kind, tenantId, ref, nonce] = parts as [string, string, string, string, string];

    if (prefix !== QR_PREFIX) {
        return { ok: false, code: 'BAD_PREFIX', message: `ismeretlen előtag: ${prefix}` };
    }
    if (kind !== 'SET' && kind !== 'LOC') {
        return { ok: false, code: 'BAD_KIND', message: `ismeretlen kódtípus: ${kind}` };
    }
    for (const [name, v] of [['tenant', tenantId], ['ref', ref], ['nonce', nonce]] as const) {
        if (!FIELD.test(v)) {
            return { ok: false, code: 'BAD_FIELD', message: `érvénytelen ${name} mező` };
        }
    }

    return { ok: true, value: { kind, tenantId, ref, nonce, raw: text } };
}

// ─────────────────────────────────────────────────────────────────────────
// A leolvasás mint bizonyíték
// ─────────────────────────────────────────────────────────────────────────

export interface QrScan {
    readonly value: QrValue;
    /** UTC ISO — mikor dekódolta az eszköz. */
    readonly decodedAt: string;
    readonly deviceId: string;
    readonly actorId: string;
}

export interface PairContext {
    readonly now: Date;
    /** A munkamenetből származó bérlő. Nem a kódból, nem a kérésből. */
    readonly sessionTenantId: string;
    /** Melyik szettet VÁRJUK — a hiteles állapotból. */
    readonly expectedSetId: string;
    /** Mely tárolóhelyek engedélyezettek ehhez a művelethez. */
    readonly allowedSlots: readonly string[];
    /** Foglalt helyek — ide nem lehet betárolni. */
    readonly occupiedSlots: readonly string[];
    /** Már felhasznált nonce-ok. Az ismétlés nem bizonyíték. */
    readonly usedNonces: ReadonlySet<string>;
    /** A két leolvasás közötti megengedett idő, másodpercben. */
    readonly pairWindowSeconds: number;
    /** Egy leolvasás ennél régebben nem használható fel. */
    readonly maxScanAgeSeconds: number;
}

export type PairRejectCode =
    | 'WRONG_KIND'
    | 'CROSS_TENANT'
    | 'SET_MISMATCH'
    | 'SLOT_NOT_ALLOWED'
    | 'SLOT_OCCUPIED'
    | 'REPLAY'
    | 'STALE_SCAN'
    | 'WINDOW_EXPIRED'
    | 'FUTURE_TIMESTAMP';

export interface PairAccepted {
    readonly ok: true;
    readonly setId: string;
    readonly slot: string;
    /** A két nyers kód — ez kerül az auditba és a bizonyítéktárba. */
    readonly setRaw: string;
    readonly locRaw: string;
    readonly nonces: readonly string[];
    readonly pairedAt: string;
}

export type PairResult =
    | PairAccepted
    | { readonly ok: false; readonly code: PairRejectCode; readonly message: string };

function ageSeconds(iso: string, now: Date): number | null {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return null;
    return (now.getTime() - t) / 1000;
}

/**
 * A kettős szkennelés kiértékelése: szett + tárolóhely.
 *
 * A sorrend szándékos. Előbb azt nézzük, HONNAN jön a kód (bérlő), csak
 * azután, hogy MIT mond. Egy másik szerviz matricáját nem elemezzük tovább.
 */
export function validateStoragePair(
    setScan: QrScan,
    locScan: QrScan,
    ctx: PairContext,
): PairResult {
    // 1. Típus. Felcserélt kódokat nem „értünk meg" jóindulatból.
    if (setScan.value.kind !== 'SET') {
        return { ok: false, code: 'WRONG_KIND', message: 'az első kód nem szettkód' };
    }
    if (locScan.value.kind !== 'LOC') {
        return { ok: false, code: 'WRONG_KIND', message: 'a második kód nem helykód' };
    }

    // 2. Bérlő — a kódban ÉS a munkamenetben egyeznie kell.
    for (const scan of [setScan, locScan]) {
        if (scan.value.tenantId !== ctx.sessionTenantId) {
            return { ok: false, code: 'CROSS_TENANT', message: 'a kód másik szervizhez tartozik' };
        }
    }

    // 3. Ismétlés. Egy leolvasás egyszer használható fel.
    for (const scan of [setScan, locScan]) {
        if (ctx.usedNonces.has(scan.value.nonce)) {
            return { ok: false, code: 'REPLAY', message: 'ezt a leolvasást már felhasználtuk' };
        }
    }

    // 4. Idő. Jövőbeli időbélyeg és elévült leolvasás egyaránt tiltó ok.
    for (const scan of [setScan, locScan]) {
        const age = ageSeconds(scan.decodedAt, ctx.now);
        if (age === null) {
            return { ok: false, code: 'STALE_SCAN', message: 'értelmezhetetlen leolvasási időbélyeg' };
        }
        if (age < 0) {
            return { ok: false, code: 'FUTURE_TIMESTAMP', message: 'jövőbeli leolvasási időbélyeg' };
        }
        if (age > ctx.maxScanAgeSeconds) {
            return { ok: false, code: 'STALE_SCAN', message: 'elévült leolvasás' };
        }
    }

    // 5. A két leolvasás egy műveletet kell jelentsen.
    const setT = Date.parse(setScan.decodedAt);
    const locT = Date.parse(locScan.decodedAt);
    if (Math.abs(setT - locT) / 1000 > ctx.pairWindowSeconds) {
        return {
            ok: false,
            code: 'WINDOW_EXPIRED',
            message: `a két leolvasás között ${Math.round(Math.abs(setT - locT) / 1000)} s telt el`,
        };
    }

    // 6. A szett azonossága a hiteles állapothoz képest.
    if (setScan.value.ref !== ctx.expectedSetId) {
        return {
            ok: false,
            code: 'SET_MISMATCH',
            message: `a beolvasott szett (${setScan.value.ref}) nem a várt (${ctx.expectedSetId})`,
        };
    }

    // 7. A hely engedélyezett és szabad.
    const slot = locScan.value.ref;
    if (!ctx.allowedSlots.includes(slot)) {
        return { ok: false, code: 'SLOT_NOT_ALLOWED', message: `a(z) ${slot} hely nem engedélyezett` };
    }
    if (ctx.occupiedSlots.includes(slot)) {
        return { ok: false, code: 'SLOT_OCCUPIED', message: `a(z) ${slot} hely foglalt` };
    }

    return {
        ok: true,
        setId: setScan.value.ref,
        slot,
        setRaw: setScan.value.raw,
        locRaw: locScan.value.raw,
        nonces: [setScan.value.nonce, locScan.value.nonce],
        pairedAt: ctx.now.toISOString(),
    };
}
