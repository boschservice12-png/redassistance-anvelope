# HARVIN GumiWorkflow — alapállapot-audit (0. fázis)

**Dátum:** 2026-08-07
**Vizsgált csomag:** `Rpw gumiworkflow document (4).zip`
**SHA-256 (ZIP):** `153009ee927eca122bd264d817fef5ebbb69f8522ea7fc742919c2ae950e4439`
**Módszertan:** `.claude/skills/audit` — bizonyítéki szintek E0–E5

> Ez a dokumentum **kontroll**, nem termékbemutató. Minden megállapítás
> mellett ott a fájl, a sor és a bizonyíték szintje. Amit nem tudtam
> futtatással igazolni, az nem kap „működik" minősítést.

---

## 1. Bizonyítéki szintek

| Szint | Jelentés |
|---|---|
| `E0` | feltételezés |
| `E1` | dokumentációból |
| `E2` | kódban megtalálva |
| `E3` | statikus elemzéssel igazolva |
| `E4` | futtatással reprodukálva |
| `E5` | automatizált teszttel reprodukálva |

**Fontos korlát:** a csomag Symfony/PHP backendje ebben a konténerben
**nem futtatható** — nincs PHP, nincs Composer, nincs PostgreSQL. Ezért a
backendre vonatkozó megállapítások **legfeljebb E3** szintűek. Ezt sehol
nem tüntetem fel magasabbnak.

---

## 2. Leltár

A ZIP 39 fájlt tartalmaz, `redassist-anvelope/` gyökérrel.

| Rész | Fájl | Sor | Állapot |
|---|---|---|---|
| Frontend fő modul | `frontend/rpw-anvelope-red.html` | 3684 | MEGTALÁLVA |
| Frontend belépés | `frontend/rpw-login-red.html` | 240 | MEGTALÁLVA |
| Demó (önálló) | `DEMO-anvelope-standalone.html` | 175 | MEGTALÁLVA |
| Backend | `backend/src/**` (Symfony) | ~600 | MEGTALÁLVA |
| Migráció | `backend/migrations/Version20260101000000.php` | — | MEGTALÁLVA |
| Környezeti fájl | `backend/.env` | — | **MEGTALÁLVA — kockázat, lásd 4.6** |
| Automatizált teszt | — | — | **HIÁNYZIK** |
| CI/CD | — | — | **HIÁNYZIK** |

**A csomagban egyetlen automatizált teszt sincs.** Ez önmagában kizárja a
„production ready" minősítést (audit skill, 3. alapszabály).

### Eredeti fájlok ujjlenyomata (kivonat)

Az eredeti csomagot **nem módosítottam**. A teljes hashlista a
`docs/BASELINE_HASHES.txt` fájlban.

| Fájl | SHA-256 (első 16) |
|---|---|
| `frontend/rpw-anvelope-red.html` | `69ee0a53e750604c` |
| `frontend/rpw-login-red.html` | `85a3f6ef3e98e52f` |
| `backend/src/Security/InvariantVoter.php` | `aa2b31d54c03ddd0` |
| `backend/src/Controller/SetsController.php` | `b29b280f1b5d68e4` |
| `backend/config/packages/security.yaml` | `5d06aa9d2413bad2` |

---

## 3. A dokumentáció állítása kontra a kód

| Állítás | Forrás | Valóság | Minősítés |
|---|---|---|---|
| „Jurnalul de audit este imutabil prin design" | `LogController.php:17` | Csak alkalmazásszinten: nincs PUT/DELETE útvonal. **Adatbázis-szintű védelem nincs** (nincs trigger, nincs `REVOKE`, a migrációban sincs). Aki eléri a DB-t, írhatja. | **HIBÁS ÁLLÍTÁS** |
| „Invariante server-side … nu pot fi ocolite din UI" | `InvariantVoter.php:12` | A kapu a **kliens által küldött** `data['scanRaft']` / `data['scanSet']` / `data['signature']` mezőket vizsgálja. Egy kézzel írt PUT kéréssel teljesíthető. | **RÉSZBEN IGAZ** |
| „Cloud conectat — recepția și depozitul văd aceeași bază" | `rpw-anvelope-red.html:3481` | A toast a *kapcsolat* létrejöttekor jelenik meg, nem sikeres szinkron után. Bukott írásnál is bent marad. | **NEM IGAZOLT** |
| Szerepkör-alapú védelem | `rpw-anvelope-red.html:1215` `can()` | Kizárólag kliensoldali. A szerver **egyetlen** művelet-szintű szerepellenőrzést sem végez. | **HIBÁS ÁLLÍTÁS** |
| Tenant-izoláció | `SetsController.php:44,55` | **Valóban jelen van**: `findByTenant()` és `findOneBy(['id'=>…,'tenant'=>…])`. | **IGAZOLT (E3)** |
| Auditbejegyzés szerveroldali szereppel | `LogController.php:47-48` | **Valóban jelen van**: `$u->getUserIdentifier()`, `$u->primaryRole()` — a kliens `by_user`/`role` mezőit figyelmen kívül hagyja. | **IGAZOLT (E3)** |

