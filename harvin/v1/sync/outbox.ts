/**
 * Kimenő sor (outbox) — a néma adatvesztés ellenszere.
 *
 * Ez a modul az `AUD-P0-003` hibára válasz. Az eredeti demonstrátorban:
 *
 *   const _send=(m,p,b)=>fetch(…).then(r=>r.json());          // nincs r.ok
 *   try{ await …upsert(…); DIRTY.delete(id) }catch(e){}       // néma
 *
 * Egy 401 JSON törzzsel érkezik, tehát a promise feloldódik, a
 * `DIRTY.delete(id)` lefut, és a módosítás eltűnik — figyelmeztetés nélkül.
 *
 * Az itt következő szabály egyetlen mondatban:
 *
 *   >>> Kizárólag ELLENŐRZÖTT szerveroldali visszaigazolás üríti a sort. <<<
 *
 * Minden más kimenetel — 401, 403, 409, 422, 429, 5xx, időtúllépés,
 * hálózati hiba, sőt a séma nélküli 200 is — megtartja az elemet, és
 * láthatóvá teszi a hibát. Elnyelt hiba nincs.
 */

// ─────────────────────────────────────────────────────────────────────────
// Állapotok
// ─────────────────────────────────────────────────────────────────────────

export const SYNC_STATES = [
    'LOCAL_SAVED', // helyben rögzítve, még nem indult kísérlet
    'SYNC_PENDING', // kísérlet folyamatban vagy újrapróbálásra vár
    'SYNC_CONFIRMED', // a kiszolgáló visszaigazolta — CSAK ekkor ürül a sor
    'SYNC_FAILED', // végleges hiba, emberi beavatkozás kell; az elem MEGMARAD
    'SYNC_CONFLICT', // verzióütközés; feloldás nélkül nincs írás
] as const;

export type SyncState = (typeof SYNC_STATES)[number];

export interface OutboxItem {
    /** Stabil azonosító = idempotencia-kulcs. Ugyanaz a kulcs egy eredmény. */
    readonly id: string;
    readonly entityId: string;
    readonly payload: unknown;
    /** A kliens által ismert verzió — ebből lesz a 409 (9. szabály). */
    readonly version: number;
    readonly correlationId: string;
    readonly createdAt: string;
    state: SyncState;
    attempts: number;
    lastError: string | null;
    /** UTC ISO; `null`, ha nincs ütemezett újrapróbálás. */
    nextRetryAt: string | null;
    /** Ütközésnél a kiszolgáló friss rekordja — a felhasználó ezt látja. */
    serverPayload: unknown | null;
    serverVersion: number | null;
    /**
     * 401/403 után igaz. Amíg áll, az elem nem esedékes: a vak ismétlés
     * lejárt tokennel csak kérésvihart termelne. A sikeres újrahitelesítés
     * (`onReauthenticated`) oldja fel.
     */
    awaitingReauth: boolean;
}

// ─────────────────────────────────────────────────────────────────────────
// A szállítóréteg kimenetele
// ─────────────────────────────────────────────────────────────────────────

/**
 * A szállító NEM adhat vissza nyers `fetch` promise-t. Osztályoznia kell,
 * mert a besorolásból következik, hogy az elem maradhat-e a sorban.
 */
export type TransportOutcome =
    /** 2xx + érvényes séma. Az EGYETLEN kimenetel, amely üríti a sort. */
    | { readonly kind: 'ACK'; readonly serverVersion: number }
    /** 409 — a kiszolgáló verziója eltér. Nincs csendes felülírás. */
    | { readonly kind: 'CONFLICT'; readonly serverVersion: number; readonly serverPayload: unknown }
    /** 400/422 — a törzs hibás. Újrapróbálás értelmetlen, de az adat megmarad. */
    | { readonly kind: 'REJECTED'; readonly status: number; readonly message: string }
    /** 401/403 — hitelesítés/jogosultság. Újrahitelesítésig nincs próbálkozás. */
    | { readonly kind: 'AUTH'; readonly status: number }
    /** 429/5xx/időtúllépés/hálózat — átmeneti, visszalépő újrapróbálás. */
    | { readonly kind: 'RETRYABLE'; readonly status: number | null; readonly message: string }
    /** 2xx, de a válasz nem felel meg a szerződésnek. Nem tekintjük sikernek. */
    | { readonly kind: 'INVALID_RESPONSE'; readonly message: string };

