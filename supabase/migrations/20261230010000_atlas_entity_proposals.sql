-- #1688. Analyst observations are separate from both canonical identities and live routing.
-- All indexes are on new, empty tables. The reviewer is a backend service, never a client.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table atlas.entity_proposals (
  id uuid primary key default atlas.uuidv7(),
  name text not null,
  norm_name text generated always as (atlas.norm_alias(name)) stored not null unique,
  classification text not null default 'new' check (classification in ('existing','proposed','retired','new','review')),
  matched_entity_id uuid references atlas.entities(id),
  reason text not null default 'first_observation',
  disposition text not null default 'collecting'
    check (disposition in ('collecting','awaiting_approval','matched','review','approved','rejected')),
  observations bigint not null default 0,
  independent_sources bigint not null default 0,
  qualifying_rule text check (qualifying_rule in ('independent_sources','confirmed_ipo','major_exploit','formal_regulatory_action')),
  qualified_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create unique index entity_proposals_identity on atlas.entity_proposals(matched_entity_id) where matched_entity_id is not null;

create table atlas.entity_proposal_evidence (
  id uuid primary key default atlas.uuidv7(),
  signal_id text not null references atlas.signals(signal_id),
  decision_id uuid not null references atlas.decisions(id),
  proposal_id uuid not null references atlas.entity_proposals(id),
  name text not null,
  norm_name text generated always as (atlas.norm_alias(name)) stored not null,
  types text[] not null check (cardinality(types) = 2 and types[1] <> types[2]
    and types <@ array['organization','asset','protocol','person','topic','place','event','product','regulation']),
  source text not null,
  source_id text not null,
  source_time timestamptz not null,
  original_source text,
  canonical_link text,
  document_keys text[] not null,
  excerpt text,
  exception_category text check (exception_category in ('confirmed_ipo','major_exploit','formal_regulatory_action')),
  primary_reference text,
  observed_at timestamptz not null default clock_timestamp(),
  withdrawn_at timestamptz,
  check (exception_category is null or (primary_reference like 'https://%' and primary_reference is not null
    and original_source is not null and excerpt is not null))
);
create index entity_proposal_evidence_by_candidate on atlas.entity_proposal_evidence(proposal_id, observed_at);
-- #978 reuses the same decision ID on rerun. Keep every superseded observation for
-- audit, but allow just one live observation per signal and decision.
create unique index entity_proposal_live_signal on atlas.entity_proposal_evidence(signal_id) where withdrawn_at is null;
create unique index entity_proposal_live_decision on atlas.entity_proposal_evidence(decision_id) where withdrawn_at is null;

create table atlas.entity_proposal_reviews (
  id uuid primary key default atlas.uuidv7(),
  proposal_id uuid not null references atlas.entity_proposals(id),
  actor text not null check (btrim(actor) <> ''),
  decision text not null check (decision in ('approved','rejected')),
  reason text not null check (btrim(reason) <> ''),
  reviewed_at timestamptz not null default clock_timestamp(),
  evidence_refs text[] not null,
  observation_ids uuid[] not null
);
create index entity_proposal_reviews_by_candidate on atlas.entity_proposal_reviews(proposal_id, reviewed_at);

alter table atlas.entity_proposals enable row level security;
alter table atlas.entity_proposal_evidence enable row level security;
alter table atlas.entity_proposal_reviews enable row level security;
revoke all on atlas.entity_proposals, atlas.entity_proposal_evidence, atlas.entity_proposal_reviews
  from public, anon, authenticated, atlas_analyst, analyst_worker, service_role;

-- Keep EM deferral and parking eligible. A restored ignore, unclear decision or
-- routed handoff can never be evidence, even if the decision UUID is unchanged.
create view atlas.current_entity_proposal_evidence as
  select e.* from atlas.entity_proposal_evidence e
  join atlas.decisions d on d.id = e.decision_id and d.signal_id = e.signal_id
  where e.withdrawn_at is null and d.decision = 'keep' and d.targets = '[]'::jsonb
    and d.handoff->>'signal_id' = e.signal_id and d.handoff->>'decision' = 'keep'
    and d.handoff->'entity' = 'null'::jsonb;
revoke all on atlas.current_entity_proposal_evidence
  from public, anon, authenticated, atlas_analyst, analyst_worker, service_role;

-- The #566 shortlist filters on active status and type. Identity checks must see every
-- status and type, including legacy aliases and names left out of the alias backfill.
create view atlas.entity_proposal_names as
  select id as entity_id, atlas.norm_alias(name) as norm_name from atlas.entities
  union all select entity_id, norm_alias from atlas.entity_aliases
  union all select e.id, atlas.norm_alias(a) from atlas.entities e cross join lateral unnest(e.aliases) a;
revoke all on atlas.entity_proposal_names from public, anon, authenticated, atlas_analyst, analyst_worker, service_role;

-- Apply the same checks before sharing an existing candidate and before promoting it.
-- A ticker or a related business must not contaminate a known identity's evidence.
create function atlas.entity_miss_conflict(p_name text, p_types text[], p_id uuid) returns text
language plpgsql stable set search_path = '' as $$
declare
  n text := atlas.norm_alias(p_name);
  canonical text;
  kind text;
begin
  if exists (select 1 from atlas.entity_alias_conflicts where resolved_at is null and norm_alias = n) then
    return 'alias_conflict';
  end if;
  if p_name ~ '^\$' or p_name ~ '^[A-Z0-9]{2,6}$' or exists (
    select 1 from atlas.entity_aliases where norm_alias = n and alias ~ '^\$?[A-Z0-9]{2,6}$'
  ) then
    return 'ticker_only';
  end if;
  if p_id is null then return null; end if;
  select atlas.norm_alias(name), type into strict canonical, kind from atlas.entities where id = p_id;
  if not kind = any(p_types) then return 'contradictory_types'; end if;
  if not exists (select 1 from atlas.entity_proposal_names where entity_id = p_id and norm_name = n) then
    return 'unresolved_alias';
  end if;
  if n <> canonical and (
    (n ~ '(^| )foundation( |$)') <> (canonical ~ '(^| )foundation( |$)')
    or starts_with(n, canonical || ' ') or starts_with(canonical, n || ' ')
  ) then
    return 'qualified_name';
  end if;
  return null;
end $$;
revoke all on function atlas.entity_miss_conflict(text, text[], uuid)
  from public, anon, authenticated, atlas_analyst, analyst_worker, service_role;

-- Callers lock canonical identities against changes, then the candidate row. Rebuild
-- eligibility on every observation or withdrawal and again before approval.
create function atlas.refresh_entity_proposal(p_id uuid) returns atlas.entity_proposals
language plpgsql set search_path = '' as $$
declare
  p atlas.entity_proposals;
  names text[];
  compatible text[];
  ids uuid[];
  identity_row atlas.entities;
  conflict text;
  exception_rule text;
  rule text;
begin
  select * into strict p from atlas.entity_proposals where id = p_id for update;
  select array_agg(distinct norm_name), count(*),
         (array_agg(exception_category order by observed_at, signal_id) filter (where exception_category is not null))[1]
    into names, p.observations, exception_rule
    from atlas.current_entity_proposal_evidence where proposal_id = p_id;

  if p.observations = 0 then
    update atlas.entity_proposals q set
      classification = 'new', matched_entity_id = null, reason = 'no_current_evidence',
      disposition = case when q.disposition = 'rejected' then 'rejected' else 'collecting' end,
      observations = 0, independent_sources = 0, qualifying_rule = null, qualified_at = null,
      updated_at = clock_timestamp()
      where q.id = p_id returning * into p;
    return p;
  end if;

  select array_agg(t) into compatible from (
    select t from atlas.current_entity_proposal_evidence e cross join lateral unnest(e.types) t
      where e.proposal_id = p_id group by t having count(*) = p.observations
  ) common_types;

  -- A mirror may have a distinct publisher, URL and raw payload. Only the first sourced
  -- observation of each document contributes, and an outlet gets at most one vote.
  select count(distinct e.original_source) into p.independent_sources
    from atlas.current_entity_proposal_evidence e
    where e.proposal_id = p_id and e.original_source is not null and cardinality(e.document_keys) > 0
      and not exists (
        select 1 from atlas.current_entity_proposal_evidence prior
          where prior.proposal_id = p_id and prior.original_source is not null
            and (prior.observed_at, prior.signal_id) < (e.observed_at, e.signal_id)
            and prior.document_keys && e.document_keys
      );

  select array_agg(distinct entity_id) into ids from atlas.entity_proposal_names where norm_name = any(names);
  if cardinality(ids) = 1 then
    select * into strict identity_row from atlas.entities where id = ids[1];
  end if;

  if cardinality(ids) > 1 then
    conflict := 'ambiguous_identity';
  elsif compatible is null then
    conflict := 'contradictory_types';
  else
    select min(atlas.entity_miss_conflict(n, compatible, identity_row.id)) into conflict
      from (select distinct name as n from atlas.current_entity_proposal_evidence where proposal_id = p_id) variants;
  end if;
  if conflict is null and identity_row.id is not null and exists (
    select 1 from atlas.entity_proposals other
      where other.id <> p.id and other.observations > 0 and (other.matched_entity_id = identity_row.id or (other.classification = 'new'
        and other.norm_name in (select norm_name from atlas.entity_proposal_names where entity_id = identity_row.id)))
  ) then
    conflict := 'pending_collision';
  end if;

  if conflict is not null then
    p.classification := 'review';
    p.matched_entity_id := null;
    p.reason := conflict;
    p.disposition := 'review';
  elsif identity_row.id is not null then
    p.classification := case when identity_row.status = 'active' then 'existing' else identity_row.status end;
    p.matched_entity_id := identity_row.id;
    p.reason := 'unique_compatible_identity';
    p.disposition := 'matched';
  else
    p.classification := 'new';
    p.matched_entity_id := null;
    rule := coalesce(exception_rule, case when p.independent_sources >= 2 then 'independent_sources' end);
    p.reason := coalesce(rule, 'needs_corroboration');
    p.disposition := case when rule is null then 'collecting' else 'awaiting_approval' end;
  end if;

  -- More evidence is always retained. It cannot reverse a human decision or re-open a rejection.
  update atlas.entity_proposals q set
    classification = p.classification, matched_entity_id = p.matched_entity_id, reason = p.reason,
    disposition = case when q.disposition in ('approved','rejected') then q.disposition else p.disposition end,
    observations = p.observations, independent_sources = p.independent_sources,
    qualifying_rule = case when q.disposition = 'rejected' then q.qualifying_rule else rule end,
    qualified_at = case when q.disposition = 'rejected' then q.qualified_at
                        when rule = q.qualifying_rule then q.qualified_at
                        when rule is not null then clock_timestamp() end,
    updated_at = clock_timestamp()
    where q.id = p_id returning * into p;
  return p;
end $$;
revoke all on function atlas.refresh_entity_proposal(uuid) from public, anon, authenticated, atlas_analyst, analyst_worker, service_role;

-- #978 admin_undo restores a pre-rerun decision in place. Withdraw the old miss in
-- that transaction, before the signal can be reused. Normal EM status changes never
-- fire this trigger. A review remains auditable but cannot authorize a new observation.
create function atlas.withdraw_entity_miss() returns trigger
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  candidate uuid;
  observation uuid;
begin
  update atlas.entity_proposal_evidence set withdrawn_at = clock_timestamp()
    where decision_id = old.id and withdrawn_at is null returning proposal_id, id into candidate, observation;
  if found then
    lock table atlas.entities, atlas.entity_aliases, atlas.entity_alias_conflicts in share mode;
    perform 1 from atlas.entity_proposals where id = candidate for update;
    update atlas.entity_proposals set disposition = 'collecting'
      where id = candidate and disposition = 'approved' and exists (
        select 1 from atlas.entity_proposal_reviews r where r.proposal_id = candidate
          and r.decision = 'approved' and observation = any(r.observation_ids));
    perform atlas.refresh_entity_proposal(candidate);
  end if;
  return new;
end $$;
revoke all on function atlas.withdraw_entity_miss() from public, anon, authenticated, atlas_analyst, analyst_worker, service_role;
create trigger withdraw_entity_miss after update of decision, targets, handoff on atlas.decisions
  for each row when (old.decision = 'keep' and old.handoff->'entity' = 'null'::jsonb
    and (old.decision, old.targets, old.handoff) is distinct from (new.decision, new.targets, new.handoff))
  execute function atlas.withdraw_entity_miss();

-- Only the no-target keep path is supported here. This single statement is atomic on a
-- pool. The #978 guard is explicit because the function owner bypasses worker RLS.
create function atlas.save_entity_miss(h jsonb, m jsonb) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  sig text := h->>'signal_id';
  norm text := atlas.norm_alias(m->>'name');
  kinds text[] := array(select jsonb_array_elements_text(m->'types'));
  ver smallint := (h->>'schema_version')::smallint;
  d_id uuid;
  candidate uuid;
  ids uuid[];
  source_row atlas.signals;
begin
  if h->>'decision' is distinct from 'keep' or h->'entity' is distinct from 'null'::jsonb
    or h#>>'{signal,signal_id}' is distinct from sig or m->>'signal_id' is distinct from sig then
    raise exception 'expected a kept primary miss for the current signal';
  end if;
  select * into strict source_row from atlas.signals where signal_id = sig;
  insert into atlas.decisions as d
    (schema_version, signal_id, analyst_version, decision_type, summary, decision, reason, targets, handoff, handoff_version, em_status)
  values (ver, sig, h->>'analyst_version', 'file', null, 'keep', h->>'reason', '[]', h, ver, 'pending')
  on conflict (signal_id) do update set
    schema_version = excluded.schema_version, analyst_version = excluded.analyst_version,
    decision = excluded.decision, reason = excluded.reason, targets = excluded.targets,
    handoff = excluded.handoff, handoff_version = excluded.handoff_version, em_status = excluded.em_status
  where d.em_status = 'none'
  returning d.id into d_id;

  -- A retry after commit (including a lost finish) returns the first saved observation.
  -- A protected EM decision without one must never acquire a new, unrelated subject.
  select proposal_id into candidate from atlas.current_entity_proposal_evidence where signal_id = sig;
  if candidate is null and d_id is not null and norm is not null then
    -- SHARE also fences new canonical names/aliases (a row lock cannot lock a missing name).
    -- The advisory key serializes only workers resolving the same identity, including aliases.
    lock table atlas.entities, atlas.entity_aliases, atlas.entity_alias_conflicts in share mode;
    select array_agg(distinct entity_id) into ids from atlas.entity_proposal_names where norm_name = norm;
    perform pg_advisory_xact_lock(hashtextextended(case when cardinality(ids) = 1 then ids[1]::text else norm end, 1688));

    select id into candidate from atlas.entity_proposals where norm_name = norm for update;
    if candidate is null and cardinality(ids) = 1 and atlas.entity_miss_conflict(m->>'name', kinds, ids[1]) is null then
      -- Distinct known aliases of one canonical proposal contribute evidence to the same row.
      select id into candidate from atlas.entity_proposals
        where matched_entity_id = ids[1] or (observations > 0 and classification = 'new' and norm_name in
          (select norm_name from atlas.entity_proposal_names where entity_id = ids[1]))
        order by matched_entity_id nulls last, id limit 1 for update;
    end if;
    if candidate is null then
      insert into atlas.entity_proposals (name) values (m->>'name') returning id into candidate;
    end if;
    insert into atlas.entity_proposal_evidence
      (signal_id, decision_id, proposal_id, name, types, source, source_id, source_time,
       original_source, canonical_link, document_keys, excerpt, exception_category, primary_reference)
    values (sig, d_id, candidate, m->>'name', kinds,
      source_row.source, source_row.source_id, coalesce(source_row.occurred_at, source_row.fetched_at),
      nullif(btrim(m->>'original_source'), ''), m->>'canonical_link',
      array(select jsonb_array_elements_text(m->'document_keys')), coalesce(source_row.text, source_row.excerpt),
      m->>'exception_category', m->>'primary_reference');
    perform atlas.refresh_entity_proposal(candidate);
  end if;
  return (select to_jsonb(p) || jsonb_build_object('evidence_refs',
      array(select signal_id from atlas.current_entity_proposal_evidence where proposal_id = p.id order by observed_at, signal_id))
    from atlas.entity_proposals p where p.id = candidate);
end $$;
revoke all on function atlas.save_entity_miss(jsonb, jsonb) from public, anon, authenticated, atlas_analyst;
grant execute on function atlas.save_entity_miss(jsonb, jsonb) to analyst_worker, service_role;

-- The caller supplies the authenticated backend operator. Approval only authorizes later
-- processing. Canonical creation, mapping, activation and historical routing stay separate.
create function atlas.review_entity_proposal(p_id uuid, p_actor text, p_decision text, p_reason text)
returns atlas.entity_proposals
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  p atlas.entity_proposals;
begin
  if p_decision is null or p_decision not in ('approved','rejected')
    or nullif(btrim(p_actor), '') is null or nullif(btrim(p_reason), '') is null then
    raise exception 'review requires an actor, decision and reason';
  end if;
  lock table atlas.entities, atlas.entity_aliases, atlas.entity_alias_conflicts in share mode;
  select * into strict p from atlas.entity_proposals where id = p_id for update;
  if p.disposition in ('approved','rejected','matched') then
    raise exception 'proposal already resolved';
  end if;
  if p_decision = 'approved' then
    p := atlas.refresh_entity_proposal(p_id);
    if p.disposition <> 'awaiting_approval' then
      raise exception 'proposal ineligible for approval: %', p.reason;
    end if;
  end if;
  insert into atlas.entity_proposal_reviews(proposal_id, actor, decision, reason, evidence_refs, observation_ids)
    select p_id, btrim(p_actor), p_decision, btrim(p_reason),
      coalesce(array_agg(signal_id order by observed_at, signal_id), '{}'),
      coalesce(array_agg(id order by observed_at, signal_id), '{}')
    from atlas.current_entity_proposal_evidence where proposal_id = p_id;
  update atlas.entity_proposals set disposition = p_decision, updated_at = clock_timestamp()
    where id = p_id returning * into p;
  return p;
end $$;
revoke all on function atlas.review_entity_proposal(uuid, text, text, text)
  from public, anon, authenticated, atlas_analyst, analyst_worker;
grant execute on function atlas.review_entity_proposal(uuid, text, text, text) to service_role;

create view atlas.entity_proposal_queue as
  select p.*,
    coalesce((select jsonb_agg(e order by e.observed_at, e.signal_id) from atlas.current_entity_proposal_evidence e
      where e.proposal_id = p.id), '[]') as evidence,
    coalesce((select jsonb_agg(e order by e.observed_at, e.id) from atlas.entity_proposal_evidence e
      where e.proposal_id = p.id and e.withdrawn_at is not null), '[]') as withdrawn_evidence,
    coalesce((select jsonb_agg(r order by r.reviewed_at, r.id) from atlas.entity_proposal_reviews r
      where r.proposal_id = p.id), '[]') as reviews
  from atlas.entity_proposals p;
revoke all on atlas.entity_proposal_queue from public, anon, authenticated, atlas_analyst, analyst_worker;
grant select on atlas.entity_proposal_queue to service_role;
commit;
