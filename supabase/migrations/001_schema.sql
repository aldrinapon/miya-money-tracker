-- Notebook Money Tracker: database, privacy rules and admin tools.
-- Run this once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
--
-- Privacy model
--   * Each customer can read and change only their own records.
--   * Admins can see account and subscription details for everyone, but NOT anyone's money records.
--   * An admin can open a customer's records only while that customer has turned on
--     "Support access", and every look is written to access_log, which the customer can read.
--   * Only the payment server (service role) can mark payments paid and extend subscriptions.

create extension if not exists pgcrypto;

-- ---------- tables ----------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text,
  name          text not null default '' check (char_length(name) <= 60),
  role          text not null default 'user' check (role in ('user','admin')),
  created_at    timestamptz not null default now(),
  trial_ends    timestamptz not null default now() + interval '14 days',
  paid_until    timestamptz,
  last_seen     timestamptz,
  pin_hash      text check (pin_hash is null or char_length(pin_hash) = 64),
  pin_salt      text check (pin_salt is null or char_length(pin_salt) <= 40),
  has_biz       boolean not null default false,
  support_until timestamptz
);

create table if not exists public.ledgers (
  id         text primary key,                       -- '<user id>:personal' or '<user id>:biz'
  user_id    uuid not null references public.profiles(id) on delete cascade,
  core       jsonb not null,
  updated_at timestamptz not null default now(),
  constraint ledger_id_matches_owner check (id = user_id::text || ':personal' or id = user_id::text || ':biz'),
  constraint ledger_core_size check (pg_column_size(core) < 500000)
);

create table if not exists public.ledger_months (
  ledger_id  text not null references public.ledgers(id) on delete cascade,
  ym         text not null check (ym ~ '^[0-9]{4}-[0-9]{2}$'),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  list       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (ledger_id, ym),
  constraint month_belongs_to_owner check (ledger_id like user_id::text || ':%'),
  constraint month_size check (pg_column_size(list) < 900000)
);

create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  checkout_id text unique,
  amount      integer not null check (amount > 0),     -- centavos
  months      integer not null default 1 check (months between 1 and 12),
  status      text not null default 'pending' check (status in ('pending','paid')),
  created_at  timestamptz not null default now(),
  paid_at     timestamptz
);

create table if not exists public.access_log (
  id       bigserial primary key,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  admin_id uuid references public.profiles(id) on delete set null,
  action   text not null,
  at       timestamptz not null default now()
);
create index if not exists access_log_user on public.access_log(user_id, at desc);
create index if not exists payments_user on public.payments(user_id, created_at desc);

-- ---------- helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Paying customers, customers on trial, and admins may save records. Everyone may still read their own.
create or replace function public.has_access(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = uid
                 and (p.role = 'admin' or p.trial_ends > now() or coalesce(p.paid_until, '-infinity') > now()));
$$;

-- New sign-ups get a profile automatically. Customers can never set their own role, trial or paid date.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, new.email, left(coalesce(new.raw_user_meta_data->>'name', ''), 60))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- row level security ----------
alter table public.profiles      enable row level security;
alter table public.ledgers       enable row level security;
alter table public.ledger_months enable row level security;
alter table public.payments      enable row level security;
alter table public.access_log    enable row level security;

drop policy if exists "own profile"        on public.profiles;
drop policy if exists "admins see profiles" on public.profiles;
drop policy if exists "update own profile" on public.profiles;
create policy "own profile"         on public.profiles for select using (id = auth.uid());
create policy "admins see profiles" on public.profiles for select using (public.is_admin());
create policy "update own profile"  on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- Customers may change only these profile columns.
revoke all on public.profiles, public.payments, public.access_log from anon;
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (name, last_seen, pin_hash, pin_salt, has_biz) on public.profiles to authenticated;

drop policy if exists "read own ledgers"  on public.ledgers;
drop policy if exists "write own ledgers" on public.ledgers;
drop policy if exists "edit own ledgers"  on public.ledgers;
drop policy if exists "drop own ledgers"  on public.ledgers;
create policy "read own ledgers"  on public.ledgers for select using (user_id = auth.uid());
create policy "write own ledgers" on public.ledgers for insert with check (user_id = auth.uid() and public.has_access(auth.uid()));
create policy "edit own ledgers"  on public.ledgers for update using (user_id = auth.uid()) with check (user_id = auth.uid() and public.has_access(auth.uid()));
create policy "drop own ledgers"  on public.ledgers for delete using (user_id = auth.uid());

drop policy if exists "read own months"  on public.ledger_months;
drop policy if exists "write own months" on public.ledger_months;
drop policy if exists "edit own months"  on public.ledger_months;
drop policy if exists "drop own months"  on public.ledger_months;
create policy "read own months"  on public.ledger_months for select using (user_id = auth.uid());
create policy "write own months" on public.ledger_months for insert with check (user_id = auth.uid() and public.has_access(auth.uid()));
create policy "edit own months"  on public.ledger_months for update using (user_id = auth.uid()) with check (user_id = auth.uid() and public.has_access(auth.uid()));
create policy "drop own months"  on public.ledger_months for delete using (user_id = auth.uid());

