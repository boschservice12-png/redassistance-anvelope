/**
 * PolicyEngine — művelet-szintű jogosultság a kiszolgálón.
 *
 * Ez a modul az `AUD-P0-002` hibára válasz. Az eredeti csomagban a
 * szerepkör legördülőből jött (`setRole(this.value)`), a kiszolgáló pedig
 * csak annyit kért, hogy a hívó *be legyen jelentkezve*:
 *
 *   - { path: ^/api, roles: IS_AUTHENTICATED_FULLY }
 *
 * Emiatt bármely hitelesített felhasználó — akár egy szerelő — tetszőleges
 * státuszba állíthatott bármely szettet közvetlen PUT hívással.
 *
 * Két szabály:
 *
 *   >>> 1. Alapértelmezés a TILTÁS. Ami nincs kifejezetten engedélyezve, tilos. <<<
 *   >>> 2. A szerep és a bérlő a munkamenetből jön, sosem a kérés törzséből. <<<
 */

import type { Session } from './session.ts';

// ─────────────────────────────────────────────────────────────────────────
// Engedélyek
// ─────────────────────────────────────────────────────────────────────────

export type Decision =
    | { readonly kind: 'ALLOW'; readonly matchedRule: string }
    | { readonly kind: 'DENY'; readonly code: DenyCode; readonly message: string };

export type DenyCode =
    | 'NO_RULE' // nincs engedélyező szabály — az alapértelmezés
    | 'ROLE_FORBIDDEN'
    | 'CROSS_TENANT'
    | 'CLIENT_CLAIM_REJECTED' // a kliens sajátot állított bérlőnek/szerepnek
    | 'STATE_FORBIDDEN'
    | 'THRESHOLD_EXCEEDED'
    | 'NOT_OWNER';

export interface Rule {
    readonly id: string;
    readonly action: string;
    readonly roles: readonly string[];
    /** Ha meg van adva, az erőforrás állapotának ezek egyikének kell lennie. */
    readonly states?: readonly string[];
    /** A dolgozó csak a rá kiosztott feladaton dolgozhat. */
    readonly requiresAssignment?: boolean;
    /** Értékhatár fölött magasabb hatáskör kell (pl. beszerzés). */
    readonly maxValue?: number;
}

export interface Resource {
    readonly tenantId: string;
    readonly state?: string;
    /** A feladathoz rendelt felhasználó azonosítója. */
    readonly assigneeId?: string;
    readonly value?: number;
}

export interface AuthorizationRequest {
    readonly session: Session;
    readonly action: string;
    readonly resource: Resource;
    /**
     * Amit a kliens ÁLLÍT magáról. Nem hisszük el — kifejezetten
     * elutasítjuk, ha eltér a munkamenettől. Azért kérjük be, hogy a
     * hamisítási kísérlet naplózható legyen, ne csak csendben elvesszen.
     */
    readonly clientClaims?: {
        readonly tenantId?: string;
        readonly role?: string;
    };
}

// ─────────────────────────────────────────────────────────────────────────
// A szabálytábla
// ─────────────────────────────────────────────────────────────────────────

export const ROLE_WORKER = 'ROLE_WORKER';
export const ROLE_RECEPTION = 'ROLE_RECEPTION';
export const ROLE_STOREKEEPER = 'ROLE_STOREKEEPER';
export const ROLE_MANAGER = 'ROLE_MANAGER';
export const ROLE_ADMIN = 'ROLE_ADMIN';

/**
 * Az engedélyezett műveletek. Ami itt nincs, azt a motor tiltja.
 *
 * Szándékosan nincs „ROLE_ADMIN mindent szabad" gyűjtőszabály: az admin
 * is csak nevesített műveletet hajthat végre, hogy az auditban látszódjon,
 * pontosan mit tett.
 */
