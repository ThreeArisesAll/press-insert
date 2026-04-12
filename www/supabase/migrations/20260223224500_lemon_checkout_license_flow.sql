-- Lemon Squeezy checkout, webhook, and license claim state
-- Supports no-account flow: claim token -> license key

create extension if not exists pgcrypto;

create table if not exists public.purchase_sessions (
  id uuid primary key default gen_random_uuid(),
  claim_token_hash text not null unique,
  claim_token_expires_at timestamptz not null,
  lemon_checkout_id bigint,
  lemon_order_id bigint,
  order_identifier text,
  email text,
  license_key text,
  lemon_license_key_id bigint,
  status text not null default 'pending' check (status in ('pending', 'paid', 'active', 'refunded', 'revoked', 'cancelled')),
  claimed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.purchase_sessions enable row level security;

create index if not exists idx_purchase_sessions_order_id on public.purchase_sessions(lemon_order_id);
create index if not exists idx_purchase_sessions_order_identifier on public.purchase_sessions(order_identifier);
create index if not exists idx_purchase_sessions_license_key on public.purchase_sessions(license_key);

create table if not exists public.licenses (
  id uuid primary key default gen_random_uuid(),
  license_key text not null unique,
  email text,
  status text not null default 'active' check (status in ('active', 'inactive', 'refunded', 'revoked')),
  lemon_license_key_id bigint unique,
  lemon_order_id bigint,
  order_identifier text,
  bound_machine_hash text,
  activated_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.licenses enable row level security;

create index if not exists idx_licenses_order_id on public.licenses(lemon_order_id);
create index if not exists idx_licenses_status on public.licenses(status);

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  signature text not null unique,
  event_name text not null,
  resource_type text,
  resource_id text,
  payload jsonb not null,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.webhook_events enable row level security;

create or replace function public.set_updated_at_timestamp()
returns trigger as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$ language plpgsql;

-- Safe trigger creation for repeated migrations

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_purchase_sessions_updated_at'
  ) then
    create trigger trg_purchase_sessions_updated_at
      before update on public.purchase_sessions
      for each row
      execute function public.set_updated_at_timestamp();
  end if;

  if not exists (
    select 1 from pg_trigger where tgname = 'trg_licenses_updated_at'
  ) then
    create trigger trg_licenses_updated_at
      before update on public.licenses
      for each row
      execute function public.set_updated_at_timestamp();
  end if;
end $$;
