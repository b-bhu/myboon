-- squawk-ignore-file ban-drop-function
-- Disable ENTITY_MANAGER_STORY_EDITOR before removing its single write entry point.
-- Existing editions, source links, receipts and legacy publication remain intact.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
drop function if exists atlas.publish_entity_story(uuid,bigint,uuid,text);
commit;
