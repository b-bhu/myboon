-- squawk-ignore-file prefer-bigint-over-int, renaming-object
-- The original public view name is recreated within the same transaction.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create table atlas.entity_assets (
  entity_id uuid not null references atlas.entities(id) on delete cascade,
  asset_key text not null check (asset_key ~ '^[a-z0-9-]{1,64}$'),
  rank integer not null check (rank between 1 and 3),
  reason text not null check (length(trim(reason)) between 1 and 500),
  set_by text not null check (set_by in ('identity','model','manual')),
  pinned boolean not null default false,
  primary key (entity_id, asset_key), unique (entity_id, rank)
);
alter table atlas.entities add column assets_revision text;
alter table atlas.latest_updates add column assets_reviewed boolean not null default false;
create table atlas.latest_update_assets (
  latest_update_id uuid not null references atlas.latest_updates(id) on delete cascade,
  ordinal integer not null check (ordinal between 1 and 3),
  asset_key text not null check (asset_key ~ '^[a-z0-9-]{1,64}$'),
  instrument_id text,
  price_window_hours integer,
  price_window_ends_at timestamptz,
  action_kinds text[] not null default '{}' check (
    cardinality(action_kinds) <= 3 and action_kinds <@ array['swap','spot','perps']::text[]),
  primary key (latest_update_id, asset_key), unique (latest_update_id, ordinal),
  check ((price_window_hours is null and price_window_ends_at is null) or
         (instrument_id is not null and price_window_hours is not null and price_window_hours between 1 and 168
          and price_window_ends_at is not null and isfinite(price_window_ends_at)
          and price_window_ends_at = date_trunc('hour', price_window_ends_at, 'UTC')))
);

alter table atlas.entity_assets enable row level security;
alter table atlas.latest_update_assets enable row level security;
revoke all on atlas.entity_assets, atlas.latest_update_assets from public, anon, authenticated, service_role;
grant select (assets_revision), update (assets_revision) on atlas.entities to entity_worker;
grant select (merged_into_id) on atlas.entity_items to entity_worker;
grant select, insert, delete on atlas.entity_assets to entity_worker;
grant select on atlas.entity_assets to latest_update_worker, service_role;
grant select, insert on atlas.latest_update_assets to latest_update_worker;
grant select on atlas.latest_update_assets to service_role;
create policy asset_worker_read on atlas.entity_assets for select to entity_worker, latest_update_worker, service_role using (true);
create policy asset_worker_create on atlas.entity_assets for insert to entity_worker with check (true);
create policy asset_worker_replace on atlas.entity_assets for delete to entity_worker using (not pinned);
create policy post_asset_read on atlas.latest_update_assets for select to latest_update_worker, service_role using (true);
create policy post_asset_create on atlas.latest_update_assets for insert to latest_update_worker with check (
  exists (select 1 from atlas.latest_updates u where u.id = latest_update_id and u.assets_reviewed
    and (atlas.latest_update_assets.price_window_ends_at is null or atlas.latest_update_assets.price_window_ends_at <= u.published_at))
);

-- Null denotes legacy posts, [] an explicitly text-only decision. Keep the original view
-- available for rollback and for old clients during a rolling deployment.
alter view atlas.latest_update_timeline rename to latest_update_base;
create view atlas.latest_update_timeline with (security_invoker = true) as
select b.*, case when u.assets_reviewed then coalesce((
  select jsonb_agg(jsonb_build_object('asset_key',a.asset_key,'instrument_id',a.instrument_id,
    'price_window_hours',a.price_window_hours,'price_window_ends_at',a.price_window_ends_at,
    'action_kinds',a.action_kinds) order by a.ordinal)
  from atlas.latest_update_assets a where a.latest_update_id = b.id
), '[]'::jsonb) end as approved_assets
from atlas.latest_update_base b join atlas.latest_updates u on u.id = b.id
where b.published_at <= now();
revoke all on atlas.latest_update_timeline from public, anon, authenticated;
grant select on atlas.latest_update_timeline to service_role;
commit;
