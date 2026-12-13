-- squawk-ignore-file renaming-object, ban-drop-view, ban-drop-table, ban-drop-column
-- Rollback only, after consumers are removed. Keep the teardown atomic under bounded locks.
-- Roll back the Story projections first. Refuse to discard editorial history.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table atlas.entity_assets, atlas.latest_updates in access exclusive mode;
do $$ begin
  if exists(select 1 from atlas.latest_updates where assets_reviewed) or exists(select 1 from atlas.entity_assets)
  then raise exception 'Preserve editorial history: disable the pass and retain additive schema'; end if;
end $$;
drop view atlas.latest_update_timeline;
alter view atlas.latest_update_base rename to latest_update_timeline;
drop table atlas.latest_update_assets, atlas.entity_assets;
alter table atlas.latest_updates drop column assets_reviewed;
alter table atlas.entities drop column assets_revision;
commit;
