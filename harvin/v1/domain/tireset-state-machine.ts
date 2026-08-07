/**
 * GumiWorkflow állapotgép — a gumiszett hivatalos életciklusa.
 *
 * Fejlesztési kontroll 5. szabály: az állapot nem mező. A státusz nem
 * írható közvetlenül, csak nevesített átmeneten át. Ami nincs az
 * átmenettáblában, az tiltott — nincs külön „engedélyezett" lista.
 *
 * Az átmenettábla önmagában nem elég: a hívó oldalnak egyetlen
 * tranzakcióban kell elvégeznie az állapotváltást és az auditbejegyzést
 * (4. szabály). Ez a modul a *döntést* adja, nem a perzisztenciát.
 */

import type { TruthLevel } from './truth.ts';

export const TIRE_SET_STATES = [
    'RECEIVED',
    'STORAGE_PENDING',
    'STORED',
    'EVALUATION_PENDING',
    'EVALUATED',
    'READY',
    'RESERVED',
    'PICK_REQUESTED',
    'PICKED',
    'MOUNTING_IN_PROGRESS',
    'QUALITY_CHECK_PENDING',
    'DELIVERY_PENDING',
    'DELIVERED',
    'NO_DEPOSIT',
    'DOCUMENT_SUPPLEMENT_REQUIRED',
    'TECHNICAL_REWORK_REQUIRED',
    'NO_SHOW_RESTORE_REQUIRED',
    'SCRAP_REVIEW',
    'SCRAPPED',
    'ABANDONMENT_REVIEW',
] as const;

export type TireSetState = (typeof TIRE_SET_STATES)[number];

export const ROLES = [
    'ROLE_WORKER', // mecanic — csak jelentést fűzhet, hivatalos rekordot nem ír
    'ROLE_RECEPTION', // recepție — a hivatalos rekord gazdája
    'ROLE_STOREKEEPER', // depozitar
    'ROLE_MANAGER',
    'ROLE_ADMIN',
] as const;

export type Role = (typeof ROLES)[number];

/**
 * Egy bizonyítékkövetelmény: milyen kulcsú tény kell, és legalább milyen
 * igazságszinten. A boolean „megvolt a kattintás" nem bizonyíték.
 */
export interface EvidenceRequirement {
    readonly key: string;
    readonly minTruth: TruthLevel;
}

export interface Transition {
    readonly command: string;
    readonly from: TireSetState;
    readonly to: TireSetState;
    readonly allowedRoles: readonly Role[];
    readonly requiredEvidence: readonly EvidenceRequirement[];
    /** Audit művelet neve — a bejegyzés az átmenettel egy tranzakcióban születik. */
    readonly auditAction: string;
    /**
     * Megfordítható-e. A visszafordíthatatlan átmenet (SCRAPPED, DELIVERED)
     * magasabb bizonyítéki és jogosultsági küszöböt kap.
     */
    readonly reversible: boolean;
}

const OBS: TruthLevel = 'OBSERVED';
const VAL: TruthLevel = 'VALIDATED_LOCAL';
const HUM: TruthLevel = 'HUMAN_CONFIRMED';

