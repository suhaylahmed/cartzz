-- Web stores: any shop read by the generic engine or a declarative recipe, identified as 'web:<domain>'.
-- This migration is cumulative for the store registry (it supersedes the constraint in 006) so the local
-- pilot can re-run it on every start.
begin;

alter table cartfolio.store_flags drop constraint if exists store_flags_store_check;
alter table cartfolio.store_flags add constraint store_flags_store_check
  check (store in ('myntra', 'flipkart', 'amazon', 'nykaa', 'adidas', 'nike', 'reebok', 'puma',
    'culture-circle', 'shopsy', 'amazon-us', 'ebay', 'ozon', 'desertcart', 'meesho', 'temu',
    'amazon-uk', 'amazon-de', 'amazon-ae', 'web')
    or store ~ '^web:[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$');

insert into cartfolio.store_flags(store) values ('myntra'), ('flipkart'), ('amazon'), ('nykaa'), ('adidas'), ('nike'),
  ('reebok'), ('puma'), ('culture-circle'), ('shopsy'), ('amazon-us'), ('ebay'), ('ozon'), ('desertcart'), ('meesho'),
  ('temu'), ('amazon-uk'), ('amazon-de'), ('amazon-ae')
on conflict do nothing;

-- 'web' is the kill switch for every web store. Each web store also gets its own store_flags row
-- (live_enabled true) so carts and history keep their foreign keys and a single store can be paused.
insert into cartfolio.store_flags(store, live_enabled) values ('web', false) on conflict do nothing;

create table if not exists cartfolio.web_stores (
  store text primary key references cartfolio.store_flags(store) check (store ~ '^web:'),
  name text not null check (length(name) between 1 and 60),
  recipe jsonb,
  recipe_version integer not null default 0,
  recipe_failures integer not null default 0,
  recipe_updated_at timestamptz,
  created_at timestamptz not null default now()
);

commit;
