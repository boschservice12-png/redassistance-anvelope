/**
 * FourDDecisionKernel — Harvin döntési magja.
 *
 * A pontszám nem dönt egyedül. A sorrend kötött:
 *
 *   1. kemény kapuk kiértékelése   → a bukott alternatíva ki sem kerül a mezőnybe
 *   2. csak a járható alternatívák kapnak pontot
 *   3. a sáv csak akkor számít, ha minden kemény kapu PASS
 *
 * Ezért fordulhat elő — és ez a kívánt viselkedés —, hogy egy 52,2 pontos
 * alternatíva BLOKKOLT lesz, miközben a sávtáblázat szerint REPLAN lenne:
 * a kemény kapu felülírja az összpontszámot.
 */

import {
    assertPolicyValid,
    bandFor,
    criterionById,
    type BandOutcome,
    type PolicyVersion,
} from '../policy/matrix-100.ts';
import type { Fact, TruthLevel } from '../domain/truth.ts';

// ─────────────────────────────────────────────────────────────────────────
// Bemenet
// ─────────────────────────────────────────────────────────────────────────

/** Kemény kapu ítélete. UNKNOWN ≠ FAIL: az egyik hiányzó bizonyíték, a másik cáfolat. */
export type GateVerdict = 'PASS' | 'FAIL' | 'UNKNOWN' | 'NA';

export interface CriterionScore {
    readonly criterionId: string;
    /** 0–5. Egész szám; a részpontozás rejtett önkényt vinne a modellbe. */
    readonly score: number;
    /** Kemény kapu kritériumnál kötelező, egyébként 'NA'. */
    readonly gate: GateVerdict;
    /** Mire alapozzuk. Bizonyíték nélküli pontszám nem fogadható el. */
    readonly evidence: readonly Fact[];
    readonly note?: string;
}

export interface Alternative {
    readonly id: string;
    readonly label: string;
    readonly scores: readonly CriterionScore[];
    /** Amit a rendszer végre fog hajtani, ha ezt választjuk. */
    readonly commands: readonly PlannedCommand[];
}

export interface PlannedCommand {
    readonly type: string;
    readonly idempotencyKey: string;
    readonly payloadSummary: string;
    readonly reversible: boolean;
}

export interface DecisionRequest {
    readonly decisionId: string;
    readonly correlationId: string;
    readonly tenantId: string;
    readonly serviceLocationId: string;
    /** UTC ISO — a döntés pillanata. */
    readonly decidedAt: string;
    readonly subject: string;
    readonly snapshot: readonly Fact[];
    readonly alternatives: readonly Alternative[];
}

// ─────────────────────────────────────────────────────────────────────────
// Kimenet
// ─────────────────────────────────────────────────────────────────────────

/** Kontrollált válasz, ha nincs biztonságos járható út. */
export type ControlledResponse =
    | 'STOP_AND_PROTECT'
    | 'REQUEST_EVIDENCE'
    | 'ACTIVATE_FALLBACK'
    | 'STOP_NEW_COMMITMENTS'
    | 'ESCALATE_AUTHORITY';

export type AlternativeVerdict = 'FEASIBLE' | 'BLOCKED' | 'CONDITIONAL';

export interface ScoredAlternative {
    readonly id: string;
    readonly label: string;
    /** Súlyozott összpontszám, 0–100, egy tizedesre pontosan. */
    readonly total: number;
    readonly failCount: number;
    readonly unknownCount: number;
    readonly verdict: AlternativeVerdict;
    /** A végső minősítés: kapu-felülírás vagy sáv. */
    readonly outcome: BandOutcome | ControlledResponse;
    /** Miért esett ki, ha kiesett. */
    readonly rejectionReasons: readonly string[];
    readonly breakdown: readonly ScoredCriterion[];
}

export interface ScoredCriterion {
    readonly criterionId: string;
    readonly label: string;
    readonly weight: number;
    readonly score: number;
    readonly weightedPoints: number;
    readonly hardGate: boolean;
    readonly gate: GateVerdict;
    readonly evidenceKeys: readonly string[];
    readonly weakestTruth: TruthLevel | null;
}

export interface DecisionReceipt {
    readonly decisionId: string;
    readonly correlationId: string;
    readonly tenantId: string;
    readonly serviceLocationId: string;
    readonly policyVersionId: string;
    readonly decidedAt: string;
    readonly subject: string;
    readonly snapshot: readonly Fact[];
    readonly alternatives: readonly ScoredAlternative[];
    readonly selectedAlternativeId: string | null;
    readonly outcome: BandOutcome | ControlledResponse;
    readonly commands: readonly PlannedCommand[];
    /** Ha nincs járható út, itt áll, miért. */
    readonly blockers: readonly string[];
    /** Kitöltése a végrehajtás után történik — a nyugta addig nyitva marad. */
    readonly execution: ExecutionOutcome | null;
    readonly contestHistory: readonly ContestEntry[];
}