export const TRANSITIONS: readonly Transition[] = [
    {
        command: 'REGISTER_INTAKE',
        from: 'RECEIVED',
        to: 'STORAGE_PENDING',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'setQr.decoded', minTruth: OBS },
            { key: 'intake.photo', minTruth: OBS },
        ],
        auditAction: 'SET_INTAKE_REGISTERED',
        reversible: true,
    },
    {
        // Kettős szkennelés: a szett és a polc kódja is valódi dekódolásból.
        command: 'STORE_SET',
        from: 'STORAGE_PENDING',
        to: 'STORED',
        allowedRoles: ['ROLE_STOREKEEPER', 'ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'setQr.decoded', minTruth: OBS },
            { key: 'locQr.decoded', minTruth: OBS },
            { key: 'storage.slotFree', minTruth: VAL },
        ],
        auditAction: 'SET_STORED',
        reversible: true,
    },
    {
        command: 'REQUEST_EVALUATION',
        from: 'STORED',
        to: 'EVALUATION_PENDING',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [],
        auditAction: 'EVALUATION_REQUESTED',
        reversible: true,
    },
    {
        // Négy futómélység-mérés kerékpozícióhoz kötve + DOT gumiabroncsonként.
        command: 'SUBMIT_EVALUATION',
        from: 'EVALUATION_PENDING',
        to: 'EVALUATED',
        allowedRoles: ['ROLE_WORKER', 'ROLE_STOREKEEPER', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'measurement.treadDepth.x4', minTruth: OBS },
            { key: 'measurement.dot.x4', minTruth: OBS },
        ],
        auditAction: 'EVALUATION_SUBMITTED',
        reversible: true,
    },
    {
        command: 'MARK_READY',
        from: 'EVALUATED',
        to: 'READY',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'evaluation.confirmed', minTruth: HUM }],
        auditAction: 'SET_MARKED_READY',
        reversible: true,
    },
    {
        // Csak READY szett kerülhet automatikus foglalásba (T-48).
        command: 'RESERVE_FOR_APPOINTMENT',
        from: 'READY',
        to: 'RESERVED',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'appointment.confirmed', minTruth: VAL }],
        auditAction: 'SET_RESERVED',
        reversible: true,
    },
    {
        command: 'REQUEST_PICK',
        from: 'RESERVED',
        to: 'PICK_REQUESTED',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [],
        auditAction: 'PICK_REQUESTED',
        reversible: true,
    },
    {
        // A kiadott kérés önmagában NEM PICKED — valódi szkennelés kell.
        command: 'CONFIRM_PICK',
        from: 'PICK_REQUESTED',
        to: 'PICKED',
        allowedRoles: ['ROLE_STOREKEEPER', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'setQr.decoded', minTruth: OBS },
            { key: 'locQr.decoded', minTruth: OBS },
        ],
        auditAction: 'PICK_CONFIRMED',
        reversible: false,
    },
    {
        command: 'START_MOUNTING',
        from: 'PICKED',
        to: 'MOUNTING_IN_PROGRESS',
        allowedRoles: ['ROLE_WORKER', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'assignment.active', minTruth: VAL }],
        auditAction: 'MOUNTING_STARTED',
        reversible: true,
    },
    {
        // A dolgozó jelentése nem minőség — csak a következő állapotba visz.
        command: 'SUBMIT_MOUNTING_REPORT',
        from: 'MOUNTING_IN_PROGRESS',
        to: 'QUALITY_CHECK_PENDING',
        allowedRoles: ['ROLE_WORKER', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'mounting.photo', minTruth: OBS },
            { key: 'torque.finalCheck', minTruth: OBS },
        ],
        auditAction: 'MOUNTING_REPORTED',
        reversible: true,
    },
    {
        command: 'CONFIRM_QUALITY',
        from: 'QUALITY_CHECK_PENDING',
        to: 'DELIVERY_PENDING',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'quality.confirmed', minTruth: HUM }],
        auditAction: 'QUALITY_CONFIRMED',
        reversible: true,
    },
    {
        // Az aláírás rögzítése és az átadás commit-ja két külön dolog.
        command: 'DELIVER',
        from: 'DELIVERY_PENDING',
        to: 'DELIVERED',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'signature.hash', minTruth: OBS },
            { key: 'delivery.authorized', minTruth: HUM },
        ],
        auditAction: 'SET_DELIVERED',
        reversible: false,
    },

    // ── Kivételági átmenetek ────────────────────────────────────────────
    {
        // Hiányzó papír: a fizikai munka folytatódhat, a lezárás nem.
        command: 'FLAG_DOCUMENT_SUPPLEMENT',
        from: 'QUALITY_CHECK_PENDING',
        to: 'DOCUMENT_SUPPLEMENT_REQUIRED',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_MANAGER', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'document.missingList', minTruth: VAL }],
        auditAction: 'DOCUMENT_SUPPLEMENT_REQUIRED',
        reversible: true,
    },
    {
        command: 'RESOLVE_DOCUMENT_SUPPLEMENT',
        from: 'DOCUMENT_SUPPLEMENT_REQUIRED',
        to: 'DELIVERY_PENDING',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'document.supplied', minTruth: HUM }],
        auditAction: 'DOCUMENT_SUPPLEMENT_RESOLVED',
        reversible: true,
    },
    {
        // Műszaki hiba: az érintett szakasz blokkolva.
        command: 'FLAG_TECHNICAL_REWORK',
        from: 'QUALITY_CHECK_PENDING',
        to: 'TECHNICAL_REWORK_REQUIRED',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_MANAGER', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'defect.observation', minTruth: OBS }],
        auditAction: 'TECHNICAL_REWORK_REQUIRED',
        reversible: true,
    },
    {
        command: 'RESUME_AFTER_REWORK',
        from: 'TECHNICAL_REWORK_REQUIRED',
        to: 'MOUNTING_IN_PROGRESS',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'rework.authorized', minTruth: HUM }],
        auditAction: 'REWORK_AUTHORIZED',
        reversible: true,
    },
    {
        // Meg nem jelenés: a kiszedett szettet vissza kell tárolni.
        command: 'FLAG_NO_SHOW',
        from: 'PICKED',
        to: 'NO_SHOW_RESTORE_REQUIRED',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [],
        auditAction: 'NO_SHOW_FLAGGED',
        reversible: true,
    },
    {
        // Visszatárolás új LocQR bizonyítékkal — a régi hely már nem érvényes.
        command: 'RESTORE_AFTER_NO_SHOW',
        from: 'NO_SHOW_RESTORE_REQUIRED',
        to: 'STORED',
        allowedRoles: ['ROLE_STOREKEEPER', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'setQr.decoded', minTruth: OBS },
            { key: 'locQr.decoded', minTruth: OBS },
            { key: 'storage.slotFree', minTruth: VAL },
        ],
        auditAction: 'SET_RESTORED',
        reversible: true,
    },
    {
        command: 'FLAG_NO_DEPOSIT',
        from: 'RECEIVED',
        to: 'NO_DEPOSIT',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_ADMIN'],
        requiredEvidence: [],
        auditAction: 'NO_DEPOSIT_FLAGGED',
        reversible: true,
    },
    {
        command: 'OPEN_SCRAP_REVIEW',
        from: 'EVALUATED',
        to: 'SCRAP_REVIEW',
        allowedRoles: ['ROLE_RECEPTION', 'ROLE_MANAGER', 'ROLE_ADMIN'],
        requiredEvidence: [{ key: 'defect.observation', minTruth: OBS }],
        auditAction: 'SCRAP_REVIEW_OPENED',
        reversible: true,
    },
    {
        // Visszafordíthatatlan és tulajdonjogot érint: csak vezetői hatáskör,
        // dokumentált ügyfél-hozzájárulással.
        command: 'CONFIRM_SCRAP',
        from: 'SCRAP_REVIEW',
        to: 'SCRAPPED',
        allowedRoles: ['ROLE_MANAGER', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'customer.scrapConsent', minTruth: HUM },
            { key: 'scrap.authorized', minTruth: HUM },
        ],
        auditAction: 'SET_SCRAPPED',
        reversible: false,
    },
    {
        // Elhagyottnak minősítés CSAK felülvizsgálati állapotba vezet.
        // A tulajdonjog átszállása jogi jóváhagyás nélkül nem modellezhető —
        // lásd INTEGRATION_BLOCKERS.md (BLOCKED – LEGAL APPROVAL REQUIRED).
        command: 'OPEN_ABANDONMENT_REVIEW',
        from: 'STORED',
        to: 'ABANDONMENT_REVIEW',
        allowedRoles: ['ROLE_MANAGER', 'ROLE_ADMIN'],
        requiredEvidence: [
            { key: 'notification.documentedAttempts', minTruth: VAL },
            { key: 'contract.abandonmentClause', minTruth: HUM },
        ],
        auditAction: 'ABANDONMENT_REVIEW_OPENED',
        reversible: true,
    },
];

