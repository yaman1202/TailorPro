-- Production schema for the Supabase-only TailorPro application.
-- UUID-backed Supabase schema for the active TailorPro application.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.tailorpro_businesses (
  id uuid primary key default gen_random_uuid(),
  owner_uid uuid not null unique references auth.users(id) on delete restrict,
  legacy_business_id text unique,
  name text not null,
  revision bigint not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tailorpro_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  business_id uuid not null unique references public.tailorpro_businesses(id) on delete cascade,
  display_name text not null default '',
  email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tailorpro_customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  legacy_id text not null,
  name text not null check (length(trim(name)) > 0),
  phone text not null check (length(trim(phone)) > 0),
  email text,
  address text,
  city text,
  joined date,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, legacy_id),
  unique (business_id, id)
);

create table if not exists public.tailorpro_measurements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  legacy_id text not null,
  customer_id uuid not null,
  customer text not null,
  garment text not null check (length(trim(garment)) > 0),
  measurement_date date not null,
  version integer not null check (version > 0),
  unit text check (unit is null or unit in ('in', 'cm')),
  "values" jsonb not null check (jsonb_typeof("values") = 'object' and "values" <> '{}'::jsonb),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, legacy_id),
  unique (business_id, id),
  unique (business_id, id, customer_id),
  unique (business_id, customer_id, garment, version),
  foreign key (business_id, customer_id)
    references public.tailorpro_customers(business_id, id) on delete restrict
);

create table if not exists public.tailorpro_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  legacy_id text not null,
  customer_id uuid not null,
  customer text not null,
  garment text not null check (length(trim(garment)) > 0),
  tailor text not null default '',
  due_date date not null,
  amount numeric(14, 2) not null check (amount > 0),
  advance numeric(14, 2) not null default 0 check (advance >= 0 and advance <= amount),
  status text not null check (status in ('New', 'Confirmed', 'Assigned', 'Stitching', 'Quality Check', 'Ready', 'Completed', 'Cancelled')),
  order_date date not null,
  measurement_id uuid,
  quantity numeric(12, 2) not null default 1 check (quantity > 0),
  fabric_details text,
  remarks text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, legacy_id),
  unique (business_id, id),
  unique (business_id, id, customer_id),
  foreign key (business_id, customer_id)
    references public.tailorpro_customers(business_id, id) on delete restrict,
  foreign key (business_id, measurement_id, customer_id)
    references public.tailorpro_measurements(business_id, id, customer_id) on delete restrict deferrable initially deferred
);

create table if not exists public.tailorpro_order_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  order_id uuid not null,
  customer_id uuid not null,
  position smallint not null check (position > 0 and position <= 20),
  garment text not null check (length(trim(garment)) > 0),
  quantity numeric(12, 2) not null check (quantity > 0),
  fabric_details text,
  remarks text,
  measurement_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, order_id, position),
  foreign key (business_id, order_id, customer_id)
    references public.tailorpro_orders(business_id, id, customer_id) on delete cascade deferrable initially deferred,
  foreign key (business_id, measurement_id, customer_id)
    references public.tailorpro_measurements(business_id, id, customer_id) on delete restrict deferrable initially deferred
);

create table if not exists public.tailorpro_order_measurement_photos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  order_id uuid not null,
  object_path text not null unique check (object_path ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$'),
  original_name text not null check (length(original_name) between 1 and 255),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 10485760),
  uploaded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, order_id),
  foreign key (business_id, order_id)
    references public.tailorpro_orders(business_id, id) on delete cascade
);

create table if not exists public.tailorpro_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  legacy_id text not null,
  order_id uuid not null,
  customer text not null,
  payment_date date not null,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null check (method in ('UPI', 'Cash', 'Card', 'Bank transfer', 'Cheque')),
  type text not null check (type in ('Advance', 'Balance', 'Partial')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, legacy_id),
  foreign key (business_id, order_id)
    references public.tailorpro_orders(business_id, id) on delete restrict
);

