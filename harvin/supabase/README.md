# GumiWorkflow — éles Supabase szigorítás

**Projekt:** `xutdieglcjpnqajqhtmy` (`redassistance-anvelope`)
**Lelet:** `docs/HARVIN_LIVE_SUPABASE_AUDIT.md`

---

## Ami MÁR megtörtént

| Migráció | Mit tett | Kockázat |
|---|---|---|
| `gum_protected_snapshot_before_hardening` | 49 sor (15 szett + 1 meta + 33 napló) mentése a `gum_backup_20260807` táblába | hozzáadó, meglévő adatot nem érint |
| `gum_backup_revoke_anon_grants` | a mentés elzárása az `anon` és `authenticated` szerep elől | hozzáadó |

A mentés RLS-sel véd **és** nulla policyval, ráadásul a táblaszintű jogot
is visszavontuk. Az anon kulcsról nem érhető el.

**Visszavonás:** `drop table public.gum_backup_20260807;`

---

## Ami NINCS végrehajtva

Az alábbi migrációk **készen állnak, de nem futottak le**. Sorrendjük
kötött, és a 003 **megbénítja a jelenlegi felületet**, amíg a
hitelesítés nincs kész.

| # | Fájl | Előfeltétel | Töri a felületet? |
|---|---|---|---|
| 001 | `001_tenant_and_version.sql` | — | nem |
| 002 | `002_server_side_audit_actor.sql` | Supabase Auth működik | nem |
| 003 | `003_rls_lockdown.sql` | 001 + 002 + a felület belépteti a felhasználót | **IGEN** |

---

## Miért nem lehet előrehozni a 003-at

Az `anon` kulcs **tervezetten nyilvános** — a frontendben utazik, bárki
kiolvassa a böngésző forrásából. Ebből következik:

> Bármilyen RLS-szabályt, amit a jelenlegi felület teljesíteni tud,
> egy támadó is teljesíteni tud ugyanazzal a kulccsal.

Ezért hitelesítés nélkül **nincs olyan szabály**, amely egyszerre engedné
a felületet működni és zárná ki a támadót. A szigorítás nem
elhalasztható kényelmi lépés — csak a sorrend kötött.

**A hiányzó előfeltétel:** `auth.users` jelenleg **0**. Nincs kihez kötni
a szabályt.

---

## A teljes sorrend

1. **Supabase Auth bevezetése** — felhasználók, `app_metadata.tenant_id`,
   `app_metadata.role`; a felület bejelentkezteti a dolgozókat.
   *Ez nem SQL-feladat, hanem a felület átalakítása.*
2. `001_tenant_and_version.sql` — `tenant_id` és `version` oszlop.
3. `002_server_side_audit_actor.sql` — a napló aktora triggerből,
   `auth.uid()`-ból; a kliens értéke figyelmen kívül.
4. `003_rls_lockdown.sql` — a megengedő szabályok lecserélése.
5. Állapotátmenet kikényszerítése Edge Functionben vagy triggerben,
   a `harvin/v1/domain/tireset-state-machine.ts` táblája alapján.
6. `pushDirty` hibaellenőrzése a frontendben (`AUD-LIVE-P0-003`).

---

## Futtatás

Áttekintés után, egyenként:

```bash
supabase db push --project-ref xutdieglcjpnqajqhtmy
```

vagy a Supabase felületen SQL-szerkesztőből, migrációnként külön.

**Minden lépés előtt frissítsd a mentést**, ha időközben valós munka
keletkezett.
