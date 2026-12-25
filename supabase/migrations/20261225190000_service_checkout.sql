
create table if not exists public.service_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'vtpass',
  service_type text not null check (service_type in ('airtime','data')),
  service_id text not null,
  variation_code text,
  product_name text not null,
  recipient_phone text not null,
  customer_email text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  idempotency_key text not null,
  tx_ref text not null unique,
  flutterwave_transaction_id text,
  checkout_url text,
  provider_request_id text not null unique,
  provider_transaction_id text,
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment','paid','processing','pending','completed','failed','needs_reconciliation')),
  provider_status text,
  last_error text,
  paid_at timestamptz,
  completed_at timestamptz,
  provider_response jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index if not exists service_orders_user_created_idx
  on public.service_orders(user_id, created_at desc);
create index if not exists service_orders_status_updated_idx
  on public.service_orders(status, updated_at)
  where status in ('paid','processing','pending','needs_reconciliation');

alter table public.service_orders enable row level security;
drop policy if exists "service orders own select" on public.service_orders;
create policy "service orders own select" on public.service_orders
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.service_orders from anon, authenticated;
grant select on public.service_orders to authenticated;
grant all on public.service_orders to service_role;
