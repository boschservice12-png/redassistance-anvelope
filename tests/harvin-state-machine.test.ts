import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    TIRE_SET_STATES,
    TRANSITIONS,
    allowedCommands,
    evaluateTransition,
    type TransitionAttempt,
} from '../harvin/v1/domain/tireset-state-machine.ts';
import type { TruthLevel } from '../harvin/v1/domain/truth.ts';

/**
 * Elfogadási kritérium (master prompt · STATE AND DATA INTEGRITY):
 *   „unknown/illegal transition rejected · storage requires real matching
 *    SetQR/LocQR · delivery requires exact signature/evidence/role policy ·
 *    worker cannot modify official record."
 *
 * Fejlesztési kontroll 5. szabály: ami nincs az átmenettáblában, az tiltott.
 */

function attempt(over: Partial<TransitionAttempt> = {}): TransitionAttempt {
    return {
        from: 'STORAGE_PENDING',
        command: 'STORE_SET',
        role: 'ROLE_STOREKEEPER',
        evidence: {
            'setQr.decoded': 'OBSERVED',
            'locQr.decoded': 'OBSERVED',
            'storage.slotFree': 'VALIDATED_LOCAL',
        },
        ...over,
    };
}

describe('Állapotgép — a tábla integritása', () => {
    test('minden átmenet ismert állapotok között vezet', () => {
        for (const t of TRANSITIONS) {
            assert.ok(TIRE_SET_STATES.includes(t.from), `${t.command}: ismeretlen from`);
            assert.ok(TIRE_SET_STATES.includes(t.to), `${t.command}: ismeretlen to`);
        }
    });

    test('nincs két azonos (from, command) pár', () => {
        const keys = TRANSITIONS.map((t) => `${t.from}::${t.command}`);
        assert.equal(new Set(keys).size, keys.length, 'kétértelmű átmenet a táblában');
    });

    test('a visszafordíthatatlan átmenetek emberi megerősítést kérnek', () => {
        for (const t of TRANSITIONS.filter((x) => !x.reversible)) {
            assert.ok(
                t.requiredEvidence.length > 0,
                `${t.command}: visszafordíthatatlan, mégsem kér bizonyítékot`,
            );
        }
    });

    test('minden átmenetnek van nevesített auditművelete', () => {
        for (const t of TRANSITIONS) {
            assert.ok(t.auditAction && t.auditAction.length > 0, `${t.command}: nincs auditművelet`);
        }
    });
});

describe('Ismeretlen és illegális átmenet', () => {
    test('ismeretlen kiinduló állapot elutasítva', () => {
        const r = evaluateTransition(attempt({ from: 'BANANA' }));
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'UNKNOWN_STATE');
    });

    test('ismeretlen szerepkör elutasítva', () => {
        const r = evaluateTransition(attempt({ role: 'ROLE_ROOT' }));
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'UNKNOWN_ROLE');
    });

    test('a táblában nem szereplő átmenet elutasítva', () => {
        // DELIVERED-ből nincs visszaút — az átadás végleges.
        const r = evaluateTransition(attempt({ from: 'DELIVERED', command: 'STORE_SET' }));
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'ILLEGAL_TRANSITION');
    });

    test('állapotugrás nem lehetséges: STORED-ból nem lehet közvetlenül átadni', () => {
        const r = evaluateTransition(
            attempt({
                from: 'STORED',
                command: 'DELIVER',
                role: 'ROLE_RECEPTION',
                evidence: { 'signature.hash': 'OBSERVED', 'delivery.authorized': 'HUMAN_CONFIRMED' },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'ILLEGAL_TRANSITION');
    });
});

