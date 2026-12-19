begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(8);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
values ('779d0000-0000-4000-8000-000000000001', 'authenticated','authenticated','clothing-one@example.test','',now()),
       ('779d0000-0000-4000-8000-000000000002', 'authenticated','authenticated','clothing-two@example.test','',now());
insert into public.tailorpro_businesses(id, owner_uid, name)
values ('779d0000-0000-4000-8000-000000000011','779d0000-0000-4000-8000-000000000001','Test studio'),
       ('779d0000-0000-4000-8000-000000000012','779d0000-0000-4000-8000-000000000002','Other studio');

set local role authenticated;
select set_config('request.jwt.claim.sub','779d0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select extensions.ok(not has_table_privilege('authenticated','public.tailorpro_garment_types','insert'), 'no client inserts');
select extensions.ok(not has_function_privilege('anon','public.tailorpro_save_garment_library(uuid,bigint,jsonb,jsonb)','execute'), 'no anonymous writes');
select extensions.lives_ok($$select public.tailorpro_save_garment_library(
  '779d0000-0000-4000-8000-000000000011',0,
  '[{"id":"779d0000-0000-4000-8000-000000000021","name":" Kurta  Set ","archived":false}]')$$, 'owner adds a type');
select extensions.is((select name from public.tailorpro_garment_types), 'Kurta Set', 'whitespace normalized');
select extensions.throws_ok($$select public.tailorpro_save_garment_library(
  '779d0000-0000-4000-8000-000000000011',1,
  '[{"id":"779d0000-0000-4000-8000-000000000021","name":"Kurta Set","archived":false},
    {"id":"779d0000-0000-4000-8000-000000000022","name":" kurta set ","archived":false}]')$$,
  '23505',null,'duplicate names rejected');
select extensions.throws_ok($$select public.tailorpro_save_garment_library(
  '779d0000-0000-4000-8000-000000000011',0,'[]')$$, '40001',null,'stale revisions rejected');
select set_config('request.jwt.claim.sub','779d0000-0000-4000-8000-000000000002',true);
select extensions.is((select count(*)::int from public.tailorpro_garment_types),0,'other owner cannot read types');
select extensions.throws_ok($$select public.tailorpro_save_garment_library(
  '779d0000-0000-4000-8000-000000000011',1,'[]')$$, '42501',null,'other owner cannot remove types');
select * from extensions.finish();
rollback;
