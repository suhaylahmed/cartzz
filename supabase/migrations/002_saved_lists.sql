-- Saved lists: products a shopper keeps from "Find live prices" results to compare or buy later.
create table if not exists cartfolio.saved_lists (
  id uuid primary key,
  user_id uuid not null references cartfolio.accounts(id),
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
create unique index if not exists saved_list_names on cartfolio.saved_lists(user_id, lower(name));

create table if not exists cartfolio.saved_items (
  id uuid primary key,
  list_id uuid not null references cartfolio.saved_lists(id) on delete cascade,
  user_id uuid not null references cartfolio.accounts(id),
  url text not null,
  item jsonb not null,
  saved_at timestamptz not null default now()
);
create unique index if not exists saved_item_per_list on cartfolio.saved_items(list_id, url);
create index if not exists saved_items_by_account on cartfolio.saved_items(user_id, saved_at desc);