> A tenant-izoláció és a szerveroldali audit-aktor a csomag két
> legerősebb pontja. Ezeket nem szabad lerombolni a további munkában.

---

## 4. Megállapítások

### 4.1 `AUD-P0-001` — A belépés hiba esetén nyit, nem zár

**Bizonyíték:** `frontend/rpw-login-red.html:213-229` · **E3**

```js
    }catch(e){/* rețea → demo */}
  }
  // 2) Fără backend / indisponibil → mod demo (orice cont nenul intră).
  setTimeout(()=>enter(u),250);
```

Hálózati hiba **vagy 5xx** esetén a vezérlés kiesik a `try`-ból, és
bármely nem üres felhasználónév/jelszó pár beengedi a felhasználót.
Csak a `401`/`400` vezet valódi elutasításhoz (`:222`).

**Következmény:** aki a backendet elérhetetlenné teszi (hálózat
megszakítása, DNS, tűzfal), tetszőleges azonosítóval belép.

**Elfogadási teszt:** 5xx és hálózati hiba esetén a belépés `403`-mal
elutasított, munkamenet nem jön létre.

---

### 4.2 `AUD-P0-002` — A szerepkör kliensoldali, a szerveren nincs művelet-szintű jogosultság

**Bizonyíték:** · **E3**

- `rpw-anvelope-red.html:360` — `<select id="roleSel" onchange="setRole(this.value)">`
- `rpw-anvelope-red.html:1203` — `let ROLE='RECEPȚIE';`
- `rpw-anvelope-red.html:1221` — `function setRole(r){ROLE=r;…}`
- `rpw-anvelope-red.html:2905` — `if(ROLE!=='ADMIN'){…return}` — az aláírás-megkerülés **egyetlen** védelme
- `config/packages/security.yaml:36` — `- { path: ^/api, roles: IS_AUTHENTICATED_FULLY }`
- `SetsController.php:51-72` — az `upsert` **nem** ellenőriz szerepkört

A `role_hierarchy` (`security.yaml:39-43`) létezik, de egyetlen végpont
sem hivatkozik rá. Bármely hitelesített felhasználó — beleértve a
`ROLE_MESTER`-t — tetszőleges státuszba állíthat tetszőleges szettet a
saját tenantján belül, közvetlen `PUT /api/sets/{id}` hívással.

**Elfogadási teszt:** minden szerep × művelet párra allow/deny teszt;
tiltott hívás `403`, **adatmódosítás nélkül**.

---

### 4.3 `AUD-P0-003` — A szinkronizálás elveszíti a munkát szerverhiba után

**Ez a csomag legsúlyosabb hibája.** **E3**

**Bizonyíték:**

```js
// rpw-anvelope-red.html:3442
const _send=(m,p,b)=>fetch(RA_API+p,{method:m,headers:_hdr(),body:JSON.stringify(b)}).then(r=>r.json());

// rpw-anvelope-red.html:3472
try{await race(SB.from('gum_sets').upsert({…}),4000);DIRTY.delete(id)}catch(e){}
```

A `_send` **nem vizsgálja** a HTTP státuszt — nincs `r.ok`, nincs
`throw`. Egy `401`, `403`, `409`, `422` vagy `500` válasz JSON törzzsel
**sikeresen feloldódik**. Emiatt a `DIRTY.delete(id)` lefut, és a
függőben lévő módosítás **kikerül a kimenő sorból**, noha a szerver
elutasította.

A hiba **néma**: az üres `catch(e){}` semmit nem jelez, és a 30
másodpercenként futó `pullAll()` (`:3498`) ezután a szerver régi
állapotával írja felül a helyi rekordot.

