-- #1712. Only Entity Manager can attach evidence or create a story. Market
-- Analyst can submit a frozen #1711 decision once, never upgrade shadow work.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Rollback retains these relations and their immutable history. Restoring
-- worker access must neither replace the tables nor replay old handoffs.
create table if not exists atlas.market_handoffs (
  handoff_key text primary key,
  receipt_id text not null unique references atlas.market_watch_events(id),
  original_key text not null,
  mode text not null check(mode in ('shadow','live')),
  payload jsonb not null check(jsonb_typeof(payload)='object' and payload->>'kind'='market'
    and payload->>'key'=handoff_key and payload->>'receiptId'=receipt_id),
  outcome text check(outcome in ('story','attached','corrected','review','park')),
  item_id uuid references atlas.entity_items(id),
  reason text,
  created_at timestamptz not null default clock_timestamp(),
  check(item_id is null or (mode='live' and outcome in ('story','attached','corrected')))
);

-- Each source is claimed once per entity. A chain of overlapping windows
-- keeps each interval, so a later extension can match any part of the chain.
create table if not exists atlas.item_event_claims (
  item_id uuid not null references atlas.entity_items(id),
  entity_id uuid not null references atlas.entities(id),
  signal_id text references atlas.signals(signal_id),
  handoff_key text,
  event jsonb not null check(jsonb_typeof(event)='object'),
  story_revision bigint not null check(story_revision>0),
  is_origin boolean not null,
  correction boolean not null default false,
  check((signal_id is null)<>(handoff_key is null)),
  unique(entity_id,signal_id), unique(handoff_key)
);
create unique index if not exists item_event_origin on atlas.item_event_claims(item_id) where is_origin;
create index if not exists item_event_history on atlas.item_event_claims(entity_id,item_id);

-- Only this narrow, attributed projection reaches the Editor. No Analyst
-- prompts, profile text, credentials, context or provider response bodies.
create table if not exists atlas.market_item_evidence (
  handoff_key text primary key,
  item_id uuid not null references atlas.entity_items(id),
  entity_id uuid not null references atlas.entities(id),
  is_origin boolean not null,
  correction boolean not null default false,
  story_revision bigint not null check(story_revision>0),
  source_id text not null unique,
  provider text not null, reference text not null,
  observed_ms bigint not null, published_ms bigint not null, available_ms bigint not null,
  measurement jsonb not null check(jsonb_typeof(measurement)='object'),
  check(observed_ms<=published_ms and published_ms<=available_ms)
);
create unique index if not exists market_origin on atlas.market_item_evidence(item_id) where is_origin;
create index if not exists market_evidence_item on atlas.market_item_evidence(item_id,story_revision);

alter table atlas.market_handoffs enable row level security;
alter table atlas.item_event_claims enable row level security;
alter table atlas.market_item_evidence enable row level security;
revoke all on atlas.market_handoffs,atlas.item_event_claims,atlas.market_item_evidence
  from public,anon,authenticated,service_role,analyst_worker,market_analyst_worker,entity_worker,latest_update_worker;
grant select(handoff_key,mode),insert(handoff_key,receipt_id,original_key,mode,payload)
  on atlas.market_handoffs to market_analyst_worker;
grant select,update(outcome,reason,item_id) on atlas.market_handoffs to entity_worker;
grant select,insert on atlas.item_event_claims to entity_worker;
grant insert on atlas.market_item_evidence to entity_worker;
drop policy if exists submitted on atlas.market_handoffs;
create policy submitted on atlas.market_handoffs for select to market_analyst_worker using(true);
drop policy if exists em_handoff_read on atlas.market_handoffs;
create policy em_handoff_read on atlas.market_handoffs for select to entity_worker using(true);
drop policy if exists em_handoff_once on atlas.market_handoffs;
create policy em_handoff_once on atlas.market_handoffs for update to entity_worker
  using(outcome is null) with check(outcome is not null);
drop policy if exists em_event_claim on atlas.item_event_claims;
create policy em_event_claim on atlas.item_event_claims to entity_worker using(true) with check(true);
drop policy if exists em_evidence on atlas.market_item_evidence;
create policy em_evidence on atlas.market_item_evidence for insert to entity_worker with check(true);