// ─────────────────────────────────────────────────────────────────────────
// Kiértékelés
// ─────────────────────────────────────────────────────────────────────────

export interface TransitionAttempt {
    readonly from: string;
    readonly command: string;
    readonly role: string;
    /** A rendelkezésre álló bizonyítékok: kulcs → elért igazságszint. */
    readonly evidence: Readonly<Record<string, TruthLevel>>;
}

export type TransitionDenialCode =
    | 'UNKNOWN_STATE'
    | 'UNKNOWN_ROLE'
    | 'ILLEGAL_TRANSITION'
    | 'ROLE_FORBIDDEN'
    | 'EVIDENCE_MISSING'
    | 'EVIDENCE_TOO_WEAK';

export type TransitionResult =
    | { readonly ok: true; readonly to: TireSetState; readonly auditAction: string; readonly reversible: boolean }
    | { readonly ok: false; readonly code: TransitionDenialCode; readonly message: string };

const TRUTH_ORDER: readonly TruthLevel[] = [
    'REPORTED',
    'OBSERVED',
    'VALIDATED_LOCAL',
    'HUMAN_CONFIRMED',
    'SERVER_COMMITTED',
];

function isKnownState(s: string): s is TireSetState {
    return (TIRE_SET_STATES as readonly string[]).includes(s);
}

