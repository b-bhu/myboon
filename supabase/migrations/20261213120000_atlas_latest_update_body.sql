-- squawk-ignore-file ban-drop-not-null, prefer-bigint-over-int, require-concurrent-index-creation
-- #1220. A shape check replaces the individual NOT NULLs. Hours are bounded to one week.
-- Build the partial index atomically with the schema change under the same bounded DDL lock.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

alter table atlas.latest_updates
  add column body text,
  add column price_window_hours integer,
  add column price_window_ends_at timestamptz,
  add column action_kinds text[] not null default '{}',
  alter column what_happened drop not null,
  alter column how_we_got_here drop not null,
  alter column what_to_watch drop not null,
  add constraint latest_updates_editorial_shape check (
    (body is null and what_happened is not null and how_we_got_here is not null
      and what_to_watch is not null and price_window_hours is null and cardinality(action_kinds) = 0)
    or (body is not null and body ~ '[^[:space:]]' and what_happened is null
      and how_we_got_here is null and what_to_watch is null)
  ) not valid,
  add constraint latest_updates_price_window check (
    (price_window_hours is null and price_window_ends_at is null)
    or (price_window_hours is not null and price_window_hours between 1 and 168
      and price_window_ends_at is not null and isfinite(price_window_ends_at)
      and price_window_ends_at = date_trunc('hour', price_window_ends_at, 'UTC')
      and price_window_ends_at <= published_at)
  ) not valid,
  add constraint latest_updates_actions check (
    cardinality(action_kinds) <= 3 and action_kinds <@ array['swap','spot','perps']::text[]
  ) not valid;

create index latest_updates_live_cursor_idx on atlas.latest_updates (published_at desc, id desc)
  where visibility = 'live';

-- Apply eligibility before the limit. The client can page through long runs of retired entities
-- in one read. No source links, model output metadata or provider payloads belong in this view.
create view atlas.latest_update_timeline with (security_invoker = true) as
select u.id, u.headline, u.published_at, u.price_window_hours, u.price_window_ends_at, u.action_kinds,
       coalesce(u.body, concat_ws(E'\n\n', u.what_happened, u.how_we_got_here, u.what_to_watch)) as body,
       e.slug as entity_slug, e.name as entity_name, e.type as entity_type
  from atlas.latest_updates u join atlas.entities e on e.id = u.entity_id
 where u.visibility = 'live' and e.status = 'active'
   and u.headline ~ '[^[:space:]]' and isfinite(u.published_at)
   and e.slug ~ '[^[:space:]]' and e.name ~ '[^[:space:]]' and e.type ~ '[^[:space:]]'
   and (u.body is not null or (u.what_happened ~ '[^[:space:]]'
        and u.how_we_got_here ~ '[^[:space:]]' and u.what_to_watch ~ '[^[:space:]]'));

revoke all on atlas.latest_update_timeline from public, anon, authenticated;
grant select on atlas.latest_update_timeline to service_role;

commit;

-- Release the exclusive lock before scanning existing rows.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
alter table atlas.latest_updates
  validate constraint latest_updates_editorial_shape,
  validate constraint latest_updates_price_window,
  validate constraint latest_updates_actions;
commit;
