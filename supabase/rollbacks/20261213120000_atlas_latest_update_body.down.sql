-- squawk-ignore-file ban-drop-column, ban-drop-view, ban-drop-constraint, adding-not-nullable-field, require-concurrent-index-deletion
-- Roll back the readers and writer first. Restore the old shape only under a bounded lock,
-- after proving none of the removed columns hold new-format data.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table atlas.latest_updates in access exclusive mode;
do $$
begin
  if exists (select 1 from atlas.latest_updates where body is not null) then
    raise exception 'Cannot roll back while body-format latest updates exist';
  end if;
end $$;

drop view atlas.latest_update_timeline;
drop index atlas.latest_updates_live_cursor_idx;
alter table atlas.latest_updates
  drop constraint latest_updates_editorial_shape,
  drop constraint latest_updates_price_window,
  drop constraint latest_updates_actions,
  alter column what_happened set not null,
  alter column how_we_got_here set not null,
  alter column what_to_watch set not null,
  drop column action_kinds,
  drop column price_window_hours,
  drop column price_window_ends_at,
  drop column body;
commit;
