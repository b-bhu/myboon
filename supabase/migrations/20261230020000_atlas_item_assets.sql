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

-- The one-entity Analyst handoff retains Scout's original signal. Resolve
-- candidates only for that accepted public item, without exposing the signal
-- or giving the worker general registry access.
create function atlas.item_asset_candidates(
  subject uuid, source_item uuid, source_revision bigint, origin text, verified_coins jsonb
) returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare
  report text;
  normalized_report text;
  coin_ids text;
  primary_id uuid;
begin
  if to_regclass('atlas.assets') is null then return null; end if;
  select coalesce(nullif(btrim(sig.text),''),sig.excerpt),
         case when sig.source = 'tokens_xyz' then sig.raw_ids->>'coingecko' end, e.primary_asset_id
    into report,coin_ids,primary_id
    from atlas.item_asset_sources s
    join atlas.signals sig on sig.signal_id = s.signal_id
    join atlas.entities e on e.id = s.entity_id
   where s.entity_id = subject and s.item_id = source_item and s.revision = source_revision and s.signal_id = origin;
  if not found then return '{}'; end if;

  -- Provider IDs take precedence. An unrecognized ID never falls back to
  -- guessing from text. Each input mapping has one verified CoinGecko spot ID.
  if coin_ids is not null then
    return array(
      select distinct a.id
        from unnest(string_to_array(coin_ids,',')) tag
        join atlas.assets a on a.id = (verified_coins->>tag)::uuid
        join atlas.entities bound on bound.primary_asset_id = a.id and bound.status = 'active'
       where a.id is distinct from primary_id and trim(a.name) <> '' and trim(a.symbol) <> ''
         and trim(a.type::text) <> '' and lower(a.type::text) not in ('perp','perpetual','futures')
       order by a.id
    );
  end if;

  -- Only intact, naturally cased proper names shared by the active entity
  -- and its primary asset. Keep multiword names together. Reject wrapper
  -- phrases, tickers, name collisions and other entities' aliases.
  if report ~* '\m(wrapped|bridged|staked|synthetic|tokeni[sz]ed|perpetuals?|perps?|futures?)\M' then
    return '{}';
  end if;
  normalized_report := ' ' || atlas.norm_alias(report) || ' ';
  return array(
    with mentions as (
      -- Require the start of the report or an intact lowercase word before
      -- the name. Never resume inside a prefixed or mixed-case phrase.
      select distinct words[1] as label, ' ' || atlas.norm_alias(words[1]) || ' ' as token
        from regexp_matches(report collate "C",
          '(?:^|(?:^|[[:space:]])[a-z]+[[:space:]]+)["(]?([A-Z][A-Za-z0-9]*(?: [A-Z][A-Za-z0-9]*)*)(?![[:space:]]+[A-Z])(?=$|[[:space:]]|[.,;!?")](?:$|[[:space:]]))',
          'g') words
    )
    select distinct a.id from mentions m
      join atlas.entities bound on bound.name = m.label and bound.status = 'active'
      join atlas.assets a on a.id = bound.primary_asset_id and a.name = m.label
     where a.id is distinct from primary_id and m.label ~ '[a-z]'
       and trim(a.symbol) <> '' and trim(a.type::text) <> ''
       and not exists (select 1 from atlas.assets other where lower(other.symbol) = lower(m.label))
       -- A registered name can include punctuation or lowercase words which
       -- split the expression above. Reject fragments and exact collisions.
       and not exists (
         select 1 from (
           select atlas.norm_alias(name) as label from atlas.assets where id <> a.id
           union all select atlas.norm_alias(name) from atlas.entities where id <> bound.id and status = 'active'
           union all select x.norm_alias from atlas.entity_aliases x join atlas.entities e on e.id = x.entity_id
                       where e.id <> bound.id and e.status = 'active'
           union all select norm_alias from atlas.entity_alias_conflicts where resolved_at is null
         ) other
         where strpos(' ' || other.label || ' ',m.token) > 0
           and strpos(normalized_report,' ' || other.label || ' ') > 0
       )
     order by a.id
  );
end $$;
revoke all on function atlas.item_asset_candidates(uuid,uuid,bigint,text,jsonb)
  from public,anon,authenticated,service_role,atlas_analyst;
grant execute on function atlas.item_asset_candidates(uuid,uuid,bigint,text,jsonb) to entity_worker;

