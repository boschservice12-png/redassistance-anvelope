# GumiWorkflow állapotgép

**Implementáció:** `harvin/v1/domain/tireset-state-machine.ts`
**Bizonyíték:** `tests/harvin-state-machine.test.ts` — 26 teszt, mind zöld (**E5**)

---

## 1. Alapelv

> Az állapot **nem mező**. A státusz nem írható közvetlenül, csak
> nevesített átmeneten át. Ami nincs az átmenettáblában, az tiltott.

Ez a jelenlegi csomag `AUD-P0-002` hibájára válasz: ott a
`PUT /api/sets/{id}` tetszőleges `status` értéket elfogadott.

Az átmenettábla a **döntést** adja, nem a perzisztenciát. A hívó
kötelessége, hogy az állapotváltást és az auditbejegyzést **egyetlen
tranzakcióban** véglegesítse. Sikertelen átmenethez auditbejegyzés
**nem keletkezhet**.

---

## 2. Állapotok (20)

`RECEIVED` · `STORAGE_PENDING` · `STORED` · `EVALUATION_PENDING` ·
`EVALUATED` · `READY` · `RESERVED` · `PICK_REQUESTED` · `PICKED` ·
`MOUNTING_IN_PROGRESS` · `QUALITY_CHECK_PENDING` · `DELIVERY_PENDING` ·
`DELIVERED` · `NO_DEPOSIT` · `DOCUMENT_SUPPLEMENT_REQUIRED` ·
`TECHNICAL_REWORK_REQUIRED` · `NO_SHOW_RESTORE_REQUIRED` ·
`SCRAP_REVIEW` · `SCRAPPED` · `ABANDONMENT_REVIEW`

A `RESERVED` és a `PICK_REQUESTED` **külön** állapot: a kiadott
pick-kérés önmagában nem jelent fizikai kivételt.

---

## 3. Szerepkörök

| Szerep | Jogosultság a hivatalos rekordhoz |
|---|---|
| `ROLE_WORKER` | **csak jelentést fűzhet** — hivatalos rekordot nem ír |
| `ROLE_RECEPTION` | a hivatalos rekord gazdája |
| `ROLE_STOREKEEPER` | raktári műveletek |
| `ROLE_MANAGER` | visszafordíthatatlan és jogi hatáskörű műveletek |
| `ROLE_ADMIN` | teljes hatáskör |

---

## 4. Az átmenettábla

Minden sor rögzíti: kiinduló állapot · célállapot · engedélyezett
szerepkörök · kötelező bizonyíték (**minimális igazságszinttel**) ·
auditművelet · visszafordíthatóság.

| Parancs | Honnan → Hová | Szerep | Kötelező bizonyíték | Visszaford. |
|---|---|---|---|---|
| `REGISTER_INTAKE` | RECEIVED → STORAGE_PENDING | recepció, admin | `setQr.decoded` ≥ OBSERVED, `intake.photo` ≥ OBSERVED | igen |
| `STORE_SET` | STORAGE_PENDING → STORED | raktáros, recepció, admin | `setQr.decoded`, `locQr.decoded` ≥ OBSERVED; `storage.slotFree` ≥ VALIDATED_LOCAL | igen |
| `REQUEST_EVALUATION` | STORED → EVALUATION_PENDING | recepció, admin | — | igen |
| `SUBMIT_EVALUATION` | EVALUATION_PENDING → EVALUATED | szerelő, raktáros, admin | `measurement.treadDepth.x4`, `measurement.dot.x4` ≥ OBSERVED | igen |
| `MARK_READY` | EVALUATED → READY | recepció, admin | `evaluation.confirmed` ≥ HUMAN_CONFIRMED | igen |
| `RESERVE_FOR_APPOINTMENT` | READY → RESERVED | recepció, admin | `appointment.confirmed` ≥ VALIDATED_LOCAL | igen |
| `REQUEST_PICK` | RESERVED → PICK_REQUESTED | recepció, admin | — | igen |
| `CONFIRM_PICK` | PICK_REQUESTED → PICKED | raktáros, admin | `setQr.decoded`, `locQr.decoded` ≥ OBSERVED | **nem** |
| `START_MOUNTING` | PICKED → MOUNTING_IN_PROGRESS | szerelő, admin | `assignment.active` ≥ VALIDATED_LOCAL | igen |
| `SUBMIT_MOUNTING_REPORT` | MOUNTING_IN_PROGRESS → QUALITY_CHECK_PENDING | szerelő, admin | `mounting.photo`, `torque.finalCheck` ≥ OBSERVED | igen |
| `CONFIRM_QUALITY` | QUALITY_CHECK_PENDING → DELIVERY_PENDING | recepció, admin | `quality.confirmed` ≥ HUMAN_CONFIRMED | igen |
| `DELIVER` | DELIVERY_PENDING → DELIVERED | recepció, admin | `signature.hash` ≥ OBSERVED; `delivery.authorized` ≥ HUMAN_CONFIRMED | **nem** |

### Kivételágak

