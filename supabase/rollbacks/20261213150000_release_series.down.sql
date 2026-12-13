begin;
-- Fail safely if earnings have been ingested. Archive those rows before rollback.
alter table atlas.event_releases
  drop constraint event_releases_source_event_id_check,
  add constraint event_releases_source_event_id_check
    check (source_event_id ~ '^backpack:economic:[0-9a-f]{24}$'),
  drop column series_id, drop column update_id;
commit;