create table if not exists public.tailorpro_staff (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  legacy_id text not null,
  name text not null check (length(trim(name)) > 0),
  role text not null check (role in ('Master Tailor', 'Senior Tailor', 'Tailor', 'Finishing Specialist', 'Studio Assistant')),
  phone text not null,
  email text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, legacy_id),
  unique (business_id, id)
);

create table if not exists public.tailorpro_inventory (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.tailorpro_businesses(id) on delete cascade,
  legacy_id text not null,
  name text not null check (length(trim(name)) > 0),
  category text not null check (category in ('Fabric', 'Accessory')),
  sku text not null,
  quantity numeric(14, 3) not null check (quantity >= 0),
  unit text not null check (unit in ('metres', 'pieces', 'spools', 'rolls')),
  reorder_at numeric(14, 3) not null check (reorder_at >= 0),
  price numeric(14, 2) not null check (price >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, legacy_id),
  unique (business_id, id)
);

create unique index if not exists tailorpro_inventory_sku_idx
  on public.tailorpro_inventory (business_id, lower(sku));

create table if not exists public.tailorpro_business_settings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.tailorpro_businesses(id) on delete cascade,
  business_name text not null,
  owner text not null,
  email text not null,
  phone text not null,
  address text not null default '',
  currency text not null default 'INR' check (currency in ('INR', 'USD', 'GBP', 'EUR')),
  reminders boolean not null default true,
  low_stock_alerts boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tailorpro_measurements_customer_idx
  on public.tailorpro_measurements (business_id, customer_id, measurement_date desc);
create index if not exists tailorpro_orders_customer_idx
  on public.tailorpro_orders (business_id, customer_id, order_date desc);
create index if not exists tailorpro_orders_status_idx
  on public.tailorpro_orders (business_id, status, due_date);
create index if not exists tailorpro_payments_order_idx
  on public.tailorpro_payments (business_id, order_id, payment_date desc);
create index if not exists tailorpro_order_photos_order_idx
  on public.tailorpro_order_measurement_photos (business_id, order_id);

create or replace function public.tailorpro_touch_updated_at()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'tailorpro_businesses', 'tailorpro_profiles', 'tailorpro_customers',
    'tailorpro_measurements', 'tailorpro_orders', 'tailorpro_order_items',
    'tailorpro_order_measurement_photos', 'tailorpro_payments',
    'tailorpro_staff', 'tailorpro_inventory', 'tailorpro_business_settings'
  ] loop
    execute format('drop trigger if exists tailorpro_touch_updated_at on public.%I', table_name);
    execute format('create trigger tailorpro_touch_updated_at before update on public.%I for each row execute function public.tailorpro_touch_updated_at()', table_name);
  end loop;
end $$;

create or replace function public.tailorpro_reject_ledger_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'TailorPro measurement and payment history is append-only.' using errcode = '23514';
end;
$$;

drop trigger if exists tailorpro_measurements_immutable on public.tailorpro_measurements;
create trigger tailorpro_measurements_immutable before update or delete on public.tailorpro_measurements
  for each row execute function public.tailorpro_reject_ledger_mutation();
drop trigger if exists tailorpro_payments_immutable on public.tailorpro_payments;
create trigger tailorpro_payments_immutable before update or delete on public.tailorpro_payments
  for each row execute function public.tailorpro_reject_ledger_mutation();

alter table public.tailorpro_businesses enable row level security;
alter table public.tailorpro_profiles enable row level security;
alter table public.tailorpro_customers enable row level security;
alter table public.tailorpro_measurements enable row level security;
alter table public.tailorpro_orders enable row level security;
alter table public.tailorpro_order_items enable row level security;
alter table public.tailorpro_order_measurement_photos enable row level security;
alter table public.tailorpro_payments enable row level security;
alter table public.tailorpro_staff enable row level security;
alter table public.tailorpro_inventory enable row level security;
alter table public.tailorpro_business_settings enable row level security;