export type Transport = (item: OutboxItem) => Promise<TransportOutcome>;

// ─────────────────────────────────────────────────────────────────────────
// Visszalépő újrapróbálás
// ─────────────────────────────────────────────────────────────────────────

/** 2s, 4s, 8s, 16s, 32s … 300s-nél megáll. Nincs újrapróbálási vihar. */
export const BACKOFF_BASE_MS = 2000;
export const BACKOFF_CAP_MS = 300_000;
/** Ennyi sikertelen kísérlet után emberi beavatkozás kell — de az adat marad. */
export const MAX_ATTEMPTS = 8;

export function backoffMs(attempts: number): number {
    if (attempts < 1) return BACKOFF_BASE_MS;
    const raw = BACKOFF_BASE_MS * 2 ** (attempts - 1);
    return Math.min(raw, BACKOFF_CAP_MS);
}

// ─────────────────────────────────────────────────────────────────────────
// A sor
// ─────────────────────────────────────────────────────────────────────────

export interface EnqueueInput {
    readonly id: string;
    readonly entityId: string;
    readonly payload: unknown;
    readonly version: number;
    readonly correlationId: string;
}

export interface FlushReport {
    readonly attempted: number;
    readonly confirmed: readonly string[];
    readonly retained: readonly string[];
    readonly conflicts: readonly string[];
    readonly failed: readonly string[];
}

/** Óra befecskendezve, hogy a visszalépés determinisztikusan tesztelhető legyen. */
export type Clock = () => Date;

export class Outbox {
    private readonly items = new Map<string, OutboxItem>();
    private readonly clock: Clock;

    constructor(clock: Clock) {
        this.clock = clock;
    }

    /**
     * Beszúrás. Idempotens: ugyanaz az `id` NEM hoz létre második elemet
     * (8. szabály — a kétszeri kattintás ne csináljon két dolgot).
     */
    enqueue(input: EnqueueInput): OutboxItem {
        const existing = this.items.get(input.id);
        if (existing) return existing;

        const item: OutboxItem = {
            id: input.id,
            entityId: input.entityId,
            payload: input.payload,
            version: input.version,
            correlationId: input.correlationId,
            createdAt: this.clock().toISOString(),
            state: 'LOCAL_SAVED',
            attempts: 0,
            lastError: null,
            nextRetryAt: null,
            serverPayload: null,
            serverVersion: null,
            awaitingReauth: false,
        };
        this.items.set(item.id, item);
        return item;
    }

    /** Minden nyitott elem — a megerősítettek már nincsenek a sorban. */
    all(): readonly OutboxItem[] {
        return [...this.items.values()];
    }

    get(id: string): OutboxItem | undefined {
        return this.items.get(id);
    }

    /** A felületen megjelenő szám. Pontosnak kell lennie. */
    pendingCount(): number {
        return this.items.size;
    }

    /**
     * Most esedékes elemek. Az ütközésre és a hitelesítésre váró elemek
     * NEM esedékesek: emberi lépés kell hozzájuk, a vak újrapróbálás
     * csak zajt termelne.
     */
    due(): readonly OutboxItem[] {
        const now = this.clock().getTime();
        return this.all().filter((i) => {
            if (i.state === 'SYNC_CONFLICT') return false;
            if (i.state === 'SYNC_FAILED') return false;
            if (i.awaitingReauth) return false;
            if (i.nextRetryAt === null) return true;
            return Date.parse(i.nextRetryAt) <= now;
        });
    }

