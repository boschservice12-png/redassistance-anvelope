# Hitelesítés bevezetése — üzemeltetői menetrend

Ez az `AUD-LIVE-P0-002` bezárásának útja: az éles adatbázis addig bárki
számára írható, amíg nincs hitelesítés, amihez az RLS-t kötni lehet.

**Állapot: BEFEJEZVE.** A 001, 002 és 003 migráció lefutott, a belépés
éles környezetben bizonyítottan működik (auth napló: `status 200 Login`),
és a zárás öt teszttel igazolt éles adaton.

| # | Éles ellenőrzés | Eredmény |
|---|---|---|
| 1 | anon lát-e szetteket | **hozzáférés megtagadva** ✅ |
| 2 | anon tud-e írni | **tiltva** ✅ |
| 3 | admin látja a saját szettjeit | 15 ✅ |
| 4 | idegen bérlő adminként lát-e | 0 ✅ |
| 5 | napló átírható-e | **tiltva** ✅ |

Mentés a zárás előtt: 98 sor, két időpontból (`gum_backup_20260807`).

### Létrehozott fiókok

| E-mail | Szerep | Bérlő |
|---|---|---|
| `boschservice12@yahoo.com` | `ROLE_ADMIN` | `f5e94d0d-7e3d-40fb-8e33-4f8b995d5793` |
| `boschservice1141@gmail.com` | `ROLE_STOREKEEPER` | ugyanaz |

Mindkettő megerősített e-maillel és `auth.identities` sorral.

> **A jelszót senki nem ismeri, engem is beleértve.** Az adatbázis
> generálta és azonnal elfelejtette. Beállítás: Supabase → Authentication
> → Users → a sor menüjében *Send password recovery*, vagy jelszó
> közvetlen megadása.
>
> Ez szándékos: ha én választanék jelszót, az bekerülne a beszélgetésbe.

### A 003 szabályai bizonyítva (E5, valós adaton)

Tranzakcióban alkalmazva, szimulált tokenekkel tesztelve, majd
visszagörgetve — az éles állapot nem változott.

| # | Teszt | Kapott | Elvárt | Ítélet |
|---|---|---|---|---|
| 1 | raktáros látja a saját bérlőjét | 15 | 15 | ✅ |
| 2 | idegen bérlő **adminként sem** lát | 0 | 0 | ✅ |
| 3 | szerelő nem írhatja a hivatalos rekordot | 0 | 0 | ✅ |
| 4 | raktáros írhat a saját bérlőjén | 15 | 15 | ✅ |
| 5 | `app_metadata` nélkül semmit nem lát | 0 | 0 | ✅ |

A 2. sor a legfontosabb: a bérlőhatárt a szerep **nem** írja felül.

---

## Miért nem lehet átugrani lépéseket

Az anon kulcs **tervezetten nyilvános** — a frontendben utazik. Ebből
következik, hogy bármilyen szabályt a jelenlegi felület teljesíteni tud,
azt egy támadó is teljesíti ugyanazzal a kulccsal.

> Hitelesítés nélkül nincs olyan RLS-szabály, amely egyszerre engedné
> működni a felületet és zárná ki a támadót.

A sorrend ezért kötött. A 003 nem „szigorúbb beállítás", hanem az utolsó
lépés, amely csak akkor működik, ha előtte minden más megvan.

---

## 1. lépés — Felhasználók (te döntesz, én nem)

Ehhez olyan információ kell, amit nem találhatok ki: **kik dolgoznak a
szervizben, milyen e-mail-címmel, és milyen szerepben.**

Szerepek, ahogy a `policy-engine.ts` használja őket:

| Szerep | Mit tehet |
|---|---|
| `ROLE_RECEPTION` | a hivatalos rekord gazdája: minőség igazolása, átadás |
| `ROLE_STOREKEEPER` | tárolás, kivétel |
| `ROLE_WORKER` | **csak** a rá kiosztott feladathoz fűz jelentést és bizonyítékot |
| `ROLE_MANAGER` | selejtezés, aláírás-megkerülés, vészhelyzeti felülbírálás |
| `ROLE_ADMIN` | politikaverzió közzététele |

