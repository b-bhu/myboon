-- #1689. A service grants a profile identity. Only the background worker may
-- claim it and submit validated observations. This never writes atlas.entities.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Existing exports use the #1687 contract. Local installs need no private data.
-- Preserve any existing export privileges/policies, including the legacy reader.
do $$ begin
  if to_regclass('atlas.entity_knowledge') is null then
    create table atlas.entity_knowledge (
      entity_id uuid not null, batch_id text not null, entity_type text not null, proposed_subtype text,
      fields jsonb not null, research jsonb not null default '[]', review_flags jsonb not null default '[]',
      source_batch text not null, recorded_at timestamptz not null, primary key (entity_id, batch_id)
    );
    alter table atlas.entity_knowledge enable row level security;
    revoke all on atlas.entity_knowledge from public, anon, authenticated, atlas_analyst, analyst_worker, entity_worker;
  end if;
end $$;

create table atlas.profile_identities (
  id uuid primary key default atlas.uuidv7(),
  entity_id uuid not null references atlas.entities(id),
  name text not null, entity_type text not null, subtype text not null check (subtype ~ '^[a-z][a-z0-9_]{1,63}$'),
  proposal_id uuid references atlas.entity_proposals(id),
  review_id uuid references atlas.entity_proposal_reviews(id),
  actor text not null check (btrim(actor) <> ''), approved_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz, revoked_by text,
  checked_at timestamptz, next_check timestamptz not null default clock_timestamp(),
  last_version text, failures bigint not null default 0,
  check ((proposal_id is null) = (review_id is null))
);
create unique index profile_current_mapping on atlas.profile_identities(entity_id) where revoked_at is null;
create unique index profile_proposal_mapping on atlas.profile_identities(proposal_id) where revoked_at is null;

create table atlas.profile_refresh_jobs (
  id uuid primary key default atlas.uuidv7(),
  identity_id uuid not null references atlas.profile_identities(id),
  refresh_key text not null, trigger_kind text not null check (trigger_kind in ('mapping','version','signal','scheduled')),
  template_version text not null, source_revision text not null, freshness_days bigint not null check (freshness_days between 1 and 3650),
  queued_at timestamptz not null default clock_timestamp(), created_for timestamptz not null,
  attempts bigint not null default 0, token uuid, lease_until timestamptz,
  status text not null default 'pending' check (status in ('pending','approved','partial','review','retry','unchanged','ineligible')),
  coverage jsonb not null default '{}', evidence jsonb not null default '{}',
  batch_id text, completed_at timestamptz, next_check timestamptz,
  unique(identity_id, refresh_key)
);
create unique index profile_one_job on atlas.profile_refresh_jobs(identity_id) where completed_at is null;
create index profile_ready on atlas.profile_refresh_jobs(queued_at) where completed_at is null;

create table atlas.profile_batch_approvals (
  entity_id uuid not null, batch_id text not null, identity_id uuid not null references atlas.profile_identities(id),
  job_id uuid not null unique references atlas.profile_refresh_jobs(id),
  approved_at timestamptz not null, policy_version text not null, actor text not null,
  revoked_at timestamptz, revoked_by text, primary key (entity_id, batch_id)
);
alter table atlas.profile_identities enable row level security;
alter table atlas.profile_refresh_jobs enable row level security;
alter table atlas.profile_batch_approvals enable row level security;
revoke all on atlas.profile_identities, atlas.profile_refresh_jobs, atlas.profile_batch_approvals
  from public, anon, authenticated, atlas_analyst, analyst_worker, entity_worker, service_role;
grant select on atlas.profile_identities, atlas.profile_refresh_jobs, atlas.profile_batch_approvals to service_role;