| Parancs | Honnan → Hová | Szerep | Kötelező bizonyíték |
|---|---|---|---|
| `FLAG_DOCUMENT_SUPPLEMENT` | QUALITY_CHECK_PENDING → DOCUMENT_SUPPLEMENT_REQUIRED | recepció, vezető, admin | `document.missingList` |
| `RESOLVE_DOCUMENT_SUPPLEMENT` | DOCUMENT_SUPPLEMENT_REQUIRED → DELIVERY_PENDING | recepció, admin | `document.supplied` ≥ HUMAN_CONFIRMED |
| `FLAG_TECHNICAL_REWORK` | QUALITY_CHECK_PENDING → TECHNICAL_REWORK_REQUIRED | recepció, vezető, admin | `defect.observation` ≥ OBSERVED |
| `RESUME_AFTER_REWORK` | TECHNICAL_REWORK_REQUIRED → MOUNTING_IN_PROGRESS | recepció, admin | `rework.authorized` ≥ HUMAN_CONFIRMED |
| `FLAG_NO_SHOW` | PICKED → NO_SHOW_RESTORE_REQUIRED | recepció, admin | — |
| `RESTORE_AFTER_NO_SHOW` | NO_SHOW_RESTORE_REQUIRED → STORED | raktáros, admin | `setQr.decoded`, `locQr.decoded`, `storage.slotFree` |
| `FLAG_NO_DEPOSIT` | RECEIVED → NO_DEPOSIT | recepció, admin | — |
| `OPEN_SCRAP_REVIEW` | EVALUATED → SCRAP_REVIEW | recepció, vezető, admin | `defect.observation` ≥ OBSERVED |
| `CONFIRM_SCRAP` | SCRAP_REVIEW → SCRAPPED | **csak vezető, admin** | `customer.scrapConsent`, `scrap.authorized` ≥ HUMAN_CONFIRMED |
| `OPEN_ABANDONMENT_REVIEW` | STORED → ABANDONMENT_REVIEW | **csak vezető, admin** | `notification.documentedAttempts`, `contract.abandonmentClause` |

---

## 5. Dokumentum kontra műszaki blokkolás

A kettő **nem cserélhető fel**, és a rendszer nem is engedi:

- `DOCUMENT_SUPPLEMENT_REQUIRED` — hiányzó papír. A fizikai munka
  folytatódhat; a **lezárás** blokkolt.
- `TECHNICAL_REWORK_REQUIRED` — műszaki hiba. Az érintett szakasz
  blokkolt, és **megfigyelt hibabizonyítékot** követel.

Teszt igazolja, hogy hiányzó papírból nem lehet kitalált műszaki hibát
csinálni: `FLAG_TECHNICAL_REWORK` `document.missingList` bizonyítékkal
`EVIDENCE_MISSING` hibával elutasításra kerül.

---

## 6. Elhagyás — jogi korlát a kódban

`OPEN_ABANDONMENT_REVIEW` **kizárólag** az `ABANDONMENT_REVIEW`
állapotba vezet, és onnan **nincs kimenő átmenet**. Ez szándékos:
tulajdonjog átszállása, értékesítés vagy selejtezés jogi jóváhagyás
nélkül nem modellezhető. Teszt őrzi, hogy ez az állapot zsákutca maradjon,
amíg a jogi feltétel nem teljesül — lásd `INTEGRATION_BLOCKERS.md`.

---

## 7. Elutasítási kódok

| Kód | Mikor |
|---|---|
| `UNKNOWN_STATE` | ismeretlen kiinduló állapot |
| `UNKNOWN_ROLE` | ismeretlen szerepkör |
| `ILLEGAL_TRANSITION` | a (kiinduló állapot, parancs) pár nincs a táblában |
| `ROLE_FORBIDDEN` | a szerep nem hajthatja végre |
| `EVIDENCE_MISSING` | kötelező bizonyíték hiányzik |
| `EVIDENCE_TOO_WEAK` | a bizonyíték igazságszintje alacsonyabb a kötelezőnél |

Az `EVIDENCE_TOO_WEAK` a kulcs a `AUD-P0-004` ellen: a kézzel beírt
érték (`REPORTED`) nem helyettesíti a valódi dekódolást (`OBSERVED`).

---

## 8. A felület a táblából építkezik

`allowedCommands(state, role)` adja a kiadható parancsokat. A felület
**nem** dönthet arról, mit mutat — a szerver táblája dönt. Ez zárja ki,
hogy egy elrejtett gomb védelemnek számítson.

---

## 9. Amit ez a modul **nem** tartalmaz

- **nincs** perzisztencia és nincs adatbázis-tranzakció — a tábla
  jelenleg tiszta döntési logika;
- **nincs** verzióellenőrzés (`AUD-P1-001`) és nincs idempotencia
  (`AUD-P1-002`) — ezek a hívó rétegben lesznek;
- **nincs** a meglévő `TireSet.data.status` értékekhez migrációs
  leképezés — a `DATA_MIGRATION_AND_ROLLBACK.md` még nem készült el.
