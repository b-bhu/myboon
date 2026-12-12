-- squawk-ignore-file ban-drop-function, ban-drop-constraint, constraint-missing-not-valid
-- Rollback of 20261212000000 (#1198): drop atlas.admin_create_entity and its execute grant, and
-- restore the six-value atlas.admin_actions check. The #959 table, view and functions, #977's
-- move function, #978's re-run function, #979's merge function and atlas.admin_undo stay. Log
-- rows are never deleted, so the rollback refuses with a clear message when a create_entity row
-- exists: keep the log and the seven-value check in that case (DB Guy call on the issue before
-- any further step). Idempotent: safe to rerun, and safe if the up never ran.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists atlas.admin_create_entity(text, text, text, text, text, text[], text);

do $d$ begin
  if to_regclass('atlas.admin_actions') is not null then
    if exists (select 1 from atlas.admin_actions where action = 'create_entity') then
      raise exception 'atlas.admin_actions has create_entity log rows and nothing is ever deleted; keep the seven-value action check instead of rolling back';
    end if;
    alter table atlas.admin_actions drop constraint admin_actions_action_check;
    alter table atlas.admin_actions
      add constraint admin_actions_action_check
      check (action in ('edit_entity', 'merge_entities', 'move_item', 'review_entity', 'rerun_signal', 'undo')) not valid;
    alter table atlas.admin_actions validate constraint admin_actions_action_check;
  end if;
end $d$;

commit;