revoke all on public.tailorpro_businesses, public.tailorpro_profiles,
  public.tailorpro_customers, public.tailorpro_measurements, public.tailorpro_orders,
  public.tailorpro_order_items, public.tailorpro_order_measurement_photos,
  public.tailorpro_payments, public.tailorpro_staff, public.tailorpro_inventory,
  public.tailorpro_business_settings from anon, authenticated;
grant select on public.tailorpro_businesses, public.tailorpro_profiles,
  public.tailorpro_customers, public.tailorpro_measurements, public.tailorpro_orders,
  public.tailorpro_order_items, public.tailorpro_order_measurement_photos,
  public.tailorpro_payments, public.tailorpro_staff, public.tailorpro_inventory,
  public.tailorpro_business_settings to authenticated;

drop policy if exists tailorpro_owner_business_read on public.tailorpro_businesses;
create policy tailorpro_owner_business_read on public.tailorpro_businesses
  for select to authenticated using (owner_uid = (select auth.uid()));
drop policy if exists tailorpro_owner_profile_read on public.tailorpro_profiles;
create policy tailorpro_owner_profile_read on public.tailorpro_profiles
  for select to authenticated using (user_id = (select auth.uid()));

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'tailorpro_customers', 'tailorpro_measurements', 'tailorpro_orders',
    'tailorpro_order_items', 'tailorpro_order_measurement_photos',
    'tailorpro_payments', 'tailorpro_staff', 'tailorpro_inventory',
    'tailorpro_business_settings'
  ] loop
    execute format('drop policy if exists tailorpro_owner_read on public.%I', table_name);
    execute format(
      'create policy tailorpro_owner_read on public.%I for select to authenticated using (exists (select 1 from public.tailorpro_businesses b where b.id = business_id and b.owner_uid = (select auth.uid())))',
      table_name
    );
  end loop;
end $$;