create table atlas.item_asset_runs (
  entity_id uuid not null references atlas.entities(id),
  item_id uuid not null references atlas.entity_items(id),
  revision bigint not null,
  signal_id text not null references atlas.signals(signal_id),
  event_at timestamptz not null,
  first_cutoff timestamptz not null check (isfinite(first_cutoff)),
  recorded_at timestamptz not null,
  policy_version text not null default 'v1' references atlas.item_asset_policy(version),
  status text not null check (status in ('pending','completed','retry')),
  diagnostic text check (diagnostic in ('provider','model','invalid_choice','configuration')),
  check ((status = 'retry') = (diagnostic is not null)),
  primary key (entity_id,item_id,revision)
);

create index item_asset_later_items on atlas.item_asset_runs(entity_id,event_at,item_id) where status = 'completed';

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
create index item_asset_recheck on atlas.item_asset_evidence(expires_at,entity_id);

-- The live registry predates this repository's migration baseline. Isolated
-- Atlas databases without it must still migrate. Do not manufacture a registry.
do $$
begin
  if to_regclass('atlas.assets') is not null then
    alter table atlas.item_asset_evidence add constraint item_asset_registry_fk
      foreign key (asset_id) references atlas.assets(id);
  end if;
end $$;

create table atlas.item_asset_reviews (
  evidence_id uuid not null references atlas.item_asset_evidence(id),
  entity_id uuid not null,
  item_id uuid not null,
  revision bigint not null,
  -- Persist explicit keeps too. A support item can arrive after its contradiction.
  decision text not null check (decision in ('keep','invalidate','retry')),
  reason text check (length(trim(reason)) between 1 and 500),
  check ((decision = 'invalidate') = (reason is not null)),
  effective_at timestamptz not null,
  recorded_at timestamptz not null check (recorded_at >= effective_at),
  foreign key (entity_id,item_id,revision) references atlas.item_asset_runs(entity_id,item_id,revision),
  primary key (evidence_id,item_id,revision)
);

alter table atlas.item_asset_policy enable row level security;
alter table atlas.item_asset_runs enable row level security;
alter table atlas.item_asset_evidence enable row level security;
alter table atlas.item_asset_reviews enable row level security;
revoke all on atlas.item_asset_sources,atlas.item_asset_policy,atlas.item_asset_runs,
  atlas.item_asset_evidence,atlas.item_asset_reviews
  from public,anon,authenticated,service_role,atlas_analyst;
-- public_story_items and its dependencies are security_invoker views. Expose
-- just this queue rather than granting the worker access to their base data.
create function atlas.pending_item_assets(batch_size bigint, requested_at timestamptz, review_only boolean)
returns table(source atlas.item_asset_sources, frozen_at timestamptz, target uuid)
language plpgsql security definer set search_path = '' as $$
declare
  as_of timestamptz := least(statement_timestamp(), requested_at);
begin
  if batch_size is null or batch_size <= 0 or not isfinite(as_of) then return; end if;
  if review_only then
    -- Older support may have appeared after an already processed correction.
    -- Only revisit pairs without a verdict, never the original asset picks.
    return query
      select s,as_of,v.id
        from atlas.item_asset_evidence v
        join atlas.item_asset_sources valid using (entity_id,item_id,revision)
        join atlas.item_asset_runs r on r.entity_id = v.entity_id and r.status = 'completed'
          and r.event_at > v.observed_at and r.item_id <> v.item_id and r.recorded_at <= as_of
        join atlas.item_asset_sources s on s.entity_id = r.entity_id and s.item_id = r.item_id and s.revision = r.revision
        join atlas.entities e on e.id = v.entity_id and e.primary_asset_id is distinct from v.asset_id
        left join atlas.item_asset_reviews x on x.evidence_id = v.id and x.item_id = r.item_id and x.revision = r.revision
       where v.recorded_at <= as_of and v.expires_at > as_of and (x.decision is null or x.decision = 'retry')
         and not exists (
           select 1 from atlas.item_asset_reviews prior
           join atlas.item_asset_sources eligible using (entity_id,item_id,revision)
            where prior.evidence_id = v.id and prior.decision = 'invalidate' and prior.recorded_at <= as_of)
       order by coalesce(x.recorded_at,v.recorded_at),s.occurred_at,s.item_id,v.id limit batch_size;
    return;
  end if;

  -- Reserve the cutoff before provider or model work. A crash, duplicate
  -- delivery or retry cannot select a later snapshot for the same revision.
  return query
    with batch as (
      select s as item from atlas.item_asset_sources s
        left join atlas.item_asset_runs r using (entity_id,item_id,revision)
       where r.status is distinct from 'completed' and s.created_at <= as_of and s.occurred_at <= as_of
       order by coalesce(r.recorded_at,s.created_at),s.item_id limit batch_size
    ), reserved as (
      insert into atlas.item_asset_runs(entity_id,item_id,revision,signal_id,event_at,first_cutoff,recorded_at,status)
        select (item).entity_id,(item).item_id,(item).revision,(item).signal_id,(item).occurred_at,as_of,as_of,'pending'
          from batch
        on conflict (entity_id,item_id,revision) do update set recorded_at = excluded.recorded_at
          where item_asset_runs.status <> 'completed'
        returning entity_id,item_id,revision,first_cutoff
    )
    select b.item,r.first_cutoff,null::uuid from batch b join reserved r
      on r.entity_id = (b.item).entity_id and r.item_id = (b.item).item_id and r.revision = (b.item).revision
    order by (b.item).occurred_at,(b.item).item_id;
