begin;
set local lock_timeout = '3s';
drop view if exists atlas.notification_candidates;
drop table if exists atlas.notification_events;
drop table if exists atlas.notification_completions;
drop table if exists atlas.notification_batches;
commit;
