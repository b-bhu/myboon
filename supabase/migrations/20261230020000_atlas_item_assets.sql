-- squawk-ignore-file require-concurrent-index-creation
-- Indexes are confined to the new empty evidence tables.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Start at installation. No trigger on the claim path, no scanning old stories into
-- V5. apply() creates item + origin + em_finish in the same transaction (now()).
create table atlas.item_asset_policy (
  version text primary key check (version = 'v1'),
  enabled_at timestamptz not null default now()
);
insert into atlas.item_asset_policy(version) values ('v1');

create view atlas.item_asset_sources with (security_barrier = true) as
select i.main_entity_id as entity_id, i.id as item_id, i.story_revision as revision,
       i.signal_id, original.occurred_at, i.created_at, i.title, i.summary, e.name, e.type
  from atlas.public_story_items p
  join atlas.entity_items i on i.id = p.id
  join atlas.entities e on e.id = i.main_entity_id
  join atlas.item_signals s on s.item_id = i.id and s.signal_id = i.signal_id and s.role = 'origin'
  -- Analyst serializes dates at millisecond precision. Check against the
  -- original timestamp and retain its precision. Never use the publication
  -- fallback (signal.created_at) as evidence of an unknown event time.
  join atlas.signals original on original.signal_id = s.signal_id and original.occurred_at <= now()
    and i.occurred_at in (original.occurred_at,date_trunc('milliseconds',original.occurred_at))
  join atlas.item_asset_policy policy on i.created_at >= policy.enabled_at
 where not i.story_legacy and i.item_key = i.signal_id || ':' || e.slug
   and exists (select 1 from atlas.decisions d
                where d.signal_id = i.signal_id and d.em_status = 'story'
                  and d.em_done_at = i.created_at and d.handoff #>> '{entity,slug}' = e.slug);

create table atlas.item_asset_runs (
  entity_id uuid not null references atlas.entities(id),
  item_id uuid not null references atlas.entity_items(id),
  revision bigint not null,
  signal_id text not null references atlas.signals(signal_id),
  event_at timestamptz not null,
  recorded_at timestamptz not null,
  policy_version text not null default 'v1' references atlas.item_asset_policy(version),
  status text not null check (status in ('completed','retry')),
  diagnostic text check (diagnostic in ('provider','model','invalid_choice','storage')),
  check ((status = 'retry') = (diagnostic is not null)),
  primary key (entity_id,item_id,revision)
);

create table atlas.item_asset_evidence (
  id uuid primary key default atlas.uuidv7(),
  entity_id uuid not null,
  item_id uuid not null,
  revision bigint not null,
  asset_id uuid not null,
  category text not null check (category in ('reaction','technical','commercial')),
  reason text not null check (length(trim(reason)) between 1 and 500),
  market_reference text check (length(trim(market_reference)) between 1 and 512),
  observed_at timestamptz not null check (isfinite(observed_at)),
  expires_at timestamptz not null,
  recorded_at timestamptz not null check (recorded_at >= observed_at and recorded_at < expires_at),
  policy_version text not null default 'v1' references atlas.item_asset_policy(version),
  check ((category = 'reaction') = (market_reference is not null)),
  foreign key (entity_id,item_id,revision) references atlas.item_asset_runs(entity_id,item_id,revision),
  unique (entity_id,item_id,revision,asset_id,category)
);
create index item_asset_active on atlas.item_asset_evidence(entity_id,expires_at);

-- The live registry predates this repository's migration baseline. Isolated
-- Atlas databases without it must still migrate. Do not manufacture a registry.
do $$
begin
  if to_regclass('atlas.assets') is not null then
    alter table atlas.item_asset_evidence add constraint item_asset_registry_fk
      foreign key (asset_id) references atlas.assets(id);
  end if;
end $$;

create table atlas.item_asset_invalidations (
  evidence_id uuid not null references atlas.item_asset_evidence(id),
  entity_id uuid not null,
  item_id uuid not null,
  revision bigint not null,
  reason text not null check (length(trim(reason)) between 1 and 500),
  effective_at timestamptz not null,
  recorded_at timestamptz not null check (recorded_at >= effective_at),
  foreign key (entity_id,item_id,revision) references atlas.item_asset_runs(entity_id,item_id,revision),
  primary key (evidence_id,item_id,revision)
);

alter table atlas.item_asset_policy enable row level security;
alter table atlas.item_asset_runs enable row level security;
alter table atlas.item_asset_evidence enable row level security;
alter table atlas.item_asset_invalidations enable row level security;
revoke all on atlas.item_asset_sources,atlas.item_asset_policy,atlas.item_asset_runs,
  atlas.item_asset_evidence,atlas.item_asset_invalidations
  from public,anon,authenticated,service_role,atlas_analyst;
-- public_story_items and its dependencies are security_invoker views. Expose
-- just this queue rather than granting the worker access to their base data.
create function atlas.pending_item_assets(batch_size bigint)
returns setof atlas.item_asset_sources language sql stable security definer set search_path = '' as $$
  select s.* from atlas.item_asset_sources s
    left join atlas.item_asset_runs r using (entity_id,item_id,revision)
   where r.status is distinct from 'completed'
   order by coalesce(r.recorded_at,s.created_at),s.item_id limit batch_size
$$;

-- Give the worker only explicitly requested identities and public, unexpired
-- evidence. Order here at Postgres precision before projecting distinct assets.
create function atlas.item_asset_context(subject uuid, cutoff timestamptz, candidates uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
begin
  if cutoff is null or not isfinite(cutoff) then raise exception 'Invalid cutoff'; end if;
  return (
    select jsonb_build_object(
      'primaryAssetId',e.primary_asset_id,
      'candidates',coalesce((
        select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'type',a.type,'symbol',a.symbol) order by a.id)
          from atlas.assets a
         where a.id = any(candidates) and a.id is distinct from e.primary_asset_id
           and trim(a.name) <> '' and trim(a.type::text) <> '' and trim(a.symbol) <> ''
      ),'[]'::jsonb),
      'active',coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id',v.id,'assetId',v.asset_id,'category',v.category,'reason',v.reason,
                 'itemId',v.item_id,'revision',v.revision::text,'observedAt',v.observed_at,
                 'expiresAt',v.expires_at,'marketReference',v.market_reference)
                 order by v.observed_at desc,(v.category = 'reaction') desc,v.asset_id,v.item_id,v.category)
          from atlas.item_asset_evidence v
          join atlas.item_asset_sources s using (entity_id,item_id,revision)
          join atlas.assets a on a.id = v.asset_id
         where v.entity_id = subject and v.asset_id is distinct from e.primary_asset_id
           and v.observed_at <= cutoff and v.recorded_at <= cutoff and cutoff < v.expires_at
           and not exists (
             select 1 from atlas.item_asset_invalidations x
             join atlas.item_asset_sources valid using (entity_id,item_id,revision)
              where x.evidence_id = v.id and x.effective_at <= cutoff and x.recorded_at <= cutoff)
      ),'[]'::jsonb)
    ) from atlas.entities e where e.id = subject and e.status = 'active'
  );
