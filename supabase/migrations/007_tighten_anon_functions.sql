-- MIYA 007: functions that signed-out visitors should not call. (Applied 2026-12-06.)
revoke execute on function public.has_access(uuid) from public, anon;
grant execute on function public.has_access(uuid) to authenticated;
revoke execute on function public.referral_reward() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
