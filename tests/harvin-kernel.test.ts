import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    POLICY_V1,
    assertPolicyValid,
    bandFor,
    type PolicyVersion,
} from '../harvin/v1/policy/matrix-100.ts';
import {
    FourDDecisionKernel,
    scoreAlternative,
    type Alternative,
    type ContestEntry,
} from '../harvin/v1/kernel/kernel.ts';
import { SIM_GUMI_001, ALT_B } from '../harvin/v1/fixtures/sim-gumi-001.ts';
import type { Fact } from '../harvin/v1/domain/truth.ts';

/**
 * Elfogadási kapu (master prompt · 4D DECISION):
 *   „total weight exactly 100 · hard FAIL overrides high score ·
 *    hard UNKNOWN prevents auto-execution · infeasible option is never
 *    selected · SIM-GUMI-001 equals A 52.2 BLOCKED, B 95 AUTO_EXECUTE
 *    selected, C 84 MONITORED."
 */

describe('4D politika — a mátrix integritása', () => {
    test('a súlyok összege pontosan 100', () => {
        const total = POLICY_V1.criteria.reduce((s, c) => s + c.weight, 0);
        assert.equal(total, 100);
    });

    test('minden dimenzió súlya pontosan 25', () => {
        for (const d of ['TIME', 'SPACE', 'POSSIBILITY', 'RESULT'] as const) {
            const sum = POLICY_V1.criteria
                .filter((c) => c.dimension === d)
                .reduce((s, c) => s + c.weight, 0);
            assert.equal(sum, 25, `${d} dimenzió`);
        }
    });

    test('a mátrix 25 kritériumot tartalmaz, egyedi azonosítókkal', () => {
        assert.equal(POLICY_V1.criteria.length, 25);
        assert.equal(new Set(POLICY_V1.criteria.map((c) => c.id)).size, 25);
    });

    test('hibás súlyösszegű politikával a motor el sem indul', () => {
        const broken: PolicyVersion = {
            ...POLICY_V1,
            criteria: POLICY_V1.criteria.slice(0, 24),
        };
        assert.throws(() => assertPolicyValid(broken), /súlyok összege/);
        assert.throws(() => new FourDDecisionKernel(broken), /súlyok összege/);
    });

    test('a sávhatárok a specifikáció szerint osztanak', () => {
        assert.equal(bandFor(POLICY_V1, 95), 'AUTO_EXECUTE');
        assert.equal(bandFor(POLICY_V1, 85), 'AUTO_EXECUTE');
        assert.equal(bandFor(POLICY_V1, 84.9), 'EXECUTE_WITH_MONITORING');
        assert.equal(bandFor(POLICY_V1, 70), 'EXECUTE_WITH_MONITORING');
        assert.equal(bandFor(POLICY_V1, 69.9), 'REPLAN');
        assert.equal(bandFor(POLICY_V1, 50), 'REPLAN');
        assert.equal(bandFor(POLICY_V1, 49.9), 'STOP_AND_PROTECT');
        assert.equal(bandFor(POLICY_V1, 0), 'STOP_AND_PROTECT');
    });
});

