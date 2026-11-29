-- VIP accounts: full access, never charged. Only admins can turn VIP on or off.
-- Safe to run more than once.
alter table public.profiles add column if not exists vip boolean not null default false;
-- Customers still cannot change it: their update grant covers only name, last_seen, pin and has_biz.

create or replace function public.has_access(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = uid
                 and (p.role = 'admin' or p.vip or p.trial_ends > now() or coalesce(p.paid_until, '-infinity') > now()));
$$;

drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (id uuid, email text, name text, role text, created_at timestamptz, trial_ends timestamptz, paid_until timestamptz,
               last_seen timestamptz, support_until timestamptz, has_biz boolean, paid_total bigint, payments int, vip boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return query
    select p.id, p.email, p.name, p.role, p.created_at, p.trial_ends, p.paid_until, p.last_seen, p.support_until, p.has_biz,
           coalesce(sum(pay.amount) filter (where pay.status = 'paid'), 0)::bigint,
           count(pay.id) filter (where pay.status = 'paid')::int,
           p.vip
    from public.profiles p left join public.payments pay on pay.user_id = p.id
    group by p.id order by p.created_at desc;
end $$;

create or replace function public.admin_set_vip(target uuid, make_vip boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  update public.profiles set vip = make_vip where id = target;
  if not found then raise exception 'Customer not found'; end if;
  insert into public.access_log (user_id, admin_id, action)
    values (target, auth.uid(), case when make_vip then 'Support made your account VIP (free access)' else 'Support removed VIP from your account' end);
end $$;

revoke execute on function public.admin_list_users(), public.admin_set_vip(uuid, boolean) from public, anon;
grant execute on function public.admin_list_users(), public.admin_set_vip(uuid, boolean) to authenticated;
select count(*) as accounts, count(*) filter (where vip) as vip_accounts from public.profiles;
