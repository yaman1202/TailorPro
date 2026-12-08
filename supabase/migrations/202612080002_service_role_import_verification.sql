-- The server-only migration runner verifies imported rows through the Supabase API.
-- Keep writes behind tailorpro_save_workspace; grant read access only to its verification tables.
grant select on table
  public.tailorpro_businesses,
  public.tailorpro_profiles,
  public.tailorpro_customers,
  public.tailorpro_measurements,
  public.tailorpro_orders,
  public.tailorpro_order_items,
  public.tailorpro_order_measurement_photos,
  public.tailorpro_payments,
  public.tailorpro_staff,
  public.tailorpro_inventory,
  public.tailorpro_business_settings
to service_role;
