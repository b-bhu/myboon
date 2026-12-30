begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- A canonical item retains its first source, even when corrected. In
-- particular a later news link never turns a market origin into a signal.
create view atlas.item_edition_origins as
select i.id item_id,i.main_entity_id entity_id,s.signal_id source_id,
       floor(extract(epoch from greatest(s.created_at,s.occurred_at))*1000)::bigint available_ms,
       jsonb_build_object('sourceId',s.signal_id,'provider',s.source,'reference',s.link,
         'publishedAt',floor(extract(epoch from coalesce(s.occurred_at,s.created_at))*1000),
         'availableAt',floor(extract(epoch from greatest(s.created_at,s.occurred_at))*1000)) detail
  from atlas.entity_items i join atlas.signals s on s.signal_id=i.signal_id
  where greatest(s.created_at,s.occurred_at)<=now()
union all
select m.item_id,m.entity_id,m.source_id,m.available_ms,
       jsonb_build_object('sourceId',m.source_id,'provider',m.provider,'reference',null,
         'publishedAt',m.published_ms,'availableAt',m.available_ms)
  from atlas.market_item_evidence m join atlas.entity_items i on i.id=m.item_id and i.main_entity_id=m.entity_id
  where m.is_origin and i.signal_id is null and m.story_revision<=i.story_revision
    and m.available_ms<=extract(epoch from now())*1000;

-- Expose only the reviewed measurement or the publisher and public link of
-- attached reporting. A new observation may arrive after the edition cutoff.
-- Keep it out of the frozen report and show it separately on the same item.
create view atlas.item_edition_support as
select m.item_id,m.entity_id,m.story_revision,m.source_id,m.available_ms,m.correction,
       jsonb_build_object('kind','measurement','id',m.source_id,'sourceId',m.source_id,
         'itemId',m.item_id,'entityId',m.entity_id,'revision',m.story_revision::text,
         'provider',m.provider,'reference',m.reference,'observedAt',m.observed_ms,
         'publishedAt',m.published_ms,'availableAt',m.available_ms,
         'instrument',m.measurement->'instrument','metric',m.measurement->'metric',
         'value',m.measurement->'value','unit',m.measurement->'unit','period',m.measurement->'period',
         'from',m.measurement->'from','through',m.measurement->'through') detail
  from atlas.market_item_evidence m where m.available_ms<=extract(epoch from now())*1000
union all
select c.item_id,c.entity_id,c.story_revision,s.signal_id,
       floor(extract(epoch from greatest(s.created_at,s.occurred_at))*1000)::bigint,c.correction,
       jsonb_build_object('kind','news','sourceId',s.signal_id,'correction',c.correction,
         'itemId',c.item_id,'entityId',c.entity_id,'revision',c.story_revision::text,
         'provider',s.source,'reference',s.link,
         'observedAt',floor(extract(epoch from coalesce(s.occurred_at,s.created_at))*1000),
         'publishedAt',floor(extract(epoch from coalesce(s.occurred_at,s.created_at))*1000),
         'availableAt',floor(extract(epoch from greatest(s.created_at,s.occurred_at))*1000))
  from atlas.item_event_claims c join atlas.item_signals l on l.item_id=c.item_id and l.signal_id=c.signal_id
  join atlas.signals s on s.signal_id=l.signal_id
  where not c.is_origin and greatest(s.created_at,s.occurred_at)<=now();
revoke all on atlas.item_edition_origins,atlas.item_edition_support
  from public,anon,authenticated,latest_update_worker,entity_worker,service_role;

