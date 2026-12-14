-- MIYA 009 (NOT YET APPLIED, waiting for approval): real months only, and at most 600 saved months per person.
alter table public.ledger_months drop constraint if exists ledger_months_ym_real;
alter table public.ledger_months add constraint ledger_months_ym_real check (ym ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$') not valid;
create or replace function public.limit_months() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.ledger_months where user_id = new.user_id) >= 600 then
    raise exception 'Too many saved months for one account';
  end if;
  return new;
end $$;
revoke execute on function public.limit_months() from public, anon, authenticated;
drop trigger if exists limit_months on public.ledger_months;
create trigger limit_months before insert on public.ledger_months for each row execute function public.limit_months();
