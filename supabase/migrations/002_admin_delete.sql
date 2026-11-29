-- Lets an admin permanently delete a customer's account and all their records.
-- Safe to run more than once.
create or replace function public.admin_delete_user(target uuid, confirm_email text)
returns void language plpgsql security definer set search_path = public, auth as $$
declare em text; rl text;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if target = auth.uid() then raise exception 'You cannot delete your own admin account here'; end if;
  select email, role into em, rl from public.profiles where id = target;
  if not found then raise exception 'Customer not found'; end if;
  if rl = 'admin' then raise exception 'This is an admin account. Remove the admin role first.'; end if;
  if lower(coalesce(em, '')) <> lower(trim(coalesce(confirm_email, ''))) then
    raise exception 'The email you typed does not match this customer';
  end if;
  -- Removing the sign-in removes the profile, records, payments and log (on delete cascade).
  delete from auth.users where id = target;
end $$;
revoke execute on function public.admin_delete_user(uuid, text) from public, anon;
grant execute on function public.admin_delete_user(uuid, text) to authenticated;
select has_table_privilege('auth.users', 'DELETE') as can_delete_signins;
