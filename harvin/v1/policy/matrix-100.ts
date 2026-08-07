/**
 * A 100 pontos 4D döntési mátrix — verziózott futásidejű politika.
 *
 * Nem beégetett UI-számítás: a mátrix adat, amelynek van verziója,
 * hatálybalépési dátuma és indoklása. A történelmi DecisionReceipt-ek
 * mindig ahhoz a verzióhoz kötődnek, amellyel születtek — egy későbbi
 * politikamódosítás nem számolja újra őket visszamenőleg.
 *
 * Súlyösszeg: pontosan 100. Ezt a betöltés kikényszeríti (assertPolicyValid).
 */

export const DIMENSIONS = ['TIME', 'SPACE', 'POSSIBILITY', 'RESULT'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface CriterionDef {
    readonly id: string;
    readonly dimension: Dimension;
    /** Súly a 100 pontos skálán. */
    readonly weight: number;
    /** Kemény kapu: bukása felülírja az összpontszámot. */
    readonly hardGate: boolean;
    readonly label: string;
}

export interface PolicyVersion {
    readonly id: string;
    /** Üzleti időzóna szerinti hatálybalépés (12. szabály). */
    readonly effectiveFrom: string;
    readonly reason: string;
    readonly author: string;
    readonly criteria: readonly CriterionDef[];
    /** Sávhatárok, ha minden kemény kapu PASS. */
    readonly bands: readonly BandDef[];
}

export interface BandDef {
    readonly min: number;
    readonly max: number;
    readonly outcome: BandOutcome;
}

export type BandOutcome =
    | 'AUTO_EXECUTE'
    | 'EXECUTE_WITH_MONITORING'
    | 'REPLAN'
    | 'STOP_AND_PROTECT';

/** TIME = 25 */
const TIME_CRITERIA: readonly CriterionDef[] = [
    { id: 'T1', dimension: 'TIME', weight: 6, hardGate: false, label: 'Timpul clientului / promisiunea' },
    { id: 'T2', dimension: 'TIME', weight: 5, hardGate: true, label: 'Fereastra de timp vs durata operațiunii' },
    { id: 'T3', dimension: 'TIME', weight: 5, hardGate: true, label: 'Dependențele sunt gata la timp' },
    { id: 'T4', dimension: 'TIME', weight: 4, hardGate: false, label: 'Rezerva de întârziere' },
    { id: 'T5', dimension: 'TIME', weight: 3, hardGate: false, label: 'Timpul de notificare' },
    { id: 'T6', dimension: 'TIME', weight: 2, hardGate: false, label: 'Pregătirea T-48 / pick' },
];

/** SPACE = 25 */
const SPACE_CRITERIA: readonly CriterionDef[] = [
    { id: 'S1', dimension: 'SPACE', weight: 6, hardGate: true, label: 'Post de lucru / elevator disponibil' },
    { id: 'S2', dimension: 'SPACE', weight: 5, hardGate: true, label: 'Mașini / echipamente disponibile' },
    { id: 'S3', dimension: 'SPACE', weight: 4, hardGate: true, label: 'Acces la depozit / locație validă' },
    { id: 'S4', dimension: 'SPACE', weight: 4, hardGate: false, label: 'Parcare / fluxul vehiculelor' },
    { id: 'S5', dimension: 'SPACE', weight: 3, hardGate: false, label: 'Coliziune de program' },
    { id: 'S6', dimension: 'SPACE', weight: 3, hardGate: false, label: 'Eficiența mișcării interne' },
];

/** POSSIBILITY = 25 */
const POSSIBILITY_CRITERIA: readonly CriterionDef[] = [
    { id: 'P1', dimension: 'POSSIBILITY', weight: 5, hardGate: true, label: 'Identitatea vehiculului / setului' },
    { id: 'P2', dimension: 'POSSIBILITY', weight: 5, hardGate: true, label: 'Setul exact este fizic disponibil' },
    { id: 'P3', dimension: 'POSSIBILITY', weight: 4, hardGate: true, label: 'Mecanic calificat prezent' },
    { id: 'P4', dimension: 'POSSIBILITY', weight: 4, hardGate: true, label: 'Scule / consumabile disponibile' },
    { id: 'P5', dimension: 'POSSIBILITY', weight: 3, hardGate: true, label: 'Admisibilitate tehnică / legală' },
    { id: 'P6', dimension: 'POSSIBILITY', weight: 2, hardGate: true, label: 'Consimțământ / autoritate' },
    { id: 'P7', dimension: 'POSSIBILITY', weight: 2, hardGate: true, label: 'Date autoritative / operare locală' },
];

/** RESULT = 25 */
const RESULT_CRITERIA: readonly CriterionDef[] = [
    { id: 'R1', dimension: 'RESULT', weight: 6, hardGate: true, label: 'Siguranță / calitate' },
    { id: 'R2', dimension: 'RESULT', weight: 5, hardGate: false, label: 'Promisiunea față de client' },
    { id: 'R3', dimension: 'RESULT', weight: 4, hardGate: false, label: 'Reducerea minutelor blocate' },
    { id: 'R4', dimension: 'RESULT', weight: 4, hardGate: false, label: 'Contribuție / productivitate' },
    { id: 'R5', dimension: 'RESULT', weight: 3, hardGate: false, label: 'Experiența clientului' },
    { id: 'R6', dimension: 'RESULT', weight: 3, hardGate: false, label: 'Auditabilitate / reversibilitate' },
];

export const POLICY_V1: PolicyVersion = {
    id: 'gumi-4d-matrix@1.0.0',
    effectiveFrom: '2026-08-07',
    reason: 'Prima politică 4D versionată, derivată din matricea de decizie în 100 de puncte.',
    author: 'HARVIN_GumiWorkflow_Master_Prompt_20260807',
    criteria: [...TIME_CRITERIA, ...SPACE_CRITERIA, ...POSSIBILITY_CRITERIA, ...RESULT_CRITERIA],
    bands: [
        { min: 85, max: 100, outcome: 'AUTO_EXECUTE' },
        { min: 70, max: 84.9, outcome: 'EXECUTE_WITH_MONITORING' },
        { min: 50, max: 69.9, outcome: 'REPLAN' },
        { min: 0, max: 49.9, outcome: 'STOP_AND_PROTECT' },
    ],
};

/**
 * A politika betöltési ellenőrzése. Hibás mátrixszal a motor el sem indul —
 * a néma, félrecsúszott súlyozás rosszabb, mint a leállás.
 */
export function assertPolicyValid(policy: PolicyVersion): void {
    const ids = new Set<string>();
    for (const c of policy.criteria) {
        if (ids.has(c.id)) throw new Error(`ismétlődő kritérium azonosító: ${c.id}`);
        ids.add(c.id);
        if (!Number.isInteger(c.weight) || c.weight <= 0) {
            throw new Error(`${c.id}: a súly pozitív egész kell legyen`);
        }
    }

    const total = policy.criteria.reduce((s, c) => s + c.weight, 0);
    if (total !== 100) {
        throw new Error(`a súlyok összege ${total}, kötelezően 100`);
    }

    // Dimenziónként 25 — az egyensúly maga is politikai döntés.
    for (const d of DIMENSIONS) {
        const sum = policy.criteria
            .filter((c) => c.dimension === d)
            .reduce((s, c) => s + c.weight, 0);
        if (sum !== 25) throw new Error(`${d} dimenzió súlya ${sum}, kötelezően 25`);
    }
}

/** Sávválasztás. Csak akkor hívható, ha minden kemény kapu PASS. */
export function bandFor(policy: PolicyVersion, total: number): BandOutcome {
    for (const b of policy.bands) {
        if (total >= b.min && total <= b.max) return b.outcome;
    }
    // A sávok hézagmentesek 0–100 között; ide csak érvénytelen pontszám jut.
    throw new Error(`nincs sáv a(z) ${total} pontszámhoz`);
}

export function criterionById(policy: PolicyVersion, id: string): CriterionDef {
    const c = policy.criteria.find((x) => x.id === id);
    if (!c) throw new Error(`ismeretlen kritérium: ${id}`);
    return c;
}
