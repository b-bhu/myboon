begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Keep the pre-review seven-day discovery rule. Reuse the public predicate
-- for both the threshold and the all-time count shown in the detail screen.
create or replace view atlas.story_recent_discovery with (security_invoker=true) as
with recent as (
  select main_entity_id, max(occurred_at) as latest_at
  from atlas.public_story_items
  where occurred_at >= now() - interval '168 hours'
  group by main_entity_id having count(*) >= 3
), page as materialized (
  select e.id,e.name,e.slug,e.type,e.card->'image'->>'url' as image,r.latest_at
  from recent r join atlas.entities e on e.id=r.main_entity_id
  where e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>''
  order by r.latest_at desc,e.id limit 20
)
select p.*, latest.development,
  (select count(*) from atlas.public_story_items i where i.main_entity_id=p.id) as event_count
from page p
cross join lateral (
  select coalesce(nullif(trim(i.summary),''),trim(i.title)) as development
  from atlas.public_story_items i where i.main_entity_id=p.id
  order by i.occurred_at desc,i.id desc limit 1
) latest;
revoke all on atlas.story_recent_discovery from public, anon, authenticated;
grant select on atlas.story_recent_discovery to service_role;

-- An unscoped development belongs to the Story's lead chart only. It stays
-- on the dated timeline for every market. A secondary chart needs an explicit
-- publication attachment and a reviewed market mapping. Never match on time.
create or replace view atlas.story_markers with (security_invoker=true) as
with updates as (
  select u.entity_id,a.asset_key,u.id,u.newest_entity_item_id,u.published_at,u.headline
  from atlas.latest_update_timeline t join atlas.latest_updates u on u.id=t.id
  join atlas.latest_update_assets a on a.latest_update_id=u.id
  union all
  select u.entity_id,'solana',u.id,u.newest_entity_item_id,u.published_at,u.headline
  from atlas.latest_update_timeline t join atlas.latest_updates u on u.id=t.id
  where not u.assets_reviewed and t.entity_slug='solana' and t.entity_type='asset'
)
select m.entity_id,m.symbol,p.*
from atlas.entity_markets m
cross join lateral (
  select coalesce(i.occurred_at,u.published_at) as occurred_at,
    case when u.id is null then 'development:'||i.id else 'update:'||u.id end as marker_id,
    i.id as development_id,u.id as update_id,coalesce(u.headline,nullif(trim(i.summary),''),i.title) as marker_text
  from (select * from atlas.public_story_items where main_entity_id=m.entity_id) i
  full join (select * from updates where entity_id=m.entity_id and asset_key=case m.symbol
    when 'BTC' then 'bitcoin' when 'ETH' then 'ethereum' when 'SOL' then 'solana' when 'HYPE' then 'hyperliquid' end) u
    on i.id=u.newest_entity_item_id
  where u.id is not null or not exists (
    select 1 from atlas.entity_markets lead
    where lead.entity_id=m.entity_id and lead.rank<m.rank
  )
) p;
commit;
