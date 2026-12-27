-- OmniPocket end-to-end encrypted incremental multi-device sync.
create table if not exists public.omni_sync_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  key_salt text not null check (key_salt ~ '^[A-Za-z0-9+/]{20,32}={0,2}$'),
  created_at timestamptz not null default now()
);
create table if not exists public.omni_sync_changes (
  seq bigint generated always as identity unique,
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null check (length(device_id) between 8 and 80),
  entity_type text not null check (entity_type in ('accounts','transactions','goals','recurring_payments','budgets','snapshots','deleted_external_transactions','settings')),
  entity_id text not null check (length(entity_id) between 1 and 256),
  revision bigint not null check (revision > 0),
  operation text not null check (operation in ('upsert','delete')),
  payload jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, entity_type, entity_id, revision),
  check ((operation = 'upsert' and payload is not null) or (operation = 'delete' and payload is null))
);
create index if not exists omni_sync_changes_user_seq_idx on public.omni_sync_changes(user_id, seq);
create index if not exists omni_sync_changes_entity_revision_idx on public.omni_sync_changes(user_id, entity_type, entity_id, revision desc);
alter table public.omni_sync_profiles enable row level security;
alter table public.omni_sync_changes enable row level security;
drop policy if exists "omni sync profiles permanent user read" on public.omni_sync_profiles;
create policy "omni sync profiles permanent user read" on public.omni_sync_profiles for select to authenticated using ((select auth.uid()) = user_id and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
drop policy if exists "omni sync profiles permanent user insert" on public.omni_sync_profiles;
create policy "omni sync profiles permanent user insert" on public.omni_sync_profiles for insert to authenticated with check ((select auth.uid()) = user_id and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
drop policy if exists "omni sync changes permanent user read" on public.omni_sync_changes;
create policy "omni sync changes permanent user read" on public.omni_sync_changes for select to authenticated using ((select auth.uid()) = user_id and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
drop policy if exists "omni sync changes permanent user insert" on public.omni_sync_changes;
create policy "omni sync changes permanent user insert" on public.omni_sync_changes for insert to authenticated with check ((select auth.uid()) = user_id and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
revoke all on public.omni_sync_profiles from anon, authenticated;
revoke all on public.omni_sync_changes from anon, authenticated;
grant select, insert on public.omni_sync_profiles to authenticated;
grant select, insert on public.omni_sync_changes to authenticated;
grant all on public.omni_sync_profiles to service_role;
grant all on public.omni_sync_changes to service_role;
grant usage, select on sequence public.omni_sync_changes_seq_seq to authenticated, service_role;
create or replace function public.omni_sync_changes_immutable() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'OmniPocket sync events are immutable'; end;
$$;
drop trigger if exists omni_sync_changes_immutable on public.omni_sync_changes;
create trigger omni_sync_changes_immutable before update or delete on public.omni_sync_changes for each row execute function public.omni_sync_changes_immutable();
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='omni_sync_changes') then
    alter publication supabase_realtime add table public.omni_sync_changes;
  end if;
end $$;
