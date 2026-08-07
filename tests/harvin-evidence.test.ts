import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    parseQr,
    validateStoragePair,
    type PairContext,
    type QrScan,
} from '../harvin/v1/evidence/qr.ts';
import {
    DEFAULT_PHOTO_CONSTRAINTS,
    createPhotoEvidence,
    missingPhotoPurposes,
    type PhotoContext,
    type PhotoInput,
} from '../harvin/v1/evidence/photo.ts';

/**
 * Elfogadási kritérium (master prompt · EVIDENCE):
 *   „QR decoder values are actually compared · never use a click/boolean as
 *    scan evidence · reject mismatch, replay, stale scan, wrong tenant and
 *    occupied slot · validate MIME, dimensions and size · preserve required
 *    original evidence and hash."
 *
 * Ez a készlet az AUD-P0-004 elfogadási tesztje.
 */

const NOW = new Date('2026-10-15T05:15:00.000Z');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ─────────────────────────────────────────────────────────────────────────
// QR — formátum
// ─────────────────────────────────────────────────────────────────────────

describe('QR-formátum értelmezése', () => {
    test('érvényes szettkód', () => {
        const r = parseQr('RA1:SET:tenant-A:SET-DEMO-017:n1');
        assert.equal(r.ok, true);
        if (r.ok) {
            assert.equal(r.value.kind, 'SET');
            assert.equal(r.value.tenantId, 'tenant-A');
            assert.equal(r.value.ref, 'SET-DEMO-017');
        }
    });

    test('érvényes helykód', () => {
        const r = parseQr('RA1:LOC:tenant-A:R1-J-03:n2');
        assert.equal(r.ok === true && r.value.kind, 'LOC');
    });

    test('a záró újsor nem zavar', () => {
        assert.equal(parseQr('RA1:SET:tenant-A:S1:n1\n').ok, true);
    });

    // Amit a felület korábban „szkennelésnek" fogadott el:
    test('a boolean és a puszta azonosító NEM kód', () => {
        for (const raw of [true, 1, 'SET-DEMO-017', '', null, undefined, {}]) {
            assert.equal(parseQr(raw as unknown).ok, false, String(raw));
        }
    });

    test('idegen előtag elutasítva', () => {
        const r = parseQr('XX1:SET:tenant-A:S1:n1');
        assert.equal(r.ok === false && r.code, 'BAD_PREFIX');
    });

    test('hibás mezőszám elutasítva', () => {
        assert.equal(parseQr('RA1:SET:tenant-A:S1').ok, false);
        assert.equal(parseQr('RA1:SET:tenant-A:S1:n1:extra').ok, false);
    });

    test('ismeretlen kódtípus elutasítva', () => {
        const r = parseQr('RA1:CAR:tenant-A:S1:n1');
        assert.equal(r.ok === false && r.code, 'BAD_KIND');
    });

    test('injekciós tartalom a mezőkben elutasítva', () => {
        for (const bad of [
            "RA1:SET:tenant-A:<img src=x onerror=alert(1)>:n1",
            "RA1:SET:tenant-A:'; drop table gum_sets; --:n1",
            'RA1:SET:tenant-A::n1',
            'RA1:SET:tenant-A:' + 'A'.repeat(100) + ':n1',
        ]) {
            const r = parseQr(bad);
            assert.equal(r.ok, false, bad.slice(0, 30));
        }
    });
});

// ─────────────────────────────────────────────────────────────────────────
// QR — páros szkennelés
// ─────────────────────────────────────────────────────────────────────────

function scan(raw: string, over: Partial<QrScan> = {}): QrScan {
    const p = parseQr(raw);
    if (!p.ok) throw new Error(`teszthiba: ${raw}`);
    return {
        value: p.value,
        decodedAt: NOW.toISOString(),
        deviceId: 'dev-1',
        actorId: 'user-1',
        ...over,
    };
}

function ctx(over: Partial<PairContext> = {}): PairContext {
    return {
        now: NOW,
        sessionTenantId: 'tenant-A',
        expectedSetId: 'SET-DEMO-017',
        allowedSlots: ['R1-J-03', 'R1-J-04'],
        occupiedSlots: ['R1-J-04'],
        usedNonces: new Set<string>(),
        pairWindowSeconds: 60,
        maxScanAgeSeconds: 300,
        ...over,
    };
}

const SET_OK = 'RA1:SET:tenant-A:SET-DEMO-017:n-set-1';
const LOC_OK = 'RA1:LOC:tenant-A:R1-J-03:n-loc-1';

