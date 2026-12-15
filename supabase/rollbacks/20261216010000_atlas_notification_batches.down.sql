-- squawk-ignore-file ban-drop-table, ban-drop-view
-- Only empty, unused notification schema can be removed. Revert code first.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table atlas.notification_events in access exclusive mode;
do $$ begin
  if exists (select from atlas.notification_events) then
    raise exception 'Retain live notification data and roll back code only';
  end if;
end $$;
drop view if exists atlas.notification_candidates;
drop table if exists atlas.notification_events;
drop table if exists atlas.notification_completions;
drop table if exists atlas.notification_batches;
commit;
