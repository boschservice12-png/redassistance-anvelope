-- 003 · Az RLS lezárása
--
-- Lelet: AUD-LIVE-P0-001. Jelenleg mind a 8 policy USING(true) / WITH
-- CHECK(true) a `public` szerepre — ami a Postgresben MINDENKIT jelent,
-- beleértve a frontendben tervezetten utazó anon kulcsot.
--
-- ⚠️  EZ A MIGRÁCIÓ MEGBÉNÍTJA A JELENLEGI FELÜLETET.
--     Csak akkor futtasd, ha a felület MÁR belépteti a felhasználót
--     Supabase Authtal, és a JWT hordozza az app_metadata.tenant_id és
--     app_metadata.role értéket.
--
-- ELŐFELTÉTEL: 001 és 002 lefutott, auth.users nem üres, a felület
--              átállt bejelentkezésre.

begin;

-- ── A megengedő szabályok eltávolítása ──────────────────────────────────
drop policy if exists gum_sets_sel on public.gum_sets;
drop policy if exists gum_sets_ins on public.gum_sets;
drop policy if exists gum_sets_upd on public.gum_sets;
drop policy if exists gum_meta_sel on public.gum_meta;
drop policy if exists gum_meta_ins on public.gum_meta;
drop policy if exists gum_meta_upd on public.gum_meta;
drop policy if exists gum_log_sel  on public.gum_log;
drop policy if exists gum_log_ins  on public.gum_log;

-- Az anon kulcs semmit nem érhet el. A hozzáférés belépéshez kötött.
revoke all on public.gum_sets, public.gum_meta, public.gum_log, public.gum_tenant from anon;

-- ── Segédfüggvények ─────────────────────────────────────────────────────
create or replace function public.gum_current_tenant()
returns uuid
language sql
stable
as $$
    select nullif(auth.jwt() -> 'app_metadata' ->> 'tenant_id', '')::uuid;
$$;

create or replace function public.gum_current_role()
returns text
language sql
stable
as $$
    select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
$$;

-- ── gum_sets ────────────────────────────────────────────────────────────
-- Olvasás: csak a saját bérlő. Találgatott azonosítóval sem lehet átnyúlni.
create policy gum_sets_sel on public.gum_sets
    for select to authenticated
    using (tenant_id = public.gum_current_tenant());

-- Írás: a hivatalos rekord a recepcióé és a raktárosé. A szerelő NEM ír
-- ide — ő a jelentését külön táblába fűzi (lásd 5. lépés a README-ben).
create policy gum_sets_ins on public.gum_sets
    for insert to authenticated
    with check (
        tenant_id = public.gum_current_tenant()
        and public.gum_current_role() in ('ROLE_RECEPTION','ROLE_STOREKEEPER','ROLE_MANAGER','ROLE_ADMIN')
    );

create policy gum_sets_upd on public.gum_sets
    for update to authenticated
    using (
        tenant_id = public.gum_current_tenant()
        and public.gum_current_role() in ('ROLE_RECEPTION','ROLE_STOREKEEPER','ROLE_MANAGER','ROLE_ADMIN')
    )
    -- A WITH CHECK azért kell, hogy a frissítés ne tudja MÁSIK bérlőhöz
    -- átmozgatni a sort. USING önmagában ezt nem zárja ki.
    with check (tenant_id = public.gum_current_tenant());

-- Törlés: senkinek. A szettet nem törlünk, hanem állapotba viszünk.
-- (Nincs DELETE policy → tiltva.)

-- ── gum_meta ────────────────────────────────────────────────────────────
create policy gum_meta_sel on public.gum_meta
    for select to authenticated
    using (tenant_id = public.gum_current_tenant());

create policy gum_meta_upd on public.gum_meta
    for update to authenticated
    using (
        tenant_id = public.gum_current_tenant()
        and public.gum_current_role() in ('ROLE_MANAGER','ROLE_ADMIN')
    )
    with check (tenant_id = public.gum_current_tenant());

create policy gum_meta_ins on public.gum_meta
    for insert to authenticated
    with check (
        tenant_id = public.gum_current_tenant()
        and public.gum_current_role() in ('ROLE_MANAGER','ROLE_ADMIN')
    );

-- ── gum_log ─────────────────────────────────────────────────────────────
-- Olvasás: saját bérlő. Írás: minden belépett felhasználó hozzáfűzhet —
-- az aktort úgyis a 002 triggere írja, a kliens értéke nem számít.
create policy gum_log_sel on public.gum_log
    for select to authenticated
    using (tenant_id = public.gum_current_tenant());

create policy gum_log_ins on public.gum_log
    for insert to authenticated
    with check (true);   -- a trigger felülírja a tenant_id-t is

-- UPDATE és DELETE policy szándékosan NINCS, és a 002 triggere is tilt.
-- Kettős védelem: ha valaki később policyt adna hozzá, a trigger akkor is fog.

-- ── gum_tenant ──────────────────────────────────────────────────────────
create policy gum_tenant_sel on public.gum_tenant
    for select to authenticated
    using (id = public.gum_current_tenant());

commit;

-- ── Ellenőrzés ──────────────────────────────────────────────────────────
-- 1. Anon kulccsal MINDEN lekérdezés üres vagy hibás legyen.
-- 2. „A" bérlő tokenjével a „B" bérlő sora NE látszódjon.
-- 3. ROLE_WORKER tokennel a gum_sets UPDATE bukjon el.
-- 4. Frissítés MÁSIK tenant_id-ra bukjon el (WITH CHECK).
--
-- select tablename, policyname, roles::text, cmd, qual::text, with_check::text
--   from pg_policies where schemaname='public' order by tablename, cmd;
