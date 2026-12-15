-- squawk-ignore-file prefer-bigint-over-int
-- Bounded application values, never sequence IDs.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Append-only. The producer never scans historical publications to populate these rows.
create table atlas.notification_batches (
  id uuid primary key,
  started_at timestamptz not null default now(),
  recover_after timestamptz not null
);
create table atlas.notification_completions (
  batch_id uuid primary key references atlas.notification_batches(id) on delete cascade,
  completed_at timestamptz not null default now()
);
create table atlas.notification_events (
  batch_id uuid not null references atlas.notification_batches(id) on delete cascade,
  update_id uuid primary key references atlas.latest_updates(id) on delete cascade,
  development_id text not null,
  importance integer check (importance between 1 and 100),
  audience text check (audience in ('general', 'followers', 'none')),
  headline text check (length(btrim(headline)) between 1 and 100),
  body text check (length(btrim(body)) between 1 and 180),
  check (num_nonnulls(importance, audience, headline, body) in (0, 4))
);
create index notification_events_by_batch on atlas.notification_events(batch_id);
create index notification_completions_by_time on atlas.notification_completions(completed_at);

alter table atlas.notification_batches enable row level security;
alter table atlas.notification_completions enable row level security;
alter table atlas.notification_events enable row level security;
revoke all on atlas.notification_batches, atlas.notification_completions, atlas.notification_events
  from public, anon, authenticated, service_role;
grant select, insert on atlas.notification_batches, atlas.notification_completions, atlas.notification_events
  to latest_update_worker;
create policy producer_read on atlas.notification_batches for select to latest_update_worker using (true);
create policy producer_insert on atlas.notification_batches for insert to latest_update_worker with check (true);
create policy producer_read on atlas.notification_completions for select to latest_update_worker using (true);
create policy producer_insert on atlas.notification_completions for insert to latest_update_worker with check (true);
create policy producer_read on atlas.notification_events for select to latest_update_worker using (true);
create policy producer_insert on atlas.notification_events for insert to latest_update_worker with check (true);

-- Service gets only completed candidates. Keep the publication timestamp visible to the planner
-- for latest_updates_live_cursor_idx and reapply current timeline visibility on every read.
create view atlas.notification_candidates as
select n.batch_id, n.update_id, t.entity_slug as slug, n.development_id,
       n.importance, n.audience, n.headline, n.body, t.published_at, c.completed_at
from atlas.notification_events n
join atlas.notification_completions c on c.batch_id = n.batch_id
join atlas.latest_update_timeline t on t.id = n.update_id
where n.audience in ('general', 'followers') and t.headline = n.headline
  and starts_with(t.body, n.body);
revoke all on atlas.notification_candidates from public, anon, authenticated;
grant select on atlas.notification_candidates to service_role;

commit;
