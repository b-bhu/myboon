-- #979 Internal API (B) Part 2c (D60): merge two entities of one type, retire the loser, undoable
-- with the existing generic #959 undo. Needs #977 (20261202113000) and #978 (20261202130000)
-- applied first. Creates only atlas.admin_merge_entities; it does not alter or drop the #959 table,
-- view or functions, #977's move function or #978's re-run function and undo branch, and adds no
-- table grants. action 'merge_entities' is already allowed by the #959 admin_actions check.
-- Undo: atlas.admin_undo is not changed. Every row a merge logs is a row of an atlas table keyed by
-- id, so the generic restore (every logged row must still equal its after) covers it.
--   atlas.admin_merge_entities(p_caller, p_winner_slug, p_loser_slug, p_reason)
--     One transaction. Lock both entity rows in id order (so two overlapping merges cannot
--     deadlock), then the rows it touches:
--     - entity_items on the loser with status 'active': moved to the winner (main_entity_id), unless
--       the winner already has a row for that signal_id. A clash becomes a tombstone (status
--       'merged', merged_into_id = the winner's item for that signal) and stays on the loser.
--       Tombstones already on the loser are not touched.
--     - entity_aliases on the loser: entity_id moves to the winner, same id. The (type, norm_alias)
--       key is global, so no alias can clash.
--     - entity_context on the loser: entity_id moves to the winner, unless the winner already has
--       that signal_id. A clash stays on the loser unchanged and is not logged.
--     - stories on the loser (open and closed): entity_id moves to the winner, same id. Bibhu,
--       2 Dec 2026, on PR #1001. stories_touch re-stamps updated_at on the move and on undo.
--     - entities.aliases on the winner: the loser's name, then the loser's aliases, are appended
--       in that order, skipping values already present (exact match). Winner status is unchanged.
--     - the loser becomes status 'retired'.
--     - entity_markets, latest_updates, latest_update_runs and event_releases stay on the loser;
--       their counts are in params.left_on_loser.
--     target {winner: {slug, id}, loser: {slug, id}}; params {winner: slug, loser: slug,
--     left_on_loser: {...}}; before/after hold only the rows changed, keyed by table then id (no
--     extra top-level keys). Returns the log row.
--     MBA00 bad input -> 400 (a slug missing or blank); MBA04 unknown slug -> 404; MBA09 rule
--     broken -> 409 (same entity, different types, winner retired, loser already retired). Nothing
--     changes and nothing is logged on any error. The internal API maps these.
--   Same function contract as #959: security definer, set search_path = '' and timezone = 'UTC',
--   owned by the migration role; execute revoked from public/anon/authenticated and granted only to
--   service_role. p_caller is the authenticated key name, never request input.
-- Rollback: supabase/rollbacks/20261202140000_atlas_admin_merge_entities.down.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function atlas.admin_merge_entities(p_caller text, p_winner_slug text, p_loser_slug text, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_ent atlas.entities;
  v_winner atlas.entities;
  v_loser atlas.entities;
  v_winner_after atlas.entities;
  v_loser_after atlas.entities;
  v_winner_changed boolean := false;
  v_item atlas.entity_items;
  v_item_after atlas.entity_items;
  v_clash_item_id uuid;
  v_alias atlas.entity_aliases;
  v_alias_after atlas.entity_aliases;
  v_ctx atlas.entity_context;
  v_ctx_after atlas.entity_context;
  v_story atlas.stories;
  v_story_after atlas.stories;
  v_story_before_j jsonb := '{}'::jsonb;
  v_story_after_j jsonb := '{}'::jsonb;
  v_candidates text[];
  v_aliases text[];
  v_val text;
  v_ent_before jsonb := '{}'::jsonb;
  v_ent_after jsonb := '{}'::jsonb;
  v_items_before jsonb := '{}'::jsonb;
  v_items_after jsonb := '{}'::jsonb;
  v_alias_before jsonb := '{}'::jsonb;
  v_alias_after_j jsonb := '{}'::jsonb;
  v_ctx_before jsonb := '{}'::jsonb;
  v_ctx_after_j jsonb := '{}'::jsonb;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_left jsonb;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_winner_slug is null or btrim(p_winner_slug) = '' then
    raise exception 'winner slug is required' using errcode = 'MBA00';
  end if;
  if p_loser_slug is null or btrim(p_loser_slug) = '' then
    raise exception 'loser slug is required' using errcode = 'MBA00';
  end if;

  -- Both entity rows, locked in id order whatever order the slugs came in.
  for v_ent in
    select * from atlas.entities where slug in (p_winner_slug, p_loser_slug) order by id for update
  loop
    if v_ent.slug = p_winner_slug then v_winner := v_ent; end if;
    if v_ent.slug = p_loser_slug then v_loser := v_ent; end if;
  end loop;
  if v_winner.id is null then
    raise exception 'entity "%" not found', p_winner_slug using errcode = 'MBA04';
  end if;
  if v_loser.id is null then
    raise exception 'entity "%" not found', p_loser_slug using errcode = 'MBA04';
  end if;

  if v_winner.id = v_loser.id then
    raise exception 'winner and loser are both entity "%"', p_winner_slug using errcode = 'MBA09';
  end if;
  if v_winner.type <> v_loser.type then
    raise exception 'entity "%" is % and entity "%" is %; only one type can merge', v_winner.slug, v_winner.type, v_loser.slug, v_loser.type using errcode = 'MBA09';
  end if;
  if v_winner.status = 'retired' then
    raise exception 'winner "%" is retired', v_winner.slug using errcode = 'MBA09';
  end if;
  if v_loser.status = 'retired' then
    raise exception 'loser "%" is already retired', v_loser.slug using errcode = 'MBA09';
  end if;

  -- Items: each active item on the loser moves to the winner, or tombstones into the winner's item
  -- for the same signal when that item exists (the (signal_id, main_entity_id) unique index).
  for v_item in
    select * from atlas.entity_items where main_entity_id = v_loser.id and status = 'active' order by id for update
  loop
    select i.id into v_clash_item_id from atlas.entity_items i
     where i.signal_id = v_item.signal_id and i.main_entity_id = v_winner.id
     for update;
    if v_clash_item_id is null then
      update atlas.entity_items set main_entity_id = v_winner.id where id = v_item.id returning * into v_item_after;
    else
      update atlas.entity_items set status = 'merged', merged_into_id = v_clash_item_id where id = v_item.id returning * into v_item_after;
    end if;
    v_items_before := v_items_before || jsonb_build_object(v_item.id::text, to_jsonb(v_item));
    v_items_after := v_items_after || jsonb_build_object(v_item.id::text, to_jsonb(v_item_after));
  end loop;

  -- Aliases: every alias row of the loser moves to the winner, keeping its id.
  for v_alias in
    select * from atlas.entity_aliases where entity_id = v_loser.id order by id for update
  loop
    update atlas.entity_aliases set entity_id = v_winner.id where id = v_alias.id returning * into v_alias_after;
    v_alias_before := v_alias_before || jsonb_build_object(v_alias.id::text, to_jsonb(v_alias));
    v_alias_after_j := v_alias_after_j || jsonb_build_object(v_alias.id::text, to_jsonb(v_alias_after));
  end loop;

  -- Context: a row moves unless the winner already has context for the same signal. Those stay put.
  for v_ctx in
    select * from atlas.entity_context where entity_id = v_loser.id order by id for update
  loop
    if exists (select 1 from atlas.entity_context c where c.entity_id = v_winner.id and c.signal_id = v_ctx.signal_id) then
      continue;
    end if;
    update atlas.entity_context set entity_id = v_winner.id where id = v_ctx.id returning * into v_ctx_after;
    v_ctx_before := v_ctx_before || jsonb_build_object(v_ctx.id::text, to_jsonb(v_ctx));
    v_ctx_after_j := v_ctx_after_j || jsonb_build_object(v_ctx.id::text, to_jsonb(v_ctx_after));
  end loop;

  -- Stories: every story of the loser moves to the winner, keeping its id.
  for v_story in
    select * from atlas.stories where entity_id = v_loser.id order by id for update
  loop
    update atlas.stories set entity_id = v_winner.id where id = v_story.id returning * into v_story_after;
    v_story_before_j := v_story_before_j || jsonb_build_object(v_story.id::text, to_jsonb(v_story));
    v_story_after_j := v_story_after_j || jsonb_build_object(v_story.id::text, to_jsonb(v_story_after));
  end loop;

  -- Winner aliases array: loser name first, then the loser's aliases, each only if not already there.
  v_aliases := coalesce(v_winner.aliases, '{}'::text[]);
  v_candidates := array[v_loser.name] || coalesce(v_loser.aliases, '{}'::text[]);
  for v_i in 1 .. coalesce(array_length(v_candidates, 1), 0) loop
    v_val := v_candidates[v_i];
    if v_val is not null and not coalesce(v_val = any (v_aliases), false) then
      v_aliases := v_aliases || v_val;
    end if;
  end loop;
  if v_aliases is distinct from v_winner.aliases then
    update atlas.entities set aliases = v_aliases where id = v_winner.id returning * into v_winner_after;
    v_winner_changed := true;
  end if;

  update atlas.entities set status = 'retired' where id = v_loser.id returning * into v_loser_after;

  -- Counts of what stays on the loser (not changed by this action, so not in before/after).
  v_left := jsonb_build_object(
    'entity_markets', (select count(*) from atlas.entity_markets m where m.entity_id = v_loser.id),
    'latest_updates', (select count(*) from atlas.latest_updates u where u.entity_id = v_loser.id),
    'latest_update_runs', (select count(*) from atlas.latest_update_runs r where r.entity_id = v_loser.id),
    'event_releases', (select count(*) from atlas.event_releases e where e.entity_id = v_loser.id));

  v_ent_before := jsonb_build_object(v_loser.id::text, to_jsonb(v_loser));
  v_ent_after := jsonb_build_object(v_loser.id::text, to_jsonb(v_loser_after));
  if v_winner_changed then
    v_ent_before := v_ent_before || jsonb_build_object(v_winner.id::text, to_jsonb(v_winner));
    v_ent_after := v_ent_after || jsonb_build_object(v_winner.id::text, to_jsonb(v_winner_after));
  end if;
  v_before := jsonb_build_object('atlas.entities', v_ent_before);
  v_after := jsonb_build_object('atlas.entities', v_ent_after);
  if v_items_before <> '{}'::jsonb then
    v_before := v_before || jsonb_build_object('atlas.entity_items', v_items_before);
    v_after := v_after || jsonb_build_object('atlas.entity_items', v_items_after);
  end if;
  if v_alias_before <> '{}'::jsonb then
    v_before := v_before || jsonb_build_object('atlas.entity_aliases', v_alias_before);
    v_after := v_after || jsonb_build_object('atlas.entity_aliases', v_alias_after_j);
  end if;
  if v_ctx_before <> '{}'::jsonb then
    v_before := v_before || jsonb_build_object('atlas.entity_context', v_ctx_before);
    v_after := v_after || jsonb_build_object('atlas.entity_context', v_ctx_after_j);
  end if;

  if v_story_before_j <> '{}'::jsonb then
    v_before := v_before || jsonb_build_object('atlas.stories', v_story_before_j);
    v_after := v_after || jsonb_build_object('atlas.stories', v_story_after_j);
  end if;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
  values (p_caller, 'merge_entities',
          jsonb_build_object('winner', jsonb_build_object('slug', v_winner.slug, 'id', v_winner.id),
                             'loser', jsonb_build_object('slug', v_loser.slug, 'id', v_loser.id)),
          jsonb_build_object('winner', v_winner.slug, 'loser', v_loser.slug, 'left_on_loser', v_left),
          p_reason, v_before, v_after)
  returning * into v_row;
  return v_row;
end $$;

revoke all on function atlas.admin_merge_entities(text, text, text, text) from public, anon, authenticated;
grant execute on function atlas.admin_merge_entities(text, text, text, text) to service_role;

commit;
