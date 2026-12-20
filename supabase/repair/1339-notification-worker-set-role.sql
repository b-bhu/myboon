-- Manual prerequisite for 20261216010300 on managed Postgres 17 only.
-- After 20261216010100, run as the postgres migration owner with role admin
-- rights if SET LOCAL ROLE notification_worker is unavailable. This is a
-- cluster-wide grant. Existing hosted membership must remain unchanged.
-- The original manual grant omitted INHERIT. New grants need SET only.
do $$
begin
  if not pg_has_role('postgres', 'notification_worker', 'SET') then
    grant notification_worker to postgres with inherit false, set true;
  end if;
end $$;
