begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Provision LOGIN and credentials outside migrations.
do $$
begin
  if not exists (select from pg_catalog.pg_roles where rolname = 'notification_worker') then
    create role notification_worker nologin noinherit;
  end if;
end $$;
grant usage on schema atlas to notification_worker;

create table atlas.notification_devices (
  installation text primary key,
  owner_id text not null,
  key_hash text not null,
  token text unique not null, -- AES-256-GCM envelope
  token_hash text unique not null,
  preferences jsonb not null,
  since timestamptz not null default clock_timestamp()
);
create table atlas.notification_challenges (
  installation text primary key,
  owner_id text not null,
  key_hash text not null,
  token_hash text unique not null,
  challenge_hash text not null,
  issued_at timestamptz not null default clock_timestamp()
);
create index notification_challenges_expiry on atlas.notification_challenges (issued_at);
create index notification_challenges_owner on atlas.notification_challenges (owner_id, issued_at);

alter table atlas.notification_devices enable row level security;
alter table atlas.notification_challenges enable row level security;
revoke all on atlas.notification_devices, atlas.notification_challenges from public, anon, authenticated, service_role;
grant select, insert, update, delete on atlas.notification_devices, atlas.notification_challenges to notification_worker;
create policy notification_access on atlas.notification_devices to notification_worker using (true) with check (true);
create policy notification_access on atlas.notification_challenges to notification_worker using (true) with check (true);
commit;
