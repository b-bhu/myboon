-- squawk-ignore-file ban-drop-function
-- Rollback of 20261202140000 (#979): drop atlas.admin_merge_entities and its execute grant. Only the
-- function goes: the #959 table atlas.admin_actions, its log view and functions, #977's move function
-- and #978's re-run function and admin_undo stay. Merges already made are not reverted here: undo
-- them through the API first (POST /internal/atlas/actions/<id>/undo) if they must be undone.
-- No table grants change. Idempotent: safe to rerun, and safe if the up never ran.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists atlas.admin_merge_entities(text, text, text, text);

commit;
