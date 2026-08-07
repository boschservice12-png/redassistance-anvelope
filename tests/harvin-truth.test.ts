import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    CLAIM_REQUIREMENTS,
    TRUTH_LEVELS,
    canClaim,
    isFresh,
    meetsTruth,
    truthRank,
    type ClaimKind,
    type Fact,
} from '../harvin/v1/domain/truth.ts';

/**
 * Elfogadási kritérium (master prompt · REALITY PROTOCOL):
 *   „captured locally != uploaded · queued != sent · sent != delivered ·
 *    worker reported done != quality confirmed · local saved != cloud
 *    synchronized · UI state != authoritative record."
 *
 * És: „Harvin never claims completed/confirmed/archived/synchronized early."
 */

const NOW = new Date('2026-10-15T05:15:00.000Z');

function fact(truth: Fact['truth'], observedAt = NOW.toISOString()): Fact {
    return { key: 'k', value: 1, truth, source: 'test', observedAt };
}

describe('Igazságszintek rendezése', () => {
    test('a szintek szigorúan növekvő erősségűek', () => {
        for (let i = 1; i < TRUTH_LEVELS.length; i++) {
            assert.ok(truthRank(TRUTH_LEVELS[i]!) > truthRank(TRUTH_LEVELS[i - 1]!));
        }
    });

    test('az erősebb szint kielégíti a gyengébb követelményt, fordítva nem', () => {
        assert.equal(meetsTruth('SERVER_COMMITTED', 'OBSERVED'), true);
        assert.equal(meetsTruth('OBSERVED', 'SERVER_COMMITTED'), false);
        assert.equal(meetsTruth('OBSERVED', 'OBSERVED'), true);
    });

    test('ismeretlen szint nem kap rangot', () => {
        assert.throws(() => truthRank('MAGABIZTOS' as never), /ismeretlen igazságszint/);
    });
});

describe('Frissesség — az elavult bizonyíték nem bizonyíték', () => {
    test('az ablakon belüli megfigyelés friss', () => {
        assert.equal(isFresh(fact('OBSERVED', '2026-10-15T05:14:30.000Z'), NOW, 60), true);
    });

    test('az ablakon kívüli megfigyelés elavult', () => {
        assert.equal(isFresh(fact('OBSERVED', '2026-10-15T05:10:00.000Z'), NOW, 60), false);
    });

    test('a jövőbeli időbélyeget nem fogadjuk el', () => {
        assert.equal(isFresh(fact('OBSERVED', '2026-10-15T06:00:00.000Z'), NOW, 60), false);
    });

    test('az értelmezhetetlen időbélyeg nem friss', () => {
        assert.equal(isFresh(fact('OBSERVED', 'tegnap'), NOW, 60), false);
    });
});

describe('Harvin nyelvi őre — a hamis siker kizárása', () => {
    test('a helyben rögzített fotó nem mondható archiváltnak', () => {
        const c = canClaim('ARCHIVED', 'OBSERVED');
        assert.equal(c.allowed, false);
        assert.equal(c.required, 'SERVER_COMMITTED');
        assert.match(c.fallback!, /local/i);
    });

    test('a szerver visszaigazolása után az archiválás kimondható', () => {
        assert.equal(canClaim('ARCHIVED', 'SERVER_COMMITTED').allowed, true);
    });

    test('a helyi mentés nem szinkronizáltság', () => {
        assert.equal(canClaim('SYNCHRONIZED', 'VALIDATED_LOCAL').allowed, false);
        assert.equal(canClaim('SYNCHRONIZED', 'SERVER_COMMITTED').allowed, true);
    });

    test('a dolgozó készjelentése nem igazolt minőség', () => {
        assert.equal(canClaim('REPORTED_DONE', 'REPORTED').allowed, true);
        assert.equal(canClaim('QUALITY_CONFIRMED', 'REPORTED').allowed, false);
        assert.equal(canClaim('QUALITY_CONFIRMED', 'HUMAN_CONFIRMED').allowed, true);
    });

    test('az aláírás megléte még nem átadás', () => {
        const c = canClaim('DELIVERED', 'OBSERVED');
        assert.equal(c.allowed, false);
        assert.match(c.fallback!, /Semnătura/);
    });

    test('a sorban álló üzenet nem elküldött, az elküldött nem visszaigazolt', () => {
        assert.equal(canClaim('SENT', 'OBSERVED').allowed, false);
        assert.equal(canClaim('SENT', 'VALIDATED_LOCAL').allowed, true);
        // …de ugyanez a szint már nem elég a szerveroldali visszaigazoláshoz.
        assert.equal(canClaim('SYNCHRONIZED', 'VALIDATED_LOCAL').allowed, false);
    });

    test('minden állítástípushoz tartozik igaz, gyengébb megfogalmazás', () => {
        for (const kind of Object.keys(CLAIM_REQUIREMENTS) as ClaimKind[]) {
            const c = canClaim(kind, 'REPORTED');
            if (!c.allowed) {
                assert.ok(c.fallback && c.fallback.length > 0, `${kind}: nincs tartalék mondat`);
            }
        }
    });

    test('a legerősebb bizonyíték minden állítást felold', () => {
        for (const kind of Object.keys(CLAIM_REQUIREMENTS) as ClaimKind[]) {
            assert.equal(canClaim(kind, 'SERVER_COMMITTED').allowed, true, kind);
        }
    });
});
