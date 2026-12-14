begin;
set local lock_timeout = '3s';
-- Backpack event hashes change with clock corrections. The existing
-- entity/date/title key still resolves corrected times to the same release.
alter table atlas.event_releases
  drop constraint event_releases_source_event_id_check,
  add constraint event_releases_source_event_id_check
    check (source_event_id ~ '^backpack:(economic|earnings):[0-9a-f]{24}$'),
  add column series_id text generated always as (split_part(source_event_id, ':', 2)) stored,
  add column update_id uuid references atlas.latest_updates(id) on delete set null;
alter table atlas.event_releases add constraint release_occurrence_unique
  unique (entity_id, series_id, source_event_id);
create index release_series_history on atlas.event_releases (entity_id, series_id, release_date desc);
commit;
