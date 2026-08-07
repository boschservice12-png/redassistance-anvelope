import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    ENVELOPE_VERSION,
    buildOutbound,
    targetOriginFor,
    validateInbound,
    type ChannelConfig,
} from '../harvin/v1/channel/postmessage.ts';

/**
 * Elfogadási kritérium (master prompt · INPUT/OUTPUT SECURITY):
 *   „explicit origin/source allowlist and targetOrigin · schema validation
 *    for postMessage · malicious origin/source/message rejected."
 *
 * Ez a készlet az AUD-P0-005 elfogadási tesztje.
 */

const CONFIG: ChannelConfig = {
    allowedOrigins: ['https://red.example.com', 'https://app.red.example.com'],
    expectedPeer: 'red',
    selfId: 'anvelope',
};

const TRUSTED = { origin: 'https://red.example.com', sourceIsExpectedWindow: true };

function envelope(over: Record<string, unknown> = {}) {
    return {
        v: ENVELOPE_VERSION,
        type: 'RA_OPEN_CAR',
        source: 'red',
        correlationId: 'corr-1',
        payload: { plate: 'MS-TEST-01' },
        ...over,
    };
}

describe("Kimenő irány — nincs '*' célorigin", () => {
    test("a '*' célorigin dob", () => {
        assert.throws(() => targetOriginFor(CONFIG, '*'), /nem lehet/);
    });

    test('ismeretlen célorigin dob', () => {
        assert.throws(() => targetOriginFor(CONFIG, 'https://evil.tld'), /ismeretlen célorigin/);
    });

    test('engedélyezett origin visszaadva', () => {
        assert.equal(targetOriginFor(CONFIG, 'https://red.example.com'), 'https://red.example.com');
    });

    test('a boríték verziót, küldőt és korrelációs azonosítót hordoz', () => {
        const e = buildOutbound(CONFIG, 'RA_ANVELOPE_READY', null, 'corr-9');
        assert.equal(e.v, ENVELOPE_VERSION);
        assert.equal(e.source, 'anvelope');
        assert.equal(e.correlationId, 'corr-9');
    });

    test('nem engedélyezett kimenő típus dob', () => {
        assert.throws(() => buildOutbound(CONFIG, 'RA_STEAL_TOKENS', {}, 'c'), /nem engedélyezett/);
    });

    test('korrelációs azonosító nélkül nem küldünk', () => {
        assert.throws(() => buildOutbound(CONFIG, 'RA_ANVELOPE_READY', null, ''), /kötelező/);
    });
});

describe('Bejövő irány — ki küldte', () => {
    test('megbízható féltől érkező üzenet elfogadva', () => {
        const r = validateInbound(CONFIG, TRUSTED, envelope());
        assert.equal(r.ok, true);
        assert.equal(r.ok === true && r.envelope.type, 'RA_OPEN_CAR');
    });

    test("a '*' origin elutasítva", () => {
        const r = validateInbound(CONFIG, { ...TRUSTED, origin: '*' }, envelope());
        assert.equal(r.ok === false && r.code, 'WILDCARD_ORIGIN');
    });

    test('az üres és a "null" origin elutasítva', () => {
        for (const origin of ['', 'null']) {
            const r = validateInbound(CONFIG, { ...TRUSTED, origin }, envelope());
            assert.equal(r.ok === false && r.code, 'WILDCARD_ORIGIN', origin);
        }
    });

    test('idegen origin elutasítva', () => {
        const r = validateInbound(CONFIG, { ...TRUSTED, origin: 'https://evil.tld' }, envelope());
        assert.equal(r.ok === false && r.code, 'ORIGIN_NOT_ALLOWED');
    });

    test('az utótag-trükk nem csúszik át', () => {
        // A startsWith/includes alapú ellenőrzés ezeken elbukna.
        for (const origin of [
            'https://red.example.com.evil.tld',
            'https://evil.tld/?x=https://red.example.com',
            'https://red.example.com:8443',
            'http://red.example.com',
        ]) {
            const r = validateInbound(CONFIG, { ...TRUSTED, origin }, envelope());
            assert.equal(r.ok === false && r.code, 'ORIGIN_NOT_ALLOWED', origin);
        }
    });

    test('helyes origin, de idegen ablak elutasítva', () => {
        const r = validateInbound(CONFIG, { ...TRUSTED, sourceIsExpectedWindow: false }, envelope());
        assert.equal(r.ok === false && r.code, 'UNTRUSTED_WINDOW');
    });

    test('a hamisított küldőmező elutasítva', () => {
        const r = validateInbound(CONFIG, TRUSTED, envelope({ source: 'anvelope' }));
        assert.equal(r.ok === false && r.code, 'SOURCE_MISMATCH');
    });
});

describe('Bejövő irány — mit küldött', () => {
    test('nem objektum elutasítva', () => {
        for (const raw of ['szöveg', 42, null, undefined, ['a']]) {
            const r = validateInbound(CONFIG, TRUSTED, raw);
            assert.equal(r.ok === false && r.code, 'MALFORMED', String(raw));
        }
    });

    test('hiányzó vagy rossz borítékverzió elutasítva', () => {
        for (const v of [undefined, 0, 2, '1']) {
            const r = validateInbound(CONFIG, TRUSTED, envelope({ v }));
            assert.equal(r.ok === false && r.code, 'UNSUPPORTED_VERSION', String(v));
        }
    });

    test('nem whitelistelt típus elutasítva', () => {
        for (const type of ['RA_DROP_TABLES', 'RA_ANVELOPE_READY', undefined, 42]) {
            const r = validateInbound(CONFIG, TRUSTED, envelope({ type }));
            assert.equal(r.ok === false && r.code, 'TYPE_NOT_ALLOWED', String(type));
        }
    });

    test('hiányzó korrelációs azonosító elutasítva', () => {
        const r = validateInbound(CONFIG, TRUSTED, envelope({ correlationId: '' }));
        assert.equal(r.ok === false && r.code, 'MALFORMED');
    });

    test('a rendszám alakja ellenőrzött', () => {
        for (const plate of [
            '<img src=x onerror=alert(1)>', // DOM-XSS kísérlet
            "'; drop table gum_sets; --",
            '',
            'A'.repeat(50),
            42,
            null,
        ]) {
            const r = validateInbound(CONFIG, TRUSTED, envelope({ payload: { plate } }));
            assert.equal(r.ok, false, String(plate));
            assert.equal(r.ok === false && r.code, 'PAYLOAD_INVALID', String(plate));
        }
    });

    test('érvényes rendszám átmegy', () => {
        for (const plate of ['MS-TEST-01', 'B123ABC', 'CJ-99-XYZ']) {
            const r = validateInbound(CONFIG, TRUSTED, envelope({ payload: { plate } }));
            assert.equal(r.ok, true, plate);
        }
    });

    test('törzs nélküli üzenetek törzs nélkül is érvényesek', () => {
        for (const type of ['RA_CLOSE', 'RA_PING']) {
            const r = validateInbound(CONFIG, TRUSTED, envelope({ type, payload: undefined }));
            assert.equal(r.ok, true, type);
        }
    });

    test('a visszaadott boríték a MEGBÍZHATÓ küldőt hordozza', () => {
        const r = validateInbound(CONFIG, TRUSTED, envelope());
        // Nem a kliens által küldött mezőt visszhangozzuk vissza.
        assert.equal(r.ok === true && r.envelope.source, CONFIG.expectedPeer);
    });
});