    /**
     * Sikeres újrahitelesítés után hívandó. A 401/403 miatt félretett elemek
     * újra esedékessé válnak — ugyanazzal az idempotencia-kulccsal, tehát a
     * kiszolgálón egy eredmény és egy auditbejegyzés keletkezik.
     */
    onReauthenticated(): number {
        let freed = 0;
        for (const item of this.items.values()) {
            if (!item.awaitingReauth) continue;
            item.awaitingReauth = false;
            item.attempts = 0;
            item.lastError = null;
            item.nextRetryAt = null;
            freed++;
        }
        return freed;
    }

    /**
     * Egy kör. Minden kimenetelt osztályozunk; hibát nem nyelünk el.
     *
     * A `transport` dobása sem vezethet adatvesztéshez: azt is átmeneti
     * hibaként kezeljük, és az elem marad.
     */
    async flush(transport: Transport): Promise<FlushReport> {
        const confirmed: string[] = [];
        const retained: string[] = [];
        const conflicts: string[] = [];
        const failed: string[] = [];
        const batch = this.due();

        for (const item of batch) {
            item.state = 'SYNC_PENDING';
            item.attempts++;

            let outcome: TransportOutcome;
            try {
                outcome = await transport(item);
            } catch (e) {
                // A szállító dobott. Ez is átmeneti hiba — az elem marad.
                outcome = {
                    kind: 'RETRYABLE',
                    status: null,
                    message: e instanceof Error ? e.message : String(e),
                };
            }

            switch (outcome.kind) {
                case 'ACK': {
                    // Az EGYETLEN ág, amely eltávolítja az elemet.
                    item.state = 'SYNC_CONFIRMED';
                    item.serverVersion = outcome.serverVersion;
                    item.lastError = null;
                    item.nextRetryAt = null;
                    this.items.delete(item.id);
                    confirmed.push(item.id);
                    break;
                }
                case 'CONFLICT': {
                    item.state = 'SYNC_CONFLICT';
                    item.serverVersion = outcome.serverVersion;
                    item.serverPayload = outcome.serverPayload;
                    item.lastError = `409 CONFLICT (kiszolgáló verziója: ${outcome.serverVersion})`;
                    item.nextRetryAt = null; // feloldásig nincs újrapróbálás
                    conflicts.push(item.id);
                    retained.push(item.id);
                    break;
                }
                case 'REJECTED': {
                    // A törzs hibás: az ismétlés ugyanezt adná. Az adat marad,
                    // hogy a felhasználó javíthassa vagy exportálhassa.
                    item.state = 'SYNC_FAILED';
                    item.lastError = `HTTP ${outcome.status}: ${outcome.message}`;
                    item.nextRetryAt = null;
                    failed.push(item.id);
                    retained.push(item.id);
                    break;
                }
                case 'AUTH': {
                    // Újrahitelesítésig nincs értelme próbálkozni: a jelölés
                    // kiveszi az elemet az esedékesek közül, de a sorból NEM.
                    item.state = 'SYNC_PENDING';
                    item.awaitingReauth = true;
                    item.lastError = `HTTP ${outcome.status}: hitelesítés szükséges`;
                    item.nextRetryAt = null;
                    retained.push(item.id);
                    break;
                }
                case 'INVALID_RESPONSE': {
                    // 2xx, de nem szerződésszerű. Sikernek venni hamis siker lenne.
                    item.state = 'SYNC_PENDING';
                    item.lastError = `érvénytelen válasz: ${outcome.message}`;
                    item.nextRetryAt = this.scheduleRetry(item);
                    retained.push(item.id);
                    break;
                }
                case 'RETRYABLE': {
                    item.lastError = outcome.status
                        ? `HTTP ${outcome.status}: ${outcome.message}`
                        : outcome.message;
                    if (item.attempts >= MAX_ATTEMPTS) {
                        item.state = 'SYNC_FAILED';
                        item.nextRetryAt = null;
                        failed.push(item.id);
                    } else {
                        item.state = 'SYNC_PENDING';
                        item.nextRetryAt = this.scheduleRetry(item);
                    }
                    retained.push(item.id);
                    break;
                }
            }
        }

        return { attempted: batch.length, confirmed, retained, conflicts, failed };
    }

