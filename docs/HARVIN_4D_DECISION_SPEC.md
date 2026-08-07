# HARVIN 4D döntési specifikáció

**Politikaverzió:** `gumi-4d-matrix@1.0.0` · hatályos: 2026-08-07
**Implementáció:** `harvin/v1/policy/matrix-100.ts`, `harvin/v1/kernel/kernel.ts`
**Bizonyíték:** `tests/harvin-kernel.test.ts` — 26 teszt, mind zöld (**E5**)

---

## 1. Alapelv

A pontszám **nem dönt egyedül**. A kiértékelés sorrendje kötött, és a
sorrend nem cserélhető fel:

```
1. kemény kapuk kiértékelése   → a bukott alternatíva ki sem kerül a mezőnybe
2. csak a járható alternatívák kapnak pontot
3. a sáv csak akkor számít, ha MINDEN kemény kapu PASS
```

Ezért fordulhat elő — és ez a **kívánt** viselkedés —, hogy egy 94 pontos
alternatíva blokkolt lesz, miközben a sávtáblázat szerint
`AUTO_EXECUTE` lenne. Erre külön teszt van:
*„egyetlen kemény FAIL felülírja a magas pontszámot".*

---

## 2. A mátrix

Súlyösszeg **pontosan 100**, dimenziónként **pontosan 25**. A betöltés
kikényszeríti (`assertPolicyValid`); hibás mátrixszal a motor el sem
indul — a néma, félrecsúszott súlyozás rosszabb, mint a leállás.

### TIME = 25

| ID | Kritérium | Súly | Kemény kapu |
|---|---|---|---|
| T1 | Ügyfél ideje / ígéret | 6 | — |
| T2 | Időablak vs művelet hossza | 5 | **IGEN** |
| T3 | Függőségek időben készen | 5 | **IGEN** |
| T4 | Késési tartalék | 4 | — |
| T5 | Értesítési idő | 3 | — |
| T6 | T-48 / pick készültség | 2 | — |

### SPACE = 25

| ID | Kritérium | Súly | Kemény kapu |
|---|---|---|---|
| S1 | Alkalmas munkaállás / emelő | 6 | **IGEN** |
| S2 | Gépek / eszközök | 5 | **IGEN** |
| S3 | Raktárhozzáférés / érvényes hely | 4 | **IGEN** |
| S4 | Parkolás / járműáramlás | 4 | — |
| S5 | Programütközés | 3 | — |
| S6 | Belső mozgatás hatékonysága | 3 | — |

### POSSIBILITY = 25

| ID | Kritérium | Súly | Kemény kapu |
|---|---|---|---|
| P1 | Jármű / szett azonossága | 5 | **IGEN** |
| P2 | A pontos szett fizikailag elérhető | 5 | **IGEN** |
| P3 | Képzett szerelő jelen | 4 | **IGEN** |
| P4 | Szerszám / fogyóeszköz | 4 | **IGEN** |
| P5 | Műszaki / jogi megengedhetőség | 3 | **IGEN** |
| P6 | Hozzájárulás / hatáskör | 2 | **IGEN** |
| P7 | Hiteles adat / helyi működés | 2 | **IGEN** |

### RESULT = 25

| ID | Kritérium | Súly | Kemény kapu |
|---|---|---|---|
| R1 | Biztonság / minőség | 6 | **IGEN** |
| R2 | Ügyfélígéret | 5 | — |
| R3 | Blokkolt percek csökkentése | 4 | — |
| R4 | Fedezet / termelékenység | 4 | — |
| R5 | Ügyfélélmény | 3 | — |
| R6 | Auditálhatóság / visszafordíthatóság | 3 | — |

---

## 3. Pontozás

```
súlyozott pont = súly × pontszám / 5          (pontszám ∈ {0,1,2,3,4,5})
```

Az összeadás **egész számláló** felett történik (`Σ súly × pontszám`), és
csak a végén osztunk 5-tel. Így a lebegőpontos maradék nem csúsztatja el
az összeget: az 52,2 pontosan 52,2 marad. Erre teszt van.

### Bemeneti fegyelem (a motor elutasítja)

| Szabály | Ok |
|---|---|
| hiányzó kritérium → hiba, **nem** 0 pont | a hiányzó adat nem jó adat |
| pozitív pontszám bizonyíték nélkül → hiba | a pontszám nem lebeghet |
| kemény kapu ítélete `NA` → hiba | a kapu nem hagyható üresen |
| nem kemény kapu ítélete ≠ `NA` → hiba | ne lehessen álkaput kreálni |
| pontszám a 0–5 tartományon kívül → hiba | — |

---

## 4. Kapuszemantika

| Ítélet | Jelentés | Következmény |
|---|---|---|
| `PASS` | hiteles bizonyíték igazolja | a sáv dönthet |
| `FAIL` | a feltétel bizonyítottan nem teljesül | **`STOP_AND_PROTECT`**, felülírja a pontszámot |
| `UNKNOWN` | a bizonyíték hiányzik vagy elavult | **`REQUEST_EVIDENCE`**, automatikus végrehajtás kizárva |
| `NA` | az adott döntésnél nem kemény kapu | — |

`UNKNOWN ≠ FAIL`: az egyik hiányzó bizonyíték, a másik cáfolat. A kettőt
összemosni azt jelentené, hogy a rendszer kitalált tényt állít.

### Sávok — csak ha minden kemény kapu `PASS`