describe('Kettős szkennelés — a dekódolt értéket TÉNYLEG összehasonlítjuk', () => {
    test('egyező pár elfogadva, és a nyers kódok megmaradnak', () => {
        const r = validateStoragePair(scan(SET_OK), scan(LOC_OK), ctx());
        assert.equal(r.ok, true);
        if (r.ok) {
            assert.equal(r.setId, 'SET-DEMO-017');
            assert.equal(r.slot, 'R1-J-03');
            assert.equal(r.setRaw, SET_OK, 'a bizonyíték a nyers kód, nem a feldolgozott érték');
            assert.deepEqual(r.nonces, ['n-set-1', 'n-loc-1']);
        }
    });

    test('MÁS szett kódja elutasítva', () => {
        // Ez az eset korábban lehetetlen volt: a felület a saját azonosítóját
        // írta ki „beolvasottként", tehát sosem térhetett el.
        const r = validateStoragePair(
            scan('RA1:SET:tenant-A:SET-MASIK-99:n-set-2'),
            scan(LOC_OK),
            ctx(),
        );
        assert.equal(r.ok === false && r.code, 'SET_MISMATCH');
    });

    test('másik szerviz kódja elutasítva', () => {
        const r = validateStoragePair(
            scan('RA1:SET:tenant-B:SET-DEMO-017:n-x'),
            scan('RA1:LOC:tenant-B:R1-J-03:n-y'),
            ctx(),
        );
        assert.equal(r.ok === false && r.code, 'CROSS_TENANT');
    });

    test('felcserélt kódokat nem értünk meg jóindulatból', () => {
        const r = validateStoragePair(scan(LOC_OK), scan(SET_OK), ctx());
        assert.equal(r.ok === false && r.code, 'WRONG_KIND');
    });

    test('ismételt leolvasás elutasítva', () => {
        const r = validateStoragePair(
            scan(SET_OK),
            scan(LOC_OK),
            ctx({ usedNonces: new Set(['n-set-1']) }),
        );
        assert.equal(r.ok === false && r.code, 'REPLAY');
    });

    test('elévült leolvasás elutasítva', () => {
        const old = new Date(NOW.getTime() - 10 * 60 * 1000).toISOString();
        const r = validateStoragePair(scan(SET_OK, { decodedAt: old }), scan(LOC_OK), ctx());
        assert.equal(r.ok === false && r.code, 'STALE_SCAN');
    });

    test('jövőbeli időbélyeg elutasítva', () => {
        const future = new Date(NOW.getTime() + 60_000).toISOString();
        const r = validateStoragePair(scan(SET_OK, { decodedAt: future }), scan(LOC_OK), ctx());
        assert.equal(r.ok === false && r.code, 'FUTURE_TIMESTAMP');
    });

    test('a két leolvasás egy műveletet kell jelentsen', () => {
        const later = new Date(NOW.getTime() - 120_000).toISOString();
        const r = validateStoragePair(scan(SET_OK, { decodedAt: later }), scan(LOC_OK), ctx());
        assert.equal(r.ok === false && r.code, 'WINDOW_EXPIRED');
    });

    test('nem engedélyezett hely elutasítva', () => {
        const r = validateStoragePair(
            scan(SET_OK),
            scan('RA1:LOC:tenant-A:R9-Z-99:n-loc-9'),
            ctx(),
        );
        assert.equal(r.ok === false && r.code, 'SLOT_NOT_ALLOWED');
    });

    test('foglalt hely elutasítva — nincs kettős tárolás', () => {
        const r = validateStoragePair(
            scan(SET_OK),
            scan('RA1:LOC:tenant-A:R1-J-04:n-loc-4'),
            ctx(),
        );
        assert.equal(r.ok === false && r.code, 'SLOT_OCCUPIED');
    });
});

// ─────────────────────────────────────────────────────────────────────────
// Fotó
// ─────────────────────────────────────────────────────────────────────────

function photo(over: Partial<PhotoInput> = {}): PhotoInput {
    return {
        mime: 'image/jpeg',
        bytes: 900_000,
        width: 1920,
        height: 1080,
        capturedAt: '2026-10-15T05:14:30.000Z',
        ...over,
    };
}

function pctx(over: Partial<PhotoContext> = {}): PhotoContext {
    return {
        evidenceId: 'ev-1',
        tenantId: 'tenant-A',
        actorId: 'user-1',
        role: 'ROLE_WORKER',
        deviceId: 'dev-1',
        workOrderId: 'WO-1',
        setId: 'SET-DEMO-017',
        purpose: 'intake',
        now: NOW,
        ...over,
    };
}

