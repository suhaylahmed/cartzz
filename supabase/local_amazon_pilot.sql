begin;
create table if not exists cartfolio.local_migrations (name text primary key);

-- The old loopback build could only ingest fixture data. Keep existing
-- Chrome pairings, remove fixture rows and require fresh retailer consent.
do $$
begin
  if not exists (select 1 from cartfolio.local_migrations where name = 'amazon-pilot') then
    delete from cartfolio.history
      where change->'item'->>'url' ~ '^http://(127\.0\.0\.1|localhost):[0-9]+/demo/';
    update cartfolio.carts c
      set items = coalesce((select jsonb_agg(item) from jsonb_array_elements(c.items) item
        where coalesce(item->>'url','') !~ '^http://(127\.0\.0\.1|localhost):[0-9]+/demo/'), '[]'::jsonb),
        enabled = false, revision = revision + 1, baseline = false, attention = false,
        synced_at = null, last_document = 0;
    insert into cartfolio.local_migrations values ('amazon-pilot');
  end if;
end $$;
commit;