export const RULES: readonly Rule[] = [
    // ── Olvasás ─────────────────────────────────────────────────────────
    {
        id: 'read-sets',
        action: 'sets:read',
        roles: [ROLE_RECEPTION, ROLE_STOREKEEPER, ROLE_MANAGER, ROLE_ADMIN],
    },
    {
        // A dolgozó csak a rá kiosztott feladatot látja — adatminimalizálás.
        id: 'read-assigned-task',
        action: 'task:read',
        roles: [ROLE_WORKER],
        requiresAssignment: true,
    },

    // ── A dolgozó írhat: de csak hozzáfűz, hivatalos rekordot nem ───────
    {
        id: 'worker-append-report',
        action: 'report:append',
        roles: [ROLE_WORKER],
        requiresAssignment: true,
    },
    {
        id: 'worker-append-evidence',
        action: 'evidence:append',
        roles: [ROLE_WORKER, ROLE_STOREKEEPER],
        requiresAssignment: true,
    },

    // ── A hivatalos rekord a recepcióé ──────────────────────────────────
    {
        id: 'reception-confirm-quality',
        action: 'workorder:confirmQuality',
        roles: [ROLE_RECEPTION, ROLE_ADMIN],
        states: ['QUALITY_CHECK_PENDING'],
    },
    {
        id: 'reception-deliver',
        action: 'workorder:deliver',
        roles: [ROLE_RECEPTION, ROLE_ADMIN],
        states: ['DELIVERY_PENDING'],
    },
    {
        id: 'storekeeper-store',
        action: 'set:store',
        roles: [ROLE_STOREKEEPER, ROLE_RECEPTION, ROLE_ADMIN],
        states: ['STORAGE_PENDING'],
    },
    {
        id: 'storekeeper-pick',
        action: 'set:confirmPick',
        roles: [ROLE_STOREKEEPER, ROLE_ADMIN],
        states: ['PICK_REQUESTED'],
    },

    // ── Vezetői hatáskör ────────────────────────────────────────────────
    {
        id: 'manager-scrap',
        action: 'set:scrap',
        roles: [ROLE_MANAGER, ROLE_ADMIN],
        states: ['SCRAP_REVIEW'],
    },
    {
        id: 'manager-signature-bypass',
        // Az aláírás megkerülése kivétel, nem kényelmi funkció.
        action: 'workorder:bypassSignature',
        roles: [ROLE_MANAGER, ROLE_ADMIN],
        states: ['DELIVERY_PENDING'],
    },
    {
        id: 'manager-override-decision',
        action: 'decision:emergencyOverride',
        roles: [ROLE_MANAGER, ROLE_ADMIN],
    },
    {
        id: 'manager-policy-change',
        action: 'policy:publishVersion',
        roles: [ROLE_ADMIN],
    },

    // ── Beszerzés értékhatárral ─────────────────────────────────────────
    {
        id: 'reception-purchase-small',
        action: 'purchase:submit',
        roles: [ROLE_RECEPTION],
        maxValue: 500,
    },
    {
        id: 'manager-purchase-large',
        action: 'purchase:submit',
        roles: [ROLE_MANAGER, ROLE_ADMIN],
        maxValue: 10_000,
    },
];

// ─────────────────────────────────────────────────────────────────────────
// A motor
// ─────────────────────────────────────────────────────────────────────────

export class PolicyEngine {
    private readonly rules: readonly Rule[];

    constructor(rules: readonly Rule[] = RULES) {
        this.rules = rules;
    }