describe('SIM-GUMI-001 — kötelező döntési tesztesete', () => {
    const kernel = new FourDDecisionKernel(POLICY_V1);
    const receipt = kernel.decide(SIM_GUMI_001);
    const byId = (id: string) => receipt.alternatives.find((a) => a.id === id)!;

    test('A: 52,2 pont · 4 FAIL · 2 UNKNOWN · BLOCKED / STOP_AND_PROTECT', () => {
        const a = byId('A');
        assert.equal(a.total, 52.2);
        assert.equal(a.failCount, 4);
        assert.equal(a.unknownCount, 2);
        assert.equal(a.verdict, 'BLOCKED');
        assert.equal(a.outcome, 'STOP_AND_PROTECT');
    });

    test('B: 95,0 pont · 0 FAIL · 0 UNKNOWN · FEASIBLE / AUTO_EXECUTE', () => {
        const b = byId('B');
        assert.equal(b.total, 95);
        assert.equal(b.failCount, 0);
        assert.equal(b.unknownCount, 0);
        assert.equal(b.verdict, 'FEASIBLE');
        assert.equal(b.outcome, 'AUTO_EXECUTE');
    });

    test('C: 84,0 pont · 0 FAIL · 0 UNKNOWN · FEASIBLE / EXECUTE_WITH_MONITORING', () => {
        const c = byId('C');
        assert.equal(c.total, 84);
        assert.equal(c.failCount, 0);
        assert.equal(c.unknownCount, 0);
        assert.equal(c.verdict, 'FEASIBLE');
        assert.equal(c.outcome, 'EXECUTE_WITH_MONITORING');
    });

    test('a motor B-t választja, és a nyugta hordozza a parancsokat', () => {
        assert.equal(receipt.selectedAlternativeId, 'B');
        assert.equal(receipt.outcome, 'AUTO_EXECUTE');
        assert.deepEqual(
            receipt.commands.map((c) => c.type),
            ['RESCHEDULE_APPOINTMENT', 'CREATE_PICK_REQUEST', 'NOTIFY_CUSTOMER', 'ASSIGN_WORKER'],
        );
    });

    test('a nyugta minden kötelező mezőt tartalmaz', () => {
        assert.equal(receipt.decisionId, 'SIM-GUMI-001');
        assert.equal(receipt.correlationId, 'corr-SIM-GUMI-001');
        assert.equal(receipt.policyVersionId, 'gumi-4d-matrix@1.0.0');
        assert.equal(receipt.tenantId, 'tenant-demo');
        assert.ok(receipt.snapshot.length > 0, 'a bemeneti pillanatkép nem lehet üres');
        assert.equal(receipt.alternatives.length, 3);
        // A tényleges eredmény még nem ismert: a nyugta nyitva marad.
        assert.equal(receipt.execution, null);
    });

    test('a pillanatkép minden ténye igazságszintet hordoz', () => {
        for (const f of receipt.snapshot) {
            assert.ok(f.truth, `${f.key} igazságszint nélkül`);
            assert.ok(f.source, `${f.key} forrás nélkül`);
        }
    });

    test('A elutasítási indokai megnevezik a bukott kapukat', () => {
        const a = byId('A');
        const ids = a.rejectionReasons.map((r) => r.split(' ')[0]);
        assert.deepEqual(ids.slice().sort(), ['P2', 'P3', 'P5', 'S1', 'S2', 'T3']);
    });

    test('a súlyozott részpontok összege megegyezik az összpontszámmal', () => {
        for (const alt of receipt.alternatives) {
            const sum = alt.breakdown.reduce((s, b) => s + b.weightedPoints, 0);
            assert.ok(
                Math.abs(sum - alt.total) < 1e-9,
                `${alt.id}: részösszeg ${sum} ≠ összpontszám ${alt.total}`,
            );
        }
    });
});

