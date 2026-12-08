-- Store each garment's price and fitting values on its own order line.
-- This is additive: existing orders and payments remain untouched.
alter table public.tailorpro_order_items
  add column if not exists unit_price numeric(14, 2) check (unit_price is null or unit_price >= 0),
  add column if not exists measurement_values jsonb not null default '{}'::jsonb
    check (jsonb_typeof(measurement_values) = 'object'),
  add column if not exists measurement_unit text
    check (measurement_unit is null or measurement_unit in ('in', 'cm'));

-- Keep all workspace writes behind the existing owner-checked atomic RPC. This
-- wrapper adds the new per-item fields after the base RPC has validated and saved
-- the workspace, in the same transaction.
create or replace function public.tailorpro_save_workspace_with_item_details(
  p_business_id uuid,
  p_expected_revision bigint,
  p_workspace jsonb,
  p_owner_uid uuid default null,
  p_legacy_business_id text default null,
  p_import_mode boolean default false
) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_result jsonb;
  v_order record;
  v_item record;
begin
  v_result := public.tailorpro_save_workspace(
    p_business_id, p_expected_revision, p_workspace,
    p_owner_uid, p_legacy_business_id, p_import_mode
  );

  for v_order in
    select x.id as legacy_id, x.items
    from jsonb_to_recordset(p_workspace->'orders') as x(id text, items jsonb)
    where jsonb_typeof(x.items) = 'array'
  loop
    for v_item in
      select item.value, item.ordinality
      from jsonb_array_elements(v_order.items) with ordinality as item(value, ordinality)
    loop
      if v_item.value ? 'measurementValues'
        and jsonb_typeof(v_item.value->'measurementValues') is distinct from 'object' then
        raise exception 'Order garment measurements must be an object.' using errcode = '22023';
      end if;
      if v_item.value ? 'measurementUnit'
        and v_item.value->>'measurementUnit' is not null
        and v_item.value->>'measurementUnit' not in ('in', 'cm') then
        raise exception 'Order garment measurement unit must be in or cm.' using errcode = '22023';
      end if;
      if v_item.value ? 'unitPrice'
        and v_item.value->'unitPrice' <> 'null'::jsonb
        and jsonb_typeof(v_item.value->'unitPrice') not in ('number', 'string') then
        raise exception 'Order garment unit price must be numeric.' using errcode = '22023';
      end if;

      update public.tailorpro_order_items oi
      set unit_price = case when v_item.value ? 'unitPrice'
            then nullif(v_item.value->>'unitPrice', '')::numeric else oi.unit_price end,
          measurement_values = case when v_item.value ? 'measurementValues'
            then v_item.value->'measurementValues' else oi.measurement_values end,
          measurement_unit = case when v_item.value ? 'measurementUnit'
            then nullif(v_item.value->>'measurementUnit', '') else oi.measurement_unit end
      where oi.business_id = p_business_id
        and oi.order_id = (
          select o.id from public.tailorpro_orders o
          where o.business_id = p_business_id and o.legacy_id = v_order.legacy_id
        )
        and oi.position = v_item.ordinality;
    end loop;
  end loop;

  return v_result;
end;
$$;

revoke all on function public.tailorpro_save_workspace_with_item_details(uuid, bigint, jsonb, uuid, text, boolean) from public, anon;
grant execute on function public.tailorpro_save_workspace_with_item_details(uuid, bigint, jsonb, uuid, text, boolean) to authenticated, service_role;
