begin;

create extension if not exists pgtap with schema extensions;

select extensions.plan(9);

select extensions.ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.tailorpro_customers'::regclass),
  'customer table has row-level security enabled'
);
select extensions.ok(
  has_table_privilege('authenticated', 'public.tailorpro_customers', 'select'),
  'authenticated owners can read their business rows'
);
select extensions.ok(
  not has_table_privilege('authenticated', 'public.tailorpro_customers', 'insert'),
  'authenticated clients cannot write directly'
);
select extensions.ok(
  not has_table_privilege('anon', 'public.tailorpro_customers', 'select'),
  'anonymous clients cannot read business data'
);
select extensions.ok(
  not (select public from storage.buckets where id = 'order-measurement-photos'),
  'measurement photo bucket is private'
);
select extensions.is(
  (select file_size_limit::bigint from storage.buckets where id = 'order-measurement-photos'),
  10485760::bigint,
  'measurement photo bucket enforces a 10 MB limit'
);
select extensions.ok(
  coalesce((
    select count(*) = 4
      and bool_and(position('split_part(objects.name' in coalesce(qual, '') || ' ' || coalesce(with_check, '')) > 0)
      and bool_and(position('split_part(b.name' in coalesce(qual, '') || ' ' || coalesce(with_check, '')) = 0)
      and bool_and(position('p.object_path = objects.name' in coalesce(qual, '') || ' ' || coalesce(with_check, '')) > 0 or policyname <> 'tailorpro_measurement_photos_read')
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname like 'tailorpro_measurement_photos_%'
  ), false),
  'measurement photo Storage policies qualify the outer object name'
);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
values
  ('b2c0f7f6-a976-4b0c-a4ef-38f900600011', 'authenticated', 'authenticated', 'rls-owner-one@example.test', '', now()),
  ('b2c0f7f6-a976-4b0c-a4ef-38f900600012', 'authenticated', 'authenticated', 'rls-owner-two@example.test', '', now());

insert into public.tailorpro_businesses (id, owner_uid, name)
values
  ('b2c0f7f6-a976-4b0c-a4ef-38f900600021', 'b2c0f7f6-a976-4b0c-a4ef-38f900600011', 'Owner one'),
  ('b2c0f7f6-a976-4b0c-a4ef-38f900600022', 'b2c0f7f6-a976-4b0c-a4ef-38f900600012', 'Owner two');

insert into public.tailorpro_customers (business_id, legacy_id, name, phone)
values
  ('b2c0f7f6-a976-4b0c-a4ef-38f900600021', 'owner-one-customer', 'Owner One', '111'),
  ('b2c0f7f6-a976-4b0c-a4ef-38f900600022', 'owner-two-customer', 'Owner Two', '222');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b2c0f7f6-a976-4b0c-a4ef-38f900600011', true);
select extensions.is((select count(*)::integer from public.tailorpro_customers), 1, 'owner one sees only one customer');
select extensions.is((select count(*)::integer from public.tailorpro_customers where legacy_id = 'owner-two-customer'), 0, 'owner one cannot read owner two customer');
reset role;

select * from extensions.finish();

rollback;
