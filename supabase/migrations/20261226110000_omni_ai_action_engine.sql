-- Omni AI provider-neutral action intents, explicit approvals and scheduled execution.
create table if not exists public.omni_action_permissions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  emergency_paused boolean not null default false,
  payments_enabled boolean not null default false,
  transfers_enabled boolean not null default false,
  max_per_transaction_minor bigint not null default 0 check (max_per_transaction_minor >= 0),
  daily_limit_minor bigint not null default 0 check (daily_limit_minor >= 0),
  allowed_currencies text[] not null default array['NGN']::text[],
  allowed_source_account_refs text[] not null default '{}'::text[],
  allowed_providers text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.omni_action_intents (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  schema_version smallint not null default 1 check (schema_version = 1),
  idempotency_key uuid not null,
  action_type text not null check (action_type in ('payment','transfer')),
  provider text not null default 'auto',
  status text not null default 'draft' check (status in (
    'draft','quoted','approved','scheduled','executing','completed',
    'failed','cancelled','expired','needs_reconciliation'
  )),
  source_account_ref text not null,
  recipient_label text not null,
  recipient_masked text not null,
  destination_label text not null,
  currency text not null check (currency in ('NGN','USD','GBP','EUR')),
  amount_minor bigint not null check (amount_minor > 0),
  fee_minor bigint check (fee_minor >= 0),
  total_minor bigint check (total_minor >= amount_minor),
  quote_reference text,
  quote_expires_at timestamptz,
  recipient_ciphertext text not null,
  recipient_iv text not null,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  approval_hash text check (approval_hash is null or approval_hash ~ '^[0-9a-f]{64}$'),
  memo text not null default '',
  execute_at timestamptz,
  expires_at timestamptz not null,
  approved_at timestamptz,
  cancelled_at timestamptz,
  executed_at timestamptz,
  provider_reference text,
  execution_attempts integer not null default 0 check (execution_attempts >= 0),
  last_error text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  check (expires_at > created_at),
  check (execute_at is null or execute_at < expires_at)
);

create index if not exists omni_action_user_created_idx
  on public.omni_action_intents(user_id, created_at desc);
create index if not exists omni_action_due_idx
  on public.omni_action_intents(execute_at, expires_at)
  where status = 'scheduled';
create index if not exists omni_action_daily_limit_idx
  on public.omni_action_intents(user_id, created_at, status);

create table if not exists public.omni_action_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  intent_id uuid references public.omni_action_intents(id) on delete set null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists omni_action_events_user_created_idx
  on public.omni_action_events(user_id, created_at desc);
create index if not exists omni_action_events_intent_idx
  on public.omni_action_events(intent_id, created_at desc);

alter table public.omni_action_permissions enable row level security;
alter table public.omni_action_intents enable row level security;
alter table public.omni_action_events enable row level security;

drop policy if exists "omni action permissions own read" on public.omni_action_permissions;
create policy "omni action permissions own read" on public.omni_action_permissions
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "omni action intents own read" on public.omni_action_intents;
create policy "omni action intents own read" on public.omni_action_intents
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "omni action events own read" on public.omni_action_events;
create policy "omni action events own read" on public.omni_action_events
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.omni_action_permissions from anon, authenticated;
revoke all on public.omni_action_intents from anon, authenticated;
revoke all on public.omni_action_events from anon, authenticated;
grant select on public.omni_action_permissions to authenticated;
grant select on public.omni_action_intents to authenticated;
grant select on public.omni_action_events to authenticated;
grant all on public.omni_action_permissions to service_role;
grant all on public.omni_action_intents to service_role;
grant all on public.omni_action_events to service_role;
grant usage, select on sequence public.omni_action_events_id_seq to service_role;

