begin;
set local lock_timeout = '3s';
drop table if exists atlas.notification_challenges, atlas.notification_devices;
revoke usage on schema atlas from notification_worker;
-- Keep the externally provisioned role and login intact.
commit;
