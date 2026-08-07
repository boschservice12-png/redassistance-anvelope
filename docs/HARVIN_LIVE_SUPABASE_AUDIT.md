# Az ÉLES GumiWorkflow audit — `xutdieglcjpnqajqhtmy`

**Projekt:** `redassistance-anvelope` (eu-west-1, PostgreSQL 17.6.1.127)
**Dátum:** 2026-08-07
**Módszer:** csak olvasó lekérdezések. **Semmit nem módosítottam.**

---

## 0. Miért készült ez a dokumentum

A korábbi `HARVIN_BASELINE_AUDIT.md` a **ZIP-ben kapott Symfony csomagot**
vizsgálta. Kiderült, hogy az **nem az, ami fut**. Az éles GumiWorkflow
közvetlenül ehhez a Supabase-projekthez beszél — ezt a ZIP frontendjének
`_makeSB()` shimje is elárulja: pontosan a `gum_sets`, `gum_meta`,
`gum_log` táblákra képez le.

### Két korábbi megállapításomat vissza kell vonnom

| Korábbi állítás | Hol volt igaz | Élesben |
|---|---|---|
| „A tenant-izoláció valóban jelen van" (`SetsController.php:44,55`) | a Symfony csomagban | **NINCS** — a sémában nincs bérlő-oszlop |
| „Az auditnapló szerveroldali aktorral" (`LogController.php:47-48`) | a Symfony csomagban | **NINCS** — az aktort a kliens küldi |

Ezek a Symfony csomag erényei voltak. A Symfony csomag **nem fut**.
Élesben egyik védelem sem létezik.

---

## 1. A séma

```
public.gum_sets   RLS: on   15 sor   id text PK · data jsonb · updated_at timestamptz
public.gum_meta   RLS: on    1 sor   id text PK · data jsonb · updated_at timestamptz
public.gum_log    RLS: on   33 sor   id bigint PK · ts · set_id · ev · by_user · role · detail · flag
```

Amit a séma **nem** tartalmaz — mindegyik ellenőrizve (**E4**):

- **nincs `tenant_id` oszlop sehol** → a 150–200 izolált szerviz
  topológiája ezen a sémán nem valósítható meg;
- **nincs `version` / ETag oszlop** → optimista zárolás lehetetlen;
- **nincs `status` oszlop** → az állapot a `data` jsonb-ben lakik, tehát
  adatbázis-szintű megszorítás nem véd tőle;
- **nincs idegen kulcs** `gum_log.set_id` → `gum_sets.id` között;
- **nincs idempotencia-kulcs**.

---

## 2. `AUD-LIVE-P0-001` — Nincs hitelesítés, és az RLS mindenkit beenged

**Ez a legsúlyosabb lelet. Bizonyíték: E4 (futtatással reprodukálva).**

### 2.1 Nincs egyetlen felhasználó sem

```sql
select count(*) from auth.users;   →  0
```

A projektben **nincs hitelesítés**. Nem gyenge — nincs.

### 2.2 Az RLS bekapcsolva, de minden szabály megengedő

```sql
select tablename, policyname, roles, cmd, qual, with_check from pg_policies …
```

| Tábla | Szabály | Szerep | Művelet | `USING` | `WITH CHECK` |
|---|---|---|---|---|---|
| `gum_sets` | `gum_sets_sel` | `public` | SELECT | `true` | — |
| `gum_sets` | `gum_sets_ins` | `public` | INSERT | — | `true` |
| `gum_sets` | `gum_sets_upd` | `public` | UPDATE | `true` | — |
| `gum_meta` | `gum_meta_sel` | `public` | SELECT | `true` | — |
| `gum_meta` | `gum_meta_ins` | `public` | INSERT | — | `true` |
| `gum_meta` | `gum_meta_upd` | `public` | UPDATE | `true` | — |
| `gum_log` | `gum_log_sel` | `public` | SELECT | `true` | — |
| `gum_log` | `gum_log_ins` | `public` | INSERT | — | `true` |

A `public` szerep a PostgreSQL-ben **mindenkit** jelent, beleértve az
`anon` szerepet — azt a kulcsot, amely **tervezetten a frontendben
utazik**, tehát bárki kiolvashatja a böngésző forrásából.

### 2.3 Következmény

> **Aki megnyitja az oldalt, teljes olvasási és írási joggal rendelkezik
> a teljes gumi-adatbázison.**

Nem kell hozzá támadói tudás: az anon kulcs kiolvasása, majd egyetlen
`curl` elég ahhoz, hogy bárki
- kiolvassa az összes szettet, ügyféladatot és naplót,
- tetszőleges szettet tetszőleges státuszba állítson,
- hamis auditbejegyzéseket írjon.

### 2.4 A biztonsági tanácsadó ezt NEM jelzi

```
mcp__Supabase__get_advisors(type: security)  →  { "lints": [] }
```

Nulla figyelmeztetés. A tanácsadó a **kikapcsolt** RLS-t keresi, nem a
megengedő szabályt. Ez fontos tanulság: *a zöld tanácsadó nem bizonyíték.*
Pontosan ezért kellett a `pg_policies` lekérdezése.

---

## 3. `AUD-LIVE-P0-002` — Az auditnapló hamisítható

**E4.** A napló **append-only** — és ez érdem: `gum_log`-ra nincs UPDATE
és nincs DELETE szabály, tehát az `anon` nem tud törölni vagy átírni.

De a *tartalma* nem bizonyíték:

```sql
select count(distinct by_user), string_agg(distinct role, ', ') from gum_log;
→ 2 · "DEPOZITAR, RECEPȚIE"
```

