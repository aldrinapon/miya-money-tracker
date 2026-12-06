-- MIYA 006: when an account is deleted, also remove its nightly backups and family invites.
-- (Receipt photos are removed by the delete-account function, which can reach Storage.) Safe to run more than once.
create or replace function public.cleanup_deleted_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.ledger_backups where user_id = old.id;
  delete from public.ledger_invites where ledger_id like old.id::text || ':%';
  delete from public.ledger_invites where lower(email) = lower(coalesce(old.email, ''));
  return old;
end $$;
revoke execute on function public.cleanup_deleted_profile() from public, anon, authenticated;
drop trigger if exists cleanup_deleted_profile on public.profiles;
create trigger cleanup_deleted_profile after delete on public.profiles for each row execute function public.cleanup_deleted_profile();
