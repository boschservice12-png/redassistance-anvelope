/**
 * Fotóbizonyíték — valódi képbájtok, nem kapcsoló.
 *
 * Ez a modul az `AUD-P0-004` hibára válasz. Az eredeti felületen a fotó egy
 * boolean volt:
 *
 *   RF[f] = !RF[f];  … '<svg …/>Poză OK'
 *
 * Se fájl, se MIME-ellenőrzés, se méret, se hash. A „2/2 POZE" felirat
 * semmit nem bizonyított.
 *
 * Itt a bájtok és a belőlük számolt lenyomat a bizonyíték. A modul nem
 * tárol és nem tölt fel — a kimenete egy leíró, amely a kimenő sorba kerül,
 * és amelyről a `RealityProtocol` szerint csak annyi állítható, amennyi
 * igazolt: rögzítve, még nem archiválva.
 */

import type { TruthLevel } from '../domain/truth.ts';

// ─────────────────────────────────────────────────────────────────────────
// Megkötések
// ─────────────────────────────────────────────────────────────────────────

export interface PhotoConstraints {
    readonly allowedMime: readonly string[];
    readonly maxBytes: number;
    readonly minBytes: number;
    readonly minWidth: number;
    readonly minHeight: number;
}

/**
 * Alapértelmezés műhelyi telefonra. A minimumok azt zárják ki, hogy egy
 * néhány bájtos placeholder vagy egy bélyegkép fotónak számítson.
 */
