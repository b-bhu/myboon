-- #977 Internal API (B) Part 2a (D60): move an active entity item onto another entity, undoable
-- with the existing #959 undo. Creates only atlas.admin_move_item; it does not alter or drop the
-- #959 table, view or functions, and adds no table grants. action 'move_item' is already allowed
-- by the #959 admin_actions check constraint.
--   atlas.admin_move_item(p_caller, p_item_id, p_to_slug, p_reason)
--     One transaction: lock the item and the target entity for update, check the rules, set
--     entity_items.main_entity_id, append one atlas.admin_actions row, return it.
--     target holds {item_id, to, from: {id, slug}} (from = the source entity), params
--     {item_id, to}, and before/after hold only that item row under atlas.entity_items keyed by
--     its id — the shape #959 atlas.admin_undo already restores. Soft deletes only: nothing deletes.
--     Rules: item status must be 'active'; target status 'active' or 'proposed'; not already on
--     the target; the target must not already have an item for the same signal_id (the partial
--     unique index entity_items_signal_id_main_entity_id_key). Cross-type moves are allowed.
--     MBA00 bad input -> 400, MBA04 unknown item or slug -> 404, MBA09 rule broken -> 409;
--     the internal API maps these. Same function contract as #959: security definer,
--     set search_path = '' and timezone = 'UTC', owned by the migration role; execute revoked
--     from public/anon/authenticated and granted only to service_role.
-- Rollback: supabase/rollbacks/20261202113000_atlas_admin_move_item.down.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function atlas.admin_move_item(p_caller text, p_item_id uuid, p_to_slug text, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_item atlas.entity_items;
  v_after atlas.entity_items;
  v_target atlas.entities;
  v_source atlas.entities;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_item_id is null then
    raise exception 'item_id is required' using errcode = 'MBA00';
  end if;
  if p_to_slug is null or btrim(p_to_slug) = '' then
    raise exception 'to slug is required' using errcode = 'MBA00';
  end if;

  select * into v_item from atlas.entity_items where id = p_item_id for update;
  if not found then
    raise exception 'entity item % not found', p_item_id using errcode = 'MBA04';
  end if;
  select * into v_target from atlas.entities where slug = p_to_slug for update;
  if not found then
    raise exception 'entity "%" not found', p_to_slug using errcode = 'MBA04';
  end if;

  if v_item.status <> 'active' then
    raise exception 'entity item % is %, not active', v_item.id, v_item.status using errcode = 'MBA09';
  end if;
  if v_target.status not in ('active', 'proposed') then
    raise exception 'entity "%" is %, not active or proposed', v_target.slug, v_target.status using errcode = 'MBA09';
  end if;
  if v_item.main_entity_id = v_target.id then
    raise exception 'entity item % is already on entity "%"', v_item.id, v_target.slug using errcode = 'MBA09';
  end if;
  if v_item.signal_id is not null and exists (
    select 1 from atlas.entity_items e
     where e.signal_id = v_item.signal_id
       and e.main_entity_id = v_target.id
  ) then
    raise exception 'entity "%" already has an item for the signal of item %', v_target.slug, v_item.id using errcode = 'MBA09';
  end if;

  select * into v_source from atlas.entities where id = v_item.main_entity_id;

  update atlas.entity_items set main_entity_id = v_target.id
    where id = v_item.id
    returning * into v_after;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
  values (p_caller, 'move_item',
          jsonb_build_object('item_id', v_item.id, 'to', v_target.slug,
                             'from', jsonb_build_object('id', v_source.id, 'slug', v_source.slug)),
          jsonb_build_object('item_id', v_item.id, 'to', v_target.slug),
          p_reason,
          jsonb_build_object('atlas.entity_items', jsonb_build_object(v_item.id::text, to_jsonb(v_item))),
          jsonb_build_object('atlas.entity_items', jsonb_build_object(v_item.id::text, to_jsonb(v_after))))
  returning * into v_row;
  return v_row;
end $$;

revoke all on function atlas.admin_move_item(text, uuid, text, text) from public, anon, authenticated;
grant execute on function atlas.admin_move_item(text, uuid, text, text) to service_role;

commit;
