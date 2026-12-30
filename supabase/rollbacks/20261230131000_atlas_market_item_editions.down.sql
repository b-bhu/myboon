begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- Disable market handoff before reverting the editor. The V4 isolation
-- policy, provenance, receipts and historical editions remain in place.
create or replace function atlas.publish_item_report(payload jsonb) returns text
language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  i atlas.entity_items; prev bigint; eid uuid; digest text;
begin
  select * into i from atlas.entity_items where id=(payload->>'itemId')::uuid for update;
  if not found or i.main_entity_id::text is distinct from payload->>'entityId'
      or i.story_revision::text is distinct from payload->>'revision'
      or to_jsonb(i)->>'replay_batch_id' is not null
      or payload->'sourceIds' is distinct from jsonb_build_array(i.signal_id)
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
    select p.*,i.created_at,i.story_revision from atlas.public_story_items p
    join atlas.entities e on e.id=p.main_entity_id and e.status='active'
    join atlas.entity_items i on i.id=p.id
    left join atlas.item_edition_attempts t on t.item_id=i.id and t.revision=i.story_revision
    join atlas.signals original on original.signal_id=p.signal_id
      and greatest(original.occurred_at,original.created_at)<=now()
    where to_jsonb(i)->>'replay_batch_id' is null and i.created_at<=now()
      and p.occurred_at>=now()-least(greatest(window_hours,1),720)*interval '1 hour'
      and not exists(select from atlas.item_edition_heads h join atlas.item_editions d on d.id=h.edition_id
        where h.item_id=p.id and d.revision>=i.story_revision)
    order by t.started_at nulls first,p.occurred_at desc,p.id limit least(greatest(batch_limit,0),100)
  )
  select jsonb_build_object(
    'item',jsonb_build_object('itemId',c.id,'entityId',c.main_entity_id,'revision',c.story_revision::text,
      'eventAt',floor(extract(epoch from c.occurred_at)*1000),'recordedAt',floor(extract(epoch from c.created_at)*1000),
      'headline',c.title,'summary',c.summary,'sourceIds',jsonb_build_array(c.signal_id)),
    'currentRevision',c.story_revision::text,'cutoff',floor(extract(epoch from now())*1000),
    'instruments','[]'::jsonb,'evidence',coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind','history','id','history:'||a.id,'itemId',a.id,'entityId',a.main_entity_id,'revision',a.story_revision::text,
        'sourceId',a.signal_id,'reference','item:'||a.id,'provider','atlas',
        'observedAt',floor(extract(epoch from a.occurred_at)*1000),
        'publishedAt',floor(extract(epoch from a.created_at)*1000),
        'availableAt',floor(extract(epoch from greatest(a.updated_at,a.occurred_at,a.created_at))*1000),
        'text',a.title) order by a.occurred_at desc,a.id)
      from (select p.*,i.created_at,i.updated_at,i.story_revision from atlas.public_story_items p
        join atlas.entity_items i on i.id=p.id
        join atlas.signals s on s.signal_id=p.signal_id and greatest(s.occurred_at,s.created_at)<=now()
        where p.main_entity_id=c.main_entity_id and p.occurred_at<c.occurred_at and p.signal_id is not null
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
       coalesce((select jsonb_agg(jsonb_build_object('itemId',hist.id,'revision',orig.story_revision::text,
          'sourceId',src.signal_id,'provider',src.source,'reference',src.link,
          'publishedAt',floor(extract(epoch from coalesce(src.occurred_at,src.created_at))*1000),
          'availableAt',floor(extract(epoch from greatest(src.created_at,src.occurred_at))*1000)))
          from jsonb_array_elements(d.report->'cited') x
          join atlas.public_story_items hist on hist.id::text=x->>'itemId' and hist.main_entity_id=p.main_entity_id
          join atlas.entity_items orig on orig.id=hist.id and orig.story_revision::text=x->>'revision'
          join atlas.signals src on src.signal_id=hist.signal_id and src.signal_id=x->>'sourceId'
          where x->>'kind'='history' and d.revision=i.story_revision and d.entity_id=p.main_entity_id
            and atlas.item_report_valid(d.report,p.main_entity_id)
            and greatest(src.created_at,src.occurred_at)<=to_timestamp((d.report->>'cutoff')::double precision/1000)
       ),'[]'::jsonb) history_origins,
       (select jsonb_build_object('sourceId',s.signal_id,'provider',s.source,'reference',s.link,
          'publishedAt',floor(extract(epoch from coalesce(s.occurred_at,s.created_at))*1000),
          'availableAt',floor(extract(epoch from greatest(s.created_at,s.occurred_at))*1000))
          from atlas.signals s where s.signal_id=p.signal_id and greatest(s.created_at,s.occurred_at)<=now()) origin,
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
left join atlas.item_edition_heads h on h.item_id=p.id
left join atlas.item_editions d on d.id=h.edition_id
left join atlas.item_asset_runs r on r.item_id=p.id and r.entity_id=p.main_entity_id and r.revision=i.story_revision
  and r.status='completed';

-- Only the private helper views introduced by this migration are removed.
-- Their public view and worker functions were restored in place above.
-- squawk-ignore ban-drop-view
drop view atlas.item_edition_support, atlas.item_edition_origins;
commit;
