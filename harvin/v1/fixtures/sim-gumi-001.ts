/**
 * SIM-GUMI-001 — kötelező döntési tesztesete.
 *
 * Döntés ideje:      2026-10-15 08:15 (Europe/Bucharest)
 * Vehiculul:         MS-TEST-01 (szintetikus)
 * Serviciul:         schimb sezonier de anvelope din set depozitat
 * Programare:        10:00, durata planificată 60 min
 * Setul:             SET-DEMO-017, locația R1-J-03, status RESERVED
 *
 * A 08:15-ös hiteles állapot:
 *   – a fizikai PICK nincs visszaigazolva;
 *   – 10:00-ra nincs alkalmas munkaállás;
 *   – 10:00-ra nincs hitelesen elérhető képzett szerelő;
 *   – az első bizonyított kombináció: 13:00, 2-es állás, képzett szerelő;
 *   – a jóváhagyott ügyféltűrés: aznap, legfeljebb +3 óra;
 *   – a műszaki/jogi előzetes állapot elfogadható, a végső ellenőrzés hátravan.
 *
 * Elvárt eredmény (elfogadási kapu):
 *   A → 52,2 pont · 4 FAIL · 2 UNKNOWN · BLOCKED / STOP_AND_PROTECT
 *   B → 95,0 pont · 0 FAIL · 0 UNKNOWN · FEASIBLE / AUTO_EXECUTE · KIVÁLASZTVA
 *   C → 84,0 pont · 0 FAIL · 0 UNKNOWN · FEASIBLE / EXECUTE_WITH_MONITORING
 *
 * Minden adat szintetikus. Valós ügyfél személyes adata nem kerülhet ide.
 */

import type { Fact, TruthLevel } from '../domain/truth.ts';
import { POLICY_V1, criterionById } from '../policy/matrix-100.ts';
import type { Alternative, CriterionScore, DecisionRequest, GateVerdict } from '../kernel/kernel.ts';

const DECIDED_AT = '2026-10-15T05:15:00.000Z'; // 08:15 Europe/Bucharest (UTC+3)

function fact(key: string, value: unknown, truth: TruthLevel, source: string): Fact {
    return { key, value, truth, source, observedAt: DECIDED_AT };
}

/** A hiteles bemeneti pillanatkép, igazságszintekkel. */
export const SIM_GUMI_001_SNAPSHOT: readonly Fact[] = [
    fact('vehicle.plate', 'MS-TEST-01', 'SERVER_COMMITTED', 'core.vehicle'),
    fact('workorder.service', 'schimb sezonier', 'SERVER_COMMITTED', 'core.work_order'),
    fact('appointment.start', '2026-10-15T07:00:00.000Z', 'SERVER_COMMITTED', 'core.appointment'),
    fact('appointment.durationMinutes', 60, 'SERVER_COMMITTED', 'core.appointment'),
    fact('set.id', 'SET-DEMO-017', 'SERVER_COMMITTED', 'gum.tire_set'),
    fact('set.status', 'RESERVED', 'SERVER_COMMITTED', 'gum.tire_set'),
    fact('set.location', 'R1-J-03', 'SERVER_COMMITTED', 'gum.storage_reservation'),
    fact('set.pickConfirmed', false, 'SERVER_COMMITTED', 'gum.storage_transaction'),
    fact('bay.availableAt1000', false, 'VALIDATED_LOCAL', 'planner.bay_calendar'),
    fact('worker.qualifiedAt1000', false, 'VALIDATED_LOCAL', 'planner.roster'),
    fact('slot.firstProven', '2026-10-15T10:00:00.000Z', 'VALIDATED_LOCAL', 'planner.solver'),
    fact('bay.provenSlot', 'bay-2', 'VALIDATED_LOCAL', 'planner.solver'),
    fact('customer.toleranceHours', 3, 'HUMAN_CONFIRMED', 'policy.promise_tolerance'),
    fact('technical.finalCheckDone', false, 'VALIDATED_LOCAL', 'gum.evaluation'),
];

/** Egy bizonyítékforrás minden kritériumhoz, hogy a pontszám ne lebegjen. */
const EV = (id: string) => [fact(`evidence.${id}`, true, 'VALIDATED_LOCAL', 'planner.solver')];

/**
 * A pontozótábla. Minden sor: kritérium → [pontszám, kapuítélet].
 * A nem kemény kapuk ítélete kötelezően 'NA' (a mag ezt kikényszeríti).
 */
type Row = readonly [score: number, gate: GateVerdict];

function buildScores(table: Record<string, Row>): CriterionScore[] {
    return POLICY_V1.criteria.map((def) => {
        const row = table[def.id];
        if (!row) throw new Error(`SIM-GUMI-001: hiányzó sor a(z) ${def.id} kritériumhoz`);
        const [score, gate] = row;
        return {
            criterionId: def.id,
            score,
            gate,
            // Nulla pontnál sincs értelme bizonyítékot állítani; a mag csak
            // pozitív pontszámhoz követeli meg.
            evidence: score > 0 ? EV(def.id) : [],
            note: criterionById(POLICY_V1, def.id).label,
        };
    });
}

const G = 'PASS' as const;
const F = 'FAIL' as const;
const U = 'UNKNOWN' as const;
const N = 'NA' as const;

