-- squawk-ignore-file ban-drop-function
-- Rollback of 20261202113000 (#977): drop atlas.admin_move_item and its execute grant. Only the
-- function goes: the #959 table atlas.admin_actions, its log view and functions stay, and moves
-- already logged there are not undone by this file. No table grants change.
-- Idempotent: safe to rerun, and safe if the up never ran.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists atlas.admin_move_item(text, uuid, text, text);

commit;
