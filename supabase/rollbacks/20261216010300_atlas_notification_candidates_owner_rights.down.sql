-- Restore the original timeline-backed view without changing grants or data.
-- The worker may again lack access through the caller-rights timeline.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create or replace view atlas.notification_candidates as
select n.batch_id, n.update_id, t.entity_slug as slug, n.development_id,
       n.importance, n.audience, n.headline, n.body, t.published_at, c.completed_at
from atlas.notification_events n
join atlas.notification_completions c on c.batch_id = n.batch_id
join atlas.latest_update_timeline t on t.id = n.update_id
where n.audience in ('general', 'followers') and t.headline = n.headline
  and starts_with(t.body, n.body);
commit;
