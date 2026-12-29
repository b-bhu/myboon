begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- A separate, non-login role. No Scout/Analyst queue or publication grants.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='market_analyst_worker') then
    create role market_analyst_worker nologin;
  end if;
end $$;
grant usage on schema atlas to market_analyst_worker;

create table atlas.market_checkpoints (
  instrument text primary key,
  observed_through bigint,
  bootstrap_from bigint,
  attempted_at bigint,
  starvation bigint not null default 0,
  deferred_at bigint,
  reason text,
  lease uuid,
  lease_until bigint
);
create table atlas.market_observations (
  instrument text not null,
  duration bigint not null check (duration in (1,4)),
  close_ms bigint not null,
  observation_id text not null unique,
  identity jsonb not null,
  evidence jsonb not null,
  primary key (instrument,duration,close_ms)
);
create index market_observations_age on atlas.market_observations(close_ms);
-- Durable attempt receipts enforce an hourly budget even on crash or overlap.
create table atlas.market_attempts (
  lease uuid primary key,
  instrument text not null,
  provider text not null,
  hour_ms bigint not null,
  attempted_at bigint not null,
  reason text not null default 'started',
  retry_after bigint,
  through_ms bigint
);
create index market_attempt_hour on atlas.market_attempts(hour_ms,provider);
-- Freeze the complete evidence independently before a downstream citation.
create table atlas.market_citations (
  observation_id text primary key,
  identity jsonb not null,
  evidence jsonb not null,
  recorded_at timestamptz not null default clock_timestamp()
);

revoke all on atlas.market_checkpoints, atlas.market_observations, atlas.market_attempts,
  atlas.market_citations from public, anon, authenticated, service_role;
grant select, insert, update on atlas.market_checkpoints, atlas.market_attempts to market_analyst_worker;
grant select, insert, delete on atlas.market_observations to market_analyst_worker;
grant select, insert on atlas.market_citations to market_analyst_worker;

do $$ declare t text;
begin
  foreach t in array array['market_checkpoints','market_observations','market_attempts','market_citations'] loop
    execute format('alter table atlas.%I enable row level security', t);
    execute format('create policy market_worker on atlas.%I to market_analyst_worker using (true) with check (true)',t);
  end loop;
end $$;
commit;
