-- Qualify storage.objects.name so a joined tailorpro_businesses.name column
-- cannot shadow the file path inside policy subqueries.
drop policy if exists tailorpro_measurement_photos_read on storage.objects;
create policy tailorpro_measurement_photos_read on storage.objects for select to authenticated
using (bucket_id='order-measurement-photos' and case
  when objects.name ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$' then exists (
    select 1 from public.tailorpro_businesses b
    join public.tailorpro_orders o on o.business_id=b.id
    join public.tailorpro_order_measurement_photos p on p.business_id=b.id and p.order_id=o.id
    where b.id=split_part(objects.name, '/', 2)::uuid and o.id=split_part(objects.name, '/', 4)::uuid
      and b.owner_uid=(select auth.uid()) and p.object_path=objects.name
  ) else false end);

drop policy if exists tailorpro_measurement_photos_insert on storage.objects;
create policy tailorpro_measurement_photos_insert on storage.objects for insert to authenticated
with check (bucket_id='order-measurement-photos' and case
  when objects.name ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$' then exists (
    select 1 from public.tailorpro_businesses b
    join public.tailorpro_orders o on o.business_id=b.id
    where b.id=split_part(objects.name, '/', 2)::uuid and o.id=split_part(objects.name, '/', 4)::uuid
      and b.owner_uid=(select auth.uid())
  ) else false end);

drop policy if exists tailorpro_measurement_photos_update on storage.objects;
create policy tailorpro_measurement_photos_update on storage.objects for update to authenticated
using (bucket_id='order-measurement-photos' and case
  when objects.name ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$' then exists (
    select 1 from public.tailorpro_businesses b join public.tailorpro_orders o on o.business_id=b.id
    where b.id=split_part(objects.name, '/', 2)::uuid and o.id=split_part(objects.name, '/', 4)::uuid and b.owner_uid=(select auth.uid())
  ) else false end)
with check (bucket_id='order-measurement-photos' and case
  when objects.name ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$' then exists (
    select 1 from public.tailorpro_businesses b join public.tailorpro_orders o on o.business_id=b.id
    where b.id=split_part(objects.name, '/', 2)::uuid and o.id=split_part(objects.name, '/', 4)::uuid and b.owner_uid=(select auth.uid())
  ) else false end);

-- Deletion does not require an order row so orphaned objects remain cleanable.
drop policy if exists tailorpro_measurement_photos_delete on storage.objects;
create policy tailorpro_measurement_photos_delete on storage.objects for delete to authenticated
using (bucket_id='order-measurement-photos' and case
  when objects.name ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$' then exists (
    select 1 from public.tailorpro_businesses b
    where b.id=split_part(objects.name, '/', 2)::uuid and b.owner_uid=(select auth.uid())
  ) else false end);
