import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    REFRESH_MARGIN_SECONDS,
    classifySupabaseLogin,
    decodeJwtClaims,
    isExpired,
    needsRefresh,
    type TokenSet,
} from '../harvin/v1/supabase/auth.ts';
import {
    buildInsertLog,
    buildSelectSets,
    buildUpsertSet,
    classifyRest,
    type RestConfig,
} from '../harvin/v1/supabase/rest.ts';

/**
 * A Supabase-adapter elfogadási tesztje.
 *
 * Két dolgot köt le: a belépés hibára ZÁR (AUD-LIVE-P0-001), és a
 * PostgREST válasza csak akkor üríti a kimenő sort, ha valóban írt
 * (AUD-LIVE-P0-003 + a néma felülírás elleni védelem).
 */

const NOW = new Date('2026-10-15T05:15:00.000Z');
const CFG: RestConfig = { url: 'https://demo.supabase.co', anonKey: 'anon-public-key' };

/** Szintetikus JWT — csak a payload számít, aláírást nem ellenőrzünk. */
function jwt(payload: Record<string, unknown>): string {
    const b64 = (o: unknown) =>
        Buffer.from(JSON.stringify(o))
            .toString('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.aláírás`;
}

const GOOD_JWT = jwt({
    sub: 'user-uuid-1',
    exp: 9_999_999_999,
    email: 'receptie@atelier.ro',
    app_metadata: { role: 'ROLE_RECEPTION', tenant_id: 'tenant-uuid-A' },
});

describe('JWT-olvasás — megjelenítéshez, nem jogosultsághoz', () => {
    test('kiolvassa a szerepet és a bérlőt', () => {
        const c = decodeJwtClaims(GOOD_JWT);
        assert.equal(c?.sub, 'user-uuid-1');
        assert.equal(c?.role, 'ROLE_RECEPTION');
        assert.equal(c?.tenantId, 'tenant-uuid-A');
        assert.equal(c?.email, 'receptie@atelier.ro');
    });

    test('ékezetes tartalmat is helyesen dekódol', () => {
        const c = decodeJwtClaims(
            jwt({ sub: 'u', exp: 1, email: 'sofőr@atelier.ro', app_metadata: {} }),
        );
        assert.equal(c?.email, 'sofőr@atelier.ro');
    });

    test('hiányzó app_metadata esetén nincs kitalált szerep', () => {
        const c = decodeJwtClaims(jwt({ sub: 'u', exp: 1 }));
        assert.equal(c?.role, null, 'a hiányzó adat nem jó adat');
        assert.equal(c?.tenantId, null);
    });

    test('romlott token null', () => {
        for (const t of ['', 'abc', 'a.b', 'a.b.c.d', 'a.@@@.c']) {
            assert.equal(decodeJwtClaims(t), null, t);
        }
    });

    test('sub vagy exp nélkül nem használható', () => {
        assert.equal(decodeJwtClaims(jwt({ exp: 1 })), null);
        assert.equal(decodeJwtClaims(jwt({ sub: 'u' })), null);
    });
});

describe('Supabase belépés — a hiba ZÁR', () => {
    test('érvényes válasz munkamenetet ad', () => {
        const r = classifySupabaseLogin(
            200,
            { access_token: GOOD_JWT, refresh_token: 'r-1', expires_in: 3600 },
            NOW,
        );
        assert.equal(r.kind, 'GRANTED');
        if (r.kind === 'GRANTED') {
            assert.equal(r.session.tenantId, 'tenant-uuid-A');
            assert.deepEqual(r.session.roles, ['ROLE_RECEPTION']);
            assert.equal(r.tokens?.refreshToken, 'r-1');
        }
    });

    const mustDeny: ReadonlyArray<[string, number | null, unknown]> = [
        ['hálózati hiba', null, null],
        ['500', 500, {}],
        ['503', 503, null],
        ['429', 429, {}],
        ['400 rossz jelszó', 400, { error: 'invalid_grant' }],
        ['401', 401, {}],
        ['200 üres törzs', 200, null],
        ['200 token nélkül', 200, { expires_in: 3600 }],
        ['200 refresh nélkül', 200, { access_token: GOOD_JWT, expires_in: 3600 }],
        ['200 nulla élettartam', 200, { access_token: GOOD_JWT, refresh_token: 'r', expires_in: 0 }],
        ['200 romlott token', 200, { access_token: 'nem.jwt', refresh_token: 'r', expires_in: 3600 }],
    ];

    for (const [label, status, body] of mustDeny) {
        test(`${label} → NINCS belépés`, () => {
            assert.equal(classifySupabaseLogin(status, body, NOW).kind, 'DENIED', label);
        });
    }

    test('bérlő vagy szerep nélküli felhasználó érthetően bukik', () => {
        // Ha az admin elfelejtette beállítani az app_metadata-t, az RLS
        // úgysem engedne semmit — jobb itt elbukni, mint üres képernyőn.
        const noTenant = jwt({ sub: 'u', exp: 9e9, app_metadata: { role: 'ROLE_RECEPTION' } });
        const noRole = jwt({ sub: 'u', exp: 9e9, app_metadata: { tenant_id: 't' } });
        for (const t of [noTenant, noRole]) {
            const r = classifySupabaseLogin(
                200,
                { access_token: t, refresh_token: 'r', expires_in: 3600 },
                NOW,
            );
            assert.equal(r.kind, 'DENIED');
            assert.equal(r.kind === 'DENIED' && r.reason, 'INVALID_RESPONSE');
        }
    });

    test('a kiszolgálóhiba újrapróbálható, a rossz jelszó nem', () => {
        const down = classifySupabaseLogin(503, null, NOW);
        assert.equal(down.kind === 'DENIED' && down.retryable, true);
        const bad = classifySupabaseLogin(400, null, NOW);
        assert.equal(bad.kind === 'DENIED' && bad.retryable, false);
    });
});

describe('Token frissítése', () => {
    const tok = (secondsFromNow: number): TokenSet => ({
        accessToken: GOOD_JWT,
        refreshToken: 'r-1',
        expiresAt: new Date(NOW.getTime() + secondsFromNow * 1000).toISOString(),
    });

    test('a margón belül frissítünk', () => {
        assert.equal(needsRefresh(tok(REFRESH_MARGIN_SECONDS - 5), NOW), true);
        assert.equal(needsRefresh(tok(REFRESH_MARGIN_SECONDS + 30), NOW), false);
    });

    test('a lejárat és a frissítési igény nem ugyanaz', () => {
        const t = tok(30);
        assert.equal(needsRefresh(t, NOW), true, 'már frissítendő');
        assert.equal(isExpired(t, NOW), false, 'de még használható');
    });

    test('értelmezhetetlen lejárat = frissítendő és lejárt', () => {
        const bad: TokenSet = { accessToken: 'x', refreshToken: 'y', expiresAt: 'holnap' };
        assert.equal(needsRefresh(bad, NOW), true);
        assert.equal(isExpired(bad, NOW), true);
    });
});

describe('PostgREST kérésépítés', () => {
    test('az írás verziószűrővel megy — enélkül csendes felülírás lenne', () => {
        const r = buildUpsertSet(CFG, 'tok', { id: 'SET-1', data: { a: 1 }, version: 7 }, 'idem-1');
        assert.equal(r.method, 'PATCH');
        assert.match(r.path, /id=eq\.SET-1/);
        assert.match(r.path, /version=eq\.7/);
        assert.equal(r.headers['Prefer'], 'return=representation');
        assert.equal(r.headers['Authorization'], 'Bearer tok');
        assert.equal(r.headers['X-Idempotency-Key'], 'idem-1');
    });

    test('a naplóbeszúrás NEM küld aktort — azt a szerver írja', () => {
        const r = buildInsertLog(CFG, 'tok', { set_id: 'SET-1', ev: 'STORE' }, 'idem-2');
        const body = JSON.parse(r.body!) as Record<string, unknown>;
        assert.ok(!('by_user' in body), 'az aktor a triggerből jön');
        assert.ok(!('role' in body), 'a szerep a triggerből jön');
        assert.ok(!('tenant_id' in body), 'a bérlő a triggerből jön');
    });

    test('az olvasás a verziót is kéri', () => {
        assert.match(buildSelectSets(CFG, 'tok').path, /select=id,data,version/);
    });
});

describe('PostgREST válasz — csak valódi írás üríti a sort', () => {
    test('reprezentációval visszatérő írás ACK, új verzióval', () => {
        const o = classifyRest(200, [{ id: 'SET-1', version: 8 }], 'PATCH');
        assert.equal(o.kind, 'ACK');
        assert.equal(o.kind === 'ACK' && o.serverVersion, 8);
    });

    test('ÜRES tömb 2xx-szel ÜTKÖZÉS, nem siker', () => {
        // A verziószűrő nem talált sort: közben más írta felül.
        // Sikernek venni pontosan a csendes felülírás lenne.
        const o = classifyRest(200, [], 'PATCH');
        assert.equal(o.kind, 'CONFLICT');
        assert.notEqual(o.kind, 'ACK');
    });

    test('reprezentáció nélküli 2xx nem siker', () => {
        assert.equal(classifyRest(200, { ok: true }, 'PATCH').kind, 'INVALID_RESPONSE');
        assert.equal(classifyRest(200, null, 'PATCH').kind, 'INVALID_RESPONSE');
    });

    const keepsWork: ReadonlyArray<[string, number | null]> = [
        ['401', 401], ['403', 403], ['409', 409], ['422', 422],
        ['429', 429], ['500', 500], ['503', 503], ['hálózati hiba', null],
    ];

    for (const [label, status] of keepsWork) {
        test(`${label} → nem ACK, a munka marad`, () => {
            const o = classifyRest(status, { message: 'x' }, 'PATCH');
            assert.notEqual(o.kind, 'ACK', label);
        });
    }

    test('a 401 hitelesítési ág — nem vak újrapróbálás', () => {
        assert.equal(classifyRest(401, null, 'PATCH').kind, 'AUTH');
    });

    test('az RLS-elutasítás nem tűnhet sikernek', () => {
        // RLS-tiltásnál a PostgREST 403-at ad. A régi kód ezt is
        // feloldódásnak látta, és törölte a kimenő elemet.
        assert.equal(classifyRest(403, { message: 'permission denied' }, 'PATCH').kind, 'AUTH');
    });

    test('az olvasás listát vár', () => {
        assert.equal(classifyRest(200, [{ id: 'a' }], 'GET').kind, 'ACK');
        assert.equal(classifyRest(200, { id: 'a' }, 'GET').kind, 'INVALID_RESPONSE');
    });

    test('a hibaüzenet átjön a felhasználóig', () => {
        const o = classifyRest(422, { message: 'null value in column "ev"' }, 'PATCH');
        assert.equal(o.kind, 'REJECTED');
        assert.match(o.kind === 'REJECTED' ? o.message : '', /null value/);
    });
});
