-- #1710. Pin the decision time before research. A new version needs a new
-- investigation slot. No dependence on the retention of raw market windows.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create table atlas.market_investigations (
  hour_ms bigint not null,
  candidate_key text not null,
  observation_id text not null,
  version bigint not null check (version > 0),
  cutoff_ms bigint not null check (cutoff_ms >= hour_ms and cutoff_ms < hour_ms + 3600000),
  historical boolean not null,
  report jsonb check (jsonb_typeof(report) = 'object'),
  primary key (hour_ms,candidate_key),
  unique (observation_id,version)
);
alter table atlas.market_investigations enable row level security;
revoke all on atlas.market_investigations from public, anon, authenticated, service_role,
  atlas_analyst, analyst_worker, entity_worker, market_analyst_worker;
grant select, insert(hour_ms,candidate_key,observation_id,version,cutoff_ms,historical), update(report)
  on atlas.market_investigations to market_analyst_worker;
create policy investigation_read on atlas.market_investigations for select to market_analyst_worker using (true);
create policy investigation_start on atlas.market_investigations for insert to market_analyst_worker
  with check (cutoff_ms <= extract(epoch from clock_timestamp()) * 1000 and exists (
    select 1 from atlas.market_priority_outcomes o join atlas.market_priority_cycles y using(hour_ms)
    cross join lateral jsonb_array_elements(y.candidates) c
    cross join lateral (select min(v.started_at) as first_vote from atlas.market_priority_votes v
      where v.hour_ms=o.hour_ms and v.candidate_key=o.candidate_key) votes
    where o.hour_ms = market_investigations.hour_ms and o.candidate_key = market_investigations.candidate_key
      and o.outcome = 'investigate' and o.slot is not null and y.version='shadow-priority-v1'
      and c->>'key'=o.candidate_key and c#>>'{representative,id}'=market_investigations.observation_id
      and market_investigations.cutoff_ms between coalesce((c->>'availableAt')::bigint,votes.first_vote)
        and votes.first_vote));
create policy investigation_finish on atlas.market_investigations for update to market_analyst_worker
  using (report is null) with check (report is not null);

-- Do not grant market workers direct access to any story, profile, signal,
-- entity or item quote table. Resolve the single admitted subject server-side.
create function atlas.market_investigation_context(p_hour bigint,p_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  observed jsonb;
  v_cutoff timestamptz;
  subject uuid;
  matches bigint;
  approved jsonb;
  history jsonb;
  quotes jsonb;
begin
  select c->'representative',to_timestamp(r.cutoff_ms / 1000.0)
    into strict observed,v_cutoff
    from atlas.market_investigations r
    join atlas.market_priority_cycles y using(hour_ms)
    join atlas.market_priority_outcomes o using(hour_ms,candidate_key)
    cross join lateral jsonb_array_elements(y.candidates) c
    where r.hour_ms=p_hour and r.candidate_key=p_key and r.report is null
      and o.outcome='investigate' and o.slot is not null and y.version='shadow-priority-v1'
      and c->>'key'=p_key and c#>>'{representative,id}'=r.observation_id;
  if observed->>'kind' is distinct from 'asset' or to_regclass('atlas.assets') is null or
     not exists (select 1 from pg_attribute where attrelid='atlas.entities'::regclass
       and attname='primary_asset_id' and not attisdropped) then
    return jsonb_build_object('reason','unmapped');
  end if;
  -- The optional registry and binding may be absent on a fresh install.
  select count(*), (array_agg(e.id) filter(where e.updated_at<=v_cutoff))[1] into matches,subject
    from atlas.entities e join atlas.assets a on a.id=e.primary_asset_id
    where e.status='active' and a.id=(observed->>'assetId')::uuid and e.created_at<=v_cutoff;
  if matches<>1 or subject is null or (observed->>'subject' is distinct from subject::text
      and observed->>'subject' is distinct from 'asset/'||(observed->>'assetId')) then
    return jsonb_build_object('reason',case when matches>1 then 'ambiguous_entity' else 'unmapped' end);
  end if;

  select coalesce(jsonb_agg(k),'[]') into approved from atlas.read_approved_profiles(subject,v_cutoff) k;
  with prior as (
    select i.id,i.story_revision,i.title,i.summary,i.occurred_at,
      greatest(i.occurred_at,i.updated_at,i.created_at,i.story_reviewed_at,s.created_at,s.fetched_at,s.occurred_at) as available,
      s.signal_id,s.source,s.link,coalesce(s.raw_ids->>'wire_id',s.raw_ids->>'origin_id',s.raw_hash) as origin
    from atlas.public_story_items p join atlas.entity_items i on p.id=i.id
    left join atlas.signals s on s.signal_id=p.signal_id
    where p.main_entity_id=subject and p.occurred_at<=v_cutoff and i.created_at<=v_cutoff and i.updated_at<=v_cutoff
      and (i.story_reviewed_at is null or i.story_reviewed_at<=v_cutoff)
      and (i.signal_id is null or (s.created_at<=v_cutoff and s.fetched_at<=v_cutoff and s.occurred_at<=v_cutoff))
    order by i.occurred_at desc,i.id desc limit 20
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'revision',story_revision::text,'title',left(title,500),'summary',left(summary,1000),
    'publishedAt',ceil(extract(epoch from occurred_at)*1000),
    'availableAt',ceil(extract(epoch from available)*1000),
    'signalId',signal_id,'source',source,'link',link,'origin',origin)
    order by occurred_at desc,id desc),'[]'),
    (select coalesce(jsonb_agg(q.snapshot),'[]') from (
      select m.snapshot from atlas.item_market_evidence m
      join prior i on i.id=m.item_id and i.story_revision=m.revision
      where m.snapshot->>'entityId'=subject::text and m.snapshot->>'itemId'=i.id::text
        and m.snapshot->>'revision'=i.story_revision::text and m.snapshot->>'assetId'=m.asset_id::text
        and m.snapshot->>'policy'=m.policy and m.cutoff<=v_cutoff and m.recorded_at<=v_cutoff
      order by m.cutoff desc,m.item_id,m.asset_id,m.instrument,m.policy limit 60
    ) q)
  into history,quotes from prior;
  return jsonb_build_object('entityId',subject,'approved',approved,'history',history,'quotes',quotes);
end $$;
revoke all on function atlas.market_investigation_context(bigint,text)
  from public, anon, authenticated, service_role, atlas_analyst, analyst_worker, entity_worker;
grant execute on function atlas.market_investigation_context(bigint,text) to market_analyst_worker;
commit;
