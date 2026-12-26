-- Keep the database-owned DDL event trigger, but prevent API roles from invoking
-- its SECURITY DEFINER function through PostgREST or other exposed RPC surfaces.
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