describe('Fotóbizonyíték — bájtok és lenyomat, nem kapcsoló', () => {
    test('érvényes felvétel elfogadva, OBSERVED szinten', () => {
        const r = createPhotoEvidence(photo(), sha('kep-1'), pctx());
        assert.equal(r.ok, true);
        if (r.ok) {
            assert.equal(r.evidence.truth, 'OBSERVED');
            assert.equal(r.evidence.syncState, 'LOCAL_SAVED', 'rögzítve ≠ archiválva');
            assert.equal(r.evidence.sha256.length, 64);
            assert.equal(r.evidence.actorId, 'user-1');
        }
    });

    test('nem képformátum elutasítva', () => {
        for (const mime of ['application/pdf', 'text/plain', 'image/svg+xml', '']) {
            const r = createPhotoEvidence(photo({ mime }), sha('x'), pctx());
            assert.equal(r.ok === false && r.code, 'MIME_NOT_ALLOWED', mime);
        }
    });

    test('néhány bájtos placeholder nem fotó', () => {
        const r = createPhotoEvidence(photo({ bytes: 120 }), sha('x'), pctx());
        assert.equal(r.ok === false && r.code, 'TOO_SMALL');
    });

    test('túl nagy fájl elutasítva', () => {
        const r = createPhotoEvidence(photo({ bytes: 40 * 1024 * 1024 }), sha('x'), pctx());
        assert.equal(r.ok === false && r.code, 'TOO_LARGE');
    });

    test('bélyegkép elutasítva', () => {
        const r = createPhotoEvidence(photo({ width: 320, height: 240 }), sha('x'), pctx());
        assert.equal(r.ok === false && r.code, 'RESOLUTION_TOO_LOW');
    });

    test('álló tájolás elfogadva ugyanazzal a küszöbbel', () => {
        const r = createPhotoEvidence(photo({ width: 1080, height: 1920 }), sha('x'), pctx());
        assert.equal(r.ok, true, 'a telefon álló képe is érvényes bizonyíték');
    });

    test('érvénytelen méret elutasítva', () => {
        for (const d of [{ width: 0, height: 100 }, { width: -5, height: 100 }, { width: 1.5, height: 100 }]) {
            const r = createPhotoEvidence(photo(d), sha('x'), pctx());
            assert.equal(r.ok === false && r.code, 'DIMENSIONS_INVALID');
        }
    });

    test('jövőbeli rögzítés elutasítva', () => {
        const r = createPhotoEvidence(
            photo({ capturedAt: '2026-10-15T06:00:00.000Z' }),
            sha('x'),
            pctx(),
        );
        assert.equal(r.ok === false && r.code, 'FUTURE_TIMESTAMP');
    });

    test('hibás alakú lenyomat elutasítva', () => {
        for (const h of ['', 'abc', 'Z'.repeat(64), sha('x').toUpperCase()]) {
            const r = createPhotoEvidence(photo(), h, pctx());
            assert.equal(r.ok === false && r.code, 'HASH_INVALID', h.slice(0, 8));
        }
    });

    test('ugyanaz a kép kétszer nem két bizonyíték', () => {
        const h = sha('kep-1');
        const r = createPhotoEvidence(photo(), h, pctx(), DEFAULT_PHOTO_CONSTRAINTS, new Set([h]));
        assert.equal(r.ok === false && r.code, 'DUPLICATE');
    });
});

describe('A kötelező felvételek a bizonyítékokból derülnek ki', () => {
    test('hiányzó nézet nevesítve', () => {
        const first = createPhotoEvidence(photo(), sha('a'), pctx({ purpose: 'ansamblu' }));
        assert.equal(first.ok, true);
        if (!first.ok) return;

        const missing = missingPhotoPurposes(['ansamblu', 'uzura'], [first.evidence]);
        assert.deepEqual(missing, ['uzura'], 'a „2/2" nem jöhet a felület számlálójából');
    });

    test('teljes készlet esetén nincs hiány', () => {
        const a = createPhotoEvidence(photo(), sha('a'), pctx({ purpose: 'ansamblu' }));
        const b = createPhotoEvidence(photo(), sha('b'), pctx({ purpose: 'uzura' }));
        assert.ok(a.ok && b.ok);
        if (!a.ok || !b.ok) return;
        assert.deepEqual(missingPhotoPurposes(['ansamblu', 'uzura'], [a.evidence, b.evidence]), []);
    });
});
