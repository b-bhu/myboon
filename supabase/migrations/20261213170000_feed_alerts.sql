begin;
set local lock_timeout = '3s';
create schema if not exists feed_private;
revoke all on schema feed_private from public, anon, authenticated;
grant usage on schema feed_private to service_role;
create table feed_private.installations (
  installation text primary key,
  owner_digest bytea not null,
  encrypted_token bytea not null,
  token_digest bytea not null unique,
  entities text[] not null default '{}',
  activity boolean not null default false,
  registered_at timestamptz not null default now(),
  check (cardinality(entities) <= 100)
);
create table feed_private.delivery_claims (
  installation text references feed_private.installations on delete cascade,
  public_event_id text not null,
  claimed_at timestamptz not null default now(),
  primary key (installation, public_event_id)
);
alter table feed_private.installations enable row level security;
alter table feed_private.delivery_claims enable row level security;
revoke all on feed_private.installations, feed_private.delivery_claims from public, anon, authenticated;
grant select, insert, update, delete on feed_private.installations, feed_private.delivery_claims to service_role;
commit;
