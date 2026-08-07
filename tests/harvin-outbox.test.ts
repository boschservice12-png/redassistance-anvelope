import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    MAX_ATTEMPTS,
    Outbox,
    backoffMs,
    classifyHttp,
    type EnqueueInput,
    type Transport,
    type TransportOutcome,
} from '../harvin/v1/sync/outbox.ts';

/**
 * Elfogadási kritérium (master prompt · SYNC TRUTH AND DATA-LOSS PROTECTION):
 *   „401/403/409/422/429/5xx/timeout/invalid response cannot clear
 *    dirty/outbox work · no silent last-write-wins for official records ·
 *    command deduplication produces one result and one audit event."
 *
 * Ez a készlet az AUD-P0-003 elfogadási tesztje. Ha bármelyik pirosra vált,
 * a néma adatvesztés visszatért.
 */

/** Léptethető óra — a visszalépés így determinisztikusan mérhető. */
function clockAt(startIso: string) {
    let t = Date.parse(startIso);
    return {
        now: () => new Date(t),
        advance: (ms: number) => {
            t += ms;
        },
    };
}

const T0 = '2026-10-15T05:15:00.000Z';

/** Bőven a leghosszabb visszalépésen túl, hogy minden kör esedékes legyen. */
const BACKOFF_ADVANCE = 400_000;

function input(over: Partial<EnqueueInput> = {}): EnqueueInput {
    return {
        id: 'cmd-1',
        entityId: 'SET-DEMO-017',
        payload: { status: 'STORED' },
        version: 3,
        correlationId: 'corr-1',
        ...over,
    };
}

/** Mindig ugyanazt a kimenetelt adó szállító. */
function fixedTransport(outcome: TransportOutcome): Transport {
    return async () => outcome;
}

describe('A kimenő sor csak visszaigazolásra ürül', () => {
    test('sikeres, szerződésszerű válasz után az elem eltűnik', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());

        const r = await ob.flush(fixedTransport({ kind: 'ACK', serverVersion: 4 }));

        assert.deepEqual(r.confirmed, ['cmd-1']);
        assert.equal(ob.pendingCount(), 0);
    });

    // Ez a táblázat a hiba lényege: EGYIK sem üríthet.
    const destructive: ReadonlyArray<[string, TransportOutcome]> = [
        ['401 hitelesítés', { kind: 'AUTH', status: 401 }],
        ['403 jogosultság', { kind: 'AUTH', status: 403 }],
        ['409 ütközés', { kind: 'CONFLICT', serverVersion: 9, serverPayload: { status: 'READY' } }],
        ['422 érvénytelen törzs', { kind: 'REJECTED', status: 422, message: 'hibás mező' }],
        ['429 túl sok kérés', { kind: 'RETRYABLE', status: 429, message: 'lassíts' }],
        ['500 kiszolgálóhiba', { kind: 'RETRYABLE', status: 500, message: 'belső hiba' }],
        ['503 nem elérhető', { kind: 'RETRYABLE', status: 503, message: 'karbantartás' }],
        ['időtúllépés', { kind: 'RETRYABLE', status: null, message: 'timeout' }],
        ['séma nélküli 200', { kind: 'INVALID_RESPONSE', message: 'nincs data mező' }],
    ];

    for (const [label, outcome] of destructive) {
        test(`${label} esetén az elem MEGMARAD`, async () => {
            const c = clockAt(T0);
            const ob = new Outbox(c.now);
            ob.enqueue(input());

            const r = await ob.flush(fixedTransport(outcome));

            assert.equal(ob.pendingCount(), 1, 'a munka nem veszhet el');
            assert.deepEqual(r.confirmed, [], 'nem születhet hamis siker');
            assert.deepEqual(r.retained, ['cmd-1']);

            const item = ob.get('cmd-1')!;
            assert.notEqual(item.state, 'SYNC_CONFIRMED');
            assert.ok(item.lastError, 'a hiba nem nyelhető el — kell hibaüzenet');
            assert.equal(item.attempts, 1);
        });
    }

    test('a szállító dobása sem törli az elemet', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());

        const r = await ob.flush(async () => {
            throw new Error('kapcsolat megszakadt');
        });

        assert.equal(ob.pendingCount(), 1);
        assert.deepEqual(r.confirmed, []);
        assert.match(ob.get('cmd-1')!.lastError!, /kapcsolat megszakadt/);
    });

    test('a függőben lévő elemek száma pontos', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input({ id: 'a' }));
        ob.enqueue(input({ id: 'b' }));
        ob.enqueue(input({ id: 'c' }));

        let n = 0;
        await ob.flush(async () => {
            n++;
            // Csak az első megy át.
            return n === 1
                ? { kind: 'ACK', serverVersion: 1 }
                : { kind: 'RETRYABLE', status: 500, message: 'hiba' };
        });

        assert.equal(ob.pendingCount(), 2);
    });
});

