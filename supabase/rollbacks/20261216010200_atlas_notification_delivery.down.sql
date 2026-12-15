-- Stop the delivery worker and disable registration first. Removes claim and receipt history.
begin;
set local lock_timeout = '3s';
revoke select on atlas.notification_candidates from notification_worker;
drop table atlas.notification_spots, atlas.notification_deliveries;
commit;
