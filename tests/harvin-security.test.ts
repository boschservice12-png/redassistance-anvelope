import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    PIN_LOCK_MS,
    PIN_MAX_FAILURES,
    checkSession,
    classifyLoginResponse,
    evaluatePin,
    type PinAttemptState,
    type Session,
} from '../harvin/v1/security/session.ts';
import {
    PolicyEngine,
    ROLE_ADMIN,
    ROLE_MANAGER,
    ROLE_RECEPTION,
    ROLE_STOREKEEPER,
    ROLE_WORKER,
} from '../harvin/v1/security/policy-engine.ts';

/**
 * Elfogadási kritérium (master prompt · SECURITY):
 *   „network/5xx login failure never grants access · protected route
 *    without valid session fails · every role/action/state allow/deny pair ·
 *    worker cannot modify official record · tenant A cannot read/write
 *    tenant B data."
 *
 * Ez a készlet az AUD-P0-001 és AUD-P0-002 elfogadási tesztje.
 */

const NOW = new Date('2026-10-15T05:15:00.000Z');

function session(over: Partial<Session> = {}): Session {
    return {
        sessionId: 'sess-1',
        userId: 'user-1',
        tenantId: 'tenant-A',
        roles: [ROLE_RECEPTION],
        issuedAt: '2026-10-15T05:00:00.000Z',
        expiresAt: '2026-10-15T09:00:00.000Z',
        ...over,
    };
}

const VALID_BODY = {
    sessionId: 'sess-1',
    userId: 'user-1',
    tenantId: 'tenant-A',
    roles: [ROLE_RECEPTION],
    issuedAt: '2026-10-15T05:00:00.000Z',
    expiresAt: '2026-10-15T09:00:00.000Z',
};

describe('AUD-P0-001 — a belépés hibára ZÁR, nem nyit', () => {
    test('érvényes válasszal a belépés sikerül', () => {
        const o = classifyLoginResponse(200, VALID_BODY);
        assert.equal(o.kind, 'GRANTED');
        assert.equal(o.kind === 'GRANTED' && o.session.tenantId, 'tenant-A');
    });

    // Ez a táblázat a hiba lényege: EGYIK sem engedhet be.
    const mustDeny: ReadonlyArray<[string, number | null, unknown]> = [
        ['hálózati hiba', null, null],
        ['időtúllépés', null, undefined],
        ['500 belső hiba', 500, { error: 'boom' }],
        ['502 átjáróhiba', 502, null],
        ['503 karbantartás', 503, null],
        ['429 túl sok kérés', 429, null],
        ['401 rossz jelszó', 401, { code: 401 }],
        ['403 tiltás', 403, null],
        ['400 hibás kérés', 400, null],
        ['200 üres törzzsel', 200, null],
        ['200 token nélkül', 200, { ok: true }],
        ['200 szöveges törzzsel', 200, 'beléphetsz'],
        ['200 hiányzó bérlővel', 200, { ...VALID_BODY, tenantId: '' }],
        ['200 üres szereplistával', 200, { ...VALID_BODY, roles: [] }],
        ['200 hibás szereplistával', 200, { ...VALID_BODY, roles: [ROLE_RECEPTION, 42] }],
        ['200 értelmezhetetlen lejárattal', 200, { ...VALID_BODY, expiresAt: 'holnap' }],
    ];

    for (const [label, status, body] of mustDeny) {
        test(`${label} → NINCS belépés`, () => {
            const o = classifyLoginResponse(status, body);
            assert.equal(o.kind, 'DENIED', 'a hiba nem enyhítő körülmény');
        });
    }

    test('a kiszolgáló elérhetetlensége újrapróbálható, a rossz jelszó nem', () => {
        const down = classifyLoginResponse(503, null);
        assert.equal(down.kind === 'DENIED' && down.reason, 'BACKEND_UNAVAILABLE');
        assert.equal(down.kind === 'DENIED' && down.retryable, true);

        const bad = classifyLoginResponse(401, null);
        assert.equal(bad.kind === 'DENIED' && bad.reason, 'INVALID_CREDENTIALS');
        assert.equal(bad.kind === 'DENIED' && bad.retryable, false);
    });
});

