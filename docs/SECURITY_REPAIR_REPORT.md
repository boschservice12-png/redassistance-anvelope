# Biztonsági javítási jelentés

Szerkezet minden tételnél: **megállapítás → javítás → teszt → bizonyíték**.

| Hiba | Állapot |
|---|---|
| `AUD-P0-003` néma szinkron-adatvesztés | mag: **javítva** (E5, 30 teszt) · felület: **javítva** · telepítve: **nem** |
| `AUD-P0-001` belépés hiba esetén nyit | mag: **javítva** (E5) · felület: **javítva** · telepítve: **nem** |
| `AUD-P0-002` nincs szerveroldali RBAC | mag: **javítva** (E5) · bekötés (RLS/Edge Function): **hátravan** |
| `AUD-P0-005` `postMessage '*'` | mag: **javítva** (E5, 21 teszt) · felület: **javítva** · telepítve: **nem** |
| `AUD-P0-004` szimulált fotó/QR | mag: **javítva** (E5, 30 teszt) · felület: **javítva** · eszközön nem próbálva |
| `AUD-P0-006` titkok a csomagban | `.env.example` kész, **rotáció a tulajdonosé** |

A `tests/harvin-security.test.ts` **50 tesztje** fedi együtt az
`AUD-P0-001` és `AUD-P0-002` tételt.

> **Közös korlát:** a foltok a tárolóban **alkalmazva vannak** (külön
> commitokban, az eredetihez képest diffelhetően), és a beágyazott szkript
> szintaxisa ellenőrzött. De **böngészőben nem futtattam** őket, és a
> telepített példányra sem kerültek ki. A bizonyíték szintje ezért **E3** —
> a kód helyes, a viselkedés nem igazolt.
>
> Külön figyelmeztetés az `AUD-P0-005`-höz: az `RA_PEER_ORIGINS` lista
> **üresen indul**, és üres listával a RED-integráció **nem működik**. Ez
> szándékos — egy sor konfiguráció oldja fel, lásd `frontend/rpw-anvelope-red.html`.

---

## AUD-P0-003 — A szinkronizálás néma adatvesztése

### 1. Megállapítás

**Fájl:** `frontend/rpw-anvelope-red.html:3442` és `:3472` · **E3**

```js
const _send=(m,p,b)=>fetch(RA_API+p,{method:m,headers:_hdr(),body:JSON.stringify(b)}).then(r=>r.json());
…
try{await race(SB.from('gum_sets').upsert({…}),4000);DIRTY.delete(id)}catch(e){}
```

Két hiba egymásra épül:

1. **`_send` nem vizsgálja a HTTP státuszt.** Nincs `r.ok`, nincs `throw`.
   Egy `401`, `403`, `409`, `422` vagy `500` válasz JSON törzzsel
   **sikeresen feloldódik**.
2. **Az üres `catch(e){}` elnyeli a maradékot.** Ami mégis dobna
   (időtúllépés), az is nyomtalanul eltűnik.

Együtt: a `DIRTY.delete(id)` lefut egy **elutasított** írás után is. A
módosítás kikerül a kimenő sorból, a 30 másodpercenkénti `pullAll()`
(`:3498`) pedig visszaírja a szerver régi állapotát.

**A kár jellemzői:** néma (nincs hibaüzenet), visszafordíthatatlan (nincs
hova visszatérni), és nem igényel támadót — elég egy lejárt token.

### 2. Javítás

**Új modul:** `harvin/v1/sync/outbox.ts`

Az uralkodó szabály egyetlen mondatban:

> **Kizárólag ellenőrzött szerveroldali visszaigazolás üríti a sort.**

A `flush()` `switch`-ében **egyetlen** ág hívja a `this.items.delete()`-et:
az `ACK`. Minden más kimenetel megtartja az elemet.