function isKnownRole(r: string): r is Role {
    return (ROLES as readonly string[]).includes(r);
}

/**
 * Engedélyezett-e az átmenet. Ismeretlen állapotot és ismeretlen parancsot
 * elutasítunk — a tábrán kívül nincs átjárás.
 *
 * A hívó ezt a döntést egyetlen tranzakcióban használja fel az
 * auditbejegyzéssel együtt; sikertelen átmenethez auditbejegyzés nem
 * keletkezhet (4. szabály).
 */
export function evaluateTransition(attempt: TransitionAttempt): TransitionResult {
    if (!isKnownState(attempt.from)) {
        return { ok: false, code: 'UNKNOWN_STATE', message: `ismeretlen kiinduló állapot: ${attempt.from}` };
    }
    if (!isKnownRole(attempt.role)) {
        return { ok: false, code: 'UNKNOWN_ROLE', message: `ismeretlen szerepkör: ${attempt.role}` };
    }

    const t = TRANSITIONS.find((x) => x.command === attempt.command && x.from === attempt.from);
    if (!t) {
        return {
            ok: false,
            code: 'ILLEGAL_TRANSITION',
            message: `a(z) ${attempt.command} parancs nem értelmezett a(z) ${attempt.from} állapotban`,
        };
    }

    if (!t.allowedRoles.includes(attempt.role)) {
        return {
            ok: false,
            code: 'ROLE_FORBIDDEN',
            message: `a(z) ${attempt.role} szerepkör nem hajthatja végre: ${attempt.command}`,
        };
    }

    for (const req of t.requiredEvidence) {
        const actual = attempt.evidence[req.key];
        if (actual === undefined) {
            return {
                ok: false,
                code: 'EVIDENCE_MISSING',
                message: `hiányzó bizonyíték: ${req.key} (legalább ${req.minTruth})`,
            };
        }
        if (TRUTH_ORDER.indexOf(actual) < TRUTH_ORDER.indexOf(req.minTruth)) {
            return {
                ok: false,
                code: 'EVIDENCE_TOO_WEAK',
                message: `gyenge bizonyíték: ${req.key} ${actual} < ${req.minTruth}`,
            };
        }
    }

    return { ok: true, to: t.to, auditAction: t.auditAction, reversible: t.reversible };
}

/** Egy állapotból kiadható parancsok — a felület ebből építkezik, nem fordítva. */
export function allowedCommands(from: TireSetState, role: Role): readonly string[] {
    return TRANSITIONS.filter((t) => t.from === from && t.allowedRoles.includes(role)).map(
        (t) => t.command,
    );
}
