-- #1690. Historical imports share timeline visibility and never become live inputs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table atlas.history_replay_batches (
  id uuid primary key default atlas.uuidv7(),
  sequence_no bigint generated always as identity unique,
  digest text not null unique, manifest jsonb not null,
  reviewer text not null, login text not null default session_user, approved_at timestamptz not null default clock_timestamp()
);
create table atlas.history_replay_units (
  batch_id uuid not null references atlas.history_replay_batches(id), ordinal bigint not null,
  decision_id uuid not null, signal_id text not null, entity_id uuid not null,
  primary key(batch_id, ordinal), unique(batch_id,decision_id), unique(batch_id,signal_id)
);
create index replay_by_decision on atlas.history_replay_units(decision_id);
create table atlas.history_replay_events (
  event_no bigint generated always as identity primary key, at timestamptz not null default clock_timestamp(),
  batch_id uuid not null, ordinal bigint not null,
  operator text not null, login text not null default session_user,
  outcome text not null check (outcome in ('applied','failed','blocked','rolled_back','rollback_conflict')),
  reason text not null, item_id uuid, mutation_id uuid, before_revision text, after_revision text,
  foreign key(batch_id,ordinal) references atlas.history_replay_units(batch_id,ordinal)
);
create unique index replay_once on atlas.history_replay_events(batch_id,ordinal,outcome)
  where outcome in ('applied','rolled_back');
create index replay_event_order on atlas.history_replay_events(batch_id,ordinal,event_no);
-- Mutable ownership ledger. The immutable manifest + events survive a reversal.
create table atlas.history_replay_sources (
  signal_id text primary key, decision_id uuid not null unique, mutation_id uuid not null unique,
  batch_id uuid not null, ordinal bigint not null, item_id uuid not null references atlas.entity_items(id),
  source text not null, source_id text not null, occurred_at timestamptz not null,
  ingested_at timestamptz not null, imported_at timestamptz not null,
  owns_origin boolean not null, primary_item boolean not null,
  foreign key(batch_id,ordinal) references atlas.history_replay_units(batch_id,ordinal)
);
create index replay_source_items on atlas.history_replay_sources(item_id);

alter table atlas.history_replay_batches enable row level security;
alter table atlas.history_replay_units enable row level security;
alter table atlas.history_replay_events enable row level security;
alter table atlas.history_replay_sources enable row level security;
revoke all on atlas.history_replay_batches, atlas.history_replay_units, atlas.history_replay_events, atlas.history_replay_sources
  from public,anon,authenticated,atlas_analyst,analyst_worker,entity_worker,latest_update_worker,service_role;
create function atlas.replay_audit_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  raise exception 'history replay audit is append-only (% blocked)', tg_op using errcode='42501';
end $$;
create trigger replay_batches_immutable before update or delete or truncate on atlas.history_replay_batches
  for each statement execute function atlas.replay_audit_guard();
create trigger replay_units_immutable before update or delete or truncate on atlas.history_replay_units
  for each statement execute function atlas.replay_audit_guard();
create trigger replay_events_immutable before update or delete or truncate on atlas.history_replay_events
  for each statement execute function atlas.replay_audit_guard();

create view atlas.history_replay_audit as
  select b.id as batch_id,b.manifest->>'version' as version,b.digest,b.reviewer,b.approved_at,b.login as approval_login,
    u.ordinal,u.decision_id,u.signal_id,u.entity_id,b.manifest->'units'->(u.ordinal::int)->>'action' as disposition,
    b.manifest->'units'->(u.ordinal::int)->>'reason' as planned_reason,
    b.manifest->'units'->(u.ordinal::int)->'links' as existing_links,
    b.manifest->'units'->(u.ordinal::int)->'approval' as association,
    e.event_no,e.at,e.operator,e.login,e.outcome,e.reason,e.item_id,e.mutation_id,e.before_revision,e.after_revision
  from atlas.history_replay_batches b join atlas.history_replay_units u on u.batch_id=b.id
  left join atlas.history_replay_events e on e.batch_id=u.batch_id and e.ordinal=u.ordinal;
revoke all on atlas.history_replay_audit from public,anon,authenticated,atlas_analyst,analyst_worker,entity_worker;
grant select on atlas.history_replay_audit to service_role;

