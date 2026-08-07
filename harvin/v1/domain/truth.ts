/**
 * RealityProtocol — igazságszintek.
 *
 * A rendszer legveszélyesebb hibaosztálya nem a összeomlás, hanem a
 * *hamis siker*: amikor a felület késznek mond valamit, amit a kiszolgáló
 * még nem erősített meg. Ez a modul teszi géppel ellenőrizhetővé, hogy
 * egy állítás milyen bizonyítékon nyugszik, és hogy Harvin melyik igét
 * használhatja rá.
 *
 * Fejlesztési kontroll 6. és 14. szabály: hiányzó adat nem jó adat, és a
 * dokumentáció (itt: a kimondott mondat) csak a valóságot állíthatja.
 */

/** Növekvő erősségű bizonyítéki szintek. A sorrend jelentéshordozó. */
export const TRUTH_LEVELS = [
    'REPORTED', // egy személy vagy külső forrás állította
    'OBSERVED', // eszköz, fotó, QR vagy mérés rögzítette
    'VALIDATED_LOCAL', // a helyi edge szabályai érvényesnek találták
    'HUMAN_CONFIRMED', // jogosult ember megerősítette
    'SERVER_COMMITTED', // hiteles tranzakció visszaigazolta
] as const;

export type TruthLevel = (typeof TRUTH_LEVELS)[number];

/** Rangszám az összehasonlításhoz. Ismeretlen szint nem kap rangot. */
export function truthRank(level: TruthLevel): number {
    const i = TRUTH_LEVELS.indexOf(level);
    if (i < 0) throw new Error(`ismeretlen igazságszint: ${String(level)}`);
    return i;
}

/** Eléri-e a tény a megkívánt szintet. */
export function meetsTruth(actual: TruthLevel, required: TruthLevel): boolean {
    return truthRank(actual) >= truthRank(required);
}

/**
 * Egy tény a hiteles pillanatképben. A `value` szándékosan `unknown`:
 * a döntésmotor nem olvassa, csak a bizonyítéki szintjét mérlegeli.
 */
export interface Fact<T = unknown> {
    readonly key: string;
    readonly value: T;
    readonly truth: TruthLevel;
    /** Honnan származik: eszköz, felhasználó, végpont, tranzakció. */
    readonly source: string;
    /** UTC ISO időbélyeg. Az üzleti nap nem ebből származik (12. szabály). */
    readonly observedAt: string;
}

/**
 * Egy tény akkor és csak akkor „friss", ha a megfigyelés a megengedett
 * ablakon belül történt. Az elavult bizonyíték nem bizonyíték — a
 * döntésmotor ezt UNKNOWN kapuként kezeli, nem PASS-ként.
 */
export function isFresh(fact: Fact, now: Date, maxAgeSeconds: number): boolean {
    const observed = Date.parse(fact.observedAt);
    if (Number.isNaN(observed)) return false;
    const ageMs = now.getTime() - observed;
    if (ageMs < 0) return false; // jövőbeli időbélyeg: nem fogadjuk el
    return ageMs <= maxAgeSeconds * 1000;
}

// ─────────────────────────────────────────────────────────────────────────
// Harvin nyelvi őr
// ─────────────────────────────────────────────────────────────────────────

/**
 * Azok az állítástípusok, amelyeket Harvin kimondhat. Mindegyikhez tartozik
 * egy minimális igazságszint. Ez zárja ki, hogy a helyi sorban álló munka
 * „elküldve", a fel nem töltött fotó „archiválva", a beküldött jelentés
 * pedig „kész" legyen.
 */
export const CLAIM_REQUIREMENTS = {
    /** „rögzítettem helyben" — elég az eszköz megfigyelése */
    CAPTURED_LOCALLY: 'OBSERVED',
    /** „sorba állítottam" — a helyi szabályok elfogadták */
    QUEUED: 'VALIDATED_LOCAL',
    /** „elküldtem" — a csatorna átvette */
    SENT: 'VALIDATED_LOCAL',
    /** „a szerver visszaigazolta" */
    SYNCHRONIZED: 'SERVER_COMMITTED',
    /** „archiváltam" — csak hiteles tranzakció után */
    ARCHIVED: 'SERVER_COMMITTED',
    /** „a dolgozó késznek jelentette" — ez még nem minőség */
    REPORTED_DONE: 'REPORTED',
    /** „a minőség igazolt" — jogosult ember erősítette meg */
    QUALITY_CONFIRMED: 'HUMAN_CONFIRMED',
    /** „átadva" — hiteles commit után */
    DELIVERED: 'SERVER_COMMITTED',
    /** „tárolva" — hiteles commit után */
    STORED: 'SERVER_COMMITTED',
} as const satisfies Record<string, TruthLevel>;

export type ClaimKind = keyof typeof CLAIM_REQUIREMENTS;

export interface ClaimCheck {
    readonly allowed: boolean;
    readonly required: TruthLevel;
    readonly actual: TruthLevel;
    /** Ha nem mondható ki, ez a helyette megengedett, igaz mondat. */
    readonly fallback?: string;
}

/**
 * Kimondhatja-e Harvin az adott állítást a rendelkezésre álló bizonyíték
 * mellett. Ha nem, kap egy visszafogottabb, de igaz megfogalmazást.
 *
 * A `fallback` szándékosan román nyelvű: a felhasználói felület alapértelmezett
 * nyelve ro-RO (lásd HARVIN_VOICE_SPEC).
 */
export function canClaim(kind: ClaimKind, actual: TruthLevel): ClaimCheck {
    const required = CLAIM_REQUIREMENTS[kind];
    if (meetsTruth(actual, required)) {
        return { allowed: true, required, actual };
    }
    return { allowed: false, required, actual, fallback: FALLBACK_PHRASES[kind] };
}

/** Igaz, de gyengébb állítások, amikor a bizonyíték nem elég az erősebbhez. */
const FALLBACK_PHRASES: Record<ClaimKind, string> = {
    CAPTURED_LOCALLY: 'Încă nu am o captură validă.',
    QUEUED: 'Nu am putut pune operațiunea în coadă.',
    SENT: 'Este în coada locală, încă nu a fost trimis.',
    SYNCHRONIZED: 'Salvat local, sincronizarea este în așteptare.',
    ARCHIVED: 'Fotografia este salvată local, încă nu este confirmată de server.',
    REPORTED_DONE: 'Nu există raport de la mecanic.',
    QUALITY_CONFIRMED: 'Mecanicul a raportat finalizarea, calitatea nu este încă confirmată.',
    DELIVERED: 'Semnătura este capturată, predarea nu este încă înregistrată.',
    STORED: 'Depozitarea este validată local, încă nu este confirmată de server.',
};