end $$;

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
             select 1 from atlas.item_asset_reviews x
             join atlas.item_asset_sources valid using (entity_id,item_id,revision)
              where x.evidence_id = v.id and x.decision = 'invalidate' and x.effective_at <= cutoff and x.recorded_at <= cutoff)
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
          from atlas.item_asset_reviews x
         where x.evidence_id = v.id and x.decision = 'invalidate' and x.effective_at <= cutoff and x.recorded_at <= cutoff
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
  cutoff timestamptz, picks jsonb, reviews jsonb, failure text, review_target uuid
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
  if review_target is null then
    update atlas.item_asset_runs set recorded_at = recorded,status = outcome,diagnostic = failure
     where entity_id = subject and item_id = source_item and revision = source_revision
       and first_cutoff = cutoff and status <> 'completed';
    if not found then return 'skipped'; end if;
    if failure is not null then return outcome; end if;
  else
    if not exists (select 1 from atlas.item_asset_runs where entity_id = subject and item_id = source_item
        and revision = source_revision and status = 'completed') then return 'skipped'; end if;
    picks := '[]';
    if failure is not null then reviews := jsonb_build_array(jsonb_build_object('evidenceId',review_target)); end if;
  end if;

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
  insert into atlas.item_asset_reviews(evidence_id,entity_id,item_id,revision,decision,reason,effective_at,recorded_at)
    select v.id,subject,source_item,source_revision,
           case when failure is not null then 'retry' when x.reason is null then 'keep' else 'invalidate' end,
           x.reason,src.occurred_at,recorded
      from jsonb_to_recordset(reviews) x("evidenceId" uuid,reason text)
      join atlas.item_asset_evidence v on v.id = x."evidenceId"
      join atlas.item_asset_sources valid using (entity_id,item_id,revision)
     where v.entity_id = subject and v.item_id <> source_item and v.asset_id is distinct from expected_primary
       and (review_target is null or v.id = review_target)
       and v.recorded_at <= cutoff and v.observed_at < src.occurred_at and cutoff < v.expires_at
    on conflict (evidence_id,item_id,revision) do update
      set decision = excluded.decision,reason = excluded.reason,recorded_at = excluded.recorded_at
      where item_asset_reviews.decision = 'retry';
  if review_target is not null and not found then return 'skipped'; end if;
  return outcome;
end $$;

revoke all on function atlas.pending_item_assets(bigint,timestamptz,boolean),atlas.item_asset_context(uuid,timestamptz,uuid[]),
  atlas.item_asset_history(uuid,uuid,timestamptz),atlas.record_item_assets(uuid,uuid,bigint,uuid,timestamptz,jsonb,jsonb,text,uuid)
  from public,anon,authenticated,service_role,atlas_analyst;
grant execute on function atlas.pending_item_assets(bigint,timestamptz,boolean),atlas.item_asset_context(uuid,timestamptz,uuid[]),
  atlas.item_asset_history(uuid,uuid,timestamptz),atlas.record_item_assets(uuid,uuid,bigint,uuid,timestamptz,jsonb,jsonb,text,uuid) to entity_worker;
commit;