A `by_user` és a `role` **kliens által küldött, nullázható szöveg**,
`WITH CHECK (true)` mellett. A frontend ezeket a `ROLE` változóból írja
(`rpw-anvelope-red.html:1239`), amelyet a felhasználó a legördülőből
állít (`:360`, `:1221`).

A naplóban látható `DEPOZITAR` és `RECEPȚIE` érték tehát **pontosan a
legördülő két állása** — nem hitelesített azonosság. Bárki írhat
`ADMIN` néven bejegyzést.

> Egy jogvitában ez a napló nem bizonyít semmit: se azt, ki tette, se
> azt, hogy megtörtént-e.

---

## 4. `AUD-LIVE-P0-003` — Az adatvesztés élesben SÚLYOSABB

A korábban dokumentált `AUD-P0-003` a Symfony shimre vonatkozott. Az
éles, `supabase-js`-t használó úton **rosszabb a helyzet**.

A `supabase-js` kliens **nem dob** HTTP-hibára: `{ data, error }`
alakkal *feloldódik*. A frontend pedig ezt írja:

```js
try{await race(SB.from('gum_sets').upsert({…}),4000);DIRTY.delete(id)}catch(e){}
```

Nincs `.error` vizsgálat. Tehát a `DIRTY.delete(id)` **minden esetben
lefut**, kivéve az időtúllépést — RLS-elutasításnál, megszorítás-sértésnél
és hálózati 4xx-nél egyaránt.

Megjegyzendő, hogy a `pullAll()` **ellenőrzi** a hibát
(`if(r&&r.error)throw r.error`), a `pushDirty()` viszont **nem**. Az
íróágon hiányzik pontosan az az ellenőrzés, amely az olvasóágon megvan.

A `harvin/v1/sync/outbox.ts` javítása ezt is fedi: a `classifyHttp`
mellett a `supabase-js` `{data,error}` alakját is `TransportOutcome`-ra
kell képezni — az `error !== null` **soha** nem lehet `ACK`.

---

## 5. `AUD-LIVE-P1-001` — Néma felülírás, megerősítve a sémából

Nincs `version` oszlop, és az `upsert` teljes `data` jsonb-t ír. Két
recepciós egyidejű szerkesztésénél az utolsó írás nyer, csendben. A
korábbi `AUD-P1-001` ezzel **E4 szintre** erősödött.

---

## 6. `AUD-LIVE-P1-002` — A többbérlős topológia nem támogatott

A séma egybérlős siló. A master prompt 150–200 izolált szervizt ír elő.
Ez nem hiányzó szabály, hanem **hiányzó oszlop**: `tenant_id` nélkül a
`harvin/v1/security/policy-engine.ts` bérlőizolációja nem köthető be.

---

## 7. Mit jelent ez a korábbi munkára

A `harvin/v1/` modulok **érvényesek maradnak** — tiszta logika,
adatbázistól függetlenek. De a bekötési célpont megváltozott:

| Modul | Korábbi célpont | Valódi célpont |
|---|---|---|
| `security/policy-engine.ts` | Symfony `denyAccessUnlessGranted` | **RLS-szabályok + Edge Function** |
| `security/session.ts` | Lexik JWT | **Supabase Auth** (jelenleg nem létezik) |
| `sync/outbox.ts` | `_send` HTTP-státusz | **`supabase-js` `{data,error}`** |
| `domain/tireset-state-machine.ts` | Symfony végpont | **Edge Function vagy DB-trigger** |

A `BLK-007` (PHP + PostgreSQL környezet) ezzel **tárgytalanná válik** —
nem PHP kell, hanem Supabase Edge Function és RLS.

---

## 8. Javítási sorrend — végrehajtás NEM történt

Az alábbi lépések éles adatbázist érintenek. **Egyiket sem hajtottam
végre**; felhatalmazás nélkül nem nyúlok éles adathoz.

**Fontos figyelmeztetés:** az RLS lezárása **azonnal megbénítja a jelenlegi
felületet**, mert az anon kulcson kívül nincs más hitelesítője. A helyes
sorrend ezért:

1. **Supabase Auth bevezetése** — felhasználók, szerepek (`app_metadata`),
   bejelentkezés a felületen. Amíg nincs identitás, nincs mihez kötni a
   szabályt.
2. **`tenant_id` oszlop** felvétele mindhárom táblára, feltöltés, majd
   `NOT NULL`.
3. **RLS újraírása**: `USING (tenant_id = auth.jwt() ->> 'tenant_id')`, és
   az írás szerephez kötése.
4. **`by_user` / `role` szerverre kötése** — trigger vagy Edge Function
   írja `auth.uid()`-ból; a kliens értéke figyelmen kívül.
5. **`version` oszlop** és `UPDATE … WHERE version = $expected` → 409.
6. **Állapotátmenet kikényszerítése** trigger vagy Edge Function szinten,
   a `tireset-state-machine.ts` táblája alapján.
7. **`pushDirty` hibaellenőrzése** (`AUD-LIVE-P0-003`).

Az 1. és a 2. lépés migrációt igényel meglévő, valós adaton (15 szett,
33 naplóbejegyzés) — ezekhez mentés és visszagörgetési terv kell.

---

## 9. Amit ez az audit nem ellenőrzött

- a `data` jsonb tényleges tartalma és személyesadat-tartalma — nem
  nyitottam meg ügyféladatot;
- az anon kulcs tényleges közzététele (melyik oldalon, milyen kulccsal);
- Edge Function-ök és Storage-vödrök jogosultsága;
- a `gum_meta` egyetlen sorának szerepe;
- hogy a 15 szett éles ügyféladat-e vagy teszt.