create or replace function public.tailorpro_save_workspace(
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
  v_request_uid uuid := auth.uid();
  v_owner_uid uuid;
  v_business_id uuid := p_business_id;
  v_revision bigint;
  v_settings jsonb;
  v_inserted_count integer;
begin
  if p_workspace is null or jsonb_typeof(p_workspace) <> 'object'
    or jsonb_typeof(p_workspace->'settings') is distinct from 'object' then
    raise exception 'TailorPro workspace and business settings must be objects.' using errcode = '22023';
  end if;
  foreach v_settings in array array[
    p_workspace->'customers', p_workspace->'measurements', p_workspace->'orders',
    p_workspace->'payments', p_workspace->'staff', p_workspace->'inventory'
  ] loop
    if v_settings is null or jsonb_typeof(v_settings) <> 'array' then
      raise exception 'TailorPro workspace collections must be arrays.' using errcode = '22023';
    end if;
    if jsonb_array_length(v_settings) > 50000 then
      raise exception 'TailorPro workspace is too large for one atomic update.' using errcode = '22023';
    end if;
  end loop;

  if p_workspace ? 'orderMeasurementPhotos' and (
    auth.role() <> 'service_role' or not p_import_mode
    or jsonb_typeof(p_workspace->'orderMeasurementPhotos') is distinct from 'array'
  ) then
    raise exception 'Order photo import metadata is restricted to the Firebase migration.' using errcode = '42501';
  end if;

  if auth.role() = 'service_role' then
    if not p_import_mode or p_owner_uid is null or p_legacy_business_id is null then
      raise exception 'Service-role writes are reserved for an explicitly identified Firebase import.' using errcode = '42501';
    end if;
    v_owner_uid := p_owner_uid;
  elsif auth.role() = 'authenticated' and v_request_uid is not null then
    if p_import_mode or p_owner_uid is not null then
      raise exception 'Owner sessions cannot supply migration identity fields.' using errcode = '42501';
    end if;
    v_owner_uid := v_request_uid;
  else
    raise exception 'Sign in as the TailorPro owner before saving workspace data.' using errcode = '42501';
  end if;

  if v_business_id is null then
    raise exception 'TailorPro owner workspace must be provisioned before use.' using errcode = '42501';
  end if;
  select owner_uid, revision into v_owner_uid, v_revision
    from public.tailorpro_businesses where id = v_business_id for update;
  if not found and auth.role() = 'service_role' and p_expected_revision = -1 then
    insert into public.tailorpro_businesses(id, owner_uid, legacy_business_id, name)
    values (v_business_id, p_owner_uid, p_legacy_business_id, p_workspace->'settings'->>'businessName')
    returning owner_uid, revision into v_owner_uid, v_revision;
  elsif not found then
    raise exception 'TailorPro workspace is not provisioned for this owner.' using errcode = '42501';
  end if;
  if v_owner_uid <> (case when auth.role() = 'service_role' then p_owner_uid else v_request_uid end) then
    raise exception 'Only the configured TailorPro owner can access this workspace.' using errcode = '42501';
  end if;

  if auth.role() = 'service_role' and p_legacy_business_id is not null then
    if not exists (select 1 from public.tailorpro_businesses b
      where b.id = v_business_id and b.legacy_business_id = p_legacy_business_id and b.owner_uid = p_owner_uid) then
      raise exception 'Firebase import identity does not match this Supabase workspace.' using errcode = '42501';
    end if;
  end if;

  insert into public.tailorpro_profiles(user_id, business_id, display_name, email)
  values (v_owner_uid, v_business_id,
    coalesce(p_workspace->'settings'->>'owner', ''),
    coalesce(p_workspace->'settings'->>'email', ''))
  on conflict (user_id) do nothing;
  if not exists (select 1 from public.tailorpro_profiles p
    where p.user_id = v_owner_uid and p.business_id = v_business_id) then
    raise exception 'Owner profile is already attached to a different business.' using errcode = '23505';
  end if;

  if v_revision <> p_expected_revision and not (auth.role() = 'service_role' and p_expected_revision = -1 and v_revision = 0) then
    raise exception 'TailorPro workspace changed. Reload and retry.' using errcode = '40001';
  end if;

  if exists (
    select 1 from public.tailorpro_measurements m
    left join jsonb_to_recordset(p_workspace->'measurements') as x(
      id text, "customerId" text, customer text, garment text, date date,
      version integer, unit text, "values" jsonb
    ) on x.id = m.legacy_id
    left join public.tailorpro_customers c on c.business_id = v_business_id and c.legacy_id = x."customerId"
    where m.business_id = v_business_id and (
      x.id is null or m.customer_id is distinct from c.id
      or m.customer is distinct from x.customer or m.garment is distinct from x.garment
      or m.measurement_date is distinct from x.date or m.version is distinct from x.version
      or m.unit is distinct from x.unit or m."values" is distinct from x."values"
    )
  ) then raise exception 'Measurement history is immutable and must remain unchanged.' using errcode = '23514'; end if;

  if exists (
    select 1 from public.tailorpro_payments p
    left join jsonb_to_recordset(p_workspace->'payments') as x(
      id text, "orderId" text, customer text, date date, amount numeric, method text, type text
    ) on x.id = p.legacy_id
    left join public.tailorpro_orders o on o.business_id = v_business_id and o.legacy_id = x."orderId"
    where p.business_id = v_business_id and (
      x.id is null or p.order_id is distinct from o.id or p.customer is distinct from x.customer
      or p.payment_date is distinct from x.date or p.amount is distinct from x.amount
      or p.method is distinct from x.method or p.type is distinct from x.type
    )
  ) then raise exception 'Payment history cannot be edited or removed.' using errcode = '23514'; end if;

  insert into public.tailorpro_customers(business_id, legacy_id, name, phone, email, address, city, joined, archived)
  select v_business_id, x.id, x.name, x.phone, nullif(x.email, ''), nullif(x.address, ''),
    nullif(x.city, ''), x.joined, coalesce(x.archived, false)
  from jsonb_to_recordset(p_workspace->'customers') as x(
    id text, name text, phone text, email text, address text, city text, joined date, archived boolean
  )
  on conflict (business_id, legacy_id) do update set
    name=excluded.name, phone=excluded.phone, email=excluded.email, address=excluded.address,
    city=excluded.city, joined=excluded.joined, archived=excluded.archived
  where not p_import_mode;

  insert into public.tailorpro_measurements(business_id, legacy_id, customer_id, customer, garment, measurement_date, version, unit, "values")
  select v_business_id, x.id, c.id, x.customer, x.garment, x.date, x.version, x.unit, x."values"
  from jsonb_to_recordset(p_workspace->'measurements') as x(
    id text, "customerId" text, customer text, garment text, date date,
    version integer, unit text, "values" jsonb
  )
  join public.tailorpro_customers c on c.business_id = v_business_id and c.legacy_id = x."customerId"
  on conflict (business_id, legacy_id) do nothing;

  if exists (
    select 1 from public.tailorpro_orders o
    join jsonb_to_recordset(p_workspace->'orders') as x(
      id text, "customerId" text, status text, tailor text
    ) on x.id = o.legacy_id
    join public.tailorpro_customers c on c.business_id = v_business_id and c.legacy_id = x."customerId"
    where o.business_id = v_business_id and (
      (o.status in ('Completed', 'Cancelled') and o.status is distinct from x.status)
      or (o.customer_id is distinct from c.id and exists (
        select 1 from public.tailorpro_payments p where p.business_id=v_business_id and p.order_id=o.id
      ))
      or (x.status in ('Assigned', 'Stitching', 'Quality Check', 'Ready', 'Completed') and nullif(trim(x.tailor), '') is null)
    )
  ) then raise exception 'Order transition is not allowed or requires a tailor assignment.' using errcode = '23514'; end if;

  insert into public.tailorpro_orders(
    business_id, id, legacy_id, customer_id, customer, garment, tailor, due_date,
    amount, advance, status, order_date, measurement_id, quantity, fabric_details, remarks
  )
  select v_business_id, coalesce(nullif(x."supabaseId", '')::uuid, gen_random_uuid()),
    x.id, c.id, x.customer, x.garment, coalesce(x.tailor, ''), x."dueDate",
    x.amount, coalesce(x.advance, 0), x.status, x."createdAt",
    (select m.id from public.tailorpro_measurements m where m.business_id=v_business_id and m.legacy_id=x."measurementId"),
    coalesce(x.quantity, 1), nullif(x."fabricDetails", ''), nullif(x.remarks, '')
  from jsonb_to_recordset(p_workspace->'orders') as x(
    id text, "supabaseId" text, "customerId" text, customer text, garment text, tailor text, "dueDate" date,
    amount numeric, advance numeric, status text, "createdAt" date, "measurementId" text,
    quantity numeric, "fabricDetails" text, remarks text, items jsonb
  )
  join public.tailorpro_customers c on c.business_id=v_business_id and c.legacy_id=x."customerId"
  on conflict (business_id, legacy_id) do update set
    customer_id=excluded.customer_id, customer=excluded.customer, garment=excluded.garment,
    tailor=excluded.tailor, due_date=excluded.due_date, amount=excluded.amount,
    advance=excluded.advance, status=excluded.status, order_date=excluded.order_date,
    measurement_id=excluded.measurement_id, quantity=excluded.quantity,
    fabric_details=excluded.fabric_details, remarks=excluded.remarks
  where not p_import_mode;

  if not p_import_mode then
    delete from public.tailorpro_order_items oi using public.tailorpro_orders o
    where oi.business_id=v_business_id and oi.order_id=o.id and o.business_id=v_business_id
      and exists (select 1 from jsonb_to_recordset(p_workspace->'orders') as x(id text) where x.id=o.legacy_id);
  end if;

  insert into public.tailorpro_order_items(
    business_id, order_id, customer_id, position, garment, quantity, fabric_details, remarks, measurement_id
  )
  select v_business_id, o.id, o.customer_id, item.ordinality::smallint,
    item.value->>'garment', coalesce(nullif(item.value->>'quantity', '')::numeric, 1),
    nullif(item.value->>'fabricDetails', ''), nullif(item.value->>'remarks', ''),
    (select m.id from public.tailorpro_measurements m where m.business_id=v_business_id and m.legacy_id=item.value->>'measurementId')
  from jsonb_to_recordset(p_workspace->'orders') as x(id text, items jsonb, garment text, quantity numeric, "fabricDetails" text, remarks text, "measurementId" text)
  join public.tailorpro_orders o on o.business_id=v_business_id and o.legacy_id=x.id
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(x.items)='array' and jsonb_array_length(x.items)>0 then x.items
      else jsonb_build_array(jsonb_build_object(
        'garment', x.garment, 'quantity', coalesce(x.quantity, 1),
        'fabricDetails', coalesce(x."fabricDetails", ''), 'remarks', coalesce(x.remarks, ''),
        'measurementId', coalesce(x."measurementId", '')
      )) end
  ) with ordinality as item(value, ordinality)
  on conflict (business_id, order_id, position) do update set
    garment=excluded.garment, quantity=excluded.quantity, fabric_details=excluded.fabric_details,
    remarks=excluded.remarks, measurement_id=excluded.measurement_id
  where not p_import_mode;

  if p_workspace ? 'orderMeasurementPhotos' then
    insert into public.tailorpro_order_measurement_photos(
      business_id, order_id, object_path, original_name, content_type, byte_size, uploaded_at
    )
    select v_business_id, o.id, x."objectPath", x."originalName", x."contentType",
      x."byteSize", coalesce(x."uploadedAt", now())
    from jsonb_to_recordset(p_workspace->'orderMeasurementPhotos') as x(
      "orderId" text, "objectPath" text, "originalName" text, "contentType" text,
      "byteSize" bigint, "uploadedAt" timestamptz
    )
    join public.tailorpro_orders o on o.business_id=v_business_id and o.legacy_id=x."orderId"
    where case
      when x."objectPath" ~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$'
      then split_part(x."objectPath", '/', 2)::uuid = v_business_id
        and split_part(x."objectPath", '/', 4)::uuid = o.id
      else false
    end
    on conflict (business_id, order_id) do nothing;
    get diagnostics v_inserted_count = row_count;
    if v_inserted_count <> jsonb_array_length(p_workspace->'orderMeasurementPhotos') then
      raise exception 'Order photo metadata did not match the imported orders.' using errcode = '23514';
    end if;
  end if;

  insert into public.tailorpro_payments(business_id, legacy_id, order_id, customer, payment_date, amount, method, type)
  select v_business_id, x.id, o.id, x.customer, x.date, x.amount, x.method, x.type
  from jsonb_to_recordset(p_workspace->'payments') as x(
    id text, "orderId" text, customer text, date date, amount numeric, method text, type text
  )
  join public.tailorpro_orders o on o.business_id=v_business_id and o.legacy_id=x."orderId"
  on conflict (business_id, legacy_id) do nothing;

  v_settings := p_workspace->'settings';
  insert into public.tailorpro_business_settings(
    business_id, business_name, owner, email, phone, address, currency, reminders, low_stock_alerts
  ) values (
    v_business_id, v_settings->>'businessName', v_settings->>'owner', v_settings->>'email',
    v_settings->>'phone', coalesce(v_settings->>'address', ''), coalesce(v_settings->>'currency', 'INR'),
    coalesce((v_settings->>'reminders')::boolean, true), coalesce((v_settings->>'lowStockAlerts')::boolean, true)
  ) on conflict (business_id) do update set
    business_name=excluded.business_name, owner=excluded.owner, email=excluded.email,
    phone=excluded.phone, address=excluded.address, currency=excluded.currency,
    reminders=excluded.reminders, low_stock_alerts=excluded.low_stock_alerts
  where not p_import_mode;
  update public.tailorpro_businesses set name=v_settings->>'businessName'
    where id=v_business_id and not p_import_mode;
  update public.tailorpro_profiles set display_name=coalesce(v_settings->>'owner', ''), email=coalesce(v_settings->>'email', '')
    where business_id=v_business_id and not p_import_mode;

  insert into public.tailorpro_staff(business_id, legacy_id, name, role, phone, email, active)
  select v_business_id, x.id, x.name, x.role, x.phone, coalesce(x.email, ''), coalesce(x.active, true)
  from jsonb_to_recordset(p_workspace->'staff') as x(id text, name text, role text, phone text, email text, active boolean)
  on conflict (business_id, legacy_id) do update set
    name=excluded.name, role=excluded.role, phone=excluded.phone, email=excluded.email, active=excluded.active
  where not p_import_mode;

  insert into public.tailorpro_inventory(business_id, legacy_id, name, category, sku, quantity, unit, reorder_at, price)
  select v_business_id, x.id, x.name, x.category, x.sku, x.quantity, x.unit, x."reorderAt", x.price
  from jsonb_to_recordset(p_workspace->'inventory') as x(id text, name text, category text, sku text, quantity numeric, unit text, "reorderAt" numeric, price numeric)
  on conflict (business_id, legacy_id) do update set
    name=excluded.name, category=excluded.category, sku=excluded.sku, quantity=excluded.quantity,
    unit=excluded.unit, reorder_at=excluded.reorder_at, price=excluded.price
  where not p_import_mode;

  if exists (
    select 1 from public.tailorpro_orders o
    left join public.tailorpro_payments p on p.business_id=o.business_id and p.order_id=o.id
    where o.business_id=v_business_id group by o.id, o.amount, o.advance, o.status
    having coalesce(sum(p.amount), 0) > o.amount
      or (o.advance > 0 and not coalesce(bool_or(p.type='Advance' and p.amount=o.advance), false))
      or (o.status='Completed' and coalesce(sum(p.amount), 0) <> o.amount)
  ) then raise exception 'Order payments do not match the order total, advance, or completed status.' using errcode = '23514'; end if;

  if exists (
    select 1 from public.tailorpro_orders o
    where o.business_id=v_business_id and not exists (
      select 1 from jsonb_to_recordset(p_workspace->'orders') as x(id text) where x.id=o.legacy_id
    ) and exists (select 1 from public.tailorpro_payments p where p.business_id=v_business_id and p.order_id=o.id)
  ) then raise exception 'Orders with payment history cannot be removed.' using errcode = '23514'; end if;

  if not p_import_mode then
    delete from public.tailorpro_orders o where o.business_id=v_business_id and not exists (
      select 1 from jsonb_to_recordset(p_workspace->'orders') as x(id text) where x.id=o.legacy_id
    );
    delete from public.tailorpro_customers c where c.business_id=v_business_id and not exists (
      select 1 from jsonb_to_recordset(p_workspace->'customers') as x(id text) where x.id=c.legacy_id
    );
    delete from public.tailorpro_staff s where s.business_id=v_business_id and not exists (
      select 1 from jsonb_to_recordset(p_workspace->'staff') as x(id text) where x.id=s.legacy_id
    );
    delete from public.tailorpro_inventory i where i.business_id=v_business_id and not exists (
      select 1 from jsonb_to_recordset(p_workspace->'inventory') as x(id text) where x.id=i.legacy_id
    );
  end if;

  update public.tailorpro_businesses set revision=revision+1 where id=v_business_id returning revision into v_revision;
  return jsonb_build_object('business_id', v_business_id, 'revision', v_revision);
