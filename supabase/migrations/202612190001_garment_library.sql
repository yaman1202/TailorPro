-- Historical garment labels stay on orders, lines and immutable fitting versions.
create table public.tailorpro_garment_types (
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (
    length(name) between 1 and 80 and name = trim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))
    and lower(name) not in ('blouse','suit','kurti','lehenga','gown','anarkali','salwar kameez',
      'dress','skirt','palazzo','sharara','saree blouse','other / custom garment',
      '__custom_garment__','silk blouse','anarkali suit','evening dress')
  ),
  archived boolean not null default false,
  primary key (business_id, id)
);
create unique index tailorpro_garment_names on public.tailorpro_garment_types(business_id, lower(name));
alter table public.tailorpro_garment_types enable row level security;
revoke all on public.tailorpro_garment_types from public, anon, authenticated;
grant select on public.tailorpro_garment_types to authenticated;
create policy tailorpro_owner_read on public.tailorpro_garment_types for select to authenticated
  using (exists (select 1 from public.tailorpro_businesses b
    where b.id = business_id and b.owner_uid = (select auth.uid())));

-- Serialize with existing workspace writers. During restore, both saves commit together.
create function public.tailorpro_save_garment_library(
  p_business_id uuid, p_expected_revision bigint, p_types jsonb, p_restore jsonb default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  current_revision bigint;
  proposed jsonb;
begin
  select b.revision into current_revision from public.tailorpro_businesses b
    where b.id = p_business_id and b.owner_uid = auth.uid() for update;
  if not found or auth.role() is distinct from 'authenticated' then
    raise exception 'Owner access required.' using errcode='42501';
  end if;
  if current_revision is distinct from p_expected_revision then
    raise exception 'Workspace changed. Refresh and retry.' using errcode='40001';
  end if;
  if jsonb_typeof(p_types) is distinct from 'array' then
    raise exception 'Invalid garment library.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id,
      'name', trim(regexp_replace(t.name, '[[:space:]]+', ' ', 'g')), 'archived', t.archived)), '[]')
    into proposed from jsonb_to_recordset(p_types) t(id uuid, name text, archived boolean);

  -- The existing schema references names. Only unused names can be changed or removed.
  if exists (
    select 1 from public.tailorpro_garment_types g
    where g.business_id = p_business_id
    and not exists (select 1 from jsonb_to_recordset(proposed) t(id uuid, name text)
                    where t.id = g.id and t.name = g.name)
    and exists (
      select 1 from (
        select garment from public.tailorpro_measurements where business_id = p_business_id
        union all select garment from public.tailorpro_orders where business_id = p_business_id
        union all select garment from public.tailorpro_order_items where business_id = p_business_id
      ) history where lower(trim(regexp_replace(history.garment, '[[:space:]]+', ' ', 'g'))) = lower(g.name)
    )
  ) then
    raise exception 'Archive clothing types that have fitting or order history.';
  end if;
  delete from public.tailorpro_garment_types g where g.business_id = p_business_id
    and not exists (select 1 from jsonb_to_recordset(proposed) t(id uuid) where t.id = g.id);
  insert into public.tailorpro_garment_types (business_id, id, name, archived)
    select p_business_id, t.id, t.name, t.archived
    from jsonb_to_recordset(proposed) t(id uuid, name text, archived boolean)
    on conflict (business_id, id) do update set name = excluded.name, archived = excluded.archived;
  if p_restore is not null then
    return public.tailorpro_save_workspace_with_item_details(p_business_id, current_revision, p_restore);
  end if;
  update public.tailorpro_businesses set revision = revision + 1 where id = p_business_id;
  return jsonb_build_object('business_id', p_business_id, 'revision', current_revision + 1);
end $$;
revoke all on function public.tailorpro_save_garment_library(uuid,bigint,jsonb,jsonb) from public, anon;
grant execute on function public.tailorpro_save_garment_library(uuid,bigint,jsonb,jsonb) to authenticated;
