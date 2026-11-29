-- MIYA 005: family sharing, referral rewards, and tighter ledger rules. Safe to run more than once.

-- Ledger ids look like "<owner uuid>:personal", "<owner uuid>:biz" or "<owner uuid>:fam".
create or replace function public.ledger_owner(lid text) returns uuid language sql immutable as $$
  select case when lid ~ '^[0-9a-fA-F-]{36}:' then split_part(lid, ':', 1)::uuid end $$;

-- Allow a third book type, "<owner>:fam", next to :personal and :biz.
alter table public.ledgers drop constraint if exists ledger_id_matches_owner;
alter table public.ledgers add constraint ledger_id_matches_owner check (id in (user_id::text || ':personal', user_id::text || ':biz', user_id::text || ':fam'));
-- Writes must use a ledger id that starts with your own user id (matches the existing month_belongs_to_owner check).
drop policy if exists "write own ledgers" on public.ledgers;
drop policy if exists "edit own ledgers" on public.ledgers;
create policy "write own ledgers" on public.ledgers for insert to authenticated
  with check (user_id = auth.uid() and public.ledger_owner(id) = auth.uid() and public.has_access(auth.uid()));
create policy "edit own ledgers" on public.ledgers for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.ledger_owner(id) = auth.uid() and public.has_access(auth.uid()));
drop policy if exists "write own months" on public.ledger_months;
drop policy if exists "edit own months" on public.ledger_months;
create policy "write own months" on public.ledger_months for insert to authenticated
  with check (user_id = auth.uid() and public.ledger_owner(ledger_id) = auth.uid() and public.has_access(auth.uid()));
create policy "edit own months" on public.ledger_months for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.ledger_owner(ledger_id) = auth.uid() and public.has_access(auth.uid()));

-- ---------- Family sharing ----------
create table if not exists public.ledger_members (
  ledger_id text not null check (ledger_id like '%:fam'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (ledger_id, user_id)
);
create table if not exists public.ledger_invites (
  ledger_id text not null check (ledger_id like '%:fam'),
  email text not null,
  invited_at timestamptz not null default now(),
  primary key (ledger_id, email)
);
alter table public.ledger_members enable row level security;
alter table public.ledger_invites enable row level security;
revoke all on public.ledger_members, public.ledger_invites from anon;
grant select, delete on public.ledger_members, public.ledger_invites to authenticated;

create or replace function public.is_member(lid text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ledger_members where ledger_id = lid and user_id = auth.uid()) $$;
create or replace function public.my_email() returns text language sql stable security definer set search_path = public as $$
  select lower(email) from public.profiles where id = auth.uid() $$;

drop policy if exists "see family members" on public.ledger_members;
drop policy if exists "leave or remove family" on public.ledger_members;
create policy "see family members" on public.ledger_members for select to authenticated
  using (user_id = auth.uid() or public.ledger_owner(ledger_id) = auth.uid() or public.is_member(ledger_id));
create policy "leave or remove family" on public.ledger_members for delete to authenticated
  using (user_id = auth.uid() or public.ledger_owner(ledger_id) = auth.uid());
drop policy if exists "see family invites" on public.ledger_invites;
drop policy if exists "cancel family invites" on public.ledger_invites;
create policy "see family invites" on public.ledger_invites for select to authenticated
  using (public.ledger_owner(ledger_id) = auth.uid() or lower(email) = public.my_email());
create policy "cancel family invites" on public.ledger_invites for delete to authenticated
  using (public.ledger_owner(ledger_id) = auth.uid() or lower(email) = public.my_email());

-- Members can read and edit the family book. Rows always stay tagged with the owner, so the owner keeps control.
drop policy if exists "family read ledger" on public.ledgers;
drop policy if exists "family edit ledger" on public.ledgers;
create policy "family read ledger" on public.ledgers for select to authenticated using (public.is_member(id));
create policy "family edit ledger" on public.ledgers for update to authenticated
  using (public.is_member(id)) with check (public.is_member(id) and user_id = public.ledger_owner(id) and public.has_access(auth.uid()));
drop policy if exists "family read months" on public.ledger_months;
drop policy if exists "family write months" on public.ledger_months;
drop policy if exists "family edit months" on public.ledger_months;
drop policy if exists "family drop months" on public.ledger_months;
create policy "family read months" on public.ledger_months for select to authenticated
  using (public.is_member(ledger_id) and user_id = public.ledger_owner(ledger_id));
create policy "family write months" on public.ledger_months for insert to authenticated
  with check (public.is_member(ledger_id) and user_id = public.ledger_owner(ledger_id) and public.has_access(auth.uid()));
create policy "family edit months" on public.ledger_months for update to authenticated
  using (public.is_member(ledger_id) and user_id = public.ledger_owner(ledger_id))
  with check (public.is_member(ledger_id) and user_id = public.ledger_owner(ledger_id) and public.has_access(auth.uid()));
create policy "family drop months" on public.ledger_months for delete to authenticated
  using (public.is_member(ledger_id) and user_id = public.ledger_owner(ledger_id));

-- Owner invites by email (only their own family book, max 8 people).
create or replace function public.fam_invite(p_email text) returns void language plpgsql security definer set search_path = public as $$
declare lid text := auth.uid()::text || ':fam'; e text := lower(trim(p_email));
begin
  if auth.uid() is null then raise exception 'Please sign in'; end if;
  if not public.has_access(auth.uid()) then raise exception 'Your subscription has ended'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email doesn''t look right'; end if;
  if e = public.my_email() then raise exception 'That''s your own email'; end if;
  if not exists (select 1 from public.ledgers where id = lid) then raise exception 'Create your family book first'; end if;
  if (select count(*) from public.ledger_members where ledger_id = lid) + (select count(*) from public.ledger_invites where ledger_id = lid) >= 8 then
    raise exception 'A family book can have up to 8 people'; end if;
  insert into public.ledger_invites (ledger_id, email) values (lid, e) on conflict do nothing;
end $$;
-- The invited person accepts (their account email must match the invite).
create or replace function public.fam_accept(lid text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.ledger_invites where ledger_id = lid and lower(email) = public.my_email()) then raise exception 'No invite found'; end if;
  insert into public.ledger_members (ledger_id, user_id) values (lid, auth.uid()) on conflict do nothing;
  delete from public.ledger_invites where ledger_id = lid and lower(email) = public.my_email();
end $$;
-- What the app needs to know about family sharing for the signed-in person.
create or replace function public.fam_info() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); own text := me::text || ':fam'; lid text;
begin
  if me is null then return null; end if;
  if exists (select 1 from public.ledgers where id = own) then lid := own;
  else select ledger_id into lid from public.ledger_members where user_id = me order by added_at limit 1; end if;
  return jsonb_build_object(
    'ledger', lid, 'owner', lid = own,
    'ownerName', (select coalesce(nullif(name,''), email) from public.profiles where id = public.ledger_owner(lid)),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.name,''), split_part(p.email,'@',1)), 'email', case when lid = own then p.email end))
                          from public.ledger_members m join public.profiles p on p.id = m.user_id where m.ledger_id = lid), '[]'::jsonb),
    'pending', case when lid = own then coalesce((select jsonb_agg(email) from public.ledger_invites where ledger_id = lid), '[]'::jsonb) else '[]'::jsonb end,
    'invites', coalesce((select jsonb_agg(jsonb_build_object('ledger', i.ledger_id, 'from', coalesce(nullif(p.name,''), split_part(p.email,'@',1))))
                          from public.ledger_invites i join public.profiles p on p.id = public.ledger_owner(i.ledger_id) where lower(i.email) = public.my_email()), '[]'::jsonb));