-- No user-supplied observation, instrument or value can replace the one
-- that was actually admitted. Historical work remains shadow-only.
drop policy if exists qualified on atlas.market_handoffs;
create policy qualified on atlas.market_handoffs for insert to market_analyst_worker with check(exists(
  select 1 from atlas.market_watch_events e
  join atlas.market_investigations r using(observation_id,version)
  join atlas.market_watch_events first on first.observation_id=e.observation_id and first.eligible
  where e.id=receipt_id and e.receipt->>'kind'='decision' and e.receipt->>'decision'='publish'
    and (e.eligible or (e.version>first.version and e.receipt->>'reason'='evidence_appended'))
    and e.receipt->>'policy'=payload->>'policy' and r.report->>'kind'='entity'
    and e.observation_id=payload->>'observationId' and r.report->>'entityId'=payload->>'entityId'
    and r.report->>'investigationId'=payload->>'investigationId' and e.version=(payload->>'evidenceVersion')::bigint
    and handoff_key='market:'||(r.report->>'investigationId')||':'||e.version
    and original_key='market:'||(r.report->>'investigationId')||':'||first.version
    and r.cutoff_ms=(payload->>'cutoff')::bigint
    and (r.report#>'{instrument,target,instrument}')-'kind'-'schedule'=payload->'instrument'
    and r.report#>'{window,references}'=payload#>'{origin,references}'
    and r.report#>>'{window,id}'=payload->>'windowId'
    and r.report#>'{window,start}'=payload->'start' and r.report#>'{window,close}'=payload->'close'
    and r.report#>'{window,retrievedAt}'=payload->'availableAt'
    and r.report#>'{observation,changePct}'=payload->'changePct'
    and r.report#>'{observation,direction}'=payload->'direction'
    and not exists (
      select 1 from jsonb_array_elements_text(payload->'evidenceIds') ids(id)
      where not exists(select 1 from jsonb_array_elements(r.report->'facts') fact
        where fact->>'status'='supported' and fact->'evidenceIds' ? ids.id
          and (fact->>'availableAt')::bigint<=r.cutoff_ms and (fact->>'publishedAt')::bigint<=r.cutoff_ms
          and (fact->>'observedAt')::bigint<=r.cutoff_ms and jsonb_array_length(fact->'references')>0)
    )
    and (mode='shadow' or not exists(select 1 from atlas.market_investigations h
      where h.observation_id=e.observation_id and h.version<=e.version and h.historical))
));

-- Resolve only the immutable handoff subject. Registry installation is
-- optional in existing workspaces. Never infer an entity from a symbol.
create or replace function atlas.market_handoff_identity(p_key text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  claim jsonb;
  ids uuid[];
begin
  select payload into claim from atlas.market_handoffs where handoff_key=p_key;
  if claim is null or to_regclass('atlas.assets') is null or
     not exists (select 1 from pg_attribute where attrelid='atlas.entities'::regclass
       and attname='primary_asset_id' and not attisdropped) then return null; end if;
  select array_agg(e.id) into ids from atlas.entities e join atlas.assets a on a.id=e.primary_asset_id
    where e.status='active' and a.id=(claim#>>'{instrument,assetId}')::uuid;
  if cardinality(ids)=1 and ids[1]::text=claim->>'entityId' then return ids[1]; end if;
  return null;
end $$;

-- A correction requires an attributed claim against the current visible
-- revision. Updating the text fires invalidate_story_review. Restore only
-- the explicit EM verdict for this correction. Never move time or origin.
create or replace function atlas.correct_market_story(p_item uuid,p_source text,p_title text,p_summary text,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v bigint;
begin
  -- Evidence can be corrected even if the headline stays unchanged. The
  -- review trigger also sets old+1 for a text edit, never a second bump.
  update atlas.entity_items i set title=p_title,summary=p_summary,story_revision=i.story_revision+1
    where i.id=p_item
      and exists(select 1 from atlas.public_story_items p where p.id=i.id)
      and exists(select 1 from atlas.item_event_claims c where c.item_id=i.id and c.entity_id=i.main_entity_id
        and c.correction and c.story_revision=i.story_revision+1 and coalesce(c.signal_id,c.handoff_key)=p_source
        and (exists(select 1 from atlas.market_handoffs h where h.handoff_key=c.handoff_key and h.mode='live'
          and h.outcome is null and h.payload->>'entityId'=i.main_entity_id::text)
          or exists(select 1 from atlas.decisions d where d.signal_id=c.signal_id and d.em_status='claimed'
            and d.em_claim_expires_at>=now() and d.handoff#>>'{entity,slug}'=(select e.slug from atlas.entities e where e.id=i.main_entity_id)
            and d.handoff#>>'{signal,raw_ids,corrects}' in
              (select prior.signal_id from atlas.item_event_claims prior where prior.item_id=i.id and not prior.correction))))
    returning i.story_revision into strict v;
  update atlas.entity_items set story_automated=true,story_reviewed_at=clock_timestamp(),story_reason=p_reason
    where id=p_item and story_revision=v;
end $$;
revoke all on function atlas.market_handoff_identity(text),atlas.correct_market_story(uuid,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function atlas.market_handoff_identity(text),atlas.correct_market_story(uuid,text,text,text,text)
  to entity_worker;
grant select(story_revision) on atlas.entity_items to entity_worker;

-- V4's signal-based Editor cannot attribute a market-only item.
drop policy if exists market_live_items on atlas.entity_items;
create policy market_live_items on atlas.entity_items as restrictive for select to latest_update_worker
  using(signal_id is not null or item_key not like 'market:%');
commit;