    /**
     * Jogosult-e a művelet. A vizsgálat sorrendje szándékos: előbb a
     * hamisítási kísérlet és a bérlőhatár, csak azután a szerepkör.
     */
    authorize(req: AuthorizationRequest): Decision {
        const { session, action, resource, clientClaims } = req;

        // 1. A kliens nem állíthat magáról bérlőt vagy szerepet.
        //    Ha mégis tette, és eltér, az elutasítás naplózható esemény.
        if (clientClaims?.tenantId !== undefined && clientClaims.tenantId !== session.tenantId) {
            return {
                kind: 'DENY',
                code: 'CLIENT_CLAIM_REJECTED',
                message: 'a kérés saját bérlőt állított — a bérlő a munkamenetből jön',
            };
        }
        if (clientClaims?.role !== undefined && !session.roles.includes(clientClaims.role)) {
            return {
                kind: 'DENY',
                code: 'CLIENT_CLAIM_REJECTED',
                message: 'a kérés olyan szerepet állított, amellyel a munkamenet nem rendelkezik',
            };
        }

        // 2. Bérlőhatár. Találgatott azonosítóval sem lehet átnyúlni.
        //    A válasz nem árulja el, hogy a rekord létezik-e.
        if (resource.tenantId !== session.tenantId) {
            return {
                kind: 'DENY',
                code: 'CROSS_TENANT',
                message: 'az erőforrás nem található',
            };
        }

        // 3. Engedélyező szabály keresése. Nincs találat → tiltás.
        const candidates = this.rules.filter((r) => r.action === action);
        if (candidates.length === 0) {
            return { kind: 'DENY', code: 'NO_RULE', message: `nincs szabály a művelethez: ${action}` };
        }

        const byRole = candidates.filter((r) => r.roles.some((role) => session.roles.includes(role)));
        if (byRole.length === 0) {
            return {
                kind: 'DENY',
                code: 'ROLE_FORBIDDEN',
                message: `a munkamenet szerepkörei nem jogosultak: ${action}`,
            };
        }

        // 4. A finomabb feltételek. Több illeszkedő szabálynál az számít,
        //    hogy legalább egy teljes egészében teljesüljön.
        let lastDeny: Decision | null = null;
        for (const rule of byRole) {
            const detailed = this.checkDetails(rule, session, resource);
            if (detailed === null) return { kind: 'ALLOW', matchedRule: rule.id };
            lastDeny = detailed;
        }
        return lastDeny!;
    }

    /** `null`, ha a szabály minden feltétele teljesül; egyébként a tiltás oka. */
    private checkDetails(rule: Rule, session: Session, resource: Resource): Decision | null {
        if (rule.states !== undefined) {
            if (resource.state === undefined) {
                return {
                    kind: 'DENY',
                    code: 'STATE_FORBIDDEN',
                    message: 'az erőforrás állapota ismeretlen — hiányzó adat nem jó adat',
                };
            }
            if (!rule.states.includes(resource.state)) {
                return {
                    kind: 'DENY',
                    code: 'STATE_FORBIDDEN',
                    message: `a(z) ${resource.state} állapotban nem engedélyezett`,
                };
            }
        }

        if (rule.requiresAssignment) {
            if (resource.assigneeId === undefined) {
                return {
                    kind: 'DENY',
                    code: 'NOT_OWNER',
                    message: 'a feladat nincs kiosztva',
                };
            }
            if (resource.assigneeId !== session.userId) {
                return {
                    kind: 'DENY',
                    code: 'NOT_OWNER',
                    message: 'a feladat más dolgozóhoz tartozik',
                };
            }
        }

        if (rule.maxValue !== undefined) {
            if (resource.value === undefined) {
                return {
                    kind: 'DENY',
                    code: 'THRESHOLD_EXCEEDED',
                    message: 'az érték ismeretlen — értékhatáros műveletnél ez tiltás',
                };
            }
            if (resource.value > rule.maxValue) {
                return {
                    kind: 'DENY',
                    code: 'THRESHOLD_EXCEEDED',
                    message: `az érték (${resource.value}) meghaladja a hatáskört (${rule.maxValue})`,
                };
            }
        }

        return null;
    }

    /** Az adott munkamenet által kiadható műveletek — a felület ebből épít. */
    allowedActions(session: Session): readonly string[] {
        const set = new Set<string>();
        for (const r of this.rules) {
            if (r.roles.some((role) => session.roles.includes(role))) set.add(r.action);
        }
        return [...set].sort();
    }
}