describe('Kemény kapu szemantika', () => {
    const kernel = new FourDDecisionKernel(POLICY_V1);

    /** Minden kritérium maximumon — a felső határ ellenőrzésére. */
    function perfectScores(): Alternative['scores'] {
        const ev: Fact[] = [
            {
                key: 'evidence.synthetic',
                value: true,
                truth: 'SERVER_COMMITTED',
                source: 'test',
                observedAt: '2026-10-15T05:15:00.000Z',
            },
        ];
        return POLICY_V1.criteria.map((c) => ({
            criterionId: c.id,
            score: 5,
            gate: c.hardGate ? ('PASS' as const) : ('NA' as const),
            evidence: ev,
        }));
    }

    function withGate(id: string, gate: 'FAIL' | 'UNKNOWN'): Alternative {
        return {
            id: 'X',
            label: 'teszt',
            scores: perfectScores().map((s) =>
                s.criterionId === id ? { ...s, gate, score: 0, evidence: [] } : s,
            ),
            commands: [],
        };
    }

    test('a hibátlan alternatíva 100 pont és AUTO_EXECUTE', () => {
        const scored = scoreAlternative(POLICY_V1, {
            id: 'X',
            label: 'teszt',
            scores: perfectScores(),
            commands: [],
        });
        assert.equal(scored.total, 100);
        assert.equal(scored.outcome, 'AUTO_EXECUTE');
    });

    test('egyetlen kemény FAIL felülírja a magas pontszámot', () => {
        // R1 kiesésével a pontszám még mindig 94 — a sáv AUTO_EXECUTE lenne.
        const scored = scoreAlternative(POLICY_V1, withGate('R1', 'FAIL'));
        assert.equal(scored.total, 94);
        assert.equal(bandFor(POLICY_V1, scored.total), 'AUTO_EXECUTE');
        // A kapu mégis felülírja:
        assert.equal(scored.verdict, 'BLOCKED');
        assert.equal(scored.outcome, 'STOP_AND_PROTECT');
    });

    test('kemény UNKNOWN megakadályozza az automatikus végrehajtást', () => {
        const scored = scoreAlternative(POLICY_V1, withGate('P2', 'UNKNOWN'));
        assert.equal(scored.verdict, 'CONDITIONAL');
        assert.equal(scored.outcome, 'REQUEST_EVIDENCE');
        assert.notEqual(scored.outcome, 'AUTO_EXECUTE');
    });

    test('járhatatlan alternatívát a motor soha nem választ', () => {
        const receipt = kernel.decide({
            ...SIM_GUMI_001,
            alternatives: [withGate('R1', 'FAIL')],
        });
        assert.equal(receipt.selectedAlternativeId, null);
        assert.equal(receipt.outcome, 'STOP_AND_PROTECT');
        assert.equal(receipt.commands.length, 0);
    });

    test('ha csak feltételes alternatíva van, bizonyítékot kérünk — nem hajtunk végre', () => {
        const receipt = kernel.decide({
            ...SIM_GUMI_001,
            alternatives: [withGate('P2', 'UNKNOWN')],
        });
        assert.equal(receipt.selectedAlternativeId, null);
        assert.equal(receipt.outcome, 'REQUEST_EVIDENCE');
        assert.equal(receipt.commands.length, 0);
    });
});

describe('A pontozás bemeneti fegyelme', () => {
    test('hiányzó kritérium nem nulla pont, hanem hibás bemenet', () => {
        assert.throws(
            () =>
                scoreAlternative(POLICY_V1, {
                    id: 'X',
                    label: 'hiányos',
                    // 0 pont, hogy a bizonyítékellenőrzés ne fogja meg előbb.
                    scores: [{ criterionId: 'T1', score: 0, gate: 'NA', evidence: [] }],
                    commands: [],
                }),
            /hiányzó kritériumok/,
        );
    });

    test('pozitív pontszám bizonyíték nélkül elutasítva', () => {
        const scores = POLICY_V1.criteria.map((c) => ({
            criterionId: c.id,
            score: 5,
            gate: c.hardGate ? ('PASS' as const) : ('NA' as const),
            evidence: [],
        }));
        assert.throws(
            () => scoreAlternative(POLICY_V1, { id: 'X', label: 'x', scores, commands: [] }),
            /bizonyíték nélkül/,
        );
    });

    test('kemény kapu ítélete nem lehet NA', () => {
        const scores = POLICY_V1.criteria.map((c) => ({
            criterionId: c.id,
            score: 0,
            gate: 'NA' as const,
            evidence: [],
        }));
        assert.throws(
            () => scoreAlternative(POLICY_V1, { id: 'X', label: 'x', scores, commands: [] }),
            /kemény kapu nem lehet NA/,
        );
    });

    test('a 0–5 tartományon kívüli pontszám elutasítva', () => {
        const scores = POLICY_V1.criteria.map((c) => ({
            criterionId: c.id,
            score: c.id === 'T1' ? 9 : 0,
            gate: c.hardGate ? ('PASS' as const) : ('NA' as const),
            evidence: [],
        }));
        assert.throws(
            () => scoreAlternative(POLICY_V1, { id: 'X', label: 'x', scores, commands: [] }),
            /0–5 egész/,
        );
    });
});