end $$;
revoke execute on function public.fam_invite(text), public.fam_accept(text), public.fam_info(), public.is_member(text), public.my_email() from public, anon;
grant execute on function public.fam_invite(text), public.fam_accept(text), public.fam_info(), public.is_member(text), public.my_email() to authenticated;

-- ---------- Referral rewards: invite a friend, both get a free month when the friend first pays ----------
alter table public.profiles add column if not exists ref_code text;
update public.profiles set ref_code = upper(substr(md5(random()::text || id::text), 1, 6)) where ref_code is null;
alter table public.profiles alter column ref_code set default upper(substr(md5(random()::text), 1, 6));
create unique index if not exists profiles_ref_code_key on public.profiles (ref_code);
alter table public.profiles add column if not exists referred_by uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists ref_rewarded boolean not null default false;
-- (Customers can't change these: their update grant covers only name, last_seen, pin and has_biz.)

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare ref uuid;
begin
  select id into ref from public.profiles where ref_code = upper(nullif(trim(new.raw_user_meta_data->>'ref'), '')) and id <> new.id;
  insert into public.profiles (id, email, name, referred_by)
  values (new.id, new.email, left(coalesce(new.raw_user_meta_data->>'name', ''), 60), ref)
  on conflict (id) do nothing;
  return new;
end $$;

create or replace function public.referral_reward() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  if new.referred_by is not null and not new.ref_rewarded and new.paid_until is not null and new.paid_until > now()
     and new.paid_until > coalesce(old.paid_until, '-infinity'::timestamptz) then
    update public.profiles set ref_rewarded = true, paid_until = paid_until + interval '1 month' where id = new.id;
    update public.profiles set paid_until = greatest(coalesce(paid_until, now()), now()) + interval '1 month' where id = new.referred_by;
    insert into public.access_log (user_id, admin_id, action) values
      (new.id, null, 'Referral reward: 1 free month added for joining through a friend'),
      (new.referred_by, null, 'Referral reward: 1 free month added because a friend you invited subscribed');
  end if;
  return new;
end $$;
drop trigger if exists referral_reward on public.profiles;
create trigger referral_reward after update of paid_until on public.profiles for each row execute function public.referral_reward();

create or replace function public.my_referrals() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', (select ref_code from public.profiles where id = auth.uid()),
    'joined', (select count(*) from public.profiles where referred_by = auth.uid()),
    'rewarded', (select count(*) from public.profiles where referred_by = auth.uid() and ref_rewarded)) $$;
revoke execute on function public.my_referrals() from public, anon;
grant execute on function public.my_referrals() to authenticated;
