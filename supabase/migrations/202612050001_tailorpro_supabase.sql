-- TailorPro Supabase schema. Run in the Supabase SQL editor.

create table if not exists public.businesses (
  id text primary key,
  owner_uid uuid not null references auth.users(id) on delete restrict,
  name text not null,
  revision bigint not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.customers (
  business_id text not null references public.businesses(id) on delete cascade,
  id text not null,
  name text not null,
  phone text not null,
  email text,
  address text,
  city text,
  joined text,
  archived boolean not null default false,
  primary key (business_id, id)
);

create table if not exists public.measurements (
  business_id text not null references public.businesses(id) on delete cascade,
  id text not null,
  customer_id text not null,
  customer text not null,
  garment text not null,
  date text not null,
  version integer not null check (version > 0),
  unit text check (unit is null or unit in ('in', 'cm')),
  "values" jsonb not null check (jsonb_typeof("values") = 'object'),
  primary key (business_id, id),
  unique (business_id, id, customer_id),
  unique (business_id, customer_id, garment, version),
  foreign key (business_id, customer_id) references public.customers(business_id, id) on delete restrict
);

create table if not exists public.orders (
  business_id text not null references public.businesses(id) on delete cascade,
  id text not null,
  customer_id text not null,
  customer text not null,
  garment text not null,
  tailor text not null default '',
  due_date text not null,
  amount numeric(14, 2) not null check (amount > 0),
  advance numeric(14, 2) not null default 0 check (advance >= 0 and advance <= amount),
  status text not null check (status in ('New', 'Confirmed', 'Assigned', 'Stitching', 'Quality Check', 'Ready', 'Completed', 'Cancelled')),
  created_at text not null,
  measurement_id text,
  measurement_photo jsonb,
  quantity numeric(12, 2) not null default 1 check (quantity > 0),
  fabric_details text,
  remarks text,
  primary key (business_id, id),
  unique (business_id, id, customer_id),
  foreign key (business_id, customer_id) references public.customers(business_id, id) on delete restrict,
  foreign key (business_id, measurement_id, customer_id)
    references public.measurements(business_id, id, customer_id) on delete restrict deferrable initially deferred
);

create table if not exists public.order_items (
  business_id text not null,
  id text not null,
  order_id text not null,
  customer_id text not null,
  position smallint not null check (position > 0 and position <= 20),
  garment text not null,
  quantity numeric(12, 2) not null check (quantity > 0),
  fabric_details text,
  remarks text,
  measurement_id text,
  primary key (business_id, id),
  foreign key (business_id, order_id, customer_id)
    references public.orders(business_id, id, customer_id) on delete cascade deferrable initially deferred,
  foreign key (business_id, measurement_id, customer_id)
    references public.measurements(business_id, id, customer_id) on delete restrict deferrable initially deferred
);

create table if not exists public.payments (
  business_id text not null references public.businesses(id) on delete cascade,
  id text not null,
  order_id text not null,
  customer text not null,
  date text not null,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null check (method in ('UPI', 'Cash', 'Card', 'Bank transfer', 'Cheque')),
  type text not null check (type in ('Advance', 'Balance', 'Partial')),
  primary key (business_id, id),
  foreign key (business_id, order_id) references public.orders(business_id, id) on delete restrict deferrable initially deferred
);

create table if not exists public.staff (
  business_id text not null references public.businesses(id) on delete cascade,
  id text not null,
  name text not null,
  role text not null,
  phone text not null,
  email text not null default '',
  active boolean not null default true,
  primary key (business_id, id)
);

create table if not exists public.inventory (
  business_id text not null references public.businesses(id) on delete cascade,
  id text not null,
  name text not null,
  category text not null,
  sku text not null,
  quantity numeric(14, 3) not null check (quantity >= 0),
  unit text not null,
  reorder_at numeric(14, 3) not null check (reorder_at >= 0),
  price numeric(14, 2) not null check (price >= 0),
  primary key (business_id, id),
  unique (business_id, sku)
);

create table if not exists public.business_settings (
  business_id text primary key references public.businesses(id) on delete cascade,
  business_name text not null,
  owner text not null,
  email text not null,
  phone text not null,
  address text not null default '',
  currency text not null default 'INR' check (currency in ('INR', 'USD', 'GBP', 'EUR')),
  reminders boolean not null default true,
  low_stock_alerts boolean not null default true
);

create index if not exists measurements_customer_idx on public.measurements(business_id, customer_id, date desc);
create index if not exists orders_customer_idx on public.orders(business_id, customer_id, created_at desc);
create index if not exists orders_status_idx on public.orders(business_id, status, due_date);
create index if not exists payments_order_idx on public.payments(business_id, order_id, date desc);

alter table public.businesses enable row level security;
alter table public.customers enable row level security;
alter table public.measurements enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.staff enable row level security;
alter table public.inventory enable row level security;
alter table public.business_settings enable row level security;

drop policy if exists "TailorPro owner can read business" on public.businesses;
create policy "TailorPro owner can read business" on public.businesses
  for select to authenticated using (owner_uid = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['customers', 'measurements', 'orders', 'order_items', 'payments', 'staff', 'inventory'] loop
    execute format('drop policy if exists %I on public.%I', 'TailorPro owner can read ' || t, t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_uid = (select auth.uid())))',
      'TailorPro owner can read ' || t, t
    );
  end loop;