create or replace function public.omni_action_protect_approved_payload()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('approved','scheduled','executing','completed','needs_reconciliation') and (
    new.action_type is distinct from old.action_type or
    new.provider is distinct from old.provider or
    new.source_account_ref is distinct from old.source_account_ref or
    new.recipient_label is distinct from old.recipient_label or
    new.recipient_masked is distinct from old.recipient_masked or
    new.destination_label is distinct from old.destination_label or
    new.currency is distinct from old.currency or
    new.amount_minor is distinct from old.amount_minor or
    new.recipient_ciphertext is distinct from old.recipient_ciphertext or
    new.recipient_iv is distinct from old.recipient_iv or
    new.payload_hash is distinct from old.payload_hash or
    new.memo is distinct from old.memo or
    new.execute_at is distinct from old.execute_at or
    new.expires_at is distinct from old.expires_at or
    new.idempotency_key is distinct from old.idempotency_key or
    new.quote_reference is distinct from old.quote_reference or
    new.quote_expires_at is distinct from old.quote_expires_at or
    new.created_at is distinct from old.created_at or
    new.user_id is distinct from old.user_id or
    new.id is distinct from old.id or
    new.fee_minor is distinct from old.fee_minor or
    new.total_minor is distinct from old.total_minor or
    new.approval_hash is distinct from old.approval_hash
  ) then
    raise exception 'Approved Omni action details are immutable; create a new intent to change them';
  end if;
  return new;
end;
$$;

drop trigger if exists omni_action_immutable_after_approval on public.omni_action_intents;
create trigger omni_action_immutable_after_approval
before update on public.omni_action_intents
for each row execute function public.omni_action_protect_approved_payload();

revoke all on function public.omni_action_protect_approved_payload() from public, anon, authenticated;

-- Serialize approvals and execution claims per user/day so concurrent requests cannot exceed spending limits.
create or replace function public.omni_action_approve_intent(
  p_intent_id uuid,
  p_user_id uuid,
  p_approval_hash text
)
returns public.omni_action_intents
language plpgsql
set search_path = ''
as $$
declare
  v_intent public.omni_action_intents;
  v_policy public.omni_action_permissions;
  v_used bigint;
  v_day_start timestamptz;
  v_next_status text;
begin
  if p_approval_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = 'P0001', message = 'Invalid approval fingerprint.';
  end if;
  v_day_start := pg_catalog.date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':' || v_day_start::text, 0));

  select * into v_intent from public.omni_action_intents
    where id = p_intent_id and user_id = p_user_id for update;
  if not found or v_intent.status <> 'quoted' then
    raise exception using errcode = 'P0001', message = 'Action is no longer awaiting approval.';
  end if;
  if v_intent.quote_expires_at is null or v_intent.quote_expires_at <= now() then
    raise exception using errcode = 'P0001', message = 'Provider fee quote has expired.';
  end if;
  if v_intent.expires_at <= now() then
    raise exception using errcode = 'P0001', message = 'Action intent has expired.';
  end if;
  if v_intent.fee_minor is null or v_intent.total_minor is null or v_intent.quote_reference is null then
    raise exception using errcode = 'P0001', message = 'A complete provider fee quote is required.';
  end if;
  if v_intent.execute_at is not null and v_intent.execute_at >= v_intent.quote_expires_at then
    raise exception using errcode = 'P0001', message = 'Provider quote expires before scheduled execution.';
  end if;

  select * into v_policy from public.omni_action_permissions where user_id = p_user_id for update;
  if not found or v_policy.emergency_paused then
    raise exception using errcode = 'P0001', message = 'Omni AI emergency pause is enabled or permissions are missing.';
  end if;
  if v_intent.action_type = 'payment' and not v_policy.payments_enabled then
    raise exception using errcode = 'P0001', message = 'Payment permission is disabled.';
  end if;
  if v_intent.action_type = 'transfer' and not v_policy.transfers_enabled then
    raise exception using errcode = 'P0001', message = 'Transfer permission is disabled.';
  end if;
  if not (v_intent.currency = any(v_policy.allowed_currencies))
     or not (v_intent.source_account_ref = any(v_policy.allowed_source_account_refs))
     or not (v_intent.provider = any(v_policy.allowed_providers)) then
    raise exception using errcode = 'P0001', message = 'Currency, source account or provider is no longer allowed.';
  end if;
  if v_policy.max_per_transaction_minor <= 0 or v_intent.total_minor > v_policy.max_per_transaction_minor then
    raise exception using errcode = 'P0001', message = 'Action exceeds the current per-transaction limit.';
  end if;
  if v_policy.daily_limit_minor <= 0 then
    raise exception using errcode = 'P0001', message = 'A positive daily spending limit is required.';
  end if;

  select coalesce(sum(coalesce(total_minor, amount_minor)), 0) into v_used
    from public.omni_action_intents
    where user_id = p_user_id and created_at >= v_day_start and currency = v_intent.currency
      and status in ('approved','scheduled','executing','completed','needs_reconciliation');
  if v_used + v_intent.total_minor > v_policy.daily_limit_minor then
    raise exception using errcode = 'P0001', message = 'Action would exceed the remaining daily spending limit.';
  end if;

  v_next_status := case when v_intent.execute_at is null then 'approved' else 'scheduled' end;
  update public.omni_action_intents
    set status = v_next_status, approval_hash = p_approval_hash,
        approved_at = now(), updated_at = now()
    where id = p_intent_id and user_id = p_user_id
    returning * into v_intent;
  return v_intent;