-- A pre-existing approved canonical UUID may be enrolled directly. A proposal
-- additionally needs a specific active approval and an unambiguous mapping.
create function atlas.approve_profile_identity(p_entity uuid, p_subtype text, p_actor text, p_proposal uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  canonical atlas.entities;
  candidate atlas.entity_proposals;
  review uuid;
  result uuid;
begin
  select * into strict canonical from atlas.entities where id = p_entity and status = 'active' for share;
  if p_proposal is not null then
    select * into strict candidate from atlas.entity_proposals
      where id = p_proposal and disposition = 'approved' for share;
    select id into strict review from atlas.entity_proposal_reviews
      where proposal_id = p_proposal and decision = 'approved' order by reviewed_at desc, id desc limit 1;
    if (candidate.matched_entity_id is not null and candidate.matched_entity_id <> p_entity)
       or not exists (select 1 from atlas.entity_proposal_names where norm_name = candidate.norm_name and entity_id = p_entity)
       or exists (select 1 from atlas.entity_proposal_names where norm_name = candidate.norm_name and entity_id <> p_entity)
       or exists (select 1 from atlas.current_entity_proposal_evidence ev where ev.proposal_id = p_proposal
         and atlas.entity_miss_conflict(ev.name, ev.types, p_entity) is not null) then
      raise exception 'unverified profile mapping';
    end if;
  end if;
  insert into atlas.profile_identities(entity_id,name,entity_type,subtype,proposal_id,review_id,actor)
    values (p_entity,canonical.name,canonical.type,p_subtype,p_proposal,review,p_actor)
    on conflict (entity_id) where revoked_at is null do nothing returning id into result;
  if result is null then
    select id into strict result from atlas.profile_identities where entity_id = p_entity and revoked_at is null
      and subtype = p_subtype and proposal_id is not distinct from p_proposal and review_id is not distinct from review;
  end if;
  return result;
end $$;

create function atlas.revoke_profile_identity(p_identity uuid, p_actor text)
returns void language plpgsql security definer set search_path = '' as $$
declare moment timestamptz;
begin
  if nullif(btrim(p_actor),'') is null then raise exception 'missing actor'; end if;
  perform 1 from atlas.profile_identities where id = p_identity and revoked_at is null for update;
  if not found then return; end if;
  moment := clock_timestamp();
  update atlas.profile_identities set revoked_at = moment, revoked_by = p_actor where id = p_identity;
  update atlas.profile_batch_approvals set revoked_at = moment, revoked_by = p_actor
    where identity_id = p_identity and revoked_at is null;
  update atlas.profile_refresh_jobs set status = 'ineligible', completed_at = moment, token = null, lease_until = null
    where identity_id = p_identity and completed_at is null;
end $$;
create function atlas.revoke_profile_batch(p_entity uuid, p_batch text, p_actor text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if nullif(btrim(p_actor),'') is null then raise exception 'missing actor'; end if;
  perform 1 from atlas.profile_identities where entity_id = p_entity and revoked_at is null for update;
  update atlas.profile_batch_approvals set revoked_at = clock_timestamp(), revoked_by = p_actor
    where entity_id = p_entity and batch_id = p_batch and revoked_at is null;
end $$;

-- #978 may undo the underlying approval. Re-approval must not resurrect old grants.
create function atlas.withdraw_profile_mapping() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform atlas.revoke_profile_identity(id, 'proposal_withdrawn') from atlas.profile_identities
    where proposal_id = old.id and revoked_at is null;
  return new;
end $$;
create trigger profile_proposal_withdrawn after update of disposition on atlas.entity_proposals
  for each row when (old.disposition = 'approved' and new.disposition <> 'approved')
  execute function atlas.withdraw_profile_mapping();

create function atlas.protect_profile_batch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from atlas.profile_batch_approvals where entity_id = old.entity_id and batch_id = old.batch_id::text)
    then raise exception 'immutable approved profile'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger profile_immutable before update or delete on atlas.entity_knowledge
  for each row execute function atlas.protect_profile_batch();

create function atlas.read_approved_profiles(p_entity uuid, p_cutoff timestamptz)
returns table(entity_id uuid, batch_id text, entity_type text, proposed_subtype text, fields jsonb,
  research jsonb, review_flags jsonb, source_batch text, recorded_at text)
language sql stable security definer set search_path = '' as $$
  -- Optional deltas can outlive the batch that supplied their minimum. Check
  -- that the same identity still has a usable explanation at this cutoff.
  with eligible as (
    select a.identity_id, k.entity_id, k.batch_id::text, k.entity_type::text, k.proposed_subtype::text,
      k.fields, k.research, k.review_flags, k.source_batch, k.recorded_at
    from atlas.entity_knowledge k
    join atlas.profile_batch_approvals a on a.entity_id = k.entity_id and a.batch_id = k.batch_id::text
    join atlas.profile_identities i on i.id = a.identity_id and i.entity_id = k.entity_id and i.subtype = k.proposed_subtype
    join atlas.entities e on e.id = k.entity_id and e.type = k.entity_type and e.name = i.name and e.status = 'active'
    where k.entity_id = p_entity and k.recorded_at <= p_cutoff and a.approved_at <= p_cutoff and k.review_flags = '[]'
      and i.approved_at <= p_cutoff and (a.revoked_at is null or a.revoked_at > p_cutoff)
      and (i.revoked_at is null or i.revoked_at > p_cutoff)
  )
  select k.entity_id,k.batch_id,k.entity_type,k.proposed_subtype,k.fields,k.research,k.review_flags,k.source_batch,
    to_char(k.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  from eligible k where exists (
    select 1 from eligible m where m.identity_id = k.identity_id and m.fields ?| array['description','purpose','business']
  )
$$;

-- A fresh installation intentionally grants no raw export access. Respect
-- existing column grants and RLS when combining legacy and machine approvals,
-- without letting missing legacy privileges suppress the machine results.
create function atlas.read_legacy_profiles(p_entity uuid, p_cutoff timestamptz, p_batches text[])
returns table(entity_id uuid, batch_id text, entity_type text, proposed_subtype text, fields jsonb,
  research jsonb, review_flags jsonb, source_batch text, recorded_at text)
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
    select k.entity_id,k.batch_id::text,k.entity_type::text,k.proposed_subtype::text,k.fields,k.research,
      k.review_flags,k.source_batch::text,to_char(k.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    from atlas.entity_knowledge k join atlas.entities e on e.id = k.entity_id and e.type = k.entity_type
    where k.entity_id = p_entity and k.recorded_at <= p_cutoff and k.batch_id::text = any(p_batches)
      and not starts_with(k.batch_id::text,'machine.');
exception when insufficient_privilege then return;
end $$;

-- Schedule from committed handoffs, never inside the decision transaction.
-- The queue watermark is captured before verification. Signals arriving during
-- a run remain eligible for the next pass. Versions also include the source binding.
create function atlas.schedule_profile_refresh(p_settings jsonb, p_change_pattern text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  moment timestamptz := clock_timestamp();
  n integer;
begin
  with subjects as (
    select i.*, e.slug, coalesce(p_settings->'templates'->i.subtype,p_settings->'templates'->'other') as tpl,
      coalesce(p_settings->'sources'->>i.entity_id::text,p_settings->>'revision') as revision
    from atlas.profile_identities i join atlas.entities e on e.id = i.entity_id and e.status = 'active'
      and e.name = i.name and e.type = i.entity_type
    where i.revoked_at is null and i.approved_at <= moment
      and not exists (select 1 from atlas.profile_refresh_jobs j where j.identity_id = i.id and j.completed_at is null)
  ), changed as (
    select i.id, max(d.em_done_at) as latest
    from subjects i join atlas.decisions d on d.handoff#>>'{entity,slug}' = i.slug
      and d.em_done_at > i.checked_at and d.em_done_at <= moment
    where d.decision = 'keep' and d.em_status in ('story','parked','duplicate') and
      concat_ws(' ', d.handoff#>>'{signal,text}', d.handoff#>>'{signal,excerpt}') ~* p_change_pattern
    group by i.id
  ), due as (
    select i.*, c.latest, case when checked_at is null then 'mapping'
      when last_version <> (tpl->>'version') || ':' || revision then 'version'
      when c.latest is not null then 'signal' when next_check <= moment then 'scheduled' end as reason
    from subjects i left join changed c on c.id = i.id
  )
  insert into atlas.profile_refresh_jobs(identity_id,refresh_key,trigger_kind,template_version,source_revision,freshness_days,created_for)
    select id, reason || '.' || case reason
      when 'mapping' then id::text
      when 'scheduled' then extract(epoch from next_check)::text
      when 'signal' then extract(epoch from latest)::text
      else extract(epoch from checked_at)::text || '.' || (tpl->>'version') || '.' || revision end,
      reason, tpl->>'version', revision, (tpl->>'days')::integer, moment
    from due where reason is not null on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create function atlas.claim_profile_refresh() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j atlas.profile_refresh_jobs;
  i atlas.profile_identities;
begin
  select * into j from atlas.profile_refresh_jobs
    where completed_at is null and (lease_until is null or lease_until <= clock_timestamp())
      and (next_check is null or next_check <= clock_timestamp())
    order by queued_at, id limit 1 for update skip locked;
  if not found then return null; end if;
  select * into strict i from atlas.profile_identities where id = j.identity_id;
  update atlas.profile_refresh_jobs set token = gen_random_uuid(), attempts = attempts + 1,
    lease_until = clock_timestamp() + interval '4 minutes' where id = j.id returning * into j;
  return jsonb_build_object('id', j.id, 'token', j.token, 'entity_id', i.entity_id, 'name', i.name,
    'type', i.entity_type, 'subtype', i.subtype, 'template_version', j.template_version,
    'source_revision', j.source_revision, 'trigger', j.trigger_kind, 'refresh_key', j.refresh_key,
    'eligible', i.revoked_at is null and exists (select 1 from atlas.entities e where e.id = i.entity_id
      and e.name = i.name and e.type = i.entity_type and e.status = 'active'));
end $$;

-- A field's observation time changes on every check. Its provenance and
-- supporting text are part of its identity, but that timestamp is not.
create function atlas.profile_delta(p_identity uuid, p_values jsonb, p_research boolean)
returns jsonb language sql stable set search_path = '' as $$
  with previous as (
    select distinct on (claim.key) claim.key, claim.value
    from atlas.profile_batch_approvals a
    join atlas.entity_knowledge k on k.entity_id = a.entity_id and k.batch_id::text = a.batch_id
    cross join lateral (
      select key, value from jsonb_each(k.fields) where not p_research
      union all
      select value->>'metric', value from jsonb_array_elements(k.research) where p_research
    ) claim
    where a.identity_id = p_identity
    -- Include withdrawals here only: another check must not silently re-approve
    -- a withdrawn value merely because its observation time changed.
    order by claim.key, a.approved_at desc, a.batch_id
  )
  select coalesce(jsonb_object_agg(v.key,v.value),'{}'::jsonb)
    from jsonb_each(p_values) v left join previous p using(key)
    where (v.value - 'observed_at') is distinct from (p.value - 'observed_at')
$$;

-- One fenced statement covers staging, clean facts, approval and completion.
-- Network/LLM work is done without holding a database transaction or lock.
create function atlas.finish_profile_refresh(p_job uuid, p_token uuid, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j atlas.profile_refresh_jobs;
  i atlas.profile_identities;
  current_entity atlas.entities;
  candidate atlas.entity_proposals;
  moment timestamptz;
  fields jsonb := p_result->'fields';
  research jsonb := p_result->'research';
  transient boolean := jsonb_array_length(p_result->'errors') > 0;
  prior_minimum boolean;
  eligible boolean;
  result_status text;
  batch text;
  due timestamptz;
  failure_count integer;
begin
  select * into strict i from atlas.profile_identities
    where id = (select identity_id from atlas.profile_refresh_jobs where id = p_job);
  select * into strict current_entity from atlas.entities where id = i.entity_id for share;
  if i.proposal_id is not null then
    select * into strict candidate from atlas.entity_proposals where id = i.proposal_id for share;
  end if;
  select * into strict i from atlas.profile_identities where id = i.id for update;
  select * into strict j from atlas.profile_refresh_jobs where id = p_job for update;
  moment := clock_timestamp();
  if j.completed_at is not null or j.token is null or j.token is distinct from p_token or j.lease_until <= moment then
    return jsonb_build_object('status','ineligible','reason','lease_lost');
  end if;
  eligible := i.revoked_at is null and i.approved_at <= moment and current_entity.status = 'active'
    and current_entity.name = i.name and current_entity.type = i.entity_type
    and (i.proposal_id is null or (candidate.disposition = 'approved'
      and (candidate.matched_entity_id is null or candidate.matched_entity_id = i.entity_id)
      and exists (select 1 from atlas.entity_proposal_names where entity_id = i.entity_id and norm_name = candidate.norm_name)
      and not exists (select 1 from atlas.entity_proposal_names where entity_id <> i.entity_id and norm_name = candidate.norm_name)
      and not exists (select 1 from atlas.current_entity_proposal_evidence ev where ev.proposal_id = i.proposal_id
        and atlas.entity_miss_conflict(ev.name, ev.types, i.entity_id) is not null)));
  if eligible is not true or p_result ? 'ineligible' then
    result_status := 'ineligible';
  elsif p_result ? 'quarantine' then
    result_status := 'review';
  elsif fields = '{}'::jsonb then
    result_status := case when transient then 'retry' else 'review' end;
  elsif (fields#>>'{name,value}') is distinct from i.name
     or (fields#>>'{type,value}') is distinct from i.entity_type
     or (fields#>>'{subtype,value}') is distinct from i.subtype
     or exists (select 1 from jsonb_each(fields) where value->'value' is null
        or nullif(value->>'origin','') is null or nullif(value->>'locator','') is null
        or nullif(value#>>'{sources,0}','') is null or value->>'observed_at' is null
        or (value->>'observed_at')::timestamptz > moment) then
    result_status := 'review';
  else
    select exists (
      select 1 from atlas.profile_batch_approvals a join atlas.entity_knowledge k
        on k.entity_id = a.entity_id and k.batch_id::text = a.batch_id
      where a.identity_id = i.id and a.revoked_at is null and a.approved_at <= moment
        and k.recorded_at <= moment and k.fields ?| array['description','purpose','business']
    ) into prior_minimum;
    fields := atlas.profile_delta(i.id, fields, false);
    select coalesce(jsonb_object_agg(value->>'metric', value), '{}'::jsonb) into research
      from jsonb_array_elements(research) where value->'verified' = 'true' and value ?& array['provider','selector','sources','metric'];
    select coalesce(jsonb_agg(value order by key),'[]'::jsonb) into research
      from jsonb_each(atlas.profile_delta(i.id, research, true));
    if not prior_minimum and not fields ?| array['description','purpose','business'] then
      result_status := case when transient then 'retry' else 'review' end;
    elsif fields = '{}'::jsonb and research = '[]'::jsonb then
      result_status := case when transient then 'retry' else 'unchanged' end;
    else
      batch := 'machine.' || j.id::text;
      insert into atlas.entity_knowledge(entity_id,batch_id,entity_type,proposed_subtype,fields,research,review_flags,source_batch,recorded_at)
        values (i.entity_id,batch,i.entity_type,i.subtype,fields,research,'[]',j.source_revision,moment);
      insert into atlas.profile_batch_approvals(entity_id,batch_id,identity_id,job_id,approved_at,policy_version,actor)
        values (i.entity_id,batch,i.id,j.id,moment,'profile.1','entity_manager');
      result_status := case when transient or exists (
        select 1 from jsonb_each_text(p_result->'coverage') where value <> 'verified'
      ) then 'partial' else 'approved' end;
    end if;
  end if;

  failure_count := case when transient then least(i.failures+1,8) else 0 end;
  due := moment + case when transient then make_interval(secs => 60 * power(2, failure_count-1))
                      else make_interval(days => j.freshness_days::integer) end;
  update atlas.profile_refresh_jobs set status = result_status, coverage = p_result->'coverage',
    evidence = p_result - 'coverage', batch_id = batch, next_check = due, token = null, lease_until = null,
    completed_at = case when result_status = 'retry' and j.attempts < 4 then null else moment end
    where id = j.id;
  update atlas.profile_identities set last_version = j.template_version || ':' || j.source_revision,
    checked_at = j.created_for, next_check = due, failures = failure_count where id = i.id;
  return jsonb_build_object('status', result_status, 'batch_id', batch, 'coverage', p_result->'coverage',
    'fields', fields, 'research', research, 'errors', p_result->'errors', 'next_check', due);
end $$;

revoke all on function atlas.approve_profile_identity(uuid,text,text,uuid), atlas.revoke_profile_identity(uuid,text),
  atlas.revoke_profile_batch(uuid,text,text), atlas.protect_profile_batch(), atlas.withdraw_profile_mapping(),
  atlas.schedule_profile_refresh(jsonb,text), atlas.claim_profile_refresh(), atlas.profile_delta(uuid,jsonb,boolean),
  atlas.finish_profile_refresh(uuid,uuid,jsonb), atlas.read_approved_profiles(uuid,timestamptz),
  atlas.read_legacy_profiles(uuid,timestamptz,text[])
  from public, anon, authenticated, atlas_analyst, analyst_worker, entity_worker, service_role;
grant execute on function atlas.approve_profile_identity(uuid,text,text,uuid), atlas.revoke_profile_identity(uuid,text),
  atlas.revoke_profile_batch(uuid,text,text) to service_role;
grant execute on function atlas.schedule_profile_refresh(jsonb,text), atlas.claim_profile_refresh(),
  atlas.finish_profile_refresh(uuid,uuid,jsonb), atlas.read_approved_profiles(uuid,timestamptz),
  atlas.read_legacy_profiles(uuid,timestamptz,text[])
  to entity_worker, service_role;
commit;
