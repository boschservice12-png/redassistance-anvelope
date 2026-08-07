-- 001 · Bérlő és verzió
--
-- Cél: megteremteni azt a két oszlopot, amely nélkül sem a bérlőizoláció,
-- sem a néma felülírás elleni védelem nem köthető be.
--
-- Lelet: AUD-LIVE-P1-001 (nincs version) és AUD-LIVE-P1-002 (nincs tenant_id).
-- A felületet NEM töri: az oszlopok alapértékkel jönnek létre.
--
-- ELŐFELTÉTEL: friss mentés (lásd gum_backup_20260807).

begin;

-- ── Bérlő ───────────────────────────────────────────────────────────────
-- A jelenlegi adat egyetlen szervizhez tartozik. Ezt nevesítjük, hogy a
-- későbbi bérlők ne ebbe a silóba kerüljenek.
create table if not exists public.gum_tenant (
    id          uuid primary key default gen_random_uuid(),
    slug        text not null unique,
    name        text not null,
    created_at  timestamptz not null default now()
);

alter table public.gum_tenant enable row level security;
-- Policy szándékosan később, a 003-ban.

insert into public.gum_tenant (slug, name)
values ('anvelope-default', 'RedAssistance Anvelope (örökölt siló)')
on conflict (slug) do nothing;

-- ── tenant_id oszlopok ──────────────────────────────────────────────────
alter table public.gum_sets add column if not exists tenant_id uuid references public.gum_tenant(id);
alter table public.gum_meta add column if not exists tenant_id uuid references public.gum_tenant(id);
alter table public.gum_log  add column if not exists tenant_id uuid references public.gum_tenant(id);

-- A meglévő 49 sor az örökölt silóhoz kerül.
update public.gum_sets s
   set tenant_id = t.id
  from public.gum_tenant t
 where t.slug = 'anvelope-default' and s.tenant_id is null;

update public.gum_meta m
   set tenant_id = t.id
  from public.gum_tenant t
 where t.slug = 'anvelope-default' and m.tenant_id is null;

update public.gum_log l
   set tenant_id = t.id
  from public.gum_tenant t
 where t.slug = 'anvelope-default' and l.tenant_id is null;

-- ── Átmeneti kitöltés ───────────────────────────────────────────────────
-- A NOT NULL önmagában MEGTÖRNÉ a jelenlegi felületet: az a beszúrásaiban
-- nem küld tenant_id-t. Ezért előbb kell a kitöltő trigger, és csak utána
-- a kötelezőség.
--
-- A trigger a JWT-ből veszi a bérlőt, ha van; ha nincs (a mai anon úton),
-- az örökölt silóhoz rendel. Ez ÁTMENETI: a 003 után az RLS úgyis
-- megköveteli az egyezést, tehát a tartalék ág akkor már nem érvényesül.
create or replace function public.gum_fill_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_jwt_tenant uuid := nullif(auth.jwt() -> 'app_metadata' ->> 'tenant_id', '')::uuid;
    v_legacy     uuid;
begin
    if new.tenant_id is not null then
        return new;
    end if;
    if v_jwt_tenant is not null then
        new.tenant_id := v_jwt_tenant;
        return new;
    end if;
    select id into v_legacy from public.gum_tenant where slug = 'anvelope-default';
    new.tenant_id := v_legacy;
    return new;
end;
$$;

drop trigger if exists gum_sets_tenant on public.gum_sets;
create trigger gum_sets_tenant before insert on public.gum_sets
    for each row execute function public.gum_fill_tenant();

drop trigger if exists gum_meta_tenant on public.gum_meta;
create trigger gum_meta_tenant before insert on public.gum_meta
    for each row execute function public.gum_fill_tenant();

drop trigger if exists gum_log_tenant on public.gum_log;
create trigger gum_log_tenant before insert on public.gum_log
    for each row execute function public.gum_fill_tenant();

-- Most már biztonságos: a trigger minden új sort kitölt.
alter table public.gum_sets alter column tenant_id set not null;
alter table public.gum_meta alter column tenant_id set not null;
alter table public.gum_log  alter column tenant_id set not null;

-- ── Verzió (optimista zárolás) ──────────────────────────────────────────
alter table public.gum_sets add column if not exists version integer not null default 1;
alter table public.gum_meta add column if not exists version integer not null default 1;

-- A verzió minden íráskor nő. A kliens nem állíthatja be: ezért trigger,
-- nem alapértelmezés.
create or replace function public.gum_bump_version()
returns trigger
language plpgsql
as $$
begin
    new.version := old.version + 1;
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists gum_sets_version on public.gum_sets;
create trigger gum_sets_version
    before update on public.gum_sets
    for each row execute function public.gum_bump_version();

drop trigger if exists gum_meta_version on public.gum_meta;
create trigger gum_meta_version
    before update on public.gum_meta
    for each row execute function public.gum_bump_version();

-- ── Beszédes azonosító bérlőn belül egyedi ──────────────────────────────
-- Így két szerviz használhatja ugyanazt a SET-azonosítót ütközés nélkül.
create unique index if not exists gum_sets_tenant_setid
    on public.gum_sets (tenant_id, id);

create index if not exists gum_log_tenant_set
    on public.gum_log (tenant_id, set_id, ts desc);

commit;

-- ── Ellenőrzés ──────────────────────────────────────────────────────────
-- select count(*) filter (where tenant_id is null) as arvak from public.gum_sets;   → 0
-- select id, version from public.gum_sets limit 3;                                   → version = 1
