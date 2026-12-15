-- squawk-ignore-file ban-drop-table
-- Only empty, unused notification schema can be removed. Revert code first.
-- Stop the delivery worker and disable registration first. Removes claim and receipt history.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table atlas.notification_deliveries in access exclusive mode;
do $$ begin
  if exists (select from atlas.notification_deliveries) then
    raise exception 'Retain live notification data and roll back code only';
  end if;
end $$;
revoke select on atlas.notification_candidates from notification_worker;
drop table atlas.notification_spots, atlas.notification_deliveries;
commit;