alter table atlas.entity_items add column replay_batch_id uuid;
-- The legacy REST list already reads this singleton. The marker first appears
-- atomically with the new public view column, without a supervisor flag.
alter table atlas.story_switch add column replay_isolated boolean not null default true;
-- Only the importer can assign provenance. A later edit must never turn a
-- historical item into fresh input by dropping the marker.
create function atlas.keep_replay_origin() returns trigger language plpgsql set search_path='' as $$
begin
  if old.replay_batch_id is distinct from new.replay_batch_id then raise exception 'immutable replay origin'; end if;
  return new;
end $$;
create trigger keep_replay_origin before update on atlas.entity_items
  for each row execute function atlas.keep_replay_origin();

-- Latest publishes notifications from the worker's item read. Keep historical
-- rows outside that read, EM context, asset checks and Analyst counts.
create policy replay_live_items on atlas.entity_items as restrictive for select
  to latest_update_worker, entity_worker, analyst_worker using (replay_batch_id is null);
create policy replay_live_links on atlas.item_signals as restrictive for select
  to latest_update_worker, entity_worker using (exists (select 1 from atlas.entity_items i where i.id=item_id));

create or replace view atlas.public_story_items with (security_invoker=true) as
select c.id,c.title,c.summary,c.occurred_at,c.main_entity_id,c.status,c.merged_into_id,c.image_url,c.signal_id,
       i.replay_batch_id is not null as is_replay
from atlas.story_candidates c join atlas.entity_items i on i.id=c.id cross join atlas.story_switch s
where c.occurred_at <= now() and coalesce(c.story_override,
  case when c.story_legacy and not s.reviewed then true else c.story_automated end,false);
create view atlas.live_story_items with (security_invoker=true) as
  select * from atlas.public_story_items where not is_replay;
revoke all on atlas.live_story_items from public,anon,authenticated,atlas_analyst,entity_worker,analyst_worker;
grant select on atlas.live_story_items to service_role;

-- Same thresholds, overrides and page ordering as the existing selectors.
create or replace view atlas.story_discovery with (security_invoker=true) as
with ranked as (
  select main_entity_id, count(*) as event_count,max(occurred_at) as latest_at
  from atlas.live_story_items group by main_entity_id having count(*)>=3
)
select e.id,e.name,e.type,e.slug,e.card->'image'->>'url' as image,r.latest_at,r.event_count,latest.development
from ranked r join atlas.entities e on e.id=r.main_entity_id
cross join lateral (
  select coalesce(nullif(trim(i.summary),''),trim(i.title)) as development from atlas.live_story_items i
  where i.main_entity_id=r.main_entity_id order by i.occurred_at desc,i.id desc limit 1
) latest where e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>'';

create or replace view atlas.story_recent_discovery with (security_invoker=true) as
with recent as (
  select main_entity_id, max(occurred_at) as latest_at
  from atlas.live_story_items
  where occurred_at >= now() - interval '168 hours'
  group by main_entity_id having count(*) >= 3
), page as materialized (
  select e.id,e.name,e.slug,e.type,e.card->'image'->>'url' as image,r.latest_at
  from recent r join atlas.entities e on e.id=r.main_entity_id
  where e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>''
  order by r.latest_at desc,e.id limit 20
)
select p.*, latest.development,
  (select count(*) from atlas.live_story_items i where i.main_entity_id=p.id) as event_count
from page p
cross join lateral (
  select coalesce(nullif(trim(i.summary),''),trim(i.title)) as development
  from atlas.live_story_items i where i.main_entity_id=p.id
  order by i.occurred_at desc,i.id desc limit 1
) latest;