end $$;

-- Authorized audit of the originally attributed item, including evidence later
-- withdrawn or rotated away. Never use this read to populate public display.
create function atlas.item_asset_history(subject uuid, source_item uuid, cutoff timestamptz)
returns jsonb language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'entityId',v.entity_id,'itemId',v.item_id,'signalId',r.signal_id,'revision',v.revision::text,
      'eventAt',r.event_at,'assetId',v.asset_id,'category',v.category,'reason',v.reason,
      'marketReference',v.market_reference,'observedAt',v.observed_at,'expiresAt',v.expires_at,
      'recordedAt',v.recorded_at,'policyVersion',v.policy_version,'id',v.id,
      'invalidations',coalesce((
        select jsonb_agg(jsonb_build_object(
          'itemId',x.item_id,'revision',x.revision::text,'effectiveAt',x.effective_at,
          'recordedAt',x.recorded_at,'reason',x.reason) order by x.recorded_at,x.item_id)
          from atlas.item_asset_invalidations x
         where x.evidence_id = v.id and x.effective_at <= cutoff and x.recorded_at <= cutoff
      ),'[]'::jsonb)
    ) order by v.revision,v.asset_id,v.category),'[]'::jsonb)
    from atlas.item_asset_evidence v join atlas.item_asset_runs r using (entity_id,item_id,revision)
   where v.entity_id = subject and v.item_id = source_item and isfinite(cutoff)
     and v.observed_at <= cutoff and v.recorded_at <= cutoff
