-- Cache auth claim lookups as initplans for sync table RLS policies.
drop policy if exists "omni sync profiles permanent user read" on public.omni_sync_profiles;
create policy "omni sync profiles permanent user read" on public.omni_sync_profiles
for select to authenticated
using ((select auth.uid()) = user_id and (((select auth.jwt())->>'is_anonymous')::boolean) is false);
drop policy if exists "omni sync profiles permanent user insert" on public.omni_sync_profiles;
create policy "omni sync profiles permanent user insert" on public.omni_sync_profiles
for insert to authenticated
with check ((select auth.uid()) = user_id and (((select auth.jwt())->>'is_anonymous')::boolean) is false);
drop policy if exists "omni sync changes permanent user read" on public.omni_sync_changes;
create policy "omni sync changes permanent user read" on public.omni_sync_changes
for select to authenticated
using ((select auth.uid()) = user_id and (((select auth.jwt())->>'is_anonymous')::boolean) is false);
drop policy if exists "omni sync changes permanent user insert" on public.omni_sync_changes;
create policy "omni sync changes permanent user insert" on public.omni_sync_changes
for insert to authenticated
with check ((select auth.uid()) = user_id and (((select auth.jwt())->>'is_anonymous')::boolean) is false);