**Reprodukciós lépések:**
1. Lejárt JWT mellett módosíts egy szettet.
2. A `PUT /api/sets/{id}` `401`-et ad JSON törzzsel.
3. A `DIRTY` halmazból az elem törlődik.
4. A következő `pullAll()` visszaírja a szerveroldali régi adatot.
5. A módosítás **véglegesen elveszett**, figyelmeztetés nélkül.

**Elfogadási teszt:** `401/403/409/422/429/5xx/timeout` esetén a kimenő
sor eleme **megmarad**, hibaszámlálóval és a felületen látható állapottal.

---

### 4.4 `AUD-P0-004` — A fotó és a QR-olvasás szimulált

**Bizonyíték:** · **E3**

```js
// rpw-anvelope-red.html:2461
function scanSet(){
  if(!guard('STORE','scan SetQR'))return;
  RS.set=true;                       // ← ez a teljes „szkennelés"
  $('stSet').textContent='① QR SET ✓';
  toast('SetQR citit: <b>'+(curSet.sid||curSet.setId)+'</b> — sursa de adevăr.','','SCAN 1/2');
```

- `scanSet()` (`:2461`) és `scanLoc()` (`:2469`) **boolean értéket állít**;
  nincs kamera, nincs dekóder, nincs összehasonlítás.
- A `scanSet` a **saját** `curSet.sid` értékét írja ki „beolvasottként" —
  azaz sosem térhet el, tehát eltérést sem tud jelezni.
- A fotó (`:2893-2899`) `RF[f]` kapcsoló; „Poză OK" felirat valódi
  képbájtok, MIME-ellenőrzés és hash nélkül.
- A szerveroldali `InvariantVoter:60-64` ugyanezeket a **kliens által
  küldött** boolean mezőket fogadja el bizonyítékként.

**Következmény:** a „kettős szkennelés" és a „2/2 fotó" mint biztonsági
kontroll **nem létezik** — sem a kliensen, sem a szerveren.

---

### 4.5 `AUD-P0-005` — `postMessage` helyettesítő karakterrel

**Bizonyíték:** `rpw-anvelope-red.html:3554, 3563, 3584, 3604, 3644` · **E3**

Mind az öt kimenő üzenet `'*'` célorigint használ:

```js
try{ parentWin.postMessage({type:'RA_REQUEST_CAR',source:'anvelope'},'*'); return true; }
```

Bejövő oldalon nem találtam `event.origin` vagy `event.source`
ellenőrzést. Bármely beágyazó oldal olvashatja a járműadatokat, és
bármely keret küldhet `RA_*` üzenetet.

---

### 4.6 `AUD-P0-006` — Titkok a szétosztott csomagban

**Bizonyíték:** `backend/.env` · **E3**

A fájl **hét kitöltött értéket** tartalmaz: `APP_ENV`, `APP_SECRET`,
`DATABASE_URL`, `JWT_SECRET_KEY`, `JWT_PUBLIC_KEY`, `JWT_PASSPHRASE`,
`CORS_ALLOW_ORIGIN`.

**Az értékeket nem másoltam ki, és nem is fogom.** Amit a szerkezetükből
biztonságosan meg lehet állapítani:

- a `DATABASE_URL` a `127.0.0.1:5432` gépre mutat → **fejlesztői jellegű**;
- a `CORS_ALLOW_ORIGIN` szintén helyi címre illeszkedik → **fejlesztői jellegű**;
- az `APP_SECRET` (36 karakter) és a `JWT_PASSPHRASE` (24 karakter)
  **nem tartalmaz placeholder-mintát** (`CHANGE_ME`, `your…`, `xxx`), tehát
  **nem zárható ki, hogy valódi**.

**Ajánlás:** mivel a fájl ZIP-ben utazott, az `APP_SECRET`, a
`JWT_PASSPHRASE` és a JWT kulcspár **cseréje indokolt**, függetlenül
attól, hogy fejlesztői környezethez tartoztak-e. A `.env` kerüljön ki a
verziókövetésből, és lépjen a helyébe `.env.example`.

Éles végpontot nem hívtam, titkot nem használtam.

---

### 4.7 `AUD-P1-001` — Nincs verzióellenőrzés: néma felülírás

**Bizonyíték:** `SetsController.php:66-68` · **E3**

```php
$set->apply($data);
$this->em->persist($set);
$this->em->flush();
```

Nincs `version`/ETag, nincs `If-Match`, nincs `409 Conflict`. Két
recepciós egyidejű szerkesztése esetén az utolsó írás nyer, csendben.
Ez a fejlesztési kontroll 9. szabályának megsértése.

