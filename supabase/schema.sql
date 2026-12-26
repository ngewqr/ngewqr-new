-- Chartroom storage: the whole database setup. All tables are private; only the
-- Supabase function auto-paper reads and writes them, over its own database
-- connection. There are no public functions and no API access.
create schema chartroom;
revoke all on schema chartroom from public;

create table chartroom.paper_trades (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by text,
  symbol text not null check (symbol ~ '^[A-Z0-9.^=-]{1,15}$'),
  side text not null check (side in ('long', 'short')),
  qty numeric not null check (qty > 0),
  entry numeric not null check (entry > 0),
  stop numeric not null check (stop > 0),
  target numeric check (target > 0),
  reason text check (char_length(reason) <= 500),
  mood text check (char_length(mood) <= 20),
  stance numeric,
  opened_at timestamptz not null default now(),
  exit numeric check (exit > 0),
  closed_at timestamptz,
  exit_reason text check (char_length(exit_reason) <= 500),
  check ((side = 'long' and stop < entry) or (side = 'short' and stop > entry))
);
create table chartroom.trials (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by text,
  strategy text not null check (char_length(strategy) <= 60),
  basket text not null check (char_length(basket) <= 200),
  params jsonb not null,
  result jsonb not null,
  passed boolean not null
);
create table chartroom.holdings (
  owner text not null check (owner <> ''),
  symbol text not null check (symbol ~ '^[A-Z0-9.^=-]{1,15}$'),
  shares numeric not null check (shares > 0),
  avg_cost numeric not null check (avg_cost > 0),
  note text check (length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner, symbol)
);
create table chartroom.watchlist (
  owner text not null check (owner <> ''),
  symbol text not null check (symbol ~ '^[A-Z0-9.^=-]{1,15}$'),
  created_at timestamptz not null default now(),
  primary key (owner, symbol)
);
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
create table chartroom.auto_trades (id bigint generated always as identity primary key, exit_date date not null, data jsonb not null);

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'chartroom' loop
    execute format('alter table chartroom.%I enable row level security', t);
  end loop;
end $$;

-- Supabase only from here on ------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
-- Login check: the Access team domain and the application's AUD tag.
select vault.create_secret('<team>.cloudflareaccess.com', 'chartroom_team');
select vault.create_secret('<aud>', 'chartroom_aud');
-- Weekdays after the US close; later runs are retries that do nothing if the
-- session is already saved. The key is random, made here, never shown.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'chartroom_run_key');
select cron.schedule('chartroom-auto-paper', '30 21-23 * * 1-5', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/auto-paper',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-run-key', (select decrypted_secret from vault.decrypted_secrets where name = 'chartroom_run_key')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);
