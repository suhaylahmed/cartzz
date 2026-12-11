begin;

alter table cartfolio.store_flags drop constraint if exists store_flags_store_check;
alter table cartfolio.store_flags add constraint store_flags_store_check
  check (store in ('myntra', 'flipkart', 'amazon', 'nykaa', 'adidas', 'nike', 'reebok', 'puma',
    'culture-circle', 'shopsy', 'amazon-us', 'ebay', 'ozon', 'desertcart', 'meesho', 'temu'));

insert into cartfolio.store_flags(store) values ('adidas'), ('nike'), ('reebok'), ('puma'), ('culture-circle'),
  ('shopsy'), ('amazon-us'), ('ebay'), ('ozon'), ('desertcart'), ('meesho'), ('temu')
on conflict do nothing;

commit;