create or replace function atlas.story_ranked_page(p_reviewed boolean, p_after integer, p_edition uuid default null)
returns table(edition_id uuid, reviewed boolean, as_of text, age_ms double precision, total integer, items jsonb)
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select d.id, d.reviewed, d.result->>'cutoff',
         (extract(epoch from (statement_timestamp()-d.validated_at))*1000)::double precision,
         jsonb_array_length(d.result->'ordered'),
         coalesce((
           select jsonb_agg(to_jsonb(tile) order by tile.rank)
           from (
             select e.id, e.name, e.slug, e.type, e.card->'image'->>'url' as image,
                    p.id as selected_item_id, r.item->>'occurredAt' as latest_at,
                    r.item->>'headline' as development, r.item->>'reason' as reason,
                    r.position as rank, r.item->'score' as score,
                    (select count(*) from atlas.live_story_items i where i.main_entity_id=e.id) as event_count
               from jsonb_array_elements(d.result->'ordered') with ordinality as r(item, position)
               join atlas.live_story_items p on p.id=(r.item->>'itemId')::uuid
               join atlas.entity_items i on i.id=p.id and i.story_revision::text=r.item->>'storyRevision'
               join atlas.entities e on e.id=p.main_entity_id and e.id=(r.item->>'mainEntityId')::uuid
              where r.position > p_after
                and e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>''
              order by r.position
              limit 31
           ) tile
         ), '[]'::jsonb)
    from atlas.story_editions d join atlas.story_switch s on s.reviewed=d.reviewed
   where d.reviewed=p_reviewed and
     ((p_edition is null and p_after=0 and d.replaced_at is null) or
      (p_edition=d.id and p_after>=30 and p_after<jsonb_array_length(d.result->'ordered')))
$$;

create or replace function atlas.item_market_context(target uuid, as_of timestamptz)
returns table(entity_id uuid, signal_id text, revision bigint, event_at timestamptz, primary_id text,
              predecessor_at timestamptz)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select p.main_entity_id, p.signal_id::text, i.story_revision, p.occurred_at,
         to_jsonb(e)->>'primary_asset_id',
         (select prior.occurred_at from atlas.live_story_items prior
          join atlas.entity_items prev on prev.id=prior.id
          left join atlas.signals sig on sig.signal_id=prior.signal_id
          where prev.created_at <= as_of and prev.updated_at <= as_of
            and (prior.signal_id is null or (sig.occurred_at is not null and sig.created_at <= as_of))
            and prior.main_entity_id=p.main_entity_id and prior.occurred_at < p.occurred_at
          order by prior.occurred_at desc, prior.id desc limit 1)
    from atlas.live_story_items p
    join atlas.entity_items i on i.id=p.id
    join atlas.entities e on e.id=p.main_entity_id
    left join atlas.signals origin on origin.signal_id=p.signal_id
   where p.id=target and p.occurred_at <= as_of and i.created_at <= as_of
     and (p.signal_id is null or (origin.occurred_at is not null and origin.created_at <= as_of))
$$;