describe('Tárolás — valódi kettős szkennelés', () => {
    test('mindkét kód dekódolásával a tárolás engedélyezett', () => {
        const r = evaluateTransition(attempt());
        assert.equal(r.ok, true);
        assert.equal(r.ok === true && r.to, 'STORED');
        assert.equal(r.ok === true && r.auditAction, 'SET_STORED');
    });

    test('hiányzó polckód esetén a tárolás elutasítva', () => {
        const r = evaluateTransition(
            attempt({ evidence: { 'setQr.decoded': 'OBSERVED', 'storage.slotFree': 'VALIDATED_LOCAL' } }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'EVIDENCE_MISSING');
        assert.match(r.ok === false ? r.message : '', /locQr\.decoded/);
    });

    test('a puszta állítás nem szkennelés: REPORTED szint kevés', () => {
        const r = evaluateTransition(
            attempt({
                evidence: {
                    'setQr.decoded': 'REPORTED', // „beírtam kézzel"
                    'locQr.decoded': 'OBSERVED',
                    'storage.slotFree': 'VALIDATED_LOCAL',
                },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'EVIDENCE_TOO_WEAK');
    });

    test('foglalt hely esetén nincs tárolás', () => {
        const r = evaluateTransition(
            attempt({ evidence: { 'setQr.decoded': 'OBSERVED', 'locQr.decoded': 'OBSERVED' } }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'EVIDENCE_MISSING');
        assert.match(r.ok === false ? r.message : '', /storage\.slotFree/);
    });
});

describe('Jogosultság az átmenettáblában', () => {
    test('a mecanic nem módosíthatja a hivatalos rekordot: nem adhat át', () => {
        const r = evaluateTransition(
            attempt({
                from: 'DELIVERY_PENDING',
                command: 'DELIVER',
                role: 'ROLE_WORKER',
                evidence: { 'signature.hash': 'OBSERVED', 'delivery.authorized': 'HUMAN_CONFIRMED' },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'ROLE_FORBIDDEN');
    });

    test('a mecanic nem igazolhatja a saját munkája minőségét', () => {
        const r = evaluateTransition(
            attempt({
                from: 'QUALITY_CHECK_PENDING',
                command: 'CONFIRM_QUALITY',
                role: 'ROLE_WORKER',
                evidence: { 'quality.confirmed': 'HUMAN_CONFIRMED' },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'ROLE_FORBIDDEN');
    });

    test('a recepció nem selejtezhet — az visszafordíthatatlan, vezetői hatáskör', () => {
        const r = evaluateTransition(
            attempt({
                from: 'SCRAP_REVIEW',
                command: 'CONFIRM_SCRAP',
                role: 'ROLE_RECEPTION',
                evidence: {
                    'customer.scrapConsent': 'HUMAN_CONFIRMED',
                    'scrap.authorized': 'HUMAN_CONFIRMED',
                },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'ROLE_FORBIDDEN');
    });

    test('a mecanic a rá tartozó jelentést beadhatja', () => {
        const r = evaluateTransition(
            attempt({
                from: 'MOUNTING_IN_PROGRESS',
                command: 'SUBMIT_MOUNTING_REPORT',
                role: 'ROLE_WORKER',
                evidence: { 'mounting.photo': 'OBSERVED', 'torque.finalCheck': 'OBSERVED' },
            }),
        );
        assert.equal(r.ok, true);
        // …de az csak minőségellenőrzésre vár, nem kész munka.
        assert.equal(r.ok === true && r.to, 'QUALITY_CHECK_PENDING');
    });

    test('a felület csak a táblából építkezhet', () => {
        const cmds = allowedCommands('QUALITY_CHECK_PENDING', 'ROLE_WORKER');
        assert.deepEqual(cmds, [], 'a mecanic ebben az állapotban nem adhat ki parancsot');
        assert.ok(allowedCommands('QUALITY_CHECK_PENDING', 'ROLE_RECEPTION').includes('CONFIRM_QUALITY'));
    });
});

describe('Átadás — az aláírás nem maga a jóváhagyás', () => {
    test('teljes bizonyítékkal az átadás véglegesíthető', () => {
        const r = evaluateTransition(
            attempt({
                from: 'DELIVERY_PENDING',
                command: 'DELIVER',
                role: 'ROLE_RECEPTION',
                evidence: { 'signature.hash': 'OBSERVED', 'delivery.authorized': 'HUMAN_CONFIRMED' },
            }),
        );
        assert.equal(r.ok, true);
        assert.equal(r.ok === true && r.reversible, false);
    });

    test('aláírás önmagában nem elég — jogosult jóváhagyás is kell', () => {
        const r = evaluateTransition(
            attempt({
                from: 'DELIVERY_PENDING',
                command: 'DELIVER',
                role: 'ROLE_RECEPTION',
                evidence: { 'signature.hash': 'OBSERVED' },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'EVIDENCE_MISSING');
        assert.match(r.ok === false ? r.message : '', /delivery\.authorized/);
    });
});

describe('Dokumentum kontra műszaki blokk — a kettő nem cserélhető fel', () => {
    test('hiányzó papír a lezárást blokkolja, külön állapotban', () => {
        const r = evaluateTransition(
            attempt({
                from: 'QUALITY_CHECK_PENDING',
                command: 'FLAG_DOCUMENT_SUPPLEMENT',
                role: 'ROLE_RECEPTION',
                evidence: { 'document.missingList': 'VALIDATED_LOCAL' },
            }),
        );
        assert.equal(r.ok, true);
        assert.equal(r.ok === true && r.to, 'DOCUMENT_SUPPLEMENT_REQUIRED');
    });

    test('a műszaki hiba külön ágon, megfigyelt bizonyítékkal blokkol', () => {
        const r = evaluateTransition(
            attempt({
                from: 'QUALITY_CHECK_PENDING',
                command: 'FLAG_TECHNICAL_REWORK',
                role: 'ROLE_RECEPTION',
                evidence: { 'defect.observation': 'OBSERVED' },
            }),
        );
        assert.equal(r.ok, true);
        assert.equal(r.ok === true && r.to, 'TECHNICAL_REWORK_REQUIRED');
    });

    test('a hiányzó papír nem válhat kitalált műszaki hibává', () => {
        // Műszaki blokk megfigyelt hibabizonyíték nélkül nem adható ki.
        const r = evaluateTransition(
            attempt({
                from: 'QUALITY_CHECK_PENDING',
                command: 'FLAG_TECHNICAL_REWORK',
                role: 'ROLE_RECEPTION',
                evidence: { 'document.missingList': 'VALIDATED_LOCAL' },
            }),
        );
        assert.equal(r.ok, false);
        assert.equal(r.ok === false && r.code, 'EVIDENCE_MISSING');
    });
});

describe('No-show és visszatárolás', () => {
    test('a meg nem jelenés kontrollált visszatárolási ágra vezet', () => {
        const flagged = evaluateTransition(
            attempt({ from: 'PICKED', command: 'FLAG_NO_SHOW', role: 'ROLE_RECEPTION', evidence: {} }),
        );
        assert.equal(flagged.ok, true);
        assert.equal(flagged.ok === true && flagged.to, 'NO_SHOW_RESTORE_REQUIRED');
    });

    test('a visszatárolás új polckód-bizonyítékot követel', () => {
        const withoutLoc = evaluateTransition(
            attempt({
                from: 'NO_SHOW_RESTORE_REQUIRED',
                command: 'RESTORE_AFTER_NO_SHOW',
                evidence: { 'setQr.decoded': 'OBSERVED', 'storage.slotFree': 'VALIDATED_LOCAL' },
            }),
        );
        assert.equal(withoutLoc.ok, false);
        assert.equal(withoutLoc.ok === false && withoutLoc.code, 'EVIDENCE_MISSING');

        const complete = evaluateTransition(
            attempt({ from: 'NO_SHOW_RESTORE_REQUIRED', command: 'RESTORE_AFTER_NO_SHOW' }),
        );
        assert.equal(complete.ok, true);
        assert.equal(complete.ok === true && complete.to, 'STORED');
    });
});

describe('Elhagyás és selejtezés — jogi korlát', () => {
    test('az elhagyás csak felülvizsgálati állapotba vezethet, tulajdonátszállás nélkül', () => {
        const targets = TRANSITIONS.filter((t) => t.command === 'OPEN_ABANDONMENT_REVIEW').map(
            (t) => t.to,
        );
        assert.deepEqual(targets, ['ABANDONMENT_REVIEW']);

        // Nincs olyan átmenet, amely az elhagyásból automatikusan selejtezéshez
        // vagy értékesítéshez vezetne.
        const fromReview = TRANSITIONS.filter((t) => t.from === 'ABANDONMENT_REVIEW');
        assert.deepEqual(fromReview, [], 'jogi jóváhagyás nélkül nincs kimenő átmenet');
    });

    test('a selejtezés dokumentált ügyfél-hozzájárulást kér', () => {
        const r = evaluateTransition(
            attempt({
                from: 'SCRAP_REVIEW',
                command: 'CONFIRM_SCRAP',
                role: 'ROLE_MANAGER',
                evidence: { 'scrap.authorized': 'HUMAN_CONFIRMED' },
            }),
        );
        assert.equal(r.ok, false);
        assert.match(r.ok === false ? r.message : '', /customer\.scrapConsent/);
    });
});