create or replace function atlas.publish_item_report(payload jsonb) returns text
language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  i atlas.entity_items; prev bigint; eid uuid; digest text;
begin
  select * into i from atlas.entity_items where id=(payload->>'itemId')::uuid for update;
  if not found or i.main_entity_id::text is distinct from payload->>'entityId'
      or i.story_revision::text is distinct from payload->>'revision'
      or to_jsonb(i)->>'replay_batch_id' is not null
      or not exists (select from atlas.item_edition_origins o where o.item_id=i.id and o.entity_id=i.main_entity_id
          and o.available_ms<=(payload->>'cutoff')::bigint and payload->'sourceIds'=jsonb_build_array(o.source_id))
      or exists (select from atlas.item_edition_support a
          where a.item_id=i.id and a.entity_id=i.main_entity_id and a.story_revision=i.story_revision
            and a.correction and a.available_ms>(payload->>'cutoff')::bigint)
      or exists (select from jsonb_array_elements(payload->'cited') c
          where (c->>'sourceId' like 'market:%' or c->>'id' like 'market:%') and
            case when c->>'kind'='history' then not exists (
              select from atlas.item_edition_origins h where h.item_id::text=c->>'itemId'
                and h.entity_id=i.main_entity_id and h.source_id=c->>'sourceId'
                and h.available_ms<=(payload->>'cutoff')::bigint)
            else not exists (select from atlas.item_edition_support a where a.item_id=i.id
              and a.entity_id=i.main_entity_id and a.story_revision=i.story_revision and a.detail=c) end)
      or (payload->>'recordedAt')::bigint is distinct from floor(extract(epoch from i.created_at)*1000)::bigint
      or not exists (select from atlas.public_story_items p join atlas.entities e on e.id=p.main_entity_id
        where p.id=i.id and e.status='active')
      or not atlas.item_report_valid(payload,i.main_entity_id) then return 'stale'; end if;
  if payload->>'promptVersion' is distinct from 'feed-item-v1'
      or coalesce(trim(payload->>'headline'),'')='' or coalesce(trim(payload->>'summary'),'')=''
      or jsonb_typeof(payload->'cited') is distinct from 'array'
      or jsonb_typeof(payload->'claims') is distinct from 'array' or jsonb_array_length(payload->'claims')<2
      or (payload->>'eventAt')::bigint is distinct from floor(extract(epoch from i.occurred_at)*1000)::bigint
      or coalesce((payload->>'cutoff')::bigint,0)<floor(extract(epoch from greatest(i.created_at,i.occurred_at))*1000)
      or exists (select from jsonb_array_elements(payload->'cited') c
        where (c->>'availableAt')::numeric>(payload->>'cutoff')::numeric
          or (c->>'availableAt') is null
          or greatest((c->>'observedAt')::numeric,(c->>'publishedAt')::numeric)>(c->>'availableAt')::numeric
          or (c->>'kind'<>'history' and c->>'itemId'<>i.id::text))
      or (payload->>'cutoff')::bigint>extract(epoch from clock_timestamp())*1000
      or exists(select from jsonb_array_elements(payload->'claims') c
        where coalesce(jsonb_array_length(c->'evidenceIds'),0)=0
          or exists(select from jsonb_array_elements_text(c->'evidenceIds') a(id)
            where a.id<>'item:'||i.id||':'||i.story_revision
              and not exists(select from jsonb_array_elements(payload->'cited') t where t->>'id'=a.id)))
    then raise exception 'Invalid item report'; end if;
  select d.revision into prev from atlas.item_edition_heads h
    join atlas.item_editions d on d.id=h.edition_id where h.item_id=i.id;
  if prev>=i.story_revision then return 'already_published'; end if;
  digest:=encode(sha256(convert_to(jsonb_build_array(payload->'sourceIds',payload->'cited')::text,'UTF8')),'hex');
  insert into atlas.item_editions(entity_id,item_id,revision,prompt_version,evidence_digest,report)
    values(i.main_entity_id,i.id,i.story_revision,payload->>'promptVersion',digest,payload) returning id into eid;
  insert into atlas.item_edition_heads(item_id,edition_id) values(i.id,eid)
    on conflict(item_id) do update set edition_id=excluded.edition_id;
  insert into atlas.item_edition_receipts(development_id,edition_id)
    values(coalesce(nullif(i.signal_id,''),i.id::text),eid) on conflict do nothing;
  return 'published';
end $$;