| Kimenetel | HTTP | Állapot | Sorban marad | Automatikus újrapróbálás |
|---|---|---|---|---|
| `ACK` | 2xx + érvényes séma | `SYNC_CONFIRMED` | **nem** — ez a cél | — |
| `CONFLICT` | 409 | `SYNC_CONFLICT` | **igen** | nem — emberi feloldás |
| `REJECTED` | 400, 422 | `SYNC_FAILED` | **igen** | nem — javítás kell |
| `AUTH` | 401, 403 | `SYNC_PENDING` + `awaitingReauth` | **igen** | nem — újrahitelesítésig |
| `RETRYABLE` | 429, 5xx, timeout, hálózat | `SYNC_PENDING` | **igen** | igen, visszalépéssel |
| `INVALID_RESPONSE` | 2xx séma nélkül | `SYNC_PENDING` | **igen** | igen, visszalépéssel |

További kikötések:

- **A 2xx sem elég önmagában.** A `classifyHttp` a törzs `data` mezőjét is
  megköveteli; enélkül `INVALID_RESPONSE`. Pontosan ez az eset okozta a
  vesztést az eredeti kódban.
- **Nincs csendes „utolsó írás nyer".** A 409 megőrzi a kiszolgáló
  verzióját és rekordját; a feloldás kifejezett választás
  (`KEEP_LOCAL` — átültetés a friss verzióra, vagy `KEEP_SERVER` — a helyi
  munka eldobása).
- **Nincs újrapróbálási vihar.** Visszalépés 2s → 4s → … → 300s felső
  korláttal; a 401 miatt félretett elem a sikeres belépésig (`onReauthenticated()`)
  meg sem próbálkozik.
- **A végleges hiba sem törölhet.** `MAX_ATTEMPTS` (8) után az elem
  `SYNC_FAILED`, de **a sorban marad**, és kézzel újraindítható.
- **Idempotens.** Ugyanaz a kulcs nem hoz létre második elemet, és egy
  kísérletet eredményez — egy eredmény, egy auditbejegyzés.
- **Nincs elnyelt hiba.** Minden megtartott elemnek van `lastError`
  értéke; a teszt ezt külön ellenőrzi.

### 3. Teszt

`tests/harvin-outbox.test.ts` — **30 teszt, mind zöld**

A központi elem egy táblázatos teszt, amely mind a kilenc pusztító
kimenetelen végigmegy, és mindegyiknél ugyanazt állítja: az elem
megmaradt, nincs hamis siker, és van hibaüzenet.

```
401 hitelesítés · 403 jogosultság · 409 ütközés · 422 érvénytelen törzs ·
429 túl sok kérés · 500 kiszolgálóhiba · 503 nem elérhető ·
időtúllépés · séma nélküli 200
```