create function atlas.replay_hash(v jsonb) returns text language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(v::text,'UTF8')),'hex')
$$;
create function atlas.replay_time(t timestamptz) returns text language sql stable set search_path='' as $$
  select case when isfinite(t) then to_char(t at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end
$$;

-- Internal, shared eligibility and revision computation for preview and apply.
-- A reviewed observation must be one of the IDs approved in that exact review.
create function atlas.replay_input(p_decision uuid,p_entity uuid,p_cutoff timestamptz,p_mutation uuid default null)
returns jsonb language plpgsql stable set search_path='' set timezone='UTC' as $$
declare
  d atlas.decisions; s atlas.signals; e atlas.entities;
  obs atlas.entity_proposal_evidence; p atlas.entity_proposals; g atlas.profile_identities;
  r atlas.entity_proposal_reviews; owned atlas.history_replay_sources;
  problem text; approval jsonb; links jsonb; earlier jsonb; knowledge jsonb;
begin
  select * into strict d from atlas.decisions where id=p_decision;
  select * into strict s from atlas.signals where signal_id=d.signal_id;
  select * into e from atlas.entities where id=p_entity;
  select * into obs from atlas.entity_proposal_evidence where decision_id=d.id and withdrawn_at is null;
  select * into p from atlas.entity_proposals where id=obs.proposal_id;
  select * into g from atlas.profile_identities where entity_id=p_entity and proposal_id=p.id and revoked_at is null;
  select * into r from atlas.entity_proposal_reviews where id=g.review_id and proposal_id=p.id;

  -- Reconstruct a prior input without the precise links its recorded mutation
  -- added. A duplicate of a live item owns only the replay source reference.
  if p_mutation is not null then
    select * into strict owned from atlas.history_replay_sources
      where mutation_id=p_mutation and decision_id=d.id and signal_id=s.signal_id;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('itemId',i.id,'entityId',i.main_entity_id,'revision',i.story_revision::text)
           order by i.id),'[]') into links
    from atlas.entity_items i where (i.signal_id=s.signal_id
      and (i.id is distinct from owned.item_id or not owned.primary_item or i.replay_batch_id is distinct from owned.batch_id))
      or i.id in (select item_id from atlas.item_signals where signal_id=s.signal_id
        and (item_id is distinct from owned.item_id or not owned.owns_origin))
      or i.id in (select item_id from atlas.history_replay_sources where signal_id=s.signal_id
        and mutation_id is distinct from owned.mutation_id);
  if d.decision is distinct from 'keep' or d.targets is distinct from '[]'::jsonb or d.decision_type <> 'file'
      or d.handoff->>'decision' is distinct from 'keep' or d.handoff->'entity' is distinct from 'null'::jsonb
      or d.handoff->>'signal_id' is distinct from s.signal_id or d.handoff#>>'{signal,signal_id}' is distinct from s.signal_id
      or d.handoff#>>'{signal,source}' is distinct from s.source or d.handoff#>>'{signal,source_id}' is distinct from s.source_id
      or d.handoff#>>'{signal,type}' is distinct from s.type or d.handoff#>>'{signal,text}' is distinct from s.text
      or d.handoff#>>'{signal,excerpt}' is distinct from s.excerpt or d.handoff->>'analyst_version' is distinct from d.analyst_version
    then problem := 'invalid_handoff';
  elsif d.em_status='claimed' or d.em_claim_token is not null then problem := 'active_claim';
  elsif d.em_status in ('story','duplicate','new_entity') or d.em_duplicate_of is not null then problem := 'manager_conflict';
  elsif s.occurred_at is null or not isfinite(s.occurred_at) or not isfinite(s.created_at)
      or s.occurred_at>p_cutoff or s.created_at>p_cutoff or d.created_at>p_cutoff then problem := 'invalid_event_time';
  elsif coalesce(nullif(btrim(s.text),''),nullif(btrim(s.excerpt),'')) is null or obs.id is null
     or (obs.signal_id,obs.source,obs.source_id,obs.source_time) is distinct from (s.signal_id,s.source,s.source_id,s.occurred_at)
    then problem := 'missing_evidence';
  elsif e.status is distinct from 'active' then problem := 'inactive_target';
  elsif g.id is null or r.id is null or r.decision <> 'approved' or p.disposition <> 'approved'
      or not (obs.id=any(r.observation_ids) and s.signal_id=any(r.evidence_refs))
      or g.approved_at>p_cutoff or r.reviewed_at>p_cutoff or obs.observed_at>p_cutoff
      or (g.name,g.entity_type) is distinct from (e.name,e.type)
      or (p.matched_entity_id is not null and p.matched_entity_id<>e.id)
      or atlas.entity_miss_conflict(obs.name,obs.types,p_entity) is not null
      or not exists(select 1 from atlas.entity_proposal_names where norm_name=p.norm_name and entity_id=e.id)
      or exists(select 1 from atlas.entity_proposal_names where norm_name in (p.norm_name,obs.norm_name) and entity_id<>e.id)
    then problem := 'unapproved_association';
  end if;
  if g.id is not null and r.id is not null then
    approval := jsonb_build_object('mappingId',g.id,'observationId',obs.id,'proposalId',p.id,'reviewId',r.id);
  end if;
  if problem is null and links='[]' then
    -- Seal historical context as well as the routed signal. No current facts,
    -- summary text or raw provider data are copied into the manifest.
    select jsonb_agg(to_jsonb(x) order by x.id) into earlier from (
      select i.id,i.title,i.summary,i.updated_at,i.occurred_at,i.created_at,i.story_revision
      from atlas.entity_items i where i.main_entity_id=e.id and i.status='active'
        and i.created_at<=s.occurred_at and i.updated_at<=s.occurred_at
        and coalesce(i.occurred_at,i.created_at)<=s.occurred_at
      order by coalesce(i.occurred_at,i.created_at) desc,i.id desc limit 7
    ) x;
    select jsonb_agg(atlas.replay_hash(jsonb_build_array(k,a)) order by k.batch_id::text) into knowledge
      from atlas.entity_knowledge k left join atlas.profile_batch_approvals a
        on a.entity_id=k.entity_id and a.batch_id=k.batch_id::text
      where k.entity_id=e.id and k.recorded_at<=s.occurred_at;
  end if;
  return jsonb_build_object('decisionId',d.id,'entityId',p_entity,'signalId',s.signal_id,'source',s.source,
    'sourceId',s.source_id,'occurredAt',atlas.replay_time(s.occurred_at),'ingestedAt',atlas.replay_time(s.created_at),
    'approval',approval,'links',links,'problem',problem,'handoff',d.handoff,
    'revision',atlas.replay_hash(jsonb_build_array(d,s,e,obs,p,r,g.id,g.approved_at,g.subtype,earlier,knowledge,links,problem)));
