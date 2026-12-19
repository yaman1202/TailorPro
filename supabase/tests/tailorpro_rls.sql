begin;

create extension if not exists pgtap with schema extensions;

select extensions.plan(21);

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
  (select count(*) = 3 from information_schema.columns
    where table_schema = 'public' and table_name = 'tailorpro_order_items'
      and column_name in ('unit_price', 'measurement_values', 'measurement_unit')),
  'order garment lines store their own price and measurements'
);
select extensions.ok(
  to_regprocedure('public.tailorpro_save_workspace_with_item_details(uuid,bigint,jsonb,uuid,text,boolean)') is not null
    and has_function_privilege('authenticated', 'public.tailorpro_save_workspace_with_item_details(uuid,bigint,jsonb,uuid,text,boolean)', 'execute')
    and not has_function_privilege('anon', 'public.tailorpro_save_workspace_with_item_details(uuid,bigint,jsonb,uuid,text,boolean)', 'execute'),
  'per-garment details use the authenticated workspace save function'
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

insert into public.tailorpro_orders (
  id, business_id, legacy_id, customer_id, customer, garment, due_date, amount, status, order_date
)
select
  'b2c0f7f6-a976-4b0c-a4ef-38f900600031',
  'b2c0f7f6-a976-4b0c-a4ef-38f900600021',
  'owner-one-order', id, name, 'Blouse', current_date + 7, 100, 'New', current_date
from public.tailorpro_customers where business_id = 'b2c0f7f6-a976-4b0c-a4ef-38f900600021';
insert into public.tailorpro_orders (
  id, business_id, legacy_id, customer_id, customer, garment, due_date, amount, status, order_date
)
select
  'b2c0f7f6-a976-4b0c-a4ef-38f900600032',
  'b2c0f7f6-a976-4b0c-a4ef-38f900600022',
  'owner-two-order', id, name, 'Blouse', current_date + 7, 100, 'New', current_date
from public.tailorpro_customers where business_id = 'b2c0f7f6-a976-4b0c-a4ef-38f900600022';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b2c0f7f6-a976-4b0c-a4ef-38f900600011', true);
select extensions.is((select count(*)::integer from public.tailorpro_customers), 1, 'owner one sees only one customer');
select extensions.is((select count(*)::integer from public.tailorpro_customers where legacy_id = 'owner-two-customer'), 0, 'owner one cannot read owner two customer');

select extensions.lives_ok($$insert into storage.objects (bucket_id, name)
  values ('order-measurement-photos', 'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-test-photo.png')$$,
  'authenticated business owner can insert a photo for their existing order');
select extensions.is(
  public.tailorpro_link_order_photo(
    'b2c0f7f6-a976-4b0c-a4ef-38f900600021',
    'b2c0f7f6-a976-4b0c-a4ef-38f900600031',
    'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-test-photo.png',
    'measurement.png', 'image/png', 100, now(), null
  ) ->> 'path',
  'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-test-photo.png',
  'photo metadata attaches to the correct order'
);
select extensions.is((select count(*)::integer from storage.objects where bucket_id = 'order-measurement-photos'), 1, 'owner can read an existing linked photo');
select extensions.is(
  (public.tailorpro_link_order_photo(
    'b2c0f7f6-a976-4b0c-a4ef-38f900600021',
    'b2c0f7f6-a976-4b0c-a4ef-38f900600031',
    'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-test-photo.png',
    'measurement.png', 'image/png', 100, now(), null
  ) ->> 'path'),
  'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-test-photo.png',
  'relinking the same photo path is idempotent'
);
select extensions.is((select count(*)::integer from public.tailorpro_orders where legacy_id = 'owner-one-order'), 1, 'photo retry does not duplicate the existing order');
select extensions.is((select count(*)::integer from public.tailorpro_payments), 0, 'photo retry does not create a payment');

select set_config('request.jwt.claim.sub', 'b2c0f7f6-a976-4b0c-a4ef-38f900600012', true);
select extensions.throws_ok($$insert into storage.objects (bucket_id, name)
  values ('order-measurement-photos', 'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-wrong-owner.png')$$,
  '42501', null, 'a different owner cannot upload into this business folder');
select extensions.throws_ok($$insert into storage.objects (bucket_id, name)
  values ('order-measurement-photos', 'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600022/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600032/measurement/measurement-wrong-folder.png')$$,
  '42501', null, 'owner one cannot upload into another business folder');
select extensions.is((select count(*)::integer from storage.objects where bucket_id = 'order-measurement-photos'), 0, 'another owner cannot read the linked photo');
reset role;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select extensions.throws_ok($$insert into storage.objects (bucket_id, name)
  values ('order-measurement-photos', 'businesses/b2c0f7f6-a976-4b0c-a4ef-38f900600021/orders/b2c0f7f6-a976-4b0c-a4ef-38f900600031/measurement/measurement-anonymous.png')$$,
  '42501', null, 'an unauthenticated user cannot upload a photo');
reset role;

select * from extensions.finish();

rollback;
