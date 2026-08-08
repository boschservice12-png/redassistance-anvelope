# Éles kiadási döntés — HARVIN GumiWorkflow

**Dátum:** 2026-08-07
**Politikaverzió:** `gumi-4d-matrix@1.0.0`

---

# VÉGSŐ ÍTÉLET: **NO-GO**

Nem „többnyire éles kész". Nem „pilotra alkalmas". **NO-GO.**

A master prompt kikötése egyértelmű: *„If any mandatory item is missing,
final verdict must be NO-GO. Do not dilute the verdict with »mostly
production ready«."*

**Elért autonómiaszint:** a `SHADOW DIRECTOR` alatt. A döntési mag
működik és bizonyított, de valós bemenetet még nem olvas, és semmilyen
parancsot nem hajt végre.

---

## 1. Miért NO-GO — a kötelező kapuk állapota

| # | Kötelező GO-feltétel | Állapot | Bizonyíték |
|---|---|---|---|
| 1 | Nincs megoldatlan P0 biztonsági / adatvesztési hiba | **BUKOTT** | élesben mind a 6 nyitva — `SECURITY_REPAIR_REPORT.md` |
| 2 | Egyetlen fő útvonal sem használ hamis fotót / QR-t / aláírást / szinkront | **BUKOTT** | `AUD-P0-004` a magban is nyitva |
| 3 | Szerveroldali RBAC és tenant-izolációs tesztek zöldek | **RÉSZBEN** | a motor és 50 teszt kész (E5), de **nincs bekötve** Symfony végpontba |
| 4 | Minden kötelező állapotátmenet kikényszerítve | **RÉSZBEN** | a tábla és a tesztek készen (E5), de **nincs bekötve** végpontba |
| 5 | Helyi edge és többklienses offline út | **BUKOTT** | nincs implementálva |
| 6 | 48 órás kiesés / újracsatlakozás adatvesztés nélkül | **BUKOTT** | nincs implementálva, hardver sincs |
| 7 | Mentés-visszaállítás bizonyítva | **BUKOTT** | nincs |
| 8 | SIM-GUMI-001 pontosan teljesül | **TELJESÜLT** | `tests/harvin-kernel.test.ts` — E5 |
| 9 | Minden kemény kapu viselkedés zöld | **TELJESÜLT** | E5 |
| 10 | Teljes átvétel → … → átadás út | **BUKOTT** | nincs végponttól végpontig futó út |
| 11 | No-show / dokumentum / műszaki ágak | **RÉSZBEN** | állapotgép szinten zöld (E5), integrálva nincs |
| 12 | Harvin igazság-nyelvi tesztek | **TELJESÜLT** | `tests/harvin-truth.test.ts` — E5 |
| 13 | A bizonyíték valódi, a visszaigazolás ellenőrzött | **BUKOTT** | szimulált bizonyíték (`AUD-P0-004`) |
| 14 | Migráció és visszagörgetés begyakorolva | **BUKOTT** | nincs |
| 15 | Kötelező üzemeltetői dokumentáció | **BUKOTT** | runbook nincs |
| 16 | Minden külső függőség explicit BLOCKED | **TELJESÜLT** | `INTEGRATION_BLOCKERS.md` — 8 tétel |

**16 kapuból 4 teljesült.**

---

## 2. Fázisállapot

| Fázis | Cél | Állapot |
|---|---|---|
| 0 | Megőrzés, alapállapot, fenyegetésmodell | **KÉSZ** |
| 1 | P0 biztonság és adatvesztés megállítása | **RÉSZBEN** — 4 tétel a magban zárva (E5), az alkalmazás hátravan |
| 2 | Moduláris domain-mag | **RÉSZBEN** — állapotgép + igazságprotokoll kész, entitások nem |
| 3 | Valódi bizonyíték (fotó, QR, aláírás) | **NINCS KÉSZ** |
| 4 | Helyi edge / PWA / offline | **NINCS KÉSZ** |
| 5 | Harvin 4D / 100 pontos motor | **KÉSZ** (a magra) |
| 6 | Operations Executor | **NINCS KÉSZ** |
| 7 | Harvin hang és akadálymentesség | **NINCS KÉSZ** |
| 8 | Teljes utak és integrációk | **NINCS KÉSZ** |
| 9 | Élesítés, migráció, GO/NO-GO | **NINCS KÉSZ** |