---

### 4.8 `AUD-P1-002` — Nincs idempotencia

**Bizonyíték:** a teljes `backend/src/Controller/**` · **E3**

Egyetlen végpont sem fogad `Idempotency-Key` fejlécet. A kétszer
elküldött `POST /api/log` **két** auditbejegyzést hoz létre. A migrációban
nincs erre részleges egyedi index.

---

### 4.9 `AUD-P1-003` — A localStorage többeszközös adatbázisként bemutatva

**Bizonyíték:** `rpw-anvelope-red.html` — 10 `localStorage` hivatkozás,
`saveAll()` a helyi állapotot ide írja · **E3**

A böngésző `localStorage` eszközhöz és origin-hez kötött. A recepció 2–3
kliense és a szerelői telefon **nem** ugyanazt az adatot látja offline.
A 48 órás helyi működés ezen a rétegen nem teljesíthető.

---

### 4.10 `AUD-P1-004` — Az auditnapló „immutable" jelzője megalapozatlan

Lásd 3. pont. Az alkalmazásszintű append-only helyes, de az
adatbázis-szintű védelem hiányzik. A megnevezést vagy alá kell támasztani
(`REVOKE UPDATE, DELETE`, trigger), vagy el kell hagyni.

---

## 5. Pontozás

A minősítés **nem átlag**: a leggyengébb kritikus terület határoz.

| Terület | Pont /10 | Bizonyíték |
|---|---|---|
| Tenant-izoláció | 7 | E3 — repository szinten jelen van |
| Auditnapló (aktor hitelessége) | 6 | E3 — szerveroldali aktor, de nincs DB-védelem |
| Domain-modell | 4 | E3 — a `TireSet.data` szabad JSON, nincs tipizálás |
| Állapotgép | 3 | E3 — nincs átmenettábla, tetszőleges státusz írható |
| Frontend-architektúra | 2 | E3 — 3684 soros egyfájlos HTML, üzleti logikával |
| API-kontraktus | 2 | E3 — nincs séma, nincs verzió, nincs idempotencia |
| Bizonyítékkezelés (fotó/QR) | 1 | E3 — szimulált |
| Adatintegritás / szinkron | 1 | E3 — igazolt néma adatvesztés |
| Autentikáció | 1 | E3 — hiba esetén nyit |
| Jogosultság (RBAC) | 1 | E3 — nincs szerveroldali művelet-szintű ellenőrzés |
| Offline működés | 1 | E3 — localStorage nem alkalmas |
| Tesztelés | 0 | **egyetlen teszt sincs** |
| CI/CD | 0 | hiányzik |

**Készültség a master prompt céljához mérve: ~10–12%.**
Ez a szám a *célrendszerhez* viszonyít (autonóm szervizigazgató,
150–200 tenant, 48 órás offline). Demonstrátorként a csomag lényegesen
többet teljesít — de demonstrátornak készült, és annak jó.

---

## 6. A legnagyobb üzleti kárt okozó egyetlen hiba

> **`AUD-P0-003` — a szinkronizálás néma adatvesztése.**

Indoklás: a többi P0 hiba **támadót** igényel. Ez nem: elég egy lejárt
token vagy egy szerverfrissítés. A kár *csendes* (nincs hibaüzenet),
*visszafordíthatatlan* (nincs kimenő sor, ahonnan újra lehetne küldeni),
és pontosan azt a réteget rombolja, amelyre a szerviz a bizonyítékait
építi. Egy elveszett átadási bejegyzés jogvitában nem pótolható.

---

## 7. Amit ez az audit **nem** tudott ellenőrizni

Tisztességtelen lenne ezeket hallgatólagosan „rendben"-nek venni:

- a Symfony backend **futási** viselkedése (nincs PHP/Composer/PostgreSQL) — `NEM ELLENŐRIZHETŐ`;
- a migráció lefutása üres adatbázison — `NEM ELLENŐRIZHETŐ`;
- a felület tényleges viselkedése böngészőben — `NEM ELLENŐRIZHETŐ`;
- a JWT élettartam, visszavonás és kijelentkezés valós működése — `NEM ELLENŐRIZHETŐ`;
- teljesítmény bármilyen adatmennyiség mellett — `NEM ELLENŐRIZHETŐ`;
- a román jogi megfelelés (1,6 mm, elhagyott vagyontárgy) — `KÜLSŐ JOGI JÓVÁHAGYÁS SZÜKSÉGES`.