end $$;

drop policy if exists "TailorPro owner can read settings" on public.business_settings;
create policy "TailorPro owner can read settings" on public.business_settings
  for select to authenticated using (exists (
    select 1 from public.businesses b where b.id = business_id and b.owner_uid = (select auth.uid())
  ));

-- All application writes use this optimistic, atomic RPC; payment and measurement
-- history cannot be changed or removed, even by a malformed client request.
create or replace function public.tailorpro_save_workspace(
  p_business_id text,
  p_expected_revision bigint,
  p_workspace jsonb,
  p_owner_uid uuid default null
) returns bigint
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_uid uuid;
  v_revision bigint;
  v_collection jsonb;
  v_settings jsonb;
begin
  if p_workspace is null or jsonb_typeof(p_workspace) <> 'object' then
    raise exception 'Workspace payload must be a JSON object.' using errcode = '22023';
  end if;
  foreach v_collection in array array[
    p_workspace->'customers', p_workspace->'measurements', p_workspace->'orders',
    p_workspace->'payments', p_workspace->'staff', p_workspace->'inventory'
  ] loop
    if v_collection is null or jsonb_typeof(v_collection) <> 'array' then
      raise exception 'Workspace collections must be JSON arrays.' using errcode = '22023';
    end if;
  end loop;

  if auth.role() = 'service_role' then
    if p_owner_uid is null then
      raise exception 'A Supabase owner user ID is required for service-role imports.' using errcode = '22023';
    end if;
    insert into public.businesses(id, owner_uid, name)
    values (p_business_id, p_owner_uid, coalesce(p_workspace->'settings'->>'businessName', 'TailorPro'))
    on conflict (id) do nothing;
  end if;

  select owner_uid, revision into v_owner_uid, v_revision
    from public.businesses where id = p_business_id for update;
  if not found then
    raise exception 'TailorPro business is not provisioned. Add its Supabase Auth owner in public.businesses.' using errcode = '42501';
  end if;
  if auth.role() <> 'service_role' and v_owner_uid <> auth.uid() then
    raise exception 'Only the TailorPro owner can change this workspace.' using errcode = '42501';
  end if;
  if auth.role() = 'service_role' and p_owner_uid is distinct from v_owner_uid then
    raise exception 'Migration owner does not match the existing TailorPro business owner.' using errcode = '42501';
  end if;
  if v_revision <> p_expected_revision then
    raise exception 'TailorPro workspace changed. Reload and retry.' using errcode = '40001';
  end if;

  if exists (
    select 1 from public.payments p
    left join jsonb_to_recordset(p_workspace->'payments') as x(id text, "orderId" text, customer text, date text, amount numeric, method text, type text)
      on x.id = p.id
    where p.business_id = p_business_id and (
      x.id is null or p.order_id is distinct from x."orderId" or p.customer is distinct from x.customer
      or p.date is distinct from x.date or p.amount is distinct from x.amount
      or p.method is distinct from x.method or p.type is distinct from x.type
    )
  ) then raise exception 'Payment history cannot be modified or removed.' using errcode = '23514'; end if;

  if exists (
    select 1 from public.measurements m
    left join jsonb_to_recordset(p_workspace->'measurements') as x(id text, "customerId" text, customer text, garment text, date text, version integer, unit text, "values" jsonb)
      on x.id = m.id
    where m.business_id = p_business_id and (
      x.id is null or m.customer_id is distinct from x."customerId" or m.customer is distinct from x.customer
      or m.garment is distinct from x.garment or m.date is distinct from x.date
      or m.version is distinct from x.version or m.unit is distinct from x.unit or m."values" is distinct from x."values"
    )
  ) then raise exception 'Measurement history is immutable.' using errcode = '23514'; end if;

  if exists (
    select 1 from public.orders o
    join jsonb_to_recordset(p_workspace->'orders') as x(id text, status text, tailor text) on x.id=o.id
    where o.business_id=p_business_id and o.status is distinct from x.status
      and (o.status in ('Completed', 'Cancelled')
        or (x.status in ('Assigned', 'Stitching', 'Quality Check', 'Ready', 'Completed')
          and nullif(trim(x.tailor), '') is null))
  ) then raise exception 'Order status transition is not allowed or needs a tailor assignment.' using errcode = '23514'; end if;

  insert into public.customers(business_id, id, name, phone, email, address, city, joined, archived)
  select p_business_id, x.id, x.name, x.phone, nullif(x.email, ''), nullif(x.address, ''), nullif(x.city, ''), x.joined, coalesce(x.archived, false)
  from jsonb_to_recordset(p_workspace->'customers') as x(id text, name text, phone text, email text, address text, city text, joined text, archived boolean)
  on conflict (business_id, id) do update set name=excluded.name, phone=excluded.phone, email=excluded.email,
    address=excluded.address, city=excluded.city, joined=excluded.joined, archived=excluded.archived;

  insert into public.measurements(business_id, id, customer_id, customer, garment, date, version, unit, "values")
  select p_business_id, x.id, x."customerId", x.customer, x.garment, x.date, x.version, x.unit, x."values"
  from jsonb_to_recordset(p_workspace->'measurements') as x(id text, "customerId" text, customer text, garment text, date text, version integer, unit text, "values" jsonb)
  on conflict (business_id, id) do nothing;

  insert into public.orders(business_id, id, customer_id, customer, garment, tailor, due_date, amount, advance, status, created_at, measurement_id, measurement_photo, quantity, fabric_details, remarks)
  select p_business_id, x.id, x."customerId", x.customer, x.garment, coalesce(x.tailor, ''), x."dueDate", x.amount,
    coalesce(x.advance, 0), x.status, x."createdAt", x."measurementId", x."measurementPhoto",
    coalesce(x.quantity, 1), x."fabricDetails", x.remarks
  from jsonb_to_recordset(p_workspace->'orders') as x(
    id text, "customerId" text, customer text, garment text, tailor text, "dueDate" text, amount numeric, advance numeric,
    status text, "createdAt" text, "measurementId" text, "measurementPhoto" jsonb, quantity numeric, "fabricDetails" text, remarks text
  )
  on conflict (business_id, id) do update set customer_id=excluded.customer_id, customer=excluded.customer,
    garment=excluded.garment, tailor=excluded.tailor, due_date=excluded.due_date, amount=excluded.amount,
    advance=excluded.advance, status=excluded.status, created_at=excluded.created_at,
    measurement_id=excluded.measurement_id, measurement_photo=excluded.measurement_photo,
    quantity=excluded.quantity, fabric_details=excluded.fabric_details, remarks=excluded.remarks;

  insert into public.order_items(business_id, id, order_id, customer_id, position, garment, quantity, fabric_details, remarks, measurement_id)
  select p_business_id, oi.id || ':' || item.ordinality::text, oi.id, oi."customerId", item.ordinality::smallint,
    item.value->>'garment', coalesce((item.value->>'quantity')::numeric, 1),
    nullif(item.value->>'fabricDetails', ''), nullif(item.value->>'remarks', ''),
    nullif(item.value->>'measurementId', '')
  from jsonb_to_recordset(p_workspace->'orders') as oi(id text, "customerId" text, items jsonb)
  cross join lateral jsonb_array_elements(coalesce(oi.items, '[]'::jsonb)) with ordinality as item(value, ordinality)
  on conflict (business_id, id) do update set order_id=excluded.order_id, customer_id=excluded.customer_id,
    position=excluded.position, garment=excluded.garment, quantity=excluded.quantity, fabric_details=excluded.fabric_details,
    remarks=excluded.remarks, measurement_id=excluded.measurement_id;

  insert into public.payments(business_id, id, order_id, customer, date, amount, method, type)
  select p_business_id, x.id, x."orderId", x.customer, x.date, x.amount, x.method, x.type
  from jsonb_to_recordset(p_workspace->'payments') as x(id text, "orderId" text, customer text, date text, amount numeric, method text, type text)
  on conflict (business_id, id) do nothing;

  insert into public.staff(business_id, id, name, role, phone, email, active)
  select p_business_id, x.id, x.name, x.role, x.phone, coalesce(x.email, ''), coalesce(x.active, true)
  from jsonb_to_recordset(p_workspace->'staff') as x(id text, name text, role text, phone text, email text, active boolean)
  on conflict (business_id, id) do update set name=excluded.name, role=excluded.role, phone=excluded.phone,
    email=excluded.email, active=excluded.active;

  insert into public.inventory(business_id, id, name, category, sku, quantity, unit, reorder_at, price)
  select p_business_id, x.id, x.name, x.category, x.sku, x.quantity, x.unit, x."reorderAt", x.price
  from jsonb_to_recordset(p_workspace->'inventory') as x(id text, name text, category text, sku text, quantity numeric, unit text, "reorderAt" numeric, price numeric)
  on conflict (business_id, id) do update set name=excluded.name, category=excluded.category, sku=excluded.sku,
    quantity=excluded.quantity, unit=excluded.unit, reorder_at=excluded.reorder_at, price=excluded.price;

  v_settings := p_workspace->'settings';
  if v_settings is not null and jsonb_typeof(v_settings) = 'object' then
    insert into public.business_settings(business_id, business_name, owner, email, phone, address, currency, reminders, low_stock_alerts)
    values (p_business_id, v_settings->>'businessName', v_settings->>'owner', v_settings->>'email', v_settings->>'phone',
      coalesce(v_settings->>'address', ''), coalesce(v_settings->>'currency', 'INR'),
      coalesce((v_settings->>'reminders')::boolean, true), coalesce((v_settings->>'lowStockAlerts')::boolean, true))
    on conflict (business_id) do update set business_name=excluded.business_name, owner=excluded.owner,
      email=excluded.email, phone=excluded.phone, address=excluded.address, currency=excluded.currency,
      reminders=excluded.reminders, low_stock_alerts=excluded.low_stock_alerts;
    update public.businesses set name=v_settings->>'businessName' where id=p_business_id;
  end if;

  delete from public.orders o where o.business_id=p_business_id
    and not exists (select 1 from jsonb_to_recordset(p_workspace->'orders') as x(id text) where x.id=o.id);
  delete from public.order_items oi where oi.business_id=p_business_id and not exists (
    select 1 from jsonb_to_recordset(p_workspace->'orders') as o(id text, items jsonb)
    cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as item(value, ordinality)
    where oi.id=o.id || ':' || item.ordinality::text
  );
  delete from public.customers c where c.business_id=p_business_id
    and not exists (select 1 from jsonb_to_recordset(p_workspace->'customers') as x(id text) where x.id=c.id);
  delete from public.staff s where s.business_id=p_business_id
    and not exists (select 1 from jsonb_to_recordset(p_workspace->'staff') as x(id text) where x.id=s.id);
  delete from public.inventory i where i.business_id=p_business_id
    and not exists (select 1 from jsonb_to_recordset(p_workspace->'inventory') as x(id text) where x.id=i.id);

  if exists (
    select 1 from public.orders o left join public.payments p on p.business_id=o.business_id and p.order_id=o.id
    where o.business_id=p_business_id group by o.id, o.amount, o.advance
    having coalesce(sum(p.amount),0) > o.amount
       or (o.advance > 0 and not coalesce(bool_or(p.type='Advance' and p.amount=o.advance), false))
  ) then raise exception 'Order payments exceed the total or do not include the matching advance.' using errcode = '23514'; end if;

  update public.businesses set revision=revision+1, updated_at=now() where id=p_business_id returning revision into v_revision;
  return v_revision;