export const DEFAULT_PHOTO_CONSTRAINTS: PhotoConstraints = {
    allowedMime: ['image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 12 * 1024 * 1024,
    minBytes: 8 * 1024,
    minWidth: 640,
    minHeight: 480,
};

// ─────────────────────────────────────────────────────────────────────────
// Bemenet és kimenet
// ─────────────────────────────────────────────────────────────────────────

/** Amit a felület átad: a fájl tényleges jellemzői. */
export interface PhotoInput {
    readonly mime: string;
    readonly bytes: number;
    readonly width: number;
    readonly height: number;
    /** UTC ISO — a rögzítés pillanata az eszközön. */
    readonly capturedAt: string;
}

/** A rögzítés körülményei. Mind a munkamenetből, nem a kérésből. */
export interface PhotoContext {
    readonly evidenceId: string;
    readonly tenantId: string;
    readonly actorId: string;
    readonly role: string;
    readonly deviceId: string;
    readonly workOrderId: string;
    readonly setId: string;
    /** Mire szolgál a kép: `intake`, `mounting`, `defect`… */
    readonly purpose: string;
    readonly now: Date;
}

export interface PhotoEvidence {
    readonly evidenceId: string;
    readonly sha256: string;
    readonly mime: string;
    readonly bytes: number;
    readonly width: number;
    readonly height: number;
    readonly capturedAt: string;
    readonly registeredAt: string;
    readonly tenantId: string;
    readonly actorId: string;
    readonly role: string;
    readonly deviceId: string;
    readonly workOrderId: string;
    readonly setId: string;
    readonly purpose: string;
    /**
     * Eszköz rögzítette → OBSERVED. Ennél többet a feltöltés
     * visszaigazolásáig nem állíthatunk.
     */
    readonly truth: TruthLevel;
    readonly syncState: 'LOCAL_SAVED';
}

export type PhotoRejectCode =
    | 'MIME_NOT_ALLOWED'
    | 'TOO_SMALL'
    | 'TOO_LARGE'
    | 'RESOLUTION_TOO_LOW'
    | 'DIMENSIONS_INVALID'
    | 'TIMESTAMP_INVALID'
    | 'FUTURE_TIMESTAMP'
    | 'HASH_INVALID'
    | 'DUPLICATE';

export type PhotoResult =
    | { readonly ok: true; readonly evidence: PhotoEvidence }
    | { readonly ok: false; readonly code: PhotoRejectCode; readonly message: string };

const SHA256_HEX = /^[0-9a-f]{64}$/;

// ─────────────────────────────────────────────────────────────────────────
// Létrehozás
// ─────────────────────────────────────────────────────────────────────────

/**
 * Bizonyíték-leíró előállítása. A lenyomatot a hívó számolja (böngészőben
 * `crypto.subtle`, tesztben `node:crypto`) — így a modul futtatható
 * mindkét oldalon, és a hash-számítás cserélhető marad.
 *
 * @param knownHashes már rögzített lenyomatok. Ugyanaz a kép kétszer nem
 *        két bizonyíték: a duplikátum elfedné, hogy egy kötelező felvétel
 *        valójában elmaradt.
 */
export function createPhotoEvidence(
    input: PhotoInput,
    sha256: string,
    ctx: PhotoContext,
    constraints: PhotoConstraints = DEFAULT_PHOTO_CONSTRAINTS,
    knownHashes: ReadonlySet<string> = new Set(),
): PhotoResult {
    if (!SHA256_HEX.test(sha256)) {
        return { ok: false, code: 'HASH_INVALID', message: 'a lenyomat nem 64 jegyű hex' };
    }

    if (!constraints.allowedMime.includes(input.mime)) {
        return { ok: false, code: 'MIME_NOT_ALLOWED', message: `nem engedélyezett formátum: ${input.mime}` };
    }

    if (!Number.isFinite(input.bytes) || input.bytes < constraints.minBytes) {
        return {
            ok: false,
            code: 'TOO_SMALL',
            message: `a fájl túl kicsi (${input.bytes} bájt) — valódi felvétel kell`,
        };
    }
    if (input.bytes > constraints.maxBytes) {
        return { ok: false, code: 'TOO_LARGE', message: `a fájl túl nagy (${input.bytes} bájt)` };
    }

    if (
        !Number.isInteger(input.width) || !Number.isInteger(input.height) ||
        input.width <= 0 || input.height <= 0
    ) {
        return { ok: false, code: 'DIMENSIONS_INVALID', message: 'érvénytelen képméret' };
    }
    // Álló és fekvő tájolás egyaránt megengedett: a hosszabbik és a
    // rövidebbik oldalt hasonlítjuk a küszöbhöz, nem a nyers width/height-et.
    const longSide = Math.max(input.width, input.height);
    const shortSide = Math.min(input.width, input.height);
    const minLong = Math.max(constraints.minWidth, constraints.minHeight);
    const minShort = Math.min(constraints.minWidth, constraints.minHeight);
    if (longSide < minLong || shortSide < minShort) {
        return {
            ok: false,
            code: 'RESOLUTION_TOO_LOW',
            message: `${input.width}×${input.height} — a felbontás nem elég a dokumentáláshoz`,
        };
    }

    const captured = Date.parse(input.capturedAt);
    if (Number.isNaN(captured)) {
        return { ok: false, code: 'TIMESTAMP_INVALID', message: 'értelmezhetetlen rögzítési időbélyeg' };
    }
    if (captured > ctx.now.getTime()) {
        return { ok: false, code: 'FUTURE_TIMESTAMP', message: 'jövőbeli rögzítési időbélyeg' };
    }

    if (knownHashes.has(sha256)) {
        return {
            ok: false,
            code: 'DUPLICATE',
            message: 'ez a felvétel már rögzítve van — készíts újat a hiányzó nézetről',
        };
    }

    return {
        ok: true,
        evidence: {
            evidenceId: ctx.evidenceId,
            sha256,
            mime: input.mime,
            bytes: input.bytes,
            width: input.width,
            height: input.height,
            capturedAt: input.capturedAt,
            registeredAt: ctx.now.toISOString(),
            tenantId: ctx.tenantId,
            actorId: ctx.actorId,
            role: ctx.role,
            deviceId: ctx.deviceId,
            workOrderId: ctx.workOrderId,
            setId: ctx.setId,
            purpose: ctx.purpose,
            truth: 'OBSERVED',
            syncState: 'LOCAL_SAVED',
        },
    };
}

/**
 * Teljesült-e a kötelező felvételkészlet.
 *
 * Külön függvény, mert a „2/2 POZE" felirat korábban a felület saját
 * számlálójából jött. A kötelező nézeteket a politika írja elő, és a
 * meglétüket a rögzített bizonyítékokból kell megállapítani — nem abból,
 * hányszor nyomtak gombot.
 */
export function missingPhotoPurposes(
    required: readonly string[],
    captured: readonly PhotoEvidence[],
): readonly string[] {
    const have = new Set(captured.map((e) => e.purpose));
    return required.filter((p) => !have.has(p));
}