    private scheduleRetry(item: OutboxItem): string {
        return new Date(this.clock().getTime() + backoffMs(item.attempts)).toISOString();
    }

    /**
     * Ütközés feloldása. Csendes „utolsó írás nyer" nincs: a hívónak
     * választania kell, és a döntés nyomot hagy.
     *
     *  - `KEEP_LOCAL`  — a helyi törzs megy újra, a kiszolgáló verziójával
     *  - `KEEP_SERVER` — a helyi módosítást elvetjük (kifejezett döntés)
     */
    resolveConflict(id: string, resolution: 'KEEP_LOCAL' | 'KEEP_SERVER'): OutboxItem | null {
        const item = this.items.get(id);
        if (!item) throw new Error(`ismeretlen kimenő elem: ${id}`);
        if (item.state !== 'SYNC_CONFLICT') {
            throw new Error(`a(z) ${id} elem nincs ütközésben (${item.state})`);
        }

        if (resolution === 'KEEP_SERVER') {
            this.items.delete(id);
            return null;
        }

        // A friss kiszolgálóverzióval próbáljuk újra — így a következő
        // kísérlet nem ütközik ugyanabba a 409-be.
        const rebased: OutboxItem = {
            ...item,
            version: item.serverVersion ?? item.version,
            state: 'SYNC_PENDING',
            attempts: 0,
            lastError: null,
            nextRetryAt: null,
            serverPayload: null,
            serverVersion: null,
        };
        this.items.set(id, rebased);
        return rebased;
    }

    /** Végleg elakadt elem kézi újraindítása — kifejezett felhasználói lépés. */
    retryFailed(id: string): OutboxItem {
        const item = this.items.get(id);
        if (!item) throw new Error(`ismeretlen kimenő elem: ${id}`);
        if (item.state !== 'SYNC_FAILED') {
            throw new Error(`a(z) ${id} elem nem végleges hibás (${item.state})`);
        }
        item.state = 'SYNC_PENDING';
        item.attempts = 0;
        item.lastError = null;
        item.nextRetryAt = null;
        item.awaitingReauth = false;
        return item;
    }
}

// ─────────────────────────────────────────────────────────────────────────
// HTTP-válasz osztályozó
// ─────────────────────────────────────────────────────────────────────────

/**
 * Ez a függvény pótolja a demonstrátor hiányzó `r.ok` ellenőrzését.
 * Egy 200-as válasz is csak akkor `ACK`, ha a törzs szerződésszerű.
 *
 * @param status HTTP státusz, vagy `null` hálózati hiba / időtúllépés esetén
 * @param body   értelmezett törzs, vagy `null`, ha nem volt JSON
 */
export function classifyHttp(status: number | null, body: unknown): TransportOutcome {
    if (status === null) {
        return { kind: 'RETRYABLE', status: null, message: 'hálózati hiba vagy időtúllépés' };
    }

    if (status === 401 || status === 403) return { kind: 'AUTH', status };

    if (status === 409) {
        const rec = asRecord(body);
        const serverVersion = typeof rec?.['version'] === 'number' ? rec['version'] : -1;
        return { kind: 'CONFLICT', serverVersion, serverPayload: rec?.['data'] ?? null };
    }

    if (status === 429 || status >= 500) {
        return { kind: 'RETRYABLE', status, message: 'a kiszolgáló átmenetileg nem tud írni' };
    }

    if (status >= 400) {
        const rec = asRecord(body);
        const msg = typeof rec?.['error'] === 'string' ? rec['error'] : 'elutasított törzs';
        return { kind: 'REJECTED', status, message: msg };
    }

    // 2xx — a szerződés ellenőrzése. A puszta státusz nem elég.
    const rec = asRecord(body);
    if (!rec || !('data' in rec)) {
        return { kind: 'INVALID_RESPONSE', message: 'a válaszból hiányzik a `data` mező' };
    }
    const data = asRecord(rec['data']);
    const serverVersion = typeof data?.['version'] === 'number' ? data['version'] : 0;
    return { kind: 'ACK', serverVersion };
}

function asRecord(v: unknown): Record<string, unknown> | null {
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
}