describe('Munkamenet — védett útvonalak', () => {
    test('munkamenet nélkül nincs hozzáférés', () => {
        const o = checkSession(null, { now: NOW });
        assert.equal(o.kind === 'DENIED' && o.reason, 'NO_SESSION');
    });

    test('érvényes munkamenettel van hozzáférés', () => {
        assert.equal(checkSession(session(), { now: NOW }).kind, 'GRANTED');
    });

    test('lejárt munkamenet elutasítva', () => {
        const o = checkSession(session({ expiresAt: '2026-10-15T05:00:00.000Z' }), { now: NOW });
        assert.equal(o.kind === 'DENIED' && o.reason, 'EXPIRED');
    });

    test('a lejárat pillanatában már nem érvényes', () => {
        const o = checkSession(session({ expiresAt: NOW.toISOString() }), { now: NOW });
        assert.equal(o.kind === 'DENIED' && o.reason, 'EXPIRED');
    });

    test('visszavont munkamenet elutasítva', () => {
        const o = checkSession(session(), { now: NOW, revoked: new Set(['sess-1']) });
        assert.equal(o.kind === 'DENIED' && o.reason, 'REVOKED');
    });

    test('a bérlőváltás nem lehet kliensoldali trükk', () => {
        const o = checkSession(session(), { now: NOW, expectedTenantId: 'tenant-B' });
        assert.equal(o.kind === 'DENIED' && o.reason, 'TENANT_MISMATCH');
    });
});

describe('PIN — nyers erő elleni védelem', () => {
    const fresh: PinAttemptState = { failures: 0, lockedUntil: null };

    test('helyes PIN elfogadva, a számláló nullázódik', () => {
        const r = evaluatePin({ failures: 3, lockedUntil: null }, true, NOW);
        assert.equal(r.outcome.kind, 'ACCEPTED');
        assert.equal(r.state.failures, 0);
    });

    test(`${PIN_MAX_FAILURES} hibás kísérlet után zárolás`, () => {
        let st = fresh;
        for (let i = 1; i < PIN_MAX_FAILURES; i++) {
            const r = evaluatePin(st, false, NOW);
            assert.equal(r.outcome.kind, 'REJECTED');
            assert.equal(r.outcome.kind === 'REJECTED' && r.outcome.remaining, PIN_MAX_FAILURES - i);
            st = r.state;
        }
        const last = evaluatePin(st, false, NOW);
        assert.equal(last.outcome.kind, 'LOCKED');
    });

    test('zárolás alatt a HELYES PIN sem nyit', () => {
        const locked: PinAttemptState = {
            failures: PIN_MAX_FAILURES,
            lockedUntil: new Date(NOW.getTime() + 60_000).toISOString(),
        };
        const r = evaluatePin(locked, true, NOW);
        assert.equal(r.outcome.kind, 'LOCKED', 'különben a zárolás csak lassítás lenne');
    });

    test('a zárolás lejárta után újra lehet próbálkozni', () => {
        const locked: PinAttemptState = {
            failures: PIN_MAX_FAILURES,
            lockedUntil: new Date(NOW.getTime() + 1000).toISOString(),
        };
        const after = new Date(NOW.getTime() + PIN_LOCK_MS + 2000);
        assert.equal(evaluatePin(locked, true, after).outcome.kind, 'ACCEPTED');
    });
});