end;
$$;

create or replace function public.omni_action_claim_execution(
  p_intent_id uuid,
  p_user_id uuid
)
returns public.omni_action_intents
language plpgsql
set search_path = ''
as $$
declare
  v_intent public.omni_action_intents;
  v_policy public.omni_action_permissions;
  v_used bigint;
  v_day_start timestamptz;
begin
  v_day_start := pg_catalog.date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':' || v_day_start::text, 0));

  select * into v_intent from public.omni_action_intents
    where id = p_intent_id and user_id = p_user_id for update;
  if not found or v_intent.status not in ('approved','scheduled') then
    raise exception using errcode = 'P0001', message = 'Action is no longer eligible for execution.';
  end if;
  if v_intent.expires_at <= now() or v_intent.quote_expires_at is null or v_intent.quote_expires_at <= now() then
    raise exception using errcode = 'P0001', message = 'Action or provider quote has expired.';
  end if;
  if v_intent.execute_at is not null and v_intent.execute_at > now() then
    raise exception using errcode = 'P0001', message = 'Scheduled execution time has not arrived.';
  end if;
  if v_intent.approval_hash is null or v_intent.total_minor is null then
    raise exception using errcode = 'P0001', message = 'A valid approval is required.';
  end if;

  select * into v_policy from public.omni_action_permissions where user_id = p_user_id for update;
  if not found or v_policy.emergency_paused then
    raise exception using errcode = 'P0001', message = 'Omni AI emergency pause is enabled or permissions are missing.';
  end if;
  if v_intent.action_type = 'payment' and not v_policy.payments_enabled then
    raise exception using errcode = 'P0001', message = 'Payment permission is disabled.';
  end if;
  if v_intent.action_type = 'transfer' and not v_policy.transfers_enabled then
    raise exception using errcode = 'P0001', message = 'Transfer permission is disabled.';
  end if;
  if not (v_intent.currency = any(v_policy.allowed_currencies))
     or not (v_intent.source_account_ref = any(v_policy.allowed_source_account_refs))
     or not (v_intent.provider = any(v_policy.allowed_providers)) then
    raise exception using errcode = 'P0001', message = 'Currency, source account or provider is no longer allowed.';
  end if;
  if v_policy.max_per_transaction_minor <= 0 or v_intent.total_minor > v_policy.max_per_transaction_minor
     or v_policy.daily_limit_minor <= 0 then
    raise exception using errcode = 'P0001', message = 'Action exceeds the current spending limits.';
  end if;

  select coalesce(sum(coalesce(total_minor, amount_minor)), 0) into v_used
    from public.omni_action_intents
    where user_id = p_user_id and created_at >= v_day_start and currency = v_intent.currency and id <> p_intent_id
      and status in ('approved','scheduled','executing','completed','needs_reconciliation');
  if v_used + v_intent.total_minor > v_policy.daily_limit_minor then
    raise exception using errcode = 'P0001', message = 'Action would exceed the remaining daily spending limit.';
  end if;

  update public.omni_action_intents
    set status = 'executing', execution_attempts = execution_attempts + 1,
        last_error = null, updated_at = now()
    where id = p_intent_id and user_id = p_user_id
    returning * into v_intent;
  return v_intent;
end;
$$;

revoke all on function public.omni_action_approve_intent(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.omni_action_claim_execution(uuid, uuid) from public, anon, authenticated;
grant execute on function public.omni_action_approve_intent(uuid, uuid, text) to service_role;
grant execute on function public.omni_action_claim_execution(uuid, uuid) to service_role;
