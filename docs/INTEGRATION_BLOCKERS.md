# Integrációs és külső blokkolók

Ezek a tételek **helyben nem teljesíthetők**. Egyik sem jelölhető
késznek. Mindegyikhez tartozik adapter-kontraktus és pontos befejezési
utasítás.

Jelölés: `BLOCKED – EXTERNAL DEPENDENCY` · `BLOCKED – LEGAL APPROVAL REQUIRED`

---

## BLK-001 · WhatsApp Business Platform

**Állapot:** `BLOCKED – EXTERNAL DEPENDENCY`
**Kötelező a GO-hoz:** igen (az ügyfélértesítés a fő folyamat része)

**Miért blokkolt:** nincs Meta Business fiók, WABA azonosító, jóváhagyott
sablon, hozzáférési token és webhook-végpont. Ezek megvásárolása és
jóváhagyatása üzleti-jogi döntés.

**Adapter-kontraktus:** `ChannelOrchestrator` → `WhatsAppAdapter`
- `send(template, params, recipient, idempotencyKey) → { providerMessageId }`
- `onStatusWebhook(payload) → { messageId, state }` — idempotens
- állapotok **külön**: `requested` · `sent` · `delivered` · `read` ·
  `acknowledged` · `accepted` · `failed`

**Kikötések:**
- **kizárólag** hivatalos Cloud API vagy jóváhagyott szolgáltató;
  fogyasztói munkamenet vagy böngészőautomatizálás **tilos**;
- az API elfogadása **nem** kézbesítés és **nem** ügyfél-elfogadás;
- a Meta API-verzió, sablonszabály, ügyfélszolgálati ablak és árazás
  **implementációkor ellenőrizendő** — a mai feltételezés holnap hamis;
- csatornahiba **látható tartalék feladatot** hoz létre, a művelet nem veszhet el.

**Befejezés:** WABA + sablonjóváhagyás → token széfben → sandbox
szerződéses teszt → webhook idempotencia-teszt.

---

## BLK-002 · Készlet / ERP / ASM integráció

**Állapot:** `BLOCKED – EXTERNAL DEPENDENCY`
**Kötelező a GO-hoz:** igen

**Miért blokkolt:** nincs azonosított hiteles készletforrás, sem
hozzáférés.

**Kikötés — a legfontosabb:** **készletet kitalálni tilos.** Amíg nincs
adapter, Harvin nem mondhatja, hogy „raktáron van". A megengedett mondat:
*a rendszer készletet jelez, fizikai ellenőrzés szükséges.*

**Modell (külön mezők, nem egy szám):** `onHand` · `reserved` ·
`available` · `expectedIncoming` · `supplierConfirmed` · `eta` ·
`lastCountedAt` · bizonyíték

`ORDERED` csak beszállítói visszaigazolással. `EXPECTED` ≠ `RECEIVED`.

---

## BLK-003 · Elhagyott vagyontárgy — román jogi jóváhagyás

**Állapot:** `BLOCKED – LEGAL APPROVAL REQUIRED`
**Kötelező a GO-hoz:** igen, ha az elhagyási ág éles

**Miért blokkolt:** a tulajdonjog átszállása, az értékesítés és a
selejtezés **jogi kérdés**, nem szoftverkérdés. Eltelt idő és
értesítésszám önmagában nem keletkeztet jogalapot.

**Jelenlegi védelem (implementálva):** az `ABANDONMENT_REVIEW` állapot
**zsákutca** — nincs kimenő átmenet. Teszt őrzi. A rendszer így nem tud
tulajdont átruházni jogi jóváhagyás nélkül.

**Befejezés:** ügyvédi vélemény + szerződéses klauzula + dokumentált
értesítési eljárás → csak ezután nyitható kimenő átmenet.

---

## BLK-004 · 1,6 mm-es futómélység — hatályos jogforrás

**Állapot:** `BLOCKED – LEGAL APPROVAL REQUIRED` (ellenőrzés)
**Kötelező a GO-hoz:** igen

A küszöb kemény figyelmeztetés/blokk marad, de az **éles kiadás előtt a
hatályos román jogforrásból ellenőrizendő**. Nem építek jogi
következtetést emlékezetből, és az AI nem találhat ki műszaki-jogi
konklúziót.

---

## BLK-005 · Éles TTS hang (ro-RO, ~50 éves férfi karakter)

**Állapot:** `BLOCKED – EXTERNAL DEPENDENCY`
**Kötelező a GO-hoz:** nem — a feliratozás kiváltja

**Műszaki igazság:** a böngésző `SpeechSynthesis` **nem garantál** nemet,
életkort és eszközök közti egyezést. A márkázott hang csak szerveroldali
vagy helyi TTS-sel érhető el; szolgáltatói titok a frontendre nem kerülhet.

**Tartalék:** `CaptionOnlyAdapter` — a felirat mindig működik, ezért ez a
tétel nem GO-blokkoló.

---

## BLK-006 · Fizikai eszközök (kamera, QR-olvasó, helyi edge PC, UPS)

**Állapot:** `BLOCKED – EXTERNAL DEPENDENCY`
**Kötelező a GO-hoz:** igen

Valódi fotó- és QR-bizonyíték **eszköz nélkül nem igazolható**. A
48 órás offline próba, a mentés-visszaállítás és a fő PC kiesésének
begyakorlása szintén valós hardvert kíván. Ebben a konténerben nincs
kamera, nincs LAN, nincs edge gép.

---

## BLK-007 · PHP / PostgreSQL futtatókörnyezet

**Állapot:** `BLOCKED – EXTERNAL DEPENDENCY`
**Kötelező a GO-hoz:** igen

A csomag Symfony backendje ebben a környezetben **nem futtatható** —
nincs PHP, nincs Composer, nincs PostgreSQL. Ezért minden backend-
megállapítás legfeljebb **E3** (statikus elemzés), és a meglévő
adatbázisfüggő tesztek (`tests/auth.test.ts`, `finance*.test.ts`,
`permission.test.ts`, `separation.test.ts`, `task.test.ts`,
`admin.test.ts`) `DATABASE_URL` hiányában nem futnak.

**Befejezés:** PHP 8.2+ · Composer · PostgreSQL 15+ · `DATABASE_URL`
beállítása → migráció üres adatbázisra → a teljes készlet újrafuttatása.

---

## BLK-008 · Titkok rotációja

**Állapot:** `BLOCKED – EXTERNAL DEPENDENCY` (tulajdonosi döntés)

A `backend/.env` hét kitöltött értéket tartalmaz, és ZIP-ben utazott.
Az értékeket nem tettem közzé. Az `APP_SECRET`, a `JWT_PASSPHRASE` és a
JWT kulcspár **cseréje javasolt**, függetlenül attól, hogy fejlesztői
környezethez tartoztak-e. Rotációt nem hajtottam végre — az éles
hitelesítő adatok cseréje kifejezett felhatalmazást igényel.
