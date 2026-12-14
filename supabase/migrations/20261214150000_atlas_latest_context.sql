begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Existing rows and old workers have no context kind. Their historical
-- windows keep the original interpretation, including a null window.
alter table atlas.latest_update_assets
  add column context_kind text,
  add column display_name text,
  add column display_symbol text,
  add constraint latest_asset_context check (
    context_kind is null or (
      context_kind in ('market', 'evidence') and price_window_hours is not null
      and (context_kind <> 'market' or price_window_hours = 24)
    )
  ) not valid;

-- Preserve the existing view identity, grants, ordering and dependent views.
create or replace view atlas.latest_update_timeline with (security_invoker = true) as
select b.*, case when u.assets_reviewed then coalesce((
  select jsonb_agg(jsonb_build_object('asset_key',a.asset_key,'instrument_id',a.instrument_id,
    'price_window_hours',a.price_window_hours,'price_window_ends_at',a.price_window_ends_at,
    'action_kinds',a.action_kinds,'context_kind',a.context_kind,
    'display_name',a.display_name,'display_symbol',a.display_symbol) order by a.ordinal)
  from atlas.latest_update_assets a where a.latest_update_id = b.id
), '[]'::jsonb) end as approved_assets
from atlas.latest_update_base b join atlas.latest_updates u on u.id = b.id
where b.published_at <= now();
commit;
