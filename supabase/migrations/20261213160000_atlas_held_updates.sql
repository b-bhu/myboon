begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
create view atlas.latest_updates_by_asset with (security_invoker=true) as
select t.*, case when t.approved_assets is null and t.entity_slug='solana' and t.entity_type='asset'
  then array['solana']::text[]
  else array(select a.asset_key from atlas.latest_update_assets a where a.latest_update_id=t.id) end as asset_refs
from atlas.latest_update_timeline t;
revoke all on atlas.latest_updates_by_asset from public,anon,authenticated;
grant select on atlas.latest_updates_by_asset to service_role;
commit;