end;
$$;

revoke all on function public.tailorpro_save_workspace(uuid, bigint, jsonb, uuid, text, boolean) from public, anon;
grant execute on function public.tailorpro_save_workspace(uuid, bigint, jsonb, uuid, text, boolean) to authenticated, service_role;

create or replace function public.tailorpro_unlink_order_photo(
  p_business_id uuid,
  p_path text
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_uid uuid := auth.uid();
begin
  if auth.role() <> 'authenticated' or v_owner_uid is null then
    raise exception 'Sign in as the TailorPro owner before unlinking a photo.' using errcode = '42501';
  end if;
  if p_path is null
    or p_path !~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$'
    or split_part(p_path, '/', 2)::uuid <> p_business_id
    or not exists (select 1 from public.tailorpro_businesses b
      where b.id = p_business_id and b.owner_uid = v_owner_uid) then
    raise exception 'Measurement photo path is not available to this owner.' using errcode = '42501';
  end if;
  delete from public.tailorpro_order_measurement_photos
    where business_id = p_business_id and object_path = p_path;
end;
$$;

revoke all on function public.tailorpro_unlink_order_photo(uuid, text) from public, anon;
grant execute on function public.tailorpro_unlink_order_photo(uuid, text) to authenticated;

create or replace function public.tailorpro_link_order_photo(
  p_business_id uuid,
  p_order_id uuid,
  p_path text,
  p_name text,
  p_content_type text,
  p_size bigint,
  p_uploaded_at timestamptz default now(),
  p_owner_uid uuid default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_uid uuid;
  v_photo public.tailorpro_order_measurement_photos%rowtype;
begin
  if auth.role()='service_role' then
    if p_owner_uid is null then raise exception 'Migration owner identity is required.' using errcode = '42501'; end if;
    v_owner_uid := p_owner_uid;
  elsif auth.role()='authenticated' and auth.uid() is not null then
    if p_owner_uid is not null then raise exception 'Owner sessions cannot supply migration identity.' using errcode = '42501'; end if;
    v_owner_uid := auth.uid();
  else
    raise exception 'Sign in as the TailorPro owner before linking a photo.' using errcode = '42501';
  end if;

  if p_size <= 0 or p_size > 10485760
    or p_content_type not in ('image/jpeg', 'image/png', 'image/webp')
    or p_name is null or length(p_name) > 255
    or p_path !~ '^businesses/[0-9A-Fa-f-]{36}/orders/[0-9A-Fa-f-]{36}/measurement/measurement-[A-Za-z0-9-]+[.](jpg|png|webp)$'
    or split_part(p_path, '/', 2)::uuid <> p_business_id
    or split_part(p_path, '/', 4)::uuid <> p_order_id then
    raise exception 'Measurement photo path or metadata is invalid.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.tailorpro_businesses b
    join public.tailorpro_orders o on o.business_id=b.id
    where b.id=p_business_id and b.owner_uid=v_owner_uid and o.id=p_order_id) then
    raise exception 'Photo order is not available to this owner.' using errcode = '42501';
  end if;

  insert into public.tailorpro_order_measurement_photos(
    business_id, order_id, object_path, original_name, content_type, byte_size, uploaded_at
  ) values (p_business_id, p_order_id, p_path, p_name, p_content_type, p_size, coalesce(p_uploaded_at, now()))
  on conflict (business_id, order_id) do update set
    object_path=excluded.object_path, original_name=excluded.original_name,
    content_type=excluded.content_type, byte_size=excluded.byte_size,
    uploaded_at=excluded.uploaded_at
  returning * into v_photo;

  return jsonb_build_object(
    'id', v_photo.id, 'path', v_photo.object_path, 'name', v_photo.original_name,
    'contentType', v_photo.content_type, 'size', v_photo.byte_size,
    'uploadedAt', v_photo.uploaded_at
  );
end;
$$;

revoke all on function public.tailorpro_link_order_photo(uuid, uuid, text, text, text, bigint, timestamptz, uuid) from public, anon;
grant execute on function public.tailorpro_link_order_photo(uuid, uuid, text, text, text, bigint, timestamptz, uuid) to authenticated, service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('order-measurement-photos', 'order-measurement-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public=false, file_size_limit=10485760,
  allowed_mime_types=array['image/jpeg', 'image/png', 'image/webp'];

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