/**
 * A. A 10:00-s eredeti idő erőltetése.
 *
 * Négy kemény kapu bukik: nincs munkaállás (S1), nincs gép (S2), a
 * függőségek nem állnak készen — a PICK nincs visszaigazolva (T3), és
 * nincs képzett szerelő (P3).
 *
 * Két kapu ismeretlen: a szett fizikai elérhetősége nincs bizonyítva a
 * kezdés pillanatára (P2), és a végső műszaki ellenőrzés hiányzik (P5).
 */
const ALT_A_TABLE: Record<string, Row> = {
    T1: [1, N], T2: [5, G], T3: [0, F], T4: [0, N], T5: [5, N], T6: [0, N],
    S1: [0, F], S2: [0, F], S3: [5, G], S4: [5, N], S5: [0, N], S6: [4, N],
    P1: [5, G], P2: [0, U], P3: [0, F], P4: [5, G], P5: [0, U], P6: [5, G], P7: [5, G],
    R1: [5, G], R2: [1, N], R3: [4, N], R4: [5, N], R5: [4, N], R6: [5, N],
};

/**
 * B. Áthelyezés aznap 13:00-ra + PICK kérés + ügyfélértesítés + szerelő
 * hozzárendelése. Minden kemény kapu bizonyított; az engedmény csak az
 * ügyfél eredeti idejét és a kényelmi szempontokat érinti.
 */
const ALT_B_TABLE: Record<string, Row> = {
    T1: [4, N], T2: [5, G], T3: [5, G], T4: [4, N], T5: [5, N], T6: [5, N],
    S1: [5, G], S2: [5, G], S3: [5, G], S4: [4, N], S5: [5, N], S6: [4, N],
    P1: [5, G], P2: [5, G], P3: [5, G], P4: [5, G], P5: [5, G], P6: [5, G], P7: [5, G],
    R1: [5, G], R2: [4, N], R3: [5, N], R4: [5, N], R5: [4, N], R6: [5, N],
};

/**
 * C. Áthelyezés másnap 08:00-ra. Minden kapu járható, de az ügyfélígéret
 * kilép az aznapi tűrésből — ezért az eredmény-dimenzió jelentősen romlik.
 */
const ALT_C_TABLE: Record<string, Row> = {
    T1: [1, N], T2: [5, G], T3: [5, G], T4: [5, N], T5: [3, N], T6: [4, N],
    S1: [5, G], S2: [5, G], S3: [5, G], S4: [4, N], S5: [5, N], S6: [4, N],
    P1: [5, G], P2: [5, G], P3: [5, G], P4: [5, G], P5: [5, G], P6: [5, G], P7: [5, G],
    R1: [5, G], R2: [1, N], R3: [3, N], R4: [4, N], R5: [2, N], R6: [5, N],
};

export const ALT_A: Alternative = {
    id: 'A',
    label: 'Forțează ora originală 10:00',
    scores: buildScores(ALT_A_TABLE),
    commands: [],
};

export const ALT_B: Alternative = {
    id: 'B',
    label: 'Mutare la 13:00 în aceeași zi + cerere PICK + notificare client + alocare mecanic',
    scores: buildScores(ALT_B_TABLE),
    commands: [
        {
            type: 'RESCHEDULE_APPOINTMENT',
            idempotencyKey: 'SIM-GUMI-001:reschedule:1300',
            payloadSummary: 'MS-TEST-01 → 2026-10-15 13:00, bay-2',
            reversible: true,
        },
        {
            type: 'CREATE_PICK_REQUEST',
            idempotencyKey: 'SIM-GUMI-001:pick:SET-DEMO-017',
            payloadSummary: 'SET-DEMO-017 din R1-J-03',
            reversible: true,
        },
        {
            type: 'NOTIFY_CUSTOMER',
            idempotencyKey: 'SIM-GUMI-001:notify:1300',
            payloadSummary: 'Propunere oră nouă 13:00, în toleranța aprobată',
            reversible: false,
        },
        {
            type: 'ASSIGN_WORKER',
            idempotencyKey: 'SIM-GUMI-001:assign:bay-2',
            payloadSummary: 'Mecanic calificat pe bay-2 la 13:00',
            reversible: true,
        },
    ],
};

export const ALT_C: Alternative = {
    id: 'C',
    label: 'Mutare în ziua următoare la 08:00',
    scores: buildScores(ALT_C_TABLE),
    commands: [
        {
            type: 'RESCHEDULE_APPOINTMENT',
            idempotencyKey: 'SIM-GUMI-001:reschedule:next0800',
            payloadSummary: 'MS-TEST-01 → 2026-10-16 08:00',
            reversible: true,
        },
    ],
};

export const SIM_GUMI_001: DecisionRequest = {
    decisionId: 'SIM-GUMI-001',
    correlationId: 'corr-SIM-GUMI-001',
    tenantId: 'tenant-demo',
    serviceLocationId: 'loc-demo-01',
    decidedAt: DECIDED_AT,
    subject: 'Programare schimb sezonier MS-TEST-01 / SET-DEMO-017',
    snapshot: SIM_GUMI_001_SNAPSHOT,
    alternatives: [ALT_A, ALT_B, ALT_C],
};