$$;

-- A single short write after Jev. Serialize deliveries of this revision, then
-- check publication, ownership, original signal and primary again under lock.
create function atlas.record_item_assets(
  subject uuid, source_item uuid, source_revision bigint, expected_primary uuid,
  cutoff timestamptz, picks jsonb, contradictions jsonb, failure text
) returns text language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  src atlas.item_asset_sources%rowtype;
  recorded timestamptz;
  outcome text := case when failure is null then 'completed' else 'retry' end;
begin
  perform 1 from atlas.entity_items i join atlas.entities e on e.id = i.main_entity_id
    where i.id = source_item and e.id = subject and i.story_revision = source_revision
      and e.primary_asset_id is not distinct from expected_primary
    for update of i for share of e;
  if not found then return 'skipped'; end if;
  select * into src from atlas.item_asset_sources
   where entity_id = subject and item_id = source_item and revision = source_revision;
  if not found or cutoff is null or not isfinite(cutoff) or src.occurred_at > cutoff
    or src.created_at > cutoff then return 'skipped'; end if;

  recorded := clock_timestamp();
  insert into atlas.item_asset_runs(entity_id,item_id,revision,signal_id,event_at,recorded_at,status,diagnostic)
    values(subject,source_item,source_revision,src.signal_id,src.occurred_at,recorded,outcome,failure)
    on conflict (entity_id,item_id,revision) do update
       set recorded_at = excluded.recorded_at,status = excluded.status,diagnostic = excluded.diagnostic
     where item_asset_runs.status = 'retry';
  if not found then return 'skipped'; end if;
  if failure is not null then return outcome; end if;

  -- Derive time for direct links from the locked source. No response or retry
  -- can set the TTL. Use elapsed UTC hours even across daylight-saving changes.
  with validated as (
    select p.*,case when p.category = 'reaction' then p."observedAt" else src.occurred_at end as observed,
           case p.category when 'reaction' then interval '48 hours'
                           when 'technical' then interval '72 hours'
                           when 'commercial' then interval '168 hours' end as ttl
      from jsonb_to_recordset(picks) p("assetId" uuid,category text,reason text,"observedAt" timestamptz,"marketReference" text)
      join atlas.assets a on a.id = p."assetId"
     where p."assetId" is distinct from expected_primary
  )
  insert into atlas.item_asset_evidence(
    entity_id,item_id,revision,asset_id,category,reason,market_reference,observed_at,expires_at,recorded_at)
    select subject,source_item,source_revision,"assetId",category,reason,"marketReference",observed,observed+ttl,recorded
      from validated where observed <= least(cutoff,recorded) and observed+ttl > greatest(cutoff,recorded)
        and (category <> 'reaction' or observed > src.occurred_at);

  -- One contradiction names one supporting row. A newer independent source
  -- for the same instrument cannot be invalidated by this decision.
  insert into atlas.item_asset_invalidations(evidence_id,entity_id,item_id,revision,reason,effective_at,recorded_at)
    select v.id,subject,source_item,source_revision,x.reason,src.occurred_at,recorded
      from jsonb_to_recordset(contradictions) x("evidenceId" uuid,reason text)
      join atlas.item_asset_evidence v on v.id = x."evidenceId"
      join atlas.item_asset_sources valid using (entity_id,item_id,revision)
     where v.entity_id = subject and v.item_id <> source_item and v.asset_id is distinct from expected_primary
       and v.recorded_at <= cutoff and v.observed_at < src.occurred_at and cutoff < v.expires_at;
  return outcome;
end $$;

revoke all on function atlas.pending_item_assets(bigint),atlas.item_asset_context(uuid,timestamptz,uuid[]),
  atlas.item_asset_history(uuid,uuid,timestamptz),atlas.record_item_assets(uuid,uuid,bigint,uuid,timestamptz,jsonb,jsonb,text)
  from public,anon,authenticated,service_role,atlas_analyst;
grant execute on function atlas.pending_item_assets(bigint),atlas.item_asset_context(uuid,timestamptz,uuid[]),
  atlas.item_asset_history(uuid,uuid,timestamptz),atlas.record_item_assets(uuid,uuid,bigint,uuid,timestamptz,jsonb,jsonb,text) to entity_worker;
commit;
