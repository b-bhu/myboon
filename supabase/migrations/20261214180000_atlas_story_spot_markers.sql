begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Keep global spot identity separate from perpetual symbols and legacy pools.
-- Only the lead asset gets developments without an explicit publication link.
create view atlas.story_spot_markers with (security_invoker=true) as
with updates as (
  select u.entity_id,a.asset_key,u.id,u.newest_entity_item_id,u.published_at,u.headline
  from atlas.latest_update_timeline t
  join atlas.latest_updates u on u.id=t.id and u.assets_reviewed
  join atlas.latest_update_assets a on a.latest_update_id=u.id
    and a.instrument_id='coin:'||a.asset_key
)
select a.entity_id,'coin:'||a.asset_key as symbol,p.*
from atlas.entity_assets a
cross join lateral (
  select coalesce(i.occurred_at,u.published_at) as occurred_at,
    case when u.id is null then 'development:'||i.id else 'update:'||u.id end as marker_id,
    i.id as development_id,u.id as update_id,coalesce(u.headline,nullif(trim(i.summary),''),i.title) as marker_text
  from (select * from atlas.public_story_items where main_entity_id=a.entity_id) i
  full join (select * from updates where entity_id=a.entity_id and asset_key=a.asset_key) u
    on i.id=u.newest_entity_item_id
  where u.id is not null or not exists (
    select 1 from atlas.entity_assets lead
    where lead.entity_id=a.entity_id and lead.rank<a.rank
  )
) p;

revoke all on atlas.story_spot_markers from public,anon,authenticated;
grant select on atlas.story_spot_markers to service_role;
commit;