---

## 3. VALÓDI / SZIMULÁLT / BLOKKOLT képességtábla

| Képesség | Minősítés | Bizonyíték |
|---|---|---|
| 4D döntési mag, kemény kapuk, sávok | **VALÓDI** | E5 — 26 teszt |
| SIM-GUMI-001 (52,2 / 95,0 / 84,0) | **VALÓDI** | E5 |
| DecisionReceipt szerkezete | **VALÓDI** | E5 |
| Politikaverzió-izoláció | **VALÓDI** | E5 |
| `STOP_NEW_COMMITMENTS` kapacitásnál | **VALÓDI** | E5 |
| `CONTEST_DECISION` bizonyítékkal / anélkül | **VALÓDI** | E5 |
| Állapotgép-átmenettábla | **VALÓDI** (döntési logika) | E5 — 26 teszt |
| Igazságszintek és nyelvi őr | **VALÓDI** | E5 — 15 teszt |
| Elhagyási ág jogi zsákutcája | **VALÓDI** | E5 |
| Tenant-izoláció (meglévő backend) | **RÉSZBEN VALÓDI** | E3 — repository szinten |
| Auditnapló szerveroldali aktorral | **RÉSZBEN VALÓDI** | E3 — DB-védelem nélkül |
| Fotóbizonyíték (mag + felület) | **VALÓDI** | E5 — 30 teszt; eszközön nem próbálva |
| QR-szkennelés (natív dekóder) | **VALÓDI** | E5 — 30 teszt; eszközön nem próbálva |
| Offline többeszközös adatbázis | **SZIMULÁLT** | `AUD-P1-003` — localStorage |
| Kimenő sor / szinkron-igazság (mag) | **VALÓDI** | E5 — 30 teszt |
| Fail-closed belépés, munkamenet, PIN (mag) | **VALÓDI** | E5 — `harvin-security.test.ts` |
| Művelet-szintű RBAC, bérlőizoláció (mag) | **VALÓDI** | E5 — `harvin-security.test.ts` |
| `postMessage` boríték és origin-lista (mag) | **VALÓDI** | E5 — 21 teszt |
| Szinkron a demonstrátorban | **HIBÁS** | `AUD-P0-003` — a folt még nincs alkalmazva |
| Belépés a demonstrátorban | **HIBÁS** | `AUD-P0-001` — a folt még nincs alkalmazva |
| RLS bérlő- és szerepkötötten | **VALÓDI, ÉLESBEN** | E4 — anon tiltva, idegen bérlő 0 sor |
| Auditnapló szerveroldali aktorral | **VALÓDI, ÉLESBEN** | E4 — trigger írja, átírás tiltva |
| `postMessage` a demonstrátorban | **HIBÁS** | `AUD-P0-005` — a folt még nincs alkalmazva |
| WhatsApp | **BLOKKOLT** | BLK-001 |
| Készlet / ERP | **BLOKKOLT** | BLK-002 |
| Éles TTS hang | **BLOKKOLT** | BLK-005 |
| Fizikai eszközök, edge, 48 h próba | **BLOKKOLT** | BLK-006 |

---

## 4. Nyitott hibák

**P0 — mind az 5 technikai tétel zárva a magban, 1 tulajdonosi döntés:**

| Hiba | Mag | Élesben |
|---|---|---|
| `AUD-P0-001` belépés nyit hibára | **zárva** (E5) | **javítva a tárolóban**, telepítve nincs |
| `AUD-P0-002` nincs szerveroldali RBAC | **zárva** (E5) | **ZÁRVA ÉLESBEN** — 002+003 lefutott, 5/5 teszt éles adaton |
| `AUD-P0-003` néma szinkron-adatvesztés | **zárva** (E5) | **javítva a tárolóban**, telepítve nincs |
| `AUD-P0-005` `postMessage '*'` | **zárva** (E5) | **javítva a tárolóban**, telepítve nincs |
| `AUD-P0-004` szimulált fotó/QR | **zárva** (E5) | **javítva a tárolóban**, eszközön nem próbálva |
| `AUD-P0-006` titkok a csomagban | `.env.example` kész | **rotáció tulajdonosi döntés** |

A „mag zárva" azt jelenti, hogy a helyes implementáció megvan és
automatizált teszttel bizonyított. **Az élesben oszlop a döntő:** amíg a
demonstrátor és a Symfony backend nem fut a javítással, minden P0 nyitva
van. Ez a különbség nem formaság — a teszt a saját kódomat bizonyítja,
nem azt, ami az ügyfélnél fut.

