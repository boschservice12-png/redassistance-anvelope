# HARVIN — döntési mag (v1)

Ez a könyvtár a HARVIN GumiWorkflow **döntési magja**. Új, verziózott
modul: az eredeti `Rpw gumiworkflow document (4).zip` demonstrátort
**nem** módosítja és nem váltja ki.

## Mi van kész, és mi nincs

**KÉSZ — automatizált teszttel bizonyítva (E5):**

| Modul | Fájl | Teszt |
|---|---|---|
| Igazságprotokoll (truth levels + nyelvi őr) | `v1/domain/truth.ts` | 15 |
| 100 pontos 4D politika (verziózott) | `v1/policy/matrix-100.ts` | — |
| 4D döntési mag + DecisionReceipt | `v1/kernel/kernel.ts` | 26 |
| SIM-GUMI-001 fixture | `v1/fixtures/sim-gumi-001.ts` | — |
| Gumiszett-állapotgép | `v1/domain/tireset-state-machine.ts` | 26 |
| Kimenő sor (AUD-P0-003) | `v1/sync/outbox.ts` | 30 |
| Fail-closed belépés, munkamenet, PIN (AUD-P0-001) | `v1/security/session.ts` | 50 |
| Művelet-szintű RBAC, bérlőizoláció (AUD-P0-002) | `v1/security/policy-engine.ts` | ↑ közös |
| postMessage boríték, origin-lista (AUD-P0-005) | `v1/channel/postmessage.ts` | 21 |

**NINCS KÉSZ:** perzisztencia · HTTP-végpontok · `ConstraintPlanner` ·
`OperationsExecutor` · `AttentionKernel` · `ExceptionDirector` ·
csatorna-adapterek · hang · offline edge.

A teljes, őszinte állapot: `docs/PRODUCTION_GO_NO_GO.md` —
**az ítélet jelenleg NO-GO.**

## Futtatás

```bash
npm install
node --test --experimental-strip-types tests/harvin-*.test.ts   # 168 teszt, adatbázis nélkül
npx tsc --noEmit                                                 # típusellenőrzés
```

A modul **nem** használ külső függőséget, és nem igényel adatbázist.

## Tervezési korlátok

- `--experimental-strip-types`: a Node csak típust töröl, kódot nem
  generál — ezért **nincs** konstruktor-paramétermező, `enum` és
  dekorátor.
- A súlyok összege pontosan 100; hibás mátrixszal a motor **el sem indul**.
- A súlyozott összeadás egész számláló felett történik, és csak a végén
  osztunk 5-tel — így az 52,2 pontosan 52,2 marad.

## Dokumentáció

`docs/` — alapállapot-audit, 4D specifikáció, állapotgép,
integrációs blokkolók, GO/NO-GO.
