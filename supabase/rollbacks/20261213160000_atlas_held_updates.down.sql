-- squawk-ignore-file ban-drop-view
-- Rollback only, after consumers are removed. Keep the teardown atomic under bounded locks.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
drop view atlas.latest_updates_by_asset;
commit;