grant select, insert, update, delete on public.ledgers, public.ledger_months to authenticated;
revoke all on public.ledgers, public.ledger_months from anon;

drop policy if exists "own payments"        on public.payments;
drop policy if exists "admins see payments" on public.payments;
create policy "own payments"        on public.payments for select using (user_id = auth.uid());
create policy "admins see payments" on public.payments for select using (public.is_admin());
revoke insert, update, delete on public.payments from anon, authenticated;
grant select on public.payments to authenticated;

drop policy if exists "see who viewed me"  on public.access_log;
drop policy if exists "admins see the log" on public.access_log;
create policy "see who viewed me"  on public.access_log for select using (user_id = auth.uid());
create policy "admins see the log" on public.access_log for select using (public.is_admin());
revoke insert, update, delete on public.access_log from anon, authenticated;
grant select on public.access_log to authenticated;

-- ---------- customer actions ----------
-- Turn support access on for 24, 72 or 168 hours, or off with 0.
create or replace function public.set_support_access(hours int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare until timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if hours not in (0, 24, 72, 168) then raise exception 'Choose 0, 24, 72 or 168 hours'; end if;
  until := case when hours = 0 then null else now() + make_interval(hours => hours) end;
  update public.profiles set support_until = until where id = auth.uid();
  insert into public.access_log (user_id, admin_id, action)
    values (auth.uid(), null, case when hours = 0 then 'You turned support access off' else 'You turned support access on for ' || hours || ' hours' end);
  return until;
end $$;

-- ---------- admin actions (each one checks is_admin) ----------
create or replace function public.admin_list_users()
returns table (id uuid, email text, name text, role text, created_at timestamptz, trial_ends timestamptz, paid_until timestamptz,
               last_seen timestamptz, support_until timestamptz, has_biz boolean, paid_total bigint, payments int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return query
    select p.id, p.email, p.name, p.role, p.created_at, p.trial_ends, p.paid_until, p.last_seen, p.support_until, p.has_biz,
           coalesce(sum(pay.amount) filter (where pay.status = 'paid'), 0)::bigint,
           count(pay.id) filter (where pay.status = 'paid')::int
    from public.profiles p left join public.payments pay on pay.user_id = p.id
    group by p.id order by p.created_at desc;
end $$;

create or replace function public.admin_set_subscription(target uuid, new_paid_until timestamptz, new_trial_ends timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  update public.profiles set paid_until = new_paid_until, trial_ends = coalesce(new_trial_ends, trial_ends) where id = target;
  insert into public.access_log (user_id, admin_id, action)
    values (target, auth.uid(), 'Support changed your subscription: paid until ' || coalesce(to_char(new_paid_until at time zone 'Asia/Manila','Mon DD, YYYY'), 'none'));
end $$;

-- Opens a customer's records only while they have support access on. Every call is logged.
create or replace function public.admin_view_records(target uuid, book text default 'personal')
returns jsonb language plpgsql security definer set search_path = public as $$
declare lid text := target::text || ':' || book; result jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if book not in ('personal','biz') then raise exception 'Unknown book'; end if;
  if not exists (select 1 from public.profiles where id = target and support_until > now()) then
    raise exception 'This customer has not turned on support access';
  end if;
  insert into public.access_log (user_id, admin_id, action)
    values (target, auth.uid(), 'Support viewed your ' || case when book = 'biz' then 'Business' else 'Personal' end || ' records');
  select jsonb_build_object(
    'core',   (select core from public.ledgers where id = lid),
    'months', coalesce((select jsonb_object_agg(ym, list) from public.ledger_months where ledger_id = lid), '{}'::jsonb))
  into result;
  return result;
end $$;

-- ---------- payment server only ----------
create or replace function public.mark_payment_paid(p_checkout text, p_amount int) returns boolean
language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  update public.payments set status = 'paid', paid_at = now()
   where checkout_id = p_checkout and status = 'pending' and amount <= p_amount
   returning * into pay;
  if not found then return false; end if;                       -- unknown, already paid, or underpaid
  update public.profiles
     set paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(months => pay.months)
   where id = pay.user_id;
  return true;
end $$;

revoke execute on function public.mark_payment_paid(text, int) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.set_support_access(int) to authenticated;
grant execute on function public.admin_list_users(), public.admin_set_subscription(uuid, timestamptz, timestamptz),
                           public.admin_view_records(uuid, text) to authenticated;
revoke execute on function public.set_support_access(int), public.admin_list_users(),
                           public.admin_set_subscription(uuid, timestamptz, timestamptz), public.admin_view_records(uuid, text) from anon;

-- Live updates between a customer's own devices.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'ledgers') then
    alter publication supabase_realtime add table public.ledgers;
  end if;
end $$;

-- After you sign up in the app, make yourself the admin (replace the email) and run:
--   update public.profiles set role = 'admin' where email = 'you@example.com';
