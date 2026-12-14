-- squawk-ignore-file ban-drop-column
-- Revert worker code first. Once a context has been published keep the
-- additive schema, so that a neutral window cannot become evidence.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table atlas.latest_update_assets in access exclusive mode;
do $$
begin
  if exists (select 1 from atlas.latest_update_assets
      where context_kind is not null or display_name is not null or display_symbol is not null) then
    raise exception 'Cannot roll back published Latest context. Retain schema and revert the worker first.';
  end if;
end $$;

create or replace view atlas.latest_update_timeline with (security_invoker = true) as
select b.*, case when u.assets_reviewed then coalesce((
  select jsonb_agg(jsonb_build_object('asset_key',a.asset_key,'instrument_id',a.instrument_id,
    'price_window_hours',a.price_window_hours,'price_window_ends_at',a.price_window_ends_at,
    'action_kinds',a.action_kinds) order by a.ordinal)
  from atlas.latest_update_assets a where a.latest_update_id = b.id
), '[]'::jsonb) end as approved_assets
from atlas.latest_update_base b join atlas.latest_updates u on u.id = b.id
where b.published_at <= now();

alter table atlas.latest_update_assets
  drop column display_symbol,
  drop column display_name,
  drop column context_kind;
commit;
