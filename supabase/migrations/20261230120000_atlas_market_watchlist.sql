-- #1711. Restricted policy receipts. Eligibility never writes the editorial queue.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create table atlas.market_watch_events (
  id text primary key,
  observation_id text not null,
  version bigint not null check (version>0),
  previous_id text references atlas.market_watch_events(id),
  eligible boolean not null,
  receipt jsonb not null check (jsonb_typeof(receipt)='object'
    and receipt->>'id'=id and receipt->>'observationId'=observation_id
    and (receipt->>'evidenceVersion')::bigint=version and (receipt->>'eligible')::boolean=eligible),
  recorded_at timestamptz not null default clock_timestamp(),
  check (not eligible or (receipt->>'kind'='decision' and receipt->>'decision'='publish'))
);
create unique index market_watch_publish_once on atlas.market_watch_events(observation_id) where eligible;
create index market_watch_evidence on atlas.market_watch_events(observation_id,version);

-- The first assessment, entity and expiry are immutable. A watch can have at
-- most one outstanding trigger and one leased assessment in any queue cycle.
create table atlas.market_watches (
  observation_id text primary key,
  entity_id uuid,
  investigation_id text not null unique,
  first_cutoff_ms bigint not null,
  expires_ms bigint not null check (expires_ms=first_cutoff_ms+86400000),
  version bigint not null check (version>0),
  decision_id text not null references atlas.market_watch_events(id),
  disposition text not null check (disposition in ('publish','monitor','dismiss')),
  due_ms bigint,
  last_hour_ms bigint not null,
  trigger_ms bigint,
  trigger_close_ms bigint,
  lease uuid,
  lease_hour_ms bigint,
  lease_until_ms bigint,
  check ((disposition='monitor')=(due_ms is not null)),
  check (due_ms<=expires_ms and trigger_ms<expires_ms and lease_until_ms<=expires_ms),
  check ((trigger_ms is null)=(trigger_close_ms is null)),
  check ((lease is null)=(lease_hour_ms is null) and (lease is null)=(lease_until_ms is null))
);
create index market_watch_due on atlas.market_watches(due_ms) where due_ms is not null;
create index market_watch_signals on atlas.market_watches(trigger_ms) where trigger_ms is not null;

alter table atlas.market_watch_events enable row level security;
alter table atlas.market_watches enable row level security;
revoke all on atlas.market_watch_events,atlas.market_watches from public,anon,authenticated,
  service_role,atlas_analyst,analyst_worker,entity_worker,market_analyst_worker;
grant select,insert on atlas.market_watch_events,atlas.market_watches to market_analyst_worker;
grant update(version,decision_id,disposition,due_ms,last_hour_ms,trigger_ms,trigger_close_ms,
  lease,lease_hour_ms,lease_until_ms) on atlas.market_watches to market_analyst_worker;
create policy watch_state_worker on atlas.market_watches to market_analyst_worker using(true) with check(true);
create policy watch_receipts_worker on atlas.market_watch_events to market_analyst_worker using(true) with check(true);
commit;