end $$;

create function atlas.replay_snapshot(p_selection jsonb,p_now timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  moment timestamptz := coalesce(p_now,transaction_timestamp());
  result jsonb;
begin
  if not isfinite(moment) or moment>statement_timestamp() then raise exception 'invalid snapshot'; end if;
  with requested as (
    select o.decision_id,i.entity_id from atlas.entity_proposal_evidence o
      join atlas.profile_identities i on i.proposal_id=o.proposal_id and i.revoked_at is null
      where p_selection is null and o.withdrawn_at is null
    union all
    select (x->>'decisionId')::uuid,(x->>'entityId')::uuid from jsonb_array_elements(p_selection) x
  )
  select jsonb_build_object('snapshot',atlas.replay_time(moment),'count',count(*),
    'rows',coalesce(jsonb_agg(atlas.replay_input(decision_id,entity_id,moment)),'[]')) into result from requested;
  return result;
end $$;

create function atlas.replay_receipt(b atlas.history_replay_batches)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('batchId',b.id,'digest',b.digest,'reviewer',b.reviewer,'approvedAt',atlas.replay_time(b.approved_at))
$$;

-- Approval is deliberately separate from preview and apply. The exact bytes
-- reviewed, backend caller and database clock are bound in one immutable row.
create function atlas.approve_replay(p_manifest text,p_confirmation text,p_reviewer text)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  b atlas.history_replay_batches;
  m jsonb := p_manifest::jsonb;
  unit jsonb; pos bigint := 0;
begin
  perform atlas.admin_check_input(p_reviewer,null);
  if p_manifest is null or encode(sha256(convert_to(p_manifest,'UTF8')),'hex') is distinct from p_confirmation
      or m->>'version' is distinct from 'replay-v1' or coalesce(jsonb_array_length(m->'units'),0)=0
      or (m->>'snapshot')::timestamptz is null or not isfinite((m->>'snapshot')::timestamptz)
      or (m->>'snapshot')::timestamptz>statement_timestamp() then raise exception 'approval mismatch'; end if;
  lock table atlas.history_replay_batches in share row exclusive mode;
  select * into b from atlas.history_replay_batches where digest=p_confirmation;
  if found then
    if b.reviewer<>p_reviewer then raise exception 'already reviewed'; end if;
    return atlas.replay_receipt(b);
  end if;
  insert into atlas.history_replay_batches(digest,manifest,reviewer)
    values(p_confirmation,m,p_reviewer) returning * into b;
  for unit in select value from jsonb_array_elements(m->'units') loop
    if coalesce(unit->>'action','') not in ('attach','already_linked','duplicate','unresolved')
        or unit ? 'handoff' or nullif(unit->>'reason','') is null then raise exception 'invalid unit'; end if;
    insert into atlas.history_replay_units(batch_id,ordinal,decision_id,signal_id,entity_id)
      values(b.id,pos,(unit->>'decisionId')::uuid,unit->>'signalId',(unit->>'entityId')::uuid);
    pos := pos+1;
  end loop;
  return atlas.replay_receipt(b);
end $$;

create function atlas.replay_status(p_batch uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with latest as (
    select distinct on (ordinal) * from atlas.history_replay_audit where batch_id=p_batch order by ordinal,event_no desc
  )
  select jsonb_build_object('batchId',batch_id,'digest',digest,'total',count(*),
    'completed',count(*) filter(where outcome='applied'),'reverted',count(*) filter(where outcome='rolled_back'),
    'failures',count(*) filter(where outcome in ('blocked','failed','rollback_conflict')),
    'rollbackStarted',coalesce(bool_or(outcome in ('rolled_back','rollback_conflict')),false),
    'events',jsonb_agg(jsonb_build_object('decisionId',decision_id,'itemId',item_id,
      'outcome',coalesce(outcome,'pending'),'reason',coalesce(reason,planned_reason)) order by ordinal))
    from latest group by batch_id,digest
$$;

-- Revision of just the rows this unit owns and its target item. Later
-- duplicate origins do not invalidate their predecessor's own revision.
create function atlas.replay_mutation_revision(p_signal text)
returns text language sql stable set search_path='' set timezone='UTC' as $$
  select atlas.replay_hash(jsonb_build_array(s,i,l)) from atlas.history_replay_sources s
    join atlas.entity_items i on i.id=s.item_id
    left join atlas.item_signals l on s.owns_origin and l.item_id=s.item_id and l.signal_id=s.signal_id
    where s.signal_id=p_signal
$$;

create function atlas.apply_replay_unit(p_approval jsonb,p_operator text,p_index bigint)
returns text language plpgsql security definer set search_path='' set timezone='UTC' set lock_timeout='5s' as $$
declare
  b atlas.history_replay_batches; u atlas.history_replay_units;
  plan jsonb; fresh jsonb; item uuid; mutation uuid; writes_origin boolean; previous text;
  input_decisions uuid[]; input_signals text[];
  disposition text; result text := 'applied'; diagnostic text; after_ref text; moment timestamptz;
begin
  perform atlas.admin_check_input(p_operator,null);
  -- A newer approval of an overlapping decision supersedes the older plan.
  lock table atlas.history_replay_batches in share mode;
  select * into strict b from atlas.history_replay_batches where id=(p_approval->>'batchId')::uuid for update;
  if p_approval is distinct from atlas.replay_receipt(b) then raise exception 'approval mismatch'; end if;
  select * into strict u from atlas.history_replay_units where batch_id=b.id and ordinal=p_index;
  select outcome into previous from atlas.history_replay_events
    where batch_id=b.id and ordinal=p_index order by event_no desc limit 1;
  if previous='applied' then return 'applied'; end if;
  if exists(select 1 from atlas.history_replay_events where batch_id=b.id and outcome in ('rolled_back','rollback_conflict'))
    then raise exception 'rollback started'; end if;
  plan := b.manifest->'units'->p_index::int;
  disposition := plan->>'action';
  diagnostic := plan->>'reason';
  begin
    if exists(select 1 from atlas.history_replay_units other join atlas.history_replay_batches newer on newer.id=other.batch_id
        where newer.sequence_no>b.sequence_no and other.decision_id=u.decision_id) then
      result := 'failed'; diagnostic := 'superseded';
    elsif exists(select 1 from atlas.history_replay_units prior
        where prior.batch_id=b.id and prior.entity_id=u.entity_id and prior.ordinal<p_index and not exists (
          select 1 from atlas.history_replay_events done where done.batch_id=b.id and done.ordinal=prior.ordinal and done.outcome='applied'
        )) then
      result := 'blocked'; diagnostic := 'prior_unit_pending';
    elsif disposition in ('attach','duplicate') then
      -- Match the live worker's per-slug lock. FK parent locks fence new
      -- direct and secondary links. Re-read after acquiring the locks.
      perform pg_advisory_xact_lock(hashtext('atlas.entity:'||slug)) from atlas.entities where id=u.entity_id;
      -- A resumed unit also depends on earlier writes for this entity. Lock
      -- their inputs in stable order and leave skipped decisions untouched.
      select array_agg(x.decision_id),array_agg(x.signal_id) into input_decisions,input_signals
        from atlas.history_replay_units x where x.batch_id=b.id and x.entity_id=u.entity_id
          and (x.ordinal=p_index or (x.ordinal<p_index and exists (
            select 1 from atlas.history_replay_events ev where ev.batch_id=x.batch_id and ev.ordinal=x.ordinal
              and ev.outcome='applied' and ev.mutation_id is not null)));
      perform 1 from atlas.decisions where id=any(input_decisions) order by id for update;
      perform 1 from atlas.signals where signal_id=any(input_signals) order by signal_id for update;
      perform 1 from atlas.item_signals where signal_id=any(input_signals) for share;
      perform 1 from atlas.history_replay_sources where signal_id=any(input_signals) for share;
      perform 1 from atlas.entity_proposal_evidence where decision_id=any(input_decisions) for share;
      perform 1 from atlas.entities where id=u.entity_id for update;
      lock table atlas.entity_aliases,atlas.entity_alias_conflicts in share mode;
      perform 1 from atlas.entity_proposals where id=(plan#>>'{approval,proposalId}')::uuid for share;
      perform 1 from atlas.profile_identities where id=(plan#>>'{approval,mappingId}')::uuid for share;
      perform 1 from atlas.entity_items where main_entity_id=u.entity_id for share;
      perform 1 from atlas.profile_batch_approvals where entity_id=u.entity_id for share;
      perform 1 from atlas.entity_knowledge where entity_id=u.entity_id for share;
      fresh := atlas.replay_input(u.decision_id,u.entity_id,(b.manifest->>'snapshot')::timestamptz);
      if fresh->>'problem' is not null or fresh->'links'<>'[]' or not (plan @> (fresh-'handoff')) then
        result := 'failed'; diagnostic := 'stale_input';
      elsif exists(select 1 from atlas.history_replay_units prior join atlas.history_replay_events ev
          on ev.batch_id=prior.batch_id and ev.ordinal=prior.ordinal and ev.outcome='applied'
          where prior.batch_id=b.id and prior.entity_id=u.entity_id and prior.ordinal<p_index
            and ev.mutation_id is not null and (
              ev.after_revision is distinct from atlas.replay_mutation_revision(prior.signal_id)
              or ev.before_revision is distinct from (atlas.replay_input(prior.decision_id,prior.entity_id,
                (b.manifest->>'snapshot')::timestamptz,ev.mutation_id)->>'revision'))) then
        result := 'failed'; diagnostic := 'prior_revision_changed';
      else
        moment := clock_timestamp();
        mutation := atlas.uuidv7();
        if disposition='attach' then
          if plan->>'group' is distinct from 'plan:'||u.decision_id::text
            or nullif(btrim(plan#>>'{story,title}'),'') is null or nullif(btrim(plan#>>'{story,summary}'),'') is null
            or length(plan#>>'{story,title}')>90 or length(plan#>>'{story,summary}')>4000
            or (plan#>>'{story,readerValue}')::boolean is false then raise exception 'invalid story'; end if;
          insert into atlas.entity_items(item_key,title,summary,main_entity_id,occurred_at,signal_id,angle,
            story_automated,story_reason,story_reviewed_at,created_at,updated_at,replay_batch_id)
          values ('history:'||u.decision_id::text,plan#>>'{story,title}',plan#>>'{story,summary}',u.entity_id,
            (fresh->>'occurredAt')::timestamptz,u.signal_id,'new_story',(plan#>>'{story,readerValue}')::boolean,
            plan#>>'{story,readerReason}',case when plan#>>'{story,readerValue}' is not null then moment end,
            moment,moment,b.id) returning id into item;
          writes_origin := true;
        else
          if not (plan#>'{evidence,recent}' ? (plan->>'group')) then raise exception 'missing predecessor'; end if;
          writes_origin := starts_with(plan->>'group','plan:');
          if writes_origin then
            select item_id into strict item from atlas.history_replay_sources src
              where src.batch_id=b.id and src.ordinal<p_index and src.primary_item
                and 'plan:'||src.decision_id::text=plan->>'group';
          else
            item := (plan->>'group')::uuid;
          end if;
          perform 1 from atlas.entity_items i where i.id=item and i.main_entity_id=u.entity_id and i.status='active'
            and coalesce(i.occurred_at,i.created_at)<=(fresh->>'occurredAt')::timestamptz
            and ((writes_origin and i.replay_batch_id=b.id) or (not writes_origin and i.updated_at<=(fresh->>'occurredAt')::timestamptz))
            for share;
          if not found then raise exception 'invalid predecessor'; end if;
        end if;
        -- A pre-existing item is never rewritten or given new live origins.
        if writes_origin then
          insert into atlas.item_signals(item_id,signal_id,role,created_at) values (item,u.signal_id,'origin',moment);
        end if;
        insert into atlas.history_replay_sources(signal_id,decision_id,mutation_id,batch_id,ordinal,item_id,
          source,source_id,occurred_at,ingested_at,imported_at,owns_origin,primary_item)
        values(u.signal_id,u.decision_id,mutation,b.id,p_index,item,fresh->>'source',fresh->>'sourceId',
          (fresh->>'occurredAt')::timestamptz,(fresh->>'ingestedAt')::timestamptz,moment,writes_origin,disposition='attach');
        after_ref := atlas.replay_mutation_revision(u.signal_id);
      end if;
    end if;
  exception when others then
    -- The subtransaction rolls back every item, link and source change.
    -- Never log provider output, credentials or a database error body.
    result := 'failed'; diagnostic := 'write_'||sqlstate; item := null; mutation := null; after_ref := null;
  end;
  insert into atlas.history_replay_events(batch_id,ordinal,operator,outcome,reason,item_id,mutation_id,before_revision,after_revision)
    values(b.id,p_index,p_operator,result,diagnostic,item,mutation,plan->>'revision',after_ref);
  return result;
end $$;

create function atlas.rollback_replay_unit(p_batch uuid,p_confirm text,p_operator text,p_index bigint)
returns text language plpgsql security definer set search_path='' set timezone='UTC' set lock_timeout='5s' as $$
declare
  u atlas.history_replay_units; applied atlas.history_replay_events; owned atlas.history_replay_sources;
  result text := 'rolled_back'; diagnostic text := 'no_mutation';
begin
  perform atlas.admin_check_input(p_operator,null);
  if p_confirm is distinct from p_batch::text then raise exception 'rollback confirmation required'; end if;
  perform 1 from atlas.history_replay_batches where id=p_batch for update;
  select * into strict u from atlas.history_replay_units where batch_id=p_batch and ordinal=p_index;
  if exists(select 1 from atlas.history_replay_events where batch_id=p_batch and ordinal=p_index and outcome='rolled_back')
    then return 'rolled_back'; end if;
  if exists(select 1 from atlas.history_replay_units later where later.batch_id=p_batch and later.ordinal>p_index
      and not exists(select 1 from atlas.history_replay_events e where e.batch_id=p_batch and e.ordinal=later.ordinal
        and e.outcome in ('rolled_back','rollback_conflict'))) then raise exception 'reverse order required'; end if;
  select * into applied from atlas.history_replay_events where batch_id=p_batch and ordinal=p_index and outcome='applied';
  if applied.mutation_id is not null then
    begin
      perform 1 from atlas.entity_items where id=applied.item_id for update;
      perform 1 from atlas.item_signals where item_id=applied.item_id for update;
      select * into strict owned from atlas.history_replay_sources where mutation_id=applied.mutation_id
        and batch_id=p_batch and signal_id=u.signal_id for update;
      if applied.after_revision is distinct from atlas.replay_mutation_revision(u.signal_id)
          or (owned.primary_item and exists(select 1 from atlas.item_signals
                where item_id=owned.item_id and signal_id<>owned.signal_id)) then
        result := 'rollback_conflict'; diagnostic := 'edited_or_independent_link';
      else
        if owned.owns_origin then
          delete from atlas.item_signals where item_id=owned.item_id and signal_id=owned.signal_id;
        end if;
        delete from atlas.history_replay_sources where mutation_id=owned.mutation_id;
        if owned.primary_item then
          delete from atlas.entity_items where id=owned.item_id and replay_batch_id=p_batch;
          if not found then raise exception 'not owned'; end if;
        end if;
        diagnostic := 'reversed';
      end if;
    exception when others then
      result := 'rollback_conflict'; diagnostic := 'protected_'||sqlstate;
    end;
  end if;
  insert into atlas.history_replay_events(batch_id,ordinal,operator,outcome,reason,item_id,mutation_id,before_revision,after_revision)
    values(p_batch,p_index,p_operator,result,diagnostic,applied.item_id,applied.mutation_id,
      applied.after_revision,case when result='rolled_back' then applied.before_revision end);
  return result;
end $$;

revoke all on function atlas.keep_replay_origin(),atlas.replay_hash(jsonb),atlas.replay_time(timestamptz),
  atlas.replay_audit_guard(),atlas.replay_input(uuid,uuid,timestamptz,uuid),atlas.replay_receipt(atlas.history_replay_batches),
  atlas.replay_mutation_revision(text),atlas.replay_snapshot(jsonb,timestamptz),atlas.approve_replay(text,text,text),
  atlas.apply_replay_unit(jsonb,text,bigint),atlas.rollback_replay_unit(uuid,text,text,bigint),atlas.replay_status(uuid)
  from public,anon,authenticated,atlas_analyst,analyst_worker,entity_worker,latest_update_worker,service_role;
grant execute on function atlas.replay_snapshot(jsonb,timestamptz),atlas.approve_replay(text,text,text),
  atlas.apply_replay_unit(jsonb,text,bigint),atlas.rollback_replay_unit(uuid,text,text,bigint),atlas.replay_status(uuid)
  to service_role;
commit;