describe('Kapacitás, vita és politikaverzió', () => {
    const kernel = new FourDDecisionKernel(POLICY_V1);

    test('kimerült kapacitásnál nem születik új kötelezettségvállalás', () => {
        const receipt = kernel.decide(SIM_GUMI_001, { capacityExhausted: true });
        assert.equal(receipt.outcome, 'STOP_NEW_COMMITMENTS');
        assert.equal(receipt.selectedAlternativeId, null);
        assert.match(receipt.blockers.join(' '), /kapacitás/);
    });

    test('új bizonyíték nélküli vita nem írja felül a rendszer tervét', () => {
        const original = kernel.decide(SIM_GUMI_001);
        const entry: ContestEntry = {
            at: '2026-10-15T05:30:00.000Z',
            by: 'receptie-01',
            kind: 'CONTEST_DECISION',
            reason: 'Szerintem 10:00-kor is menne.',
            newEvidence: [],
        };
        const contested = kernel.contest(original, entry);

        assert.equal(contested.selectedAlternativeId, 'B', 'a terv változatlan marad');
        assert.equal(contested.outcome, 'AUTO_EXECUTE');
        assert.equal(contested.contestHistory.length, 1, 'a vitát viszont rögzítjük');
    });

    test('új bizonyítékkal a motor újraszámol', () => {
        const original = kernel.decide(SIM_GUMI_001);
        const newFact: Fact = {
            key: 'bay.availableAt1000',
            value: true,
            truth: 'SERVER_COMMITTED',
            source: 'planner.bay_calendar',
            observedAt: '2026-10-15T05:30:00.000Z',
        };
        // Az új tény mellett az A alternatíva már járható lesz.
        const recomputed = kernel.contest(
            original,
            {
                at: '2026-10-15T05:30:00.000Z',
                by: 'receptie-01',
                kind: 'CONTEST_DECISION',
                reason: 'Felszabadult a 3-as állás, a PICK megtörtént.',
                newEvidence: [newFact],
            },
            { ...SIM_GUMI_001, alternatives: [ALT_B] },
        );

        assert.equal(recomputed.contestHistory.length, 1);
        assert.equal(recomputed.selectedAlternativeId, 'B');
    });

    test('a történelmi nyugta a saját politikaverzióját őrzi', () => {
        const before = kernel.decide(SIM_GUMI_001);

        // Új politikaverzió: T1 súlya átcsoportosítva. A régi nyugta nem
        // számolódhat újra visszamenőleg.
        const v2: PolicyVersion = {
            ...POLICY_V1,
            id: 'gumi-4d-matrix@2.0.0',
            criteria: POLICY_V1.criteria.map((c) =>
                c.id === 'T1' ? { ...c, weight: 4 } : c.id === 'T4' ? { ...c, weight: 6 } : c,
            ),
        };
        const kernel2 = new FourDDecisionKernel(v2);
        const after = kernel2.decide(SIM_GUMI_001);

        assert.equal(before.policyVersionId, 'gumi-4d-matrix@1.0.0');
        assert.equal(after.policyVersionId, 'gumi-4d-matrix@2.0.0');
        assert.equal(before.alternatives.find((a) => a.id === 'A')!.total, 52.2);
        assert.notEqual(after.alternatives.find((a) => a.id === 'A')!.total, 52.2);
    });
});