describe('Idempotencia', () => {
    test('ugyanaz a kulcs nem hoz létre második elemet', () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);

        const first = ob.enqueue(input({ payload: { status: 'STORED' } }));
        const second = ob.enqueue(input({ payload: { status: 'DELIVERED' } }));

        assert.equal(ob.pendingCount(), 1);
        assert.equal(second.id, first.id);
        // Az első nyer: a második kattintás nem írja felül a folyamatban lévőt.
        assert.deepEqual(second.payload, { status: 'STORED' });
    });

    test('a kétszeri beszúrás egy kísérletet eredményez', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        ob.enqueue(input());

        let calls = 0;
        await ob.flush(async () => {
            calls++;
            return { kind: 'ACK', serverVersion: 1 };
        });

        assert.equal(calls, 1, 'egy kulcs — egy művelet');
    });
});

describe('Ütközés — nincs csendes felülírás', () => {
    const conflict: TransportOutcome = {
        kind: 'CONFLICT',
        serverVersion: 9,
        serverPayload: { status: 'READY' },
    };

    test('a 409 láthatóvá teszi a kiszolgáló verzióját és rekordját', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());

        const r = await ob.flush(fixedTransport(conflict));

        assert.deepEqual(r.conflicts, ['cmd-1']);
        const item = ob.get('cmd-1')!;
        assert.equal(item.state, 'SYNC_CONFLICT');
        assert.equal(item.serverVersion, 9);
        assert.deepEqual(item.serverPayload, { status: 'READY' });
    });

    test('az ütköző elem nem próbálkozik automatikusan tovább', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        await ob.flush(fixedTransport(conflict));

        c.advance(60 * 60 * 1000); // egy óra
        assert.deepEqual(ob.due(), [], 'feloldás nélkül nincs vak újrapróbálás');

        const r = await ob.flush(fixedTransport({ kind: 'ACK', serverVersion: 1 }));
        assert.equal(r.attempted, 0);
        assert.equal(ob.pendingCount(), 1, 'és nem is tűnhet el');
    });

    test('KEEP_LOCAL a friss kiszolgálóverzióra ültet át', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input({ version: 3 }));
        await ob.flush(fixedTransport(conflict));

        const rebased = ob.resolveConflict('cmd-1', 'KEEP_LOCAL')!;

        assert.equal(rebased.version, 9, 'a következő kísérlet ne ugyanabba a 409-be fusson');
        assert.equal(rebased.state, 'SYNC_PENDING');
        assert.deepEqual(rebased.payload, { status: 'STORED' }, 'a helyi munka megmarad');
        assert.equal(ob.pendingCount(), 1);
    });

    test('KEEP_SERVER csak kifejezett döntésre dobja el a helyi munkát', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        await ob.flush(fixedTransport(conflict));

        assert.equal(ob.resolveConflict('cmd-1', 'KEEP_SERVER'), null);
        assert.equal(ob.pendingCount(), 0);
    });

    test('nem ütköző elem nem oldható fel', () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        assert.throws(() => ob.resolveConflict('cmd-1', 'KEEP_LOCAL'), /nincs ütközésben/);
    });
});

describe('Visszalépő újrapróbálás — vihar nélkül', () => {
    test('a várakozás 2s-ről duplázódik, és 300s-nél megáll', () => {
        assert.equal(backoffMs(1), 2000);
        assert.equal(backoffMs(2), 4000);
        assert.equal(backoffMs(3), 8000);
        assert.equal(backoffMs(4), 16000);
        assert.equal(backoffMs(5), 32000);
        assert.equal(backoffMs(20), 300000);
    });

    test('a visszalépés lejárta előtt az elem nem esedékes', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        await ob.flush(fixedTransport({ kind: 'RETRYABLE', status: 500, message: 'hiba' }));

        c.advance(1000);
        assert.equal(ob.due().length, 0, 'túl korai újrapróbálás');

        c.advance(1500); // összesen 2,5s > 2s
        assert.equal(ob.due().length, 1);
    });

    test('a hitelesítési hiba nem indít újrapróbálási vihart', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        await ob.flush(fixedTransport({ kind: 'AUTH', status: 401 }));

        c.advance(60 * 60 * 1000);
        assert.deepEqual(ob.due(), [], 'újrahitelesítésig nincs próbálkozás');
        assert.equal(ob.pendingCount(), 1, 'de az adat megvan');

        // Sikeres belépés után viszont azonnal esedékes.
        assert.equal(ob.onReauthenticated(), 1);
        assert.equal(ob.due().length, 1);
    });

    test(`${MAX_ATTEMPTS} sikertelen kísérlet után végleges hiba — az adat MEGMARAD`, async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        const t = fixedTransport({ kind: 'RETRYABLE', status: 500, message: 'hiba' });

        for (let i = 0; i < MAX_ATTEMPTS; i++) {
            c.advance(BACKOFF_ADVANCE);
            await ob.flush(t);
        }

        const item = ob.get('cmd-1')!;
        assert.equal(item.state, 'SYNC_FAILED');
        assert.equal(item.attempts, MAX_ATTEMPTS);
        assert.equal(ob.pendingCount(), 1, 'a végleges hiba sem törölhet');
    });

    test('a végleg elakadt elem kézzel újraindítható', async () => {
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input());
        const t = fixedTransport({ kind: 'RETRYABLE', status: 500, message: 'hiba' });
        for (let i = 0; i < MAX_ATTEMPTS; i++) {
            c.advance(BACKOFF_ADVANCE);
            await ob.flush(t);
        }

        const revived = ob.retryFailed('cmd-1');
        assert.equal(revived.state, 'SYNC_PENDING');
        assert.equal(revived.attempts, 0);
        assert.equal(ob.due().length, 1);
    });
});

