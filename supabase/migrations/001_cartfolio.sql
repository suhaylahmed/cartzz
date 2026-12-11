create schema if not exists cartfolio;
revoke all on schema cartfolio from public;

create table if not exists cartfolio.accounts (
  id uuid primary key
);

create table if not exists cartfolio.devices (
  id uuid primary key,
  user_id uuid not null references cartfolio.accounts(id),
  digest text not null unique,
  created_at timestamptz not null default now()
);
create unique index if not exists one_device_per_account on cartfolio.devices(user_id);

create table if not exists cartfolio.pairings (
  id uuid primary key,
  token_digest text not null unique,
  code_digest text not null,
  expires_at timestamptz not null
);

create table if not exists cartfolio.rate_buckets (
  key text primary key,
  attempts integer not null,
  expires_at timestamptz not null
);

create table if not exists cartfolio.store_flags (
  store text primary key check (store in ('myntra', 'flipkart', 'amazon', 'nykaa')),
  live_enabled boolean not null default false
);
insert into cartfolio.store_flags(store) values ('myntra'), ('flipkart'), ('amazon'), ('nykaa')
on conflict do nothing;

create table if not exists cartfolio.carts (
  user_id uuid not null references cartfolio.accounts(id),
  store text not null references cartfolio.store_flags(store),
  enabled boolean not null default false,
  revision integer not null default 0,
  baseline boolean not null default false,
  attention boolean not null default false,
  synced_at timestamptz,
  items jsonb not null default '[]'::jsonb,
  last_sequence bigint not null default 0,
  last_document bigint not null default 0,
  primary key (user_id, store)
);

create table if not exists cartfolio.history (
  id bigint generated always as identity primary key,
  user_id uuid not null references cartfolio.accounts(id),
  store text not null references cartfolio.store_flags(store),
  observed_at timestamptz not null,
  change jsonb not null
);
create index if not exists history_by_account_store on cartfolio.history(user_id, store, id desc);