Külön teszt játssza vissza az eredeti hibát („lejárt token mellett a
módosítás NEM vész el"): az átadási bejegyzés aláírással együtt megmarad,
majd újrahitelesítés után ugyanazzal a kulccsal megy fel.

### 4. Bizonyíték

```bash
$ node --test --experimental-strip-types tests/harvin-outbox.test.ts
# tests 30
# pass 30
# fail 0
```

**Bizonyíték szintje: E5** (automatizált teszttel reprodukálva).

**Korlát, amit ki kell mondani:** ez a modul a *helyes* implementáció,
tesztekkel. A demonstrátor HTML fájlja **nincs átírva** — az a ZIP-ben
él, változatlanul, hashsel rögzítve. Az alábbi folt alkalmazása és
böngészőben való ellenőrzése hátravan; az addig **E3**, nem E5.

---

## Folt a demonstrátorhoz

Alkalmazandó: `frontend/rpw-anvelope-red.html`. Két hely.

### A) `_get` / `_send` — a hiányzó státuszellenőrzés (`:3441-3442`)

```js
/* ── ELŐTTE ─────────────────────────────────────────────────────── */
const _get=(p)=>fetch(RA_API+p,{headers:_hdr()}).then(r=>r.json());
const _send=(m,p,b)=>fetch(RA_API+p,{method:m,headers:_hdr(),body:JSON.stringify(b)}).then(r=>r.json());

/* ── UTÁNA ──────────────────────────────────────────────────────── */
async function _http(m,p,b){
  const res = await fetch(RA_API+p,{
    method:m, headers:_hdr(),
    ...(b!==undefined ? {body:JSON.stringify(b)} : {})
  });
  let body=null;
  try{ body = await res.json(); }catch(_){ body=null; }

  if(!res.ok){
    const err=new Error('HTTP '+res.status);
    err.status=res.status; err.body=body;
    throw err;                       // ← a hívó így NEM törli a sor elemét
  }
  // A 2xx sem elég: a szerződés a { data, error } alak.
  if(!body || typeof body!=='object' || !('data' in body)){
    const err=new Error('INVALID_RESPONSE');
    err.status=res.status;
    throw err;
  }
  return body;
}
const _get =(p)      => _http('GET',p);
const _send=(m,p,b)  => _http(m,p,b);
```

### B) `pushDirty` — az üres `catch` helyett látható állapot (`:3467-3476`)

```js
/* ── ELŐTTE ─────────────────────────────────────────────────────── */
try{await race(SB.from('gum_sets').upsert({…}),4000);DIRTY.delete(id)}catch(e){}

/* ── UTÁNA ──────────────────────────────────────────────────────── */
const SYNCSTATE = new Map();   // setId → {state, attempts, lastError, nextRetryAt}

async function pushDirty(){
  if(!SB) return;
  const now = Date.now();
  for(const id of [...DIRTY]){
    const s = SETS.find(x=>x.setId===id);
    if(!s){ DIRTY.delete(id); continue }

    const st = SYNCSTATE.get(id) || {state:'LOCAL_SAVED',attempts:0,lastError:null,nextRetryAt:null};
    if(st.awaitingReauth) continue;              // lejárt tokennel nincs vihar
    if(st.nextRetryAt && st.nextRetryAt > now) continue;

    st.attempts++;
    try{
      await race(SB.from('gum_sets').upsert({id:s.setId,data:s,updated_at:new Date().toISOString()}),4000);
      DIRTY.delete(id);                          // CSAK ellenőrzött válasz után
      SYNCSTATE.set(id,{state:'SYNC_CONFIRMED',attempts:0,lastError:null,nextRetryAt:null});
    }catch(e){
      // Az elem MARAD a DIRTY halmazban. A hiba látható és újrapróbálható.
      st.lastError = e.status ? ('HTTP '+e.status) : String(e.message||e);
      if(e.status===401 || e.status===403){ st.state='SYNC_PENDING'; st.awaitingReauth=true; st.nextRetryAt=null; }
      else if(e.status===409){ st.state='SYNC_CONFLICT'; st.nextRetryAt=null; }
      else if(e.status===400 || e.status===422){ st.state='SYNC_FAILED'; st.nextRetryAt=null; }
      else { st.state='SYNC_PENDING'; st.nextRetryAt = now + Math.min(2000*Math.pow(2,st.attempts-1),300000); }
      SYNCSTATE.set(id,st);
      renderSyncBadge();                         // nincs elnyelt hiba
    }
  }
}

function renderSyncBadge(){
  const pending = DIRTY.size;
  const conflict = [...SYNCSTATE.values()].filter(x=>x.state==='SYNC_CONFLICT').length;
  const failed   = [...SYNCSTATE.values()].filter(x=>x.state==='SYNC_FAILED').length;
  const el = document.getElementById('syncBadge');
  if(!el) return;
  el.textContent = pending===0 ? 'Sincronizat'
    : (pending+' în așteptare' + (conflict?(' · '+conflict+' conflict'):'') + (failed?(' · '+failed+' eșuat'):''));
  el.className = 'badge ' + (failed||conflict ? 'err' : pending ? 'warn' : 'ok');
}
```

### C) Ami ezzel együtt megszűnik

A `pullAll()` (`:3496`) üres `catch(e){}`-je ugyanígy javítandó, és a
„☁ Cloud conectat" toast (`:3481`) **nem** a kapcsolat létrejöttekor, hanem
az első sikeres `ACK` után jelenhet meg — különben bukott írásnál is azt
állítja, hogy a recepció és a depó ugyanazt látja.

---

## AUD-P0-001 — A belépés hiba esetén nyit

### 1. Megállapítás

**Fájl:** `frontend/rpw-login-red.html:213-229` · **E3**

```js
      if(res.status===401||res.status===400) return fail();
      // backend indisponibil (5xx / rețea) → cade în modul demo
    }catch(e){/* rețea → demo */}
  }
  // 2) Fără backend / indisponibil → mod demo (orice cont nenul intră).
  setTimeout(()=>enter(u),250);
```

Csak a `401` és a `400` vezet valódi elutasításhoz. **Minden más** — 5xx,
DNS-hiba, tűzfal, időtúllépés — a demo ágra esik, ahol bármely nem üres
felhasználónév/jelszó pár belép. Aki a backendet elérhetetlenné teszi,
tetszőleges azonosítóval bejut.

### 2. Javítás

**Új modul:** `harvin/v1/security/session.ts`

> **Belépés kizárólag bizonyított sikerből származhat. Minden más DENIED.**

A `classifyLoginResponse`-ban **egyetlen** ág ad `GRANTED`-et: a 2xx,
amelyben szerződésszerű munkamenet érkezett. A hiba nem enyhítő
körülmény, hanem tiltó ok — nincs demo tartalék, nincs helyi felhasználó.

| Bemenet | Eredmény |
|---|---|
| hálózati hiba / időtúllépés (`status === null`) | `DENIED · BACKEND_UNAVAILABLE` (újrapróbálható) |
| 5xx | `DENIED · BACKEND_UNAVAILABLE` (újrapróbálható) |
| 429 | `DENIED · RATE_LIMITED` |
| 401 / 403 / 4xx | `DENIED · INVALID_CREDENTIALS` |
| **2xx hiányos törzzsel** | `DENIED · INVALID_RESPONSE` |
| 2xx teljes munkamenettel | `GRANTED` |

A `parseSession` szigorú: hiányzó bérlő, üres vagy részben hibás
szereplista, értelmezhetetlen lejárat — mind `INVALID_RESPONSE`. Egy üres
200-as válasz nem belépés.

Ezen felül:

- **`checkSession`** — védett útvonalhoz munkamenet kell; a lejárat
  *pillanatában* már nem érvényes, a visszavont munkamenet elutasított, és
  a bérlő eltérése `TENANT_MISMATCH`.
- **`evaluatePin`** — 5 hibás kísérlet után 15 perc zárolás. Zárolás alatt
  **a helyes PIN sem nyit** — különben a zárolás csak lassítás lenne. A
  `REJECTED` válasz ismeretlen és ismert dolgozónál azonos (felsorolás
  elleni védelem).

### 3. Teszt és bizonyíték

`tests/harvin-security.test.ts` — a belépési rész **16 tiltó esetet**
sorol fel táblázatosan, köztük a `200 token nélkül` és a
`200 hibás szereplistával` eseteket.

---

## AUD-P0-002 — Nincs szerveroldali, művelet-szintű jogosultság

### 1. Megállapítás

**Fájl:** `config/packages/security.yaml:36`, `SetsController.php:51-72` · **E3**

```yaml
- { path: ^/api, roles: IS_AUTHENTICATED_FULLY }
```

A kiszolgáló csak annyit kér, hogy a hívó *be legyen jelentkezve*. A
`role_hierarchy` létezik, de egyetlen végpont sem hivatkozik rá. Bármely
hitelesített felhasználó — akár szerelő — tetszőleges státuszba állíthat
bármely szettet közvetlen `PUT /api/sets/{id}` hívással. A felületi
`setRole(this.value)` legördülő ehhez nem is kell.

### 2. Javítás

**Új modul:** `harvin/v1/security/policy-engine.ts`

> **1. Alapértelmezés a TILTÁS. Ami nincs kifejezetten engedélyezve, tilos.**
> **2. A szerep és a bérlő a munkamenetből jön, sosem a kérés törzséből.**

Az `authorize()` sorrendje szándékos:

1. **A kliens állítása** — ha a kérés saját bérlőt vagy olyan szerepet
   állít, amellyel a munkamenet nem rendelkezik: `CLIENT_CLAIM_REJECTED`.
   Nem csendben hagyjuk figyelmen kívül, hanem naplózható eseményként
   utasítjuk el.
2. **Bérlőhatár** — eltérő bérlő: `CROSS_TENANT`, és az üzenet
   szándékosan `az erőforrás nem található` (nem szivárogtat létezésről).
3. **Szerepkör** — nincs engedélyező szabály: `NO_RULE` vagy `ROLE_FORBIDDEN`.
4. **Finomabb feltételek** — állapot, kiosztás, értékhatár.

Nincs „az adminnak mindent szabad" gyűjtőszabály: az admin is csak
nevesített műveletet hajthat végre, hogy az auditban látszódjon, mit tett.

Kulcsfontosságú következmények, mind teszttel:

- a szerelő **nem** adhat át, nem igazolhat minőséget, nem selejtezhet;
- a szerelő csak a **rá kiosztott** feladathoz fűzhet hozzá;
- az aláírás megkerülése **nem recepciós**, hanem vezetői jog;
- ismeretlen állapot és ismeretlen érték **tiltás**, nem engedmény;
- az admin sem nyúlhat át másik bérlőhöz.

### 3. Teszt és bizonyíték

`tests/harvin-security.test.ts` — a jogosultsági rész 22 tesztje, köztük
a *„a legördülőből választott szerep nem ad hatáskört"* eset, amely
pontosan az eredeti hibát játssza vissza.

### 4. Bekötés — ami hátravan

Ez a modul a **döntést** adja. A Symfony végpontokba való bekötés
(`denyAccessUnlessGranted` minden író művelethez, a szerep a JWT-ből)
**nem történt meg** — az a `BLK-007` alatti PHP-környezetet igényli.

---

## AUD-P0-005 — `postMessage` helyettesítő karakterrel

### 1. Megállapítás

**Fájl:** `frontend/rpw-anvelope-red.html:3554, 3563, 3584, 3604, 3644` · **E3**

Mind az öt kimenő üzenet `'*'` célorigint használ, és a bejövő oldalon
nincs `event.origin` / `event.source` ellenőrzés.

### 2. Javítás

**Új modul:** `harvin/v1/channel/postmessage.ts`

- **`targetOriginFor`** — a `'*'` és az ismeretlen origin **dob**. Ha nincs
  pontosan egy ismert cél, inkább leállunk, mint hogy mindenkinek szóljunk.
- **Verziózott boríték** — `{ v, type, source, correlationId, payload }`.
- **Whitelistelt típusok** külön kimenő és bejövő irányra.
- **`validateInbound`** sorrendje: előbb *ki küldte*, csak azután *mit
  küldött*. Ismeretlen féltől érkező üzenetet nem elemzünk tovább.

Az origin-ellenőrzés **pontos egyezés**, nem `startsWith`. Külön teszt
őrzi az utótag-trükköt: a `https://red.example.com.evil.tld` elbukik.
Az engedélyezett origin önmagában sem elég — az `event.source` ablaknak
is a vártnak kell lennie, különben egy azonos originű felugró ablak
átcsúszna.

A törzs típusonként validált. A rendszám szűk mintára illeszkedik
(`/^[A-Z0-9-]{4,12}$/`), mert később DOM-ba és lekérdezésbe kerül — a
teszt XSS- és SQL-kísérletet is elutasíttat vele.

A visszaadott boríték a **megbízható** küldőt hordozza, nem a kliens
által küldött mezőt visszhangozza.

### 3. Teszt és bizonyíték

`tests/harvin-postmessage.test.ts` — **21 teszt, mind zöld**.

### 4. Folt a demonstrátorhoz

```js
/* ── ELŐTTE (öt helyen) ─────────────────────────────────────────── */
parentWin.postMessage({type:'RA_REQUEST_CAR',source:'anvelope'},'*');

/* ── UTÁNA ──────────────────────────────────────────────────────── */
const RA_PEER_ORIGIN = 'https://red.example.com';   // konfigurációból
function raSend(type, payload, correlationId){
  if(!parentWin) return false;
  if(RA_PEER_ORIGIN === '*') throw new Error("célorigin nem lehet '*'");
  parentWin.postMessage(
    { v:1, type, source:'anvelope', correlationId, payload },
    RA_PEER_ORIGIN                                   // ← pontos cél
  );
  return true;
}

/* Bejövő oldal — eddig teljesen hiányzott */
window.addEventListener('message', (ev)=>{
  if(ev.origin !== RA_PEER_ORIGIN) return;           // pontos egyezés
  if(ev.source !== parentWin) return;                // a várt ablak
  const m = ev.data;
  if(!m || typeof m!=='object' || m.v!==1) return;
  if(!['RA_OPEN_CAR','RA_CLOSE','RA_PING'].includes(m.type)) return;
  if(m.source!=='red') return;
  handleInbound(m);
});
```

---

## AUD-P0-004 — Szimulált fotó és QR

### 1. Megállapítás

**Fájl:** `frontend/rpw-anvelope-red.html` · **E3**

```js
function rsnap(f){ RF[f]=!RF[f]; … 'Poză OK' }     // a fotó egy kapcsoló
function scanSet(){ RS.set=true; … }               // ez volt a „szkennelés"
```

A legárulkodóbb részlet: a `scanSet` a **saját** `curSet.sid` értékét írta
ki „beolvasottként". Így sosem térhetett el a várttól, tehát eltérést sem
tudott jelezni — a kontroll nemcsak gyenge volt, hanem szerkezetileg
képtelen a feladatára.

### 2. Javítás

**Új modulok:** `harvin/v1/evidence/qr.ts`, `harvin/v1/evidence/photo.ts`

**QR-formátum bérlőkötéssel:** `RA1:SET:<tenant>:<ref>:<nonce>`. A bérlő a
kódba van sütve, így egy másik szerviz matricája itt nem lehet érvényes —
és ez nem múlik azon, hogy a hívó emlékszik-e az ellenőrzésre. A nonce
teszi megkülönböztethetővé az egyes leolvasásokat.

A páros szkennelés elutasítja: `WRONG_KIND` (felcserélt kódok),
`CROSS_TENANT`, `SET_MISMATCH`, `SLOT_NOT_ALLOWED`, `SLOT_OCCUPIED`,
`REPLAY`, `STALE_SCAN`, `WINDOW_EXPIRED`, `FUTURE_TIMESTAMP`.

**Fotó:** a bájtok és a lenyomat a bizonyíték. Megkötés formátumra, méretre
és felbontásra; az álló tájolás ugyanazzal a küszöbbel érvényes, mert a
műhelyben telefonnal fotóznak. Ugyanaz a kép kétszer nem két bizonyíték.

**Dekóder:** natív `BarcodeDetector`, külső könyvtár nélkül — friss offline
indításnál is működik. Ahol hiányzik, képfájlból olvas; kézi beírás
továbbra sem szkennelés.

### 3. Teszt és bizonyíték

`tests/harvin-evidence.test.ts` — **30 teszt, mind zöld**.

### 4. Korlát

A felületi rész **eszközön nincs kipróbálva**: ebben a környezetben nincs
kamera. A `BarcodeDetector` Chrome/Edge/Android alatt elérhető, iOS Safari
alatt jelenleg **nem** — ott a képfájlos ág hibaüzenettel elutasít, nem
enged tovább hamis bizonyítékkal. Ezt valós műhelyi telefonon kell
végigpróbálni (`BLK-006`).