describe('HTTP-osztályozó — a hiányzó r.ok pótlása', () => {
    test('a szerződésszerű 200 ACK, a verzióval együtt', () => {
        const o = classifyHttp(200, { data: { id: 'x', version: 7 }, error: null });
        assert.equal(o.kind, 'ACK');
        assert.equal(o.kind === 'ACK' && o.serverVersion, 7);
    });

    test('a 200 `data` mező nélkül NEM siker', () => {
        // Pontosan ez az eset vezetett adatvesztéshez az eredeti kódban.
        assert.equal(classifyHttp(200, { valami: 'más' }).kind, 'INVALID_RESPONSE');
        assert.equal(classifyHttp(200, null).kind, 'INVALID_RESPONSE');
        assert.equal(classifyHttp(200, 'sima szöveg').kind, 'INVALID_RESPONSE');
    });

    test('a hibakódok besorolása', () => {
        assert.equal(classifyHttp(401, {}).kind, 'AUTH');
        assert.equal(classifyHttp(403, {}).kind, 'AUTH');
        assert.equal(classifyHttp(409, { version: 5 }).kind, 'CONFLICT');
        assert.equal(classifyHttp(422, { error: 'rossz' }).kind, 'REJECTED');
        assert.equal(classifyHttp(400, {}).kind, 'REJECTED');
        assert.equal(classifyHttp(429, {}).kind, 'RETRYABLE');
        assert.equal(classifyHttp(500, {}).kind, 'RETRYABLE');
        assert.equal(classifyHttp(503, {}).kind, 'RETRYABLE');
        assert.equal(classifyHttp(null, null).kind, 'RETRYABLE');
    });

    test('a 409 kiolvassa a kiszolgáló verzióját', () => {
        const o = classifyHttp(409, { version: 12, data: { status: 'READY' } });
        assert.equal(o.kind === 'CONFLICT' && o.serverVersion, 12);
        assert.deepEqual(o.kind === 'CONFLICT' ? o.serverPayload : null, { status: 'READY' });
    });

    test('a JSON nélküli 401 nem omlik össze', () => {
        assert.equal(classifyHttp(401, null).kind, 'AUTH');
    });
});

describe('Az eredeti hiba visszajátszása', () => {
    test('lejárt token mellett a módosítás NEM vész el', async () => {
        // AUD-P0-003 pontos forgatókönyve:
        //   1. a felhasználó módosít  2. a PUT 401-et ad JSON törzzsel
        //   3. az eredeti kódban a DIRTY.delete(id) lefutott → adatvesztés
        const c = clockAt(T0);
        const ob = new Outbox(c.now);
        ob.enqueue(input({ payload: { status: 'DELIVERED', signature: 'hash-abc' } }));

        // A kiszolgáló 401-et ad — és a törzs érvényes JSON, ahogy a Lexik JWT teszi.
        const outcome = classifyHttp(401, { code: 401, message: 'Expired JWT Token' });
        const r = await ob.flush(fixedTransport(outcome));

        assert.equal(ob.pendingCount(), 1, 'az átadási bejegyzés megmaradt');
        assert.deepEqual(r.confirmed, []);
        const item = ob.get('cmd-1')!;
        assert.deepEqual(item.payload, { status: 'DELIVERED', signature: 'hash-abc' });
        assert.match(item.lastError!, /hitelesítés/);

        // A friss belépésig az elem félre van téve, de nem veszett el.
        assert.equal(item.awaitingReauth, true);
        assert.deepEqual(ob.due(), []);

        // Újrahitelesítés után ugyanaz a kulcs megy fel — nem duplikálódik.
        assert.equal(ob.onReauthenticated(), 1);
        const r2 = await ob.flush(fixedTransport({ kind: 'ACK', serverVersion: 4 }));
        assert.deepEqual(r2.confirmed, ['cmd-1']);
        assert.equal(ob.pendingCount(), 0);
    });
});
