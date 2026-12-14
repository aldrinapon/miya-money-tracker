-- MIYA 008 (applied 2026-12-14): push addresses must be real push services; drop unused table powers; signed-out visitors get no table access.
alter table public.push_subs drop constraint if exists push_endpoint_known_service;
alter table public.push_subs add constraint push_endpoint_known_service check (
  endpoint ~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.microsoft\.com)/'
  and length(endpoint) < 1024);
alter table public.push_subs drop constraint if exists push_schedule_small;
alter table public.push_subs add constraint push_schedule_small check (schedule is null or (jsonb_typeof(schedule) = 'array' and jsonb_array_length(schedule) <= 62 and pg_column_size(schedule) < 20000));
do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke all on public.profiles, public.ledgers, public.ledger_months, public.payments, public.access_log,
  public.ledger_members, public.ledger_invites, public.push_subs, public.push_config, public.ledger_backups, public.bot_state from anon;
revoke all on public.hub_secret from anon, authenticated;