export interface ExecutionOutcome {
    readonly acknowledgedAt: string;
    readonly actualResult: string;
    readonly deviations: readonly string[];
    readonly rolledBack: boolean;
}

export interface ContestEntry {
    readonly at: string;
    readonly by: string;
    readonly kind: 'CONTEST_DECISION' | 'EMERGENCY_OVERRIDE';
    readonly reason: string;
    /** Új bizonyíték nélküli vélemény nem írja felül a rendszer tervét. */
    readonly newEvidence: readonly Fact[];
}

// ─────────────────────────────────────────────────────────────────────────
// Pontozás
// ─────────────────────────────────────────────────────────────────────────

const TRUTH_ORDER = [
    'REPORTED',
    'OBSERVED',
    'VALIDATED_LOCAL',
    'HUMAN_CONFIRMED',
    'SERVER_COMMITTED',
] as const;

function weakestTruth(evidence: readonly Fact[]): TruthLevel | null {
    if (evidence.length === 0) return null;
    let weakest = evidence[0]!.truth;
    for (const f of evidence) {
        if (TRUTH_ORDER.indexOf(f.truth) < TRUTH_ORDER.indexOf(weakest)) weakest = f.truth;
    }
    return weakest;
}

/**
 * Egy alternatíva kiértékelése.
 *
 * A súlyozott pont = súly × pontszám / 5. Az összeadást egész számláló
 * felett végezzük (Σ súly×pontszám), és csak a végén osztunk 5-tel — így a
 * lebegőpontos maradék nem csúsztatja el az összeget (52.2 az 52.2 marad).
 */
export function scoreAlternative(
    policy: PolicyVersion,
    alt: Alternative,
): ScoredAlternative {
    const seen = new Set<string>();
    const breakdown: ScoredCriterion[] = [];
    let numerator = 0;
    let failCount = 0;
    let unknownCount = 0;
    const rejectionReasons: string[] = [];

    for (const s of alt.scores) {
        if (seen.has(s.criterionId)) {
            throw new Error(`${alt.id}: ${s.criterionId} kétszer pontozva`);
        }
        seen.add(s.criterionId);

        const def = criterionById(policy, s.criterionId);

        if (!Number.isInteger(s.score) || s.score < 0 || s.score > 5) {
            throw new Error(`${alt.id}/${s.criterionId}: a pontszám 0–5 egész kell legyen`);
        }
        // 5. szabály szellemében: a kapuítélet nem hagyható üresen ott,
        // ahol a politika kemény kaput ír elő.
        if (def.hardGate && s.gate === 'NA') {
            throw new Error(`${alt.id}/${s.criterionId}: kemény kapu nem lehet NA`);
        }
        if (!def.hardGate && s.gate !== 'NA') {
            throw new Error(`${alt.id}/${s.criterionId}: nem kemény kapu, ítélete csak NA lehet`);
        }
        // 6. szabály: bizonyíték nélkül nem adunk pozitív pontot.
        if (s.score > 0 && s.evidence.length === 0) {
            throw new Error(`${alt.id}/${s.criterionId}: pozitív pontszám bizonyíték nélkül`);
        }

        if (s.gate === 'FAIL') {
            failCount++;
            rejectionReasons.push(`${def.id} (${def.label}): kemény kapu BUKOTT`);
        } else if (s.gate === 'UNKNOWN') {
            unknownCount++;
            rejectionReasons.push(`${def.id} (${def.label}): hiányzó vagy elavult bizonyíték`);
        }

        numerator += def.weight * s.score;
        breakdown.push({
            criterionId: def.id,
            label: def.label,
            weight: def.weight,
            score: s.score,
            weightedPoints: (def.weight * s.score) / 5,
            hardGate: def.hardGate,
            gate: s.gate,
            evidenceKeys: s.evidence.map((f) => f.key),
            weakestTruth: weakestTruth(s.evidence),
        });
    }

    // Hiányzó kritérium nem 0 pont, hanem hibás bemenet (6. szabály).
    if (seen.size !== policy.criteria.length) {
        const missing = policy.criteria.filter((c) => !seen.has(c.id)).map((c) => c.id);
        throw new Error(`${alt.id}: hiányzó kritériumok: ${missing.join(', ')}`);
    }

    const total = numerator / 5;

    // A kapu felülírja a sávot. Ez a sorrend nem cserélhető fel.
    let verdict: AlternativeVerdict;
    let outcome: BandOutcome | ControlledResponse;
    if (failCount > 0) {
        verdict = 'BLOCKED';
        outcome = 'STOP_AND_PROTECT';
    } else if (unknownCount > 0) {
        verdict = 'CONDITIONAL';
        outcome = 'REQUEST_EVIDENCE';
    } else {
        verdict = 'FEASIBLE';
        outcome = bandFor(policy, total);
    }

    return {
        id: alt.id,
        label: alt.label,
        total,
        failCount,
        unknownCount,
        verdict,
        outcome,
        rejectionReasons,
        breakdown,
    };
}