create or replace function atlas.pending_item_reports(batch_limit bigint, window_hours bigint)
returns table (input jsonb)
language sql stable security definer set search_path='' as $$
  with candidates as (
    select p.*,i.created_at,i.story_revision,original.source_id from atlas.public_story_items p
    join atlas.entities e on e.id=p.main_entity_id and e.status='active'
    join atlas.entity_items i on i.id=p.id
    left join atlas.item_edition_attempts t on t.item_id=i.id and t.revision=i.story_revision
    join atlas.item_edition_origins original on original.item_id=p.id and original.entity_id=p.main_entity_id
    where to_jsonb(i)->>'replay_batch_id' is null and i.created_at<=now()
      and p.occurred_at>=now()-least(greatest(window_hours,1),720)*interval '1 hour'
      and not exists(select from atlas.item_edition_heads h join atlas.item_editions d on d.id=h.edition_id
        where h.item_id=p.id and d.revision>=i.story_revision)
    order by t.started_at nulls first,p.occurred_at desc,p.id limit least(greatest(batch_limit,0),100)
  )
  select jsonb_build_object(
    'item',jsonb_build_object('itemId',c.id,'entityId',c.main_entity_id,'revision',c.story_revision::text,
      'eventAt',floor(extract(epoch from c.occurred_at)*1000),'recordedAt',floor(extract(epoch from c.created_at)*1000),
      'headline',c.title,'summary',c.summary,'sourceIds',jsonb_build_array(c.source_id)),
    'currentRevision',c.story_revision::text,'cutoff',floor(extract(epoch from now())*1000),
    'instruments','[]'::jsonb,'evidence',coalesce((
      select jsonb_agg(a.detail order by a.available_ms desc,a.source_id) from atlas.item_edition_support a
      where a.item_id=c.id and a.entity_id=c.main_entity_id and a.story_revision=c.story_revision
        and a.detail->>'kind'='measurement'
    ),'[]'::jsonb) || coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind','history','id','history:'||a.id,'itemId',a.id,'entityId',a.main_entity_id,'revision',a.story_revision::text,
        'sourceId',a.source_id,'reference','item:'||a.id,'provider','atlas',
        'observedAt',floor(extract(epoch from a.occurred_at)*1000),
        'publishedAt',floor(extract(epoch from a.created_at)*1000),
        'availableAt',floor(extract(epoch from greatest(a.updated_at,a.occurred_at,a.created_at))*1000),
        'text',a.title) order by a.occurred_at desc,a.id)
      from (select p.*,i.created_at,i.updated_at,i.story_revision,s.source_id from atlas.public_story_items p
        join atlas.entity_items i on i.id=p.id
        join atlas.item_edition_origins s on s.item_id=p.id and s.entity_id=p.main_entity_id
        where p.main_entity_id=c.main_entity_id and p.occurred_at<c.occurred_at
          and i.updated_at<=now() and i.created_at<=now()
          and floor(extract(epoch from p.occurred_at)*1000)<floor(extract(epoch from c.occurred_at)*1000)
        order by p.occurred_at desc,p.id limit 7) a
    ),'[]'::jsonb)
  ) from candidates c
$$;

create or replace view atlas.story_item_reports with (security_barrier=true) as
select p.main_entity_id entity_id,p.id item_id,i.story_revision::text revision,p.occurred_at,
       coalesce(copy.title,copy.summary,'Update') as original_title,p.image_url,
       coalesce(copy.summary,copy.title,'This update has no text.') as original_text,
       coalesce((select jsonb_agg(src.detail || jsonb_build_object('itemId',hist.id,'revision',orig.story_revision::text))
          from jsonb_array_elements(d.report->'cited') x
          join atlas.public_story_items hist on hist.id::text=x->>'itemId' and hist.main_entity_id=p.main_entity_id
          join atlas.entity_items orig on orig.id=hist.id and orig.story_revision::text=x->>'revision'
          join atlas.item_edition_origins src on src.item_id=hist.id and src.entity_id=p.main_entity_id
            and src.source_id=x->>'sourceId'
          where x->>'kind'='history' and d.revision=i.story_revision and d.entity_id=p.main_entity_id
            and atlas.item_report_valid(d.report,p.main_entity_id)
            and src.available_ms<=(d.report->>'cutoff')::bigint
       ),'[]'::jsonb) history_origins,
       o.detail || jsonb_build_object('support',coalesce((
         select jsonb_agg(a.detail order by a.available_ms,a.source_id) from atlas.item_edition_support a
           where a.item_id=p.id and a.entity_id=p.main_entity_id and a.story_revision=i.story_revision
       ),'[]'::jsonb)) origin,
       case when d.entity_id=p.main_entity_id and d.revision=i.story_revision
         and atlas.item_report_valid(d.report,p.main_entity_id) then d.report end report,
       atlas.story_report_assets(p.main_entity_id,now()) current_assets,
       atlas.story_report_assets(p.main_entity_id,coalesce(r.recorded_at,i.created_at)) item_assets
from atlas.public_story_items p join atlas.entities e on e.id=p.main_entity_id and e.status='active'
join atlas.entity_items i on i.id=p.id
cross join lateral (
  select nullif(regexp_replace(p.title,'^[[:space:]]+|[[:space:]]+$','','g'),'') title,
         nullif(regexp_replace(p.summary,'^[[:space:]]+|[[:space:]]+$','','g'),'') summary
) copy
left join atlas.item_edition_origins o on o.item_id=p.id and o.entity_id=p.main_entity_id
left join atlas.item_edition_heads h on h.item_id=p.id
left join atlas.item_editions d on d.id=h.edition_id
left join atlas.item_asset_runs r on r.item_id=p.id and r.entity_id=p.main_entity_id and r.revision=i.story_revision
  and r.status='completed';

revoke all on function atlas.publish_item_report(jsonb),atlas.pending_item_reports(bigint,bigint)
  from public,anon,authenticated,entity_worker,service_role;
grant execute on function atlas.publish_item_report(jsonb),atlas.pending_item_reports(bigint,bigint)
  to latest_update_worker;
revoke all on atlas.story_item_reports from public,anon,authenticated,latest_update_worker,entity_worker;
grant select on atlas.story_item_reports to service_role;
commit;