| Pontszám | Eredmény |
|---|---|
| 85–100 | `AUTO_EXECUTE` |
| 70–84,9 | `EXECUTE_WITH_MONITORING` |
| 50–69,9 | `REPLAN` |
| 0–49,9 | `STOP_AND_PROTECT` |

---

## 5. SIM-GUMI-001 — kötelező elfogadási kapu

**Fixture:** `harvin/v1/fixtures/sim-gumi-001.ts`
**Minden adat szintetikus.**

Döntés ideje 2026-10-15 08:15 (Europe/Bucharest). Jármű `MS-TEST-01`,
szett `SET-DEMO-017`, hely `R1-J-03`, státusz `RESERVED`. Programozott
idő 10:00, tervezett hossz 60 perc. 08:15-kor a fizikai PICK nincs
visszaigazolva, 10:00-ra nincs munkaállás és nincs képzett szerelő. Az
első bizonyított kombináció 13:00 / 2-es állás / képzett szerelő. A
jóváhagyott ügyféltűrés: aznap, legfeljebb +3 óra.

### Eredmény — teszttel igazolva (E5)

| Alt. | Leírás | Pont | FAIL | UNKNOWN | Végeredmény |
|---|---|---|---|---|---|
| **A** | 10:00 erőltetése | **52,2** | 4 | 2 | `BLOCKED` / `STOP_AND_PROTECT` |
| **B** | 13:00 aznap + PICK + értesítés + szerelő | **95,0** | 0 | 0 | `FEASIBLE` / `AUTO_EXECUTE` ← **kiválasztva** |
| **C** | másnap 08:00 | **84,0** | 0 | 0 | `FEASIBLE` / `EXECUTE_WITH_MONITORING` |

**A** bukott kapui: `T3` (függőség — a PICK nincs visszaigazolva),
`S1` (nincs munkaállás), `S2` (nincs gép), `P3` (nincs képzett szerelő).
Ismeretlen kapui: `P2` (a szett fizikai elérhetősége a kezdés
pillanatára nem bizonyított), `P5` (a végső műszaki ellenőrzés hiányzik).

Figyelem: **A** 52,2 pontja a sávtáblázat szerint `REPLAN` lenne. A négy
bukott kemény kapu felülírja — ez a mechanizmus lényege.

---

## 6. DecisionReceipt

Minden döntés nyugtát hagy. Mezők:

| Mező | Tartalom |
|---|---|
| `decisionId`, `correlationId` | azonosítás, összefűzés |
| `tenantId`, `serviceLocationId` | bérlő és telephely |
| `policyVersionId` | **a döntéskori** politikaverzió |
| `decidedAt` | UTC időbélyeg |
| `snapshot` | a hiteles bemenet, ténykénti igazságszinttel |
| `alternatives[]` | minden alternatíva pontszáma, kapui, elutasítási indokai, kritériumonkénti bontása |
| `selectedAlternativeId` | a választott — vagy `null` |
| `outcome` | sáv vagy kontrollált válasz |
| `commands[]` | kiadott parancsok idempotencia-kulccsal, visszafordíthatósággal |
| `blockers[]` | ha nincs járható út, miért |
| `execution` | **kezdetben `null`** — a nyugta a tényleges eredményig nyitva marad |
| `contestHistory[]` | vita és vészhelyzeti felülbírálás |

A `policyVersionId` rögzítése zárja ki a visszamenőleges újraszámolást:
egy `@2.0.0` politika nem írja át a `@1.0.0`-val született nyugtákat.
Erre teszt van.

---

## 7. Kontrollált válaszok

Ha nincs biztonságos járható út, Harvin **akkor is dönt** — pontosan egy
kontrollált válasszal:

`STOP_AND_PROTECT` · `REQUEST_EVIDENCE` · `ACTIVATE_FALLBACK` ·
`STOP_NEW_COMMITMENTS` · `ESCALATE_AUTHORITY`

A kapacitáskimerülés megelőzi a pontszámot: bizonyított túlterhelésnél
`STOP_NEW_COMMITMENTS`, új `CONFIRMED` ígéret nem születik. A
túlvállalás nem rejthető el túlfoglalással.

---

## 8. Vita és felülbírálás

`CONTEST_DECISION`: a recepció **nem hagyja jóvá** a normál döntést,
hanem **új tényt hoz**.

- **új bizonyítékkal** → a motor újraszámol a friss hiteles állapotból;
- **bizonyíték nélkül** → a terv **változatlan**, de a vitát rögzítjük.

Vélemény önmagában nem írja felül a rendszer tervét. Erre két külön
teszt van.

---

## 9. Amit ez a modul **nem** tartalmaz

Tisztességtelen lenne hallgatni róla:

- **nincs** kapcsolat valós ütemezőhöz, készlethez vagy naptárhoz — a
  pontszámokat jelenleg a hívó adja, nem egy `ConstraintPlanner` számolja;
- **nincs** perzisztencia: a `DecisionReceipt` memóriában keletkezik,
  adatbázistábla még nincs hozzá;
- **nincs** `PolicyEngine`, amely a parancs-szintű hatáskört ellenőrizné
  a végrehajtás előtt;
- a vészhelyzeti felülbírálás típusa létezik (`EMERGENCY_OVERRIDE`), de a
  hatáskör-ellenőrzés és a kimenet-összehasonlítás **nincs implementálva**.

Ezek a 6. fázis feladatai, és a `PRODUCTION_GO_NO_GO.md` blokkolóként
tartja nyilván őket.