**P1 (pilotblokkoló) — 4:**
`AUD-P1-001` nincs verzióellenőrzés · `AUD-P1-002` nincs idempotencia ·
`AUD-P1-003` localStorage mint offline DB · `AUD-P1-004` megalapozatlan
„immutable" jelző

**Külső blokkoló — 8:** BLK-001 … BLK-008

---

## 5. Tesztállapot

| Készlet | Teszt | Zöld | Piros |
|---|---|---|---|
| `harvin-kernel.test.ts` | 26 | **26** | 0 |
| `harvin-state-machine.test.ts` | 26 | **26** | 0 |
| `harvin-truth.test.ts` | 15 | **15** | 0 |
| `harvin-outbox.test.ts` | 30 | **30** | 0 |
| `harvin-security.test.ts` | 50 | **50** | 0 |
| `harvin-postmessage.test.ts` | 21 | **21** | 0 |
| `harvin-evidence.test.ts` | 30 | **30** | 0 |
| **Új összesen** | **198** | **198** | **0** |
| Meglévő, adatbázisfüggő készletek | 8 készlet | — | **nem futott** — `DATABASE_URL` hiányzik (BLK-007) |

A 8 nem futó készlet hibája **korábbi keletű**, nem ehhez a munkához
kötődik: mind ugyanazzal a `DATABASE_URL nincs beállítva a tesztekhez.`
üzenettel áll meg a bootstrap során.

**Futtatás:**
```bash
npm install
node --test --experimental-strip-types tests/harvin-*.test.ts   # 198 teszt, DB nélkül fut
npm test                                                         # teljes készlet (DB szükséges)
npx tsc --noEmit                                                 # típusellenőrzés
```

---

## 6. Migráció és visszagörgetés

**Állapot: nincs.** Az eredeti csomag érintetlen, hashekkel rögzítve
(`BASELINE_HASHES.txt`). Az új modul **hozzáadott** kód: nem írt felül és
nem törölt semmit, ezért a visszagörgetés jelenleg a `harvin/` könyvtár
és a hat `tests/harvin-*.test.ts` fájl eltávolítása.

A `TireSet.data.status` → formális állapotgép leképezés **nem készült el**.

---

## 7. Az egyetlen legbiztonságosabb következő lépés

> **Állíts elő PHP + PostgreSQL környezetet (BLK-007), és kösd be a
> `PolicyEngine`-t a Symfony végpontokba.**

Miért ez lett a következő, és nem egy újabb modul: négy P0 helyes
implementációja kész és bizonyított, de **egyetlen sor sem fut belőlük**
ott, ahol a kár keletkezik. Az ötödik modul megírása nem csökkenti a
kockázatot — a bekötés csökkenti.

A `BLK-007` feloldása egyszerre nyitja meg a bekötést, a meglévő 8
adatbázisfüggő tesztkészlet futtatását, és a migráció begyakorlását.

Sorrend utána: a három frontend folt alkalmazása és böngészős ellenőrzése
(`AUD-P0-001`, `-003`, `-005`) → `AUD-P0-004` valódi bizonyíték, amely
fizikai eszközt igényel (BLK-006).

---

## 8. Amit ez a munka **nem** ért el

- a 20 kötelező dokumentumból **7** készült el;
- a 10 fázisból **2** teljes (0. és az 5. magja);
- a döntési mag **nem olvas** valós ütemezőt, készletet vagy naptárat —
  a pontszámokat jelenleg a hívó adja;
- az állapotgép **nincs bekötve** egyetlen HTTP-végpontba sem;
- **nincs** perzisztencia a DecisionReceipt és az állapotváltás alá;
- a meglévő demonstrátor **egyetlen fájlja sem módosult**, és a Symfony
  backend sem — négy P0 helyes implementációja és foltja elkészült, de
  **élesben mind a hat P0 nyitva van**;
- az `AUD-P0-004` (szimulált fotó/QR) a magban sincs megoldva: valódi
  kamerát és dekódert igényel (BLK-006).

Ez a lista szándékosan teljes. A részleges eredményt késznek nevezni
ugyanaz a hibaosztály lenne, amelyet ez a rendszer ki akar zárni.
