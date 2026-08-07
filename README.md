# RedAssistance Anvelope — GumiWorkflow

Önálló gumiszerviz-alkalmazás. **Nem része** a RedAssistance Core/v2
rendszernek: saját adatbázisa, saját felülete és saját életciklusa van.

| | |
|---|---|
| **Adatbázis** | Supabase `xutdieglcjpnqajqhtmy` (`redassistance-anvelope`) |
| **Táblák** | `gum_sets`, `gum_meta`, `gum_log` |
| **Felület** | `frontend/rpw-anvelope-red.html` (önálló HTML, közvetlenül a Supabase-hez beszél) |

---

## ⚠️ Aktuális biztonsági állapot: **NO-GO**

Az éles adatbázis jelenleg **bárki számára olvasható és írható**, aki
megnyitja az oldalt. Nem elméleti kockázat, hanem mért állapot:

- `auth.users` = **0** — hitelesítés nincs;
- mind a 8 RLS-szabály `USING(true)` a `public` szerepre, amely a
  PostgreSQL-ben mindenkit jelent, beleértve a frontendben utazó anon kulcsot;
- a szettek `client`, `plate` és `lastContact` mezőt hordoznak, tehát a
  kitettség **valós ügyfél-személyesadatot** érint.

Részletek és bizonyítékok: [`docs/HARVIN_LIVE_SUPABASE_AUDIT.md`](docs/HARVIN_LIVE_SUPABASE_AUDIT.md)
Javítási sorrend: [`harvin/supabase/README.md`](harvin/supabase/README.md)

**Ami már megtörtént:** a 49 sor (15 szett, 1 meta, 33 napló) mentése a
`gum_backup_20260807` védett táblába, amelyet az anon kulcs nem ér el.

---

## Szerkezet

```
frontend/            az ÉLES felület
legacy/              a ZIP-ből örökölt anyag, változatlanul
  backend-symfony/     nem fut — de az InvariantVoter és a szerveroldali
                       audit-aktor átemelésre érdemes megoldás
harvin/v1/           a Harvin döntési mag (tiszta logika, 198 teszt)
harvin/supabase/     migrációk az éles szigorításhoz
docs/                auditok és specifikációk
tests/               a mag tesztjei — adatbázis nélkül futnak
```

## A Harvin mag

| Modul | Mit véd ki |
|---|---|
| `v1/domain/truth.ts` | hamis siker — „helyben mentve" ≠ „szinkronizálva" |
| `v1/domain/tireset-state-machine.ts` | tetszőleges státuszírás; 20 állapot, 22 átmenet |
| `v1/policy/matrix-100.ts` + `v1/kernel/kernel.ts` | a 4D döntés; kemény kapu felülírja a pontszámot |
| `v1/sync/outbox.ts` | néma adatvesztés — csak visszaigazolás üríti a sort |
| `v1/security/session.ts` | belépés hibára nyit — mostantól zár |
| `v1/security/policy-engine.ts` | kliensoldali szerepkör; alapértelmezés a tiltás |
| `v1/channel/postmessage.ts` | `postMessage '*'` és ellenőrizetlen origin |
| `v1/evidence/qr.ts` | boolean-szkennelés; bérlőkötött kód, replay, elévülés |
| `v1/evidence/photo.ts` | boolean-fotó; MIME, méret, felbontás, lenyomat |

A mag **egyetlen külső függőséget sem használ**, és nem igényel adatbázist.

## Futtatás

```bash
npm install
npm test          # 198 teszt
npm run typecheck
```

## Dokumentáció

| Fájl | Tartalom |
|---|---|
| `docs/HARVIN_LIVE_SUPABASE_AUDIT.md` | **az éles rendszer audita** — itt kezdd |
| `docs/HARVIN_BASELINE_AUDIT.md` | a ZIP-csomag audita (a Symfony ág, amely nem fut) |
| `docs/SECURITY_REPAIR_REPORT.md` | megállapítás → javítás → teszt → bizonyíték |
| `docs/PRODUCTION_GO_NO_GO.md` | a kiadási ítélet és a nyitott tételek |
| `docs/HARVIN_4D_DECISION_SPEC.md` | a 100 pontos mátrix és SIM-GUMI-001 |
| `docs/GUMIWORKFLOW_STATE_MACHINE.md` | az állapotgép |
| `docs/INTEGRATION_BLOCKERS.md` | külső és jogi blokkolók |
