begin;

do $$
begin
  if not exists (select 1 from cartfolio.store_flags where store = 'amazon-ca') then
    alter table cartfolio.store_flags drop constraint if exists store_flags_store_check;
    alter table cartfolio.store_flags add constraint store_flags_store_check
      check (store in ('myntra', 'flipkart', 'amazon', 'nykaa', 'adidas', 'nike', 'reebok', 'puma',
        'culture-circle', 'shopsy', 'amazon-us', 'ebay', 'ozon', 'desertcart', 'meesho', 'temu',
        'amazon-uk', 'amazon-de', 'amazon-ae', 'amazon-ca', 'web')
        or store ~ '^web:[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$');

    insert into cartfolio.store_flags(store) values ('amazon-ca');
  end if;
end $$;

commit;
