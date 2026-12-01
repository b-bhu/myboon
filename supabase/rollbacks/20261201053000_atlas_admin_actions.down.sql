-- squawk-ignore-file ban-drop-table, ban-drop-function, ban-drop-view
-- Rollback of 20261201053000 (#959): drop the admin action functions, the log view and the
-- append-only atlas.admin_actions table. Entity changes made through the actions stay as they
-- are (undo them through the API first if needed). The log rows are not in git: export
-- atlas.admin_actions before running this if they must be kept.
-- Idempotent: safe to rerun, and safe if the up never ran.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists atlas.admin_undo(text, bigint, text);
drop function if exists atlas.admin_review_entity(text, text, text, text);
drop function if exists atlas.admin_edit_entity(text, text, jsonb, text);
drop function if exists atlas.admin_check_input(text, text);
drop view if exists atlas.admin_actions_log;
drop table if exists atlas.admin_actions;
drop function if exists atlas.admin_actions_guard();

commit;
