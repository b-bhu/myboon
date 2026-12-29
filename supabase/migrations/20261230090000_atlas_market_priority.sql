begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Reservations are independent from raw model traces. The first admission
-- freezes the capacity and the candidate set, including any due watches.
create table atlas.market_priority_cycles (
  hour_ms bigint primary key check (hour_ms>0 and hour_ms%3600000=0),
  capacity bigint not null check (capacity between 0 and 5),
  version text not null,
  candidates jsonb not null check (jsonb_typeof(candidates)='array')
);
create table atlas.market_priority_votes (
  hour_ms bigint not null references atlas.market_priority_cycles(hour_ms),
  candidate_key text not null,
  attempt bigint not null check (attempt in (1,2)),
  model text not null,
  started_at bigint not null,
  trace jsonb,
  primary key(hour_ms,candidate_key,attempt)
);
create table atlas.market_priority_outcomes (
  hour_ms bigint not null references atlas.market_priority_cycles(hour_ms),
  candidate_key text not null,
  outcome text not null check(outcome in ('investigate','monitor','suppress')),
  reason text not null,
  score double precision check(score between 0 and 1),
  slot bigint,
  check ((outcome='investigate') = (slot is not null)),
  check (slot between 1 and 5),
  unique(hour_ms,slot),
  primary key(hour_ms,candidate_key)
);

revoke all on atlas.market_priority_cycles, atlas.market_priority_votes,
  atlas.market_priority_outcomes from public, anon, authenticated, service_role;
grant select,insert on atlas.market_priority_cycles, atlas.market_priority_votes,
  atlas.market_priority_outcomes to market_analyst_worker;
grant update(trace) on atlas.market_priority_votes to market_analyst_worker;

do $$ declare t text;
begin
  foreach t in array array['market_priority_cycles','market_priority_votes','market_priority_outcomes'] loop
    execute format('alter table atlas.%I enable row level security', t);
    execute format('create policy market_priority_worker on atlas.%I to market_analyst_worker using (true) with check (true)', t);
  end loop;
end $$;
commit;
