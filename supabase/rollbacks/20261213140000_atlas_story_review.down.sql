-- squawk-ignore-file ban-drop-view, ban-drop-table, ban-drop-column, ban-drop-function, require-concurrent-index-deletion
-- Rollback only, after consumers are removed. Keep the teardown atomic under bounded locks.
-- After any decisions or new ingestion, keep the visibility views installed. Roll back
-- discovery only by disabling pagination in the API while retaining public_story_items.
-- A full teardown is safe only on a pristine, never activated installation.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table atlas.entity_items,atlas.story_switch in access exclusive mode;
do $$ begin
  if exists(select 1 from atlas.story_switch where reviewed)
    or exists(select 1 from atlas.story_review_audit)
    or exists(select 1 from atlas.entity_items where not story_legacy)
    then raise exception 'Retain Story visibility protections'; end if;
end $$;
drop function atlas.activate_story_reviews(text),atlas.review_story(uuid,bigint,text,boolean,text);
drop view atlas.story_reconciliation,atlas.story_markers,atlas.story_discovery;
drop view atlas.public_story_items;
drop view atlas.story_candidates;
drop trigger invalidate_story_review on atlas.entity_items;
drop function atlas.invalidate_story_review();
drop table atlas.story_switch,atlas.story_review_audit;
drop index atlas.story_public_order;
alter table atlas.entity_items drop column story_legacy,drop column story_automated,drop column story_override,
  drop column story_reason,drop column story_reviewed_at,drop column story_revision;
commit;