end;
$$;

revoke all on function public.tailorpro_save_workspace(text, bigint, jsonb, uuid) from public;
grant execute on function public.tailorpro_save_workspace(text, bigint, jsonb, uuid) to authenticated, service_role;

-- Provision after creating the owner in Supabase Auth:
-- insert into public.businesses(id, owner_uid, name)
-- values ('YOUR_TAILORPRO_BUSINESS_ID', 'SUPABASE_AUTH_USER_UUID', 'Your studio name');

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('order-photos', 'order-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public=false, file_size_limit=10485760,
  allowed_mime_types=array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "TailorPro owner reads order photos" on storage.objects;
create policy "TailorPro owner reads order photos" on storage.objects for select to authenticated
using (bucket_id='order-photos' and exists (
  select 1 from public.businesses b where b.id=storage.foldername(name)[2] and b.owner_uid=(select auth.uid())
));

drop policy if exists "TailorPro owner uploads order photos" on storage.objects;
create policy "TailorPro owner uploads order photos" on storage.objects for insert to authenticated
with check (bucket_id='order-photos'
  and name ~ '^businesses/[A-Za-z0-9_-]+/orders/[A-Za-z0-9_-]+/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$'
  and exists (select 1 from public.businesses b where b.id=storage.foldername(name)[2] and b.owner_uid=(select auth.uid()))
);

drop policy if exists "TailorPro owner replaces order photos" on storage.objects;
create policy "TailorPro owner replaces order photos" on storage.objects for update to authenticated
using (bucket_id='order-photos' and exists (
  select 1 from public.businesses b where b.id=storage.foldername(name)[2] and b.owner_uid=(select auth.uid())
)) with check (bucket_id='order-photos'
  and name ~ '^businesses/[A-Za-z0-9_-]+/orders/[A-Za-z0-9_-]+/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$'
  and exists (select 1 from public.businesses b where b.id=storage.foldername(name)[2] and b.owner_uid=(select auth.uid()))
);

drop policy if exists "TailorPro owner deletes order photos" on storage.objects;
create policy "TailorPro owner deletes order photos" on storage.objects for delete to authenticated
using (bucket_id='order-photos' and exists (
  select 1 from public.businesses b where b.id=storage.foldername(name)[2] and b.owner_uid=(select auth.uid())
));
