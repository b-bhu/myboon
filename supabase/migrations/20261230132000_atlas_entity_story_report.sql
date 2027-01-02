begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- Entity Manager can project its accepted copy into the existing reader. It
-- cannot supply a draft or publish on behalf of a Market Analyst correction.
create function atlas.publish_entity_story(target uuid, expected bigint, context_item uuid, expected_title text)
returns text language sql volatile security definer set search_path='' set lock_timeout='5s' as $$
  with eligible as (
    select p.id,p.main_entity_id,p.signal_id,p.title,p.summary,i.story_revision::text revision,
      floor(extract(epoch from p.occurred_at)*1000) event_ms,
      floor(extract(epoch from i.created_at)*1000) recorded_ms,
      floor(extract(epoch from greatest(i.updated_at,i.created_at,p.occurred_at,s.created_at,s.occurred_at))*1000) available_ms
    from atlas.live_story_items p
    join atlas.entity_items i on i.id=p.id
    join atlas.item_signals l on l.item_id=p.id and l.signal_id=p.signal_id and l.role='origin'
    join atlas.signals s on s.signal_id=l.signal_id
    where p.id in (target,context_item)
      -- A correction may retain the old signal. Never attribute it to that source.
      and i.story_revision=1
      and greatest(i.created_at,i.updated_at,s.created_at,s.occurred_at)<=now()
      and least(i.created_at,p.occurred_at,s.created_at,s.occurred_at)>='1970-01-01T00:00:00.001Z'
      and length(s.signal_id) between 1 and 181 and s.source ~ '^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,100}$'
      and length(trim(p.title)) between 1 and 900 and p.title !~* 'https?://|<[^>]*>|[[:cntrl:]]'
  ), copy as (
    select t.*, 'item:'||t.id||':'||t.revision self_id,
      case when h.id is not null then jsonb_build_object(
        'kind','history','id','history:'||h.id,'itemId',h.id,'entityId',h.main_entity_id,'revision',h.revision,
        'sourceId',h.signal_id,'reference','item:'||h.id,'provider','atlas','text',h.title,
        'observedAt',h.event_ms,'publishedAt',h.recorded_ms,'availableAt',h.available_ms)
      end history
    from eligible t left join eligible h on h.id=context_item and h.title=expected_title
      and h.main_entity_id=t.main_entity_id and h.event_ms<t.event_ms
    where t.id=target and t.revision=expected::text
      and length(trim(t.summary)) between 1 and 900 and t.summary !~* 'https?://|<[^>]*>|[[:cntrl:]]'
  )
  select coalesce((
    select atlas.publish_item_report(jsonb_build_object(
      'itemId',id,'entityId',main_entity_id,'revision',revision,'sourceIds',jsonb_build_array(signal_id),
      'promptVersion','feed-item-v1','eventAt',event_ms,'recordedAt',recorded_ms,
      'cutoff',floor(extract(epoch from now())*1000),
      'headline',title,'summary',summary,
      'cited',case when history is null then '[]'::jsonb else jsonb_build_array(history) end,
      'claims',jsonb_build_array(
        jsonb_build_object('section','headline','text',title,'evidenceIds',jsonb_build_array(self_id)),
        jsonb_build_object('section','summary','text',summary,'evidenceIds',jsonb_build_array(self_id))
      ) || case when history is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
        'section','context','text',history->>'text','evidenceIds',jsonb_build_array(history->>'id'))) end
    ) || case when history is null then '{}'::jsonb else jsonb_build_object('context',history->>'text') end)
    from copy
  ),'stale')
$$;
revoke all on function atlas.publish_entity_story(uuid,bigint,uuid,text)
  from public,anon,authenticated,service_role,latest_update_worker;
grant execute on function atlas.publish_entity_story(uuid,bigint,uuid,text) to entity_worker;
commit;