// ─────────────────────────────────────────────────────────────────────────
// A mag
// ─────────────────────────────────────────────────────────────────────────

export interface KernelOptions {
    /**
     * Ha a szerviz kapacitása bizonyítottan elfogyott, új ígéret nem
     * születhet — a túlvállalás nem rejthető el túlfoglalással.
     */
    readonly capacityExhausted?: boolean;
}

export class FourDDecisionKernel {
    // Nem konstruktor-paramétermező: a Node `--experimental-strip-types`
    // csak típustörlést végez, kódot nem generál.
    private readonly policy: PolicyVersion;

    constructor(policy: PolicyVersion) {
        assertPolicyValid(policy);
        this.policy = policy;
    }

    decide(req: DecisionRequest, opts: KernelOptions = {}): DecisionReceipt {
        if (req.alternatives.length === 0) {
            throw new Error('a döntéskérés legalább egy alternatívát kell tartalmazzon');
        }

        const scored = req.alternatives.map((a) => scoreAlternative(this.policy, a));

        // Csak a járható alternatívák versenyeznek. A blokkolt és a
        // feltételes soha nem hajtható végre automatikusan.
        const feasible = scored.filter((s) => s.verdict === 'FEASIBLE');

        let selectedAlternativeId: string | null = null;
        let outcome: BandOutcome | ControlledResponse;
        let commands: readonly PlannedCommand[] = [];
        const blockers: string[] = [];

        if (opts.capacityExhausted) {
            // A kapacitáskorlát megelőzi a pontszámot: nem ígérünk, amit
            // bizonyítottan nem tudunk teljesíteni.
            outcome = 'STOP_NEW_COMMITMENTS';
            blockers.push('A bizonyított kapacitás elfogyott — új kötelezettségvállalás felfüggesztve.');
        } else if (feasible.length > 0) {
            const best = feasible.reduce((a, b) => (b.total > a.total ? b : a));
            selectedAlternativeId = best.id;
            outcome = best.outcome;
            commands = req.alternatives.find((a) => a.id === best.id)!.commands;
        } else if (scored.some((s) => s.verdict === 'CONDITIONAL')) {
            // Van út, de hiányzik a bizonyíték — ez nem tiltás, hanem kérés.
            outcome = 'REQUEST_EVIDENCE';
            for (const s of scored.filter((x) => x.verdict === 'CONDITIONAL')) {
                blockers.push(...s.rejectionReasons);
            }
        } else {
            outcome = 'STOP_AND_PROTECT';
            for (const s of scored) blockers.push(...s.rejectionReasons);
        }

        return {
            decisionId: req.decisionId,
            correlationId: req.correlationId,
            tenantId: req.tenantId,
            serviceLocationId: req.serviceLocationId,
            policyVersionId: this.policy.id,
            decidedAt: req.decidedAt,
            subject: req.subject,
            snapshot: req.snapshot,
            alternatives: scored,
            selectedAlternativeId,
            outcome,
            commands,
            blockers,
            execution: null,
            contestHistory: [],
        };
    }

    /**
     * CONTEST_DECISION — a recepció nem hagyja jóvá a normál döntést, hanem
     * új tényt hoz. Vélemény önmagában nem írja felül a rendszer tervét:
     * bizonyíték nélkül a nyugta változatlan marad, csak a vitát rögzítjük.
     */
    contest(
        receipt: DecisionReceipt,
        entry: ContestEntry,
        recomputeWith?: DecisionRequest,
    ): DecisionReceipt {
        const history = [...receipt.contestHistory, entry];

        if (entry.newEvidence.length === 0 || !recomputeWith) {
            return { ...receipt, contestHistory: history };
        }

        const recomputed = this.decide(recomputeWith);
        return { ...recomputed, contestHistory: history };
    }
}