Minden felhasználóhoz **kötelező** az `app_metadata`:

```json
{ "role": "ROLE_RECEPTION", "tenant_id": "<a gum_tenant.id értéke>" }
```

A bérlő azonosítója:

```sql
select id, slug, name from public.gum_tenant;
```

Felhasználó létrehozása a Supabase felületén (Authentication → Users →
Add user), vagy Admin API-val. Az `app_metadata`-t **nem** a felhasználó
állítja — ezért nem `user_metadata`.

> A belépés elutasítja azt a fiókot, amelynek nincs szerepe vagy bérlője,
> érthető üzenettel. Ez szándékos: az RLS úgysem engedne neki semmit, és
> jobb a belépésnél elbukni, mint egy üres képernyőn.

### Ami még eldöntendő

A műhelyi dolgozók a mesterprompt szerint **saját telefonon, PIN-nel**
dolgoznának, nem e-mail–jelszó párral. A jelenlegi belépés e-mail alapú.
Ez termékdöntés: vagy minden dolgozó kap fiókot, vagy a PIN-es PWA külön
utat kap. Amíg ez nincs eldöntve, a recepció és a raktár fiókjaival lehet
indulni.

---

## 2. lépés — A felület telepítése

A tárolóban lévő `frontend/rpw-login-red.html` már Supabase Authtal
dolgozik, és a `frontend/rpw-anvelope-red.html` munkamenet-őrt kapott:
érvényes munkamenet nélkül visszairányít a belépésre.

**Ellenőrizd telepítés előtt:**

- [ ] a belépés valódi fiókkal működik;
- [ ] rossz jelszóval elutasít;
- [ ] a modul közvetlen URL-lel, belépés nélkül **nem** nyílik meg;
- [ ] lejárt munkamenettel visszairányít;
- [ ] szerep vagy bérlő nélküli fiók érthető üzenettel bukik.

**Fontos korlát:** a tárolóban lévő frontend a ZIP-ből örökölt változat.
Ha az élesben futó fájl eltér, a foltokat oda kell átvezetni — a
`git diff 58f8dca origin/main -- frontend/` megmutatja, mi változott.

---

## 3. lépés — `002_server_side_audit_actor.sql`

**Ez a migráció megtöri a hitelesítés nélküli naplóírást.** Csak akkor
futtasd, ha a 2. lépés kész és telepítve van.

Amit tesz: a napló aktorát triggerből, `auth.uid()`-ból írja; amit a
kliens küld, azt eldobja. A meglévő 33 bejegyzés `actor_verified = false`
jelölést kap — nem töröljük és nem írjuk át, de nem is tekintjük
bizonyítéknak.

Ellenőrzés utána (mindnek **hibára** kell futnia):

```sql
update public.gum_log set detail = 'hamis' where id = 1;
delete from public.gum_log where id = 1;
```

---

## 4. lépés — `003_rls_lockdown.sql`

**Ez zárja be az `AUD-LIVE-P0-002`-t.** A megengedő szabályok helyére
bérlő- és szerepkötött szabályok lépnek, az `anon` pedig minden jogát
elveszíti.

Ellenőrzés utána:

- [ ] anon kulccsal minden lekérdezés üres vagy hibás;
- [ ] „A" bérlő tokenjével „B" bérlő sora nem látszik;
- [ ] `ROLE_WORKER` tokennel a `gum_sets` frissítése elbukik;
- [ ] frissítés másik `tenant_id`-ra elbukik (`WITH CHECK`).

---

## Visszaút

Minden lépés előtt frissítsd a mentést:

```sql
insert into public.gum_backup_20260807 (source_table, row_id, payload)
select 'gum_sets', t.id, to_jsonb(t) from public.gum_sets t;
```

A 003 visszavonása: a `docs/HARVIN_LIVE_SUPABASE_AUDIT.md` 2.2 pontja
tartalmazza az **eredeti** nyolc szabályt, szó szerint. Azokat
visszaállítva a rendszer a mai állapotba kerül — a mai állapot viszont
az, amelyben bárki írhat.
