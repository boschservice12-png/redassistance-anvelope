-- 002 · Az auditnapló aktora a kiszolgálóról jön
--
-- Lelet: AUD-LIVE-P0-002. A gum_log.by_user és .role jelenleg kliens által
-- küldött, nullázható szöveg. A naplóban látható "DEPOZITAR" és "RECEPȚIE"
-- pontosan a felületi legördülő két állása — nem hitelesített azonosság.
--
-- ELŐFELTÉTEL: Supabase Auth működik, és a JWT hordozza az
--   app_metadata.tenant_id és app_metadata.role értéket.
--
-- A felületet NEM töri: a trigger felülírja, amit a kliens küld, de a
-- beszúrás továbbra is sikeres.

begin;

-- ── A meglévő 33 bejegyzés megjelölése ──────────────────────────────────
-- Nem töröljük és nem írjuk át: a napló append-only marad. De jelezzük,
-- hogy ezek aktora nem hitelesített — különben később bizonyítéknak
-- látszanának.
alter table public.gum_log add column if not exists actor_verified boolean not null default false;
alter table public.gum_log add column if not exists actor_uid uuid;

comment on column public.gum_log.actor_verified is
    'false = az aktort a kliens küldte (2026-08 előtti örökség), nem bizonyíték';

-- ── A trigger ───────────────────────────────────────────────────────────
create or replace function public.gum_log_set_actor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid    uuid := auth.uid();
    v_role   text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    v_tenant uuid := nullif(auth.jwt() -> 'app_metadata' ->> 'tenant_id', '')::uuid;
begin
    -- Hitelesítés nélkül nincs naplóbejegyzés. A hiba zár, nem nyit.
    if v_uid is null then
        raise exception 'gum_log: hitelesítés nélkül nem írható naplóbejegyzés'
            using errcode = '42501';
    end if;

    -- Amit a kliens küldött, azt ELDOBJUK. Nem összefésüljük.
    new.actor_uid      := v_uid;
    new.by_user        := v_uid::text;
    new.role           := v_role;
    new.tenant_id      := v_tenant;
    new.actor_verified := true;
    new.ts             := now();

    return new;
end;
$$;

drop trigger if exists gum_log_actor on public.gum_log;
create trigger gum_log_actor
    before insert on public.gum_log
    for each row execute function public.gum_log_set_actor();

-- ── A napló módosíthatatlansága adatbázis-szinten ───────────────────────
-- Eddig csak az hiányzó UPDATE/DELETE policy védte. Ez kevés: ha valaki
-- később hozzáad egy policyt, a védelem némán megszűnik. A trigger nem.
create or replace function public.gum_log_immutable()
returns trigger
language plpgsql
as $$
begin
    raise exception 'gum_log: az auditnapló nem módosítható és nem törölhető'
        using errcode = '42501';
end;
$$;

drop trigger if exists gum_log_no_update on public.gum_log;
create trigger gum_log_no_update
    before update or delete on public.gum_log
    for each row execute function public.gum_log_immutable();

commit;

-- ── Ellenőrzés ──────────────────────────────────────────────────────────
-- Ezeknek MIND hibára kell futniuk:
--   update public.gum_log set detail = 'hamis' where id = 1;
--   delete from public.gum_log where id = 1;
-- Bejelentkezés nélküli beszúrásnak szintén:
--   insert into public.gum_log (set_id, ev) values ('X','TESZT');