describe('AUD-P0-002 — a jogosultság a kiszolgálón dől el', () => {
    const pe = new PolicyEngine();

    test('ismeretlen művelet alapértelmezetten TILTOTT', () => {
        const d = pe.authorize({
            session: session({ roles: [ROLE_ADMIN] }),
            action: 'valami:teljesenUj',
            resource: { tenantId: 'tenant-A' },
        });
        assert.equal(d.kind, 'DENY');
        assert.equal(d.kind === 'DENY' && d.code, 'NO_RULE');
    });

    test('a szerelő NEM módosíthatja a hivatalos rekordot', () => {
        for (const action of ['workorder:deliver', 'workorder:confirmQuality', 'set:scrap']) {
            const d = pe.authorize({
                session: session({ userId: 'w-1', roles: [ROLE_WORKER] }),
                action,
                resource: { tenantId: 'tenant-A', state: 'DELIVERY_PENDING' },
            });
            assert.equal(d.kind, 'DENY', action);
            assert.equal(d.kind === 'DENY' && d.code, 'ROLE_FORBIDDEN', action);
        }
    });

    test('a szerelő a rá kiosztott feladathoz hozzáfűzhet', () => {
        const d = pe.authorize({
            session: session({ userId: 'w-1', roles: [ROLE_WORKER] }),
            action: 'report:append',
            resource: { tenantId: 'tenant-A', assigneeId: 'w-1' },
        });
        assert.equal(d.kind, 'ALLOW');
    });

    test('a szerelő MÁS feladatához nem fűzhet hozzá', () => {
        const d = pe.authorize({
            session: session({ userId: 'w-1', roles: [ROLE_WORKER] }),
            action: 'report:append',
            resource: { tenantId: 'tenant-A', assigneeId: 'w-2' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'NOT_OWNER');
    });

    test('kiosztás nélküli feladat nem írható', () => {
        const d = pe.authorize({
            session: session({ userId: 'w-1', roles: [ROLE_WORKER] }),
            action: 'report:append',
            resource: { tenantId: 'tenant-A' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'NOT_OWNER');
    });

    test('a recepció a helyes állapotban átadhat', () => {
        const d = pe.authorize({
            session: session(),
            action: 'workorder:deliver',
            resource: { tenantId: 'tenant-A', state: 'DELIVERY_PENDING' },
        });
        assert.equal(d.kind, 'ALLOW');
    });

    test('rossz állapotban ugyanaz a szerep sem adhat át', () => {
        const d = pe.authorize({
            session: session(),
            action: 'workorder:deliver',
            resource: { tenantId: 'tenant-A', state: 'STORED' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'STATE_FORBIDDEN');
    });

    test('ismeretlen állapot tiltás, nem engedmény', () => {
        const d = pe.authorize({
            session: session(),
            action: 'workorder:deliver',
            resource: { tenantId: 'tenant-A' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'STATE_FORBIDDEN');
    });

    test('az aláírás megkerülése NEM recepciós jog', () => {
        const receptionist = pe.authorize({
            session: session(),
            action: 'workorder:bypassSignature',
            resource: { tenantId: 'tenant-A', state: 'DELIVERY_PENDING' },
        });
        assert.equal(receptionist.kind === 'DENY' && receptionist.code, 'ROLE_FORBIDDEN');

        const manager = pe.authorize({
            session: session({ roles: [ROLE_MANAGER] }),
            action: 'workorder:bypassSignature',
            resource: { tenantId: 'tenant-A', state: 'DELIVERY_PENDING' },
        });
        assert.equal(manager.kind, 'ALLOW');
    });

    test('a raktáros tárolhat és kivehet, de nem selejtezhet', () => {
        const store = pe.authorize({
            session: session({ roles: [ROLE_STOREKEEPER] }),
            action: 'set:store',
            resource: { tenantId: 'tenant-A', state: 'STORAGE_PENDING' },
        });
        assert.equal(store.kind, 'ALLOW');

        const scrap = pe.authorize({
            session: session({ roles: [ROLE_STOREKEEPER] }),
            action: 'set:scrap',
            resource: { tenantId: 'tenant-A', state: 'SCRAP_REVIEW' },
        });
        assert.equal(scrap.kind === 'DENY' && scrap.code, 'ROLE_FORBIDDEN');
    });
});

describe('Bérlőizoláció — találgatott azonosítóval sem', () => {
    const pe = new PolicyEngine();

    test('idegen bérlő rekordja nem olvasható', () => {
        const d = pe.authorize({
            session: session({ tenantId: 'tenant-A' }),
            action: 'sets:read',
            resource: { tenantId: 'tenant-B' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'CROSS_TENANT');
    });

    test('az admin sem nyúlhat át másik bérlőhöz', () => {
        const d = pe.authorize({
            session: session({ roles: [ROLE_ADMIN], tenantId: 'tenant-A' }),
            action: 'workorder:deliver',
            resource: { tenantId: 'tenant-B', state: 'DELIVERY_PENDING' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'CROSS_TENANT');
    });

    test('a tiltás nem árulja el, hogy a rekord létezik-e', () => {
        const d = pe.authorize({
            session: session(),
            action: 'sets:read',
            resource: { tenantId: 'tenant-B' },
        });
        assert.equal(d.kind === 'DENY' && d.message, 'az erőforrás nem található');
    });
});

describe('A kliens állítása nem bizonyíték', () => {
    const pe = new PolicyEngine();

    test('a kérésben küldött bérlő elutasítva, ha eltér', () => {
        const d = pe.authorize({
            session: session({ tenantId: 'tenant-A' }),
            action: 'sets:read',
            resource: { tenantId: 'tenant-A' },
            clientClaims: { tenantId: 'tenant-B' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'CLIENT_CLAIM_REJECTED');
    });

    test('a legördülőből választott szerep nem ad hatáskört', () => {
        // Pontosan az eredeti hiba: `setRole('ADMIN')` a felületen.
        const d = pe.authorize({
            session: session({ roles: [ROLE_WORKER], userId: 'w-1' }),
            action: 'workorder:deliver',
            resource: { tenantId: 'tenant-A', state: 'DELIVERY_PENDING' },
            clientClaims: { role: ROLE_ADMIN },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'CLIENT_CLAIM_REJECTED');
    });

    test('a munkamenettel egyező állítás nem akadály', () => {
        const d = pe.authorize({
            session: session(),
            action: 'sets:read',
            resource: { tenantId: 'tenant-A' },
            clientClaims: { tenantId: 'tenant-A', role: ROLE_RECEPTION },
        });
        assert.equal(d.kind, 'ALLOW');
    });
});

describe('Értékhatár', () => {
    const pe = new PolicyEngine();

    test('a recepció kis értékű beszerzést indíthat', () => {
        const d = pe.authorize({
            session: session(),
            action: 'purchase:submit',
            resource: { tenantId: 'tenant-A', value: 400 },
        });
        assert.equal(d.kind, 'ALLOW');
    });

    test('a hatáskört meghaladó érték elutasítva', () => {
        const d = pe.authorize({
            session: session(),
            action: 'purchase:submit',
            resource: { tenantId: 'tenant-A', value: 900 },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'THRESHOLD_EXCEEDED');
    });

    test('ugyanaz az érték vezetőként engedélyezett', () => {
        const d = pe.authorize({
            session: session({ roles: [ROLE_MANAGER] }),
            action: 'purchase:submit',
            resource: { tenantId: 'tenant-A', value: 900 },
        });
        assert.equal(d.kind, 'ALLOW');
    });

    test('ismeretlen érték tiltás', () => {
        const d = pe.authorize({
            session: session(),
            action: 'purchase:submit',
            resource: { tenantId: 'tenant-A' },
        });
        assert.equal(d.kind === 'DENY' && d.code, 'THRESHOLD_EXCEEDED');
    });
});

describe('A felület a motorból építkezik', () => {
    const pe = new PolicyEngine();

    test('a szerelő listája szűk és nem tartalmaz hivatalos műveletet', () => {
        const actions = pe.allowedActions(session({ roles: [ROLE_WORKER] }));
        assert.deepEqual(actions, ['evidence:append', 'report:append', 'task:read']);
        assert.ok(!actions.includes('workorder:deliver'));
    });

    test('az admin listája nevesített műveletekből áll, nem csillagból', () => {
        const actions = pe.allowedActions(session({ roles: [ROLE_ADMIN] }));
        assert.ok(actions.includes('workorder:deliver'));
        assert.ok(actions.includes('policy:publishVersion'));
        assert.ok(!actions.includes('*'));
        // Az admin sem kap dolgozói hozzáfűzést — az a kiosztáshoz kötött.
        assert.ok(!actions.includes('report:append'));
    });
});
