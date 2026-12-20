begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Mirror Latest eligibility without traversing the caller-rights timeline views.
create or replace view atlas.notification_candidates as
select n.batch_id, n.update_id, e.slug as slug, n.development_id,
       n.importance, n.audience, n.headline, n.body, u.published_at, c.completed_at
from atlas.notification_events n
join atlas.notification_completions c on c.batch_id = n.batch_id
join atlas.latest_updates u on u.id = n.update_id
join atlas.entities e on e.id = u.entity_id
where n.audience in ('general','followers')
  and u.visibility = 'live' and e.status = 'active'
  and isfinite(u.published_at) and u.published_at <= now()
  and u.headline ~ '[^[:space:]]' and u.headline = n.headline
  and e.slug ~ '[^[:space:]]' and e.name ~ '[^[:space:]]' and e.type ~ '[^[:space:]]'
  and (u.body is not null or (u.what_happened ~ '[^[:space:]]'
    and u.how_we_got_here ~ '[^[:space:]]' and u.what_to_watch ~ '[^[:space:]]'))
  and starts_with(coalesce(u.body, concat_ws(E'\n\n', u.what_happened, u.how_we_got_here, u.what_to_watch)), n.body);

-- Fail the transaction if the restricted role cannot run the history read.
-- Planning alone checks object access without reading a user's alert history.
set local role notification_worker;
explain (costs off)
select d.id from atlas.notification_deliveries d
join atlas.notification_devices device using (installation, owner_id)
where d.installation = 'permission-check' and d.owner_id = 'permission-check'
  and device.key_hash = 'permission-check' and d.accepted_at is not null and not d.hidden
  and (d.data->>'kind' <> 'latest' or exists (
    select 1 from atlas.notification_candidates c where c.update_id::text = d.data->>'updateId'))
order by d.accepted_at desc, d.id desc limit 100;
reset role;
commit;