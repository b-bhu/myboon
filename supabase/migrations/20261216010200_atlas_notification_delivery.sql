-- squawk-ignore-file prefer-bigint-over-int
-- Bounded application values, never sequence IDs.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

grant select on atlas.notification_candidates to notification_worker;

-- Keep a claim beyond opt-out so deleting and re-registering cannot replay the
-- same development. Never copy the push token or an installation key here.
create table atlas.notification_deliveries (
  id text primary key,
  owner_id text not null,
  installation text not null,
  consent_at timestamptz not null,
  token_hash text not null,
  source_key text not null,
  development text not null,
  editorial_day date,
  cooldown text,
  title text not null,
  body text not null,
  data jsonb not null,
  observed_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  state text not null default 'pending' check (state in
    ('pending','sending','unknown','ticket','confirmed','failed','skipped','invalid')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  next_attempt timestamptz not null default clock_timestamp(),
  accepted_at timestamptz,
  ticket text,
  hidden boolean not null default false,
  unique (owner_id, source_key),
  unique (owner_id, development)
);
create index notification_due on atlas.notification_deliveries (next_attempt) where state in ('pending','ticket');
create index notification_recent on atlas.notification_deliveries (owner_id, installation, accepted_at desc);
create index notification_daily on atlas.notification_deliveries (owner_id, editorial_day);
create index notification_cleanup on atlas.notification_deliveries (created_at);

create table atlas.notification_spots (
  asset text primary key check (asset in ('BTC','SOL')),
  usd double precision not null check (usd > 0),
  observed_at timestamptz not null
);
alter table atlas.notification_spots enable row level security;
alter table atlas.notification_deliveries enable row level security;
revoke all on atlas.notification_spots, atlas.notification_deliveries from public, anon, authenticated, service_role;
grant select, insert, update, delete on atlas.notification_spots, atlas.notification_deliveries to notification_worker;
create policy notification_queue on atlas.notification_deliveries to notification_worker using (true) with check (true);
create policy notification_samples on atlas.notification_spots to notification_worker using (true) with check (true);
commit;
