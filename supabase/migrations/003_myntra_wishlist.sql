alter table cartfolio.carts
  add column if not exists wishlisted jsonb not null default '[]'::jsonb;
