-- Chartroom automatic paper trading. Private tables; only the service role may
-- run the functions. One shared paper account, separate from the Journal.
create table chartroom.auto_account (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  mode text not null default 'strict' check (mode in ('strict', 'practice')),
  state jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into chartroom.auto_account default values;
create table chartroom.auto_days (date date primary key, report jsonb not null, created_at timestamptz not null default now());
create table chartroom.auto_trades (
  id bigint generated always as identity primary key,
  exit_date date not null,
  data jsonb not null
);
alter table chartroom.auto_account enable row level security;
alter table chartroom.auto_days enable row level security;
alter table chartroom.auto_trades enable row level security;
revoke all on chartroom.auto_account, chartroom.auto_days, chartroom.auto_trades from public, anon, authenticated;

-- For the daily run.
create function public.chartroom_auto_load() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled', a.enabled, 'mode', a.mode, 'state', a.state,
    'trials', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id desc) from chartroom.trials t), '[]'::jsonb))
  from chartroom.auto_account a
$$;
-- Saves all or nothing, and only if nobody saved since the run loaded.
create function public.chartroom_auto_save(p_prev date, p_state jsonb, p_days jsonb, p_trades jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare cur date;
begin
  select (a.state->>'lastDate')::date into cur from chartroom.auto_account a where a.id = 1 for update;
  if cur is distinct from p_prev then raise exception 'another run already saved %', cur using errcode = '40001'; end if;
  update chartroom.auto_account set state = p_state, updated_at = now() where id = 1;
  insert into chartroom.auto_days (date, report) select (d->>'date')::date, d from jsonb_array_elements(p_days) d;
  insert into chartroom.auto_trades (exit_date, data) select (t->>'exitDate')::date, t from jsonb_array_elements(p_trades) t;
end $$;
create function public.chartroom_auto_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'chartroom_run_key'
$$;

-- For the portal.
create function public.chartroom_auto_get() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled', a.enabled, 'mode', a.mode, 'state', a.state,
    'days', coalesce((select jsonb_agg(d.report order by d.date desc) from (select * from chartroom.auto_days order by date desc limit 60) d), '[]'::jsonb),
    'trades', coalesce((select jsonb_agg(t.data order by t.id desc) from (select * from chartroom.auto_trades order by id desc limit 200) t), '[]'::jsonb))
  from chartroom.auto_account a
$$;
create function public.chartroom_auto_set(p_enabled boolean, p_mode text, p_resume boolean, p_user text) returns void
language sql security definer set search_path = '' as $$
  update chartroom.auto_account set
    enabled = coalesce(p_enabled, enabled),
    mode = coalesce(p_mode, mode),
    state = case when p_resume and state is not null then state || jsonb_build_object('halted', false, 'peak', state->'equity') else state end,
    updated_at = now(), updated_by = p_user
  where id = 1
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'chartroom\_auto\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Weekdays after the US close; the later runs are retries and do nothing if
-- the session is already saved. The key is random, made here, never shown.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'chartroom_run_key');
select cron.schedule('chartroom-auto-paper', '30 21-23 * * 1-5', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/auto-paper',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-run-key', (select decrypted_secret from vault.decrypted_secrets where name = 'chartroom_run_key')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);
