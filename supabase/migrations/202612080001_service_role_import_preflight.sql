-- Allow the server-only migration preflight to detect existing TailorPro workspaces.
-- This does not grant table writes; data changes still go through the guarded RPC.
grant select on table public.tailorpro_businesses to service_role;
