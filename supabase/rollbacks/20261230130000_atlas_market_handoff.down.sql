-- Roll back the editor migration first. Keep the immutable handoff,
-- evidence, claims and V4 exclusion for audit and safe rollback reads.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
revoke all on atlas.market_handoffs,atlas.item_event_claims,atlas.market_item_evidence from entity_worker,market_analyst_worker;
revoke select(story_revision) on atlas.entity_items from entity_worker;
revoke all on function atlas.market_handoff_identity(text),atlas.correct_market_story(uuid,text,text,text,text) from entity_worker;
commit;
