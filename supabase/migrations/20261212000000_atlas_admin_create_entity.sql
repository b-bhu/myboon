-- squawk-ignore-file ban-drop-constraint, constraint-missing-not-valid
-- #1198 Internal API (B) Part 2d (D60): Bibhu's write key creates one entity (with its aliases)
-- through the internal API, logged in atlas.admin_actions. Needs #959 (20261201053000) applied
-- first; #977's move, #978's re-run and #979's merge functions and the #959 table, view and
-- functions are not altered. The migration does two things only: (1) drop and re-add the
-- atlas.admin_actions action check with the same six values plus 'create_entity' (one
-- transaction, so the table is never unchecked); (2) create atlas.admin_create_entity and its
-- grants. It adds no table grants: the insert is done by the definer, and the log stays
-- append-only.
--   atlas.admin_create_entity(p_caller, p_slug, p_name, p_type, p_summary default null,
--                             p_aliases text[] default '{}', p_reason default null)
--     returns atlas.admin_actions. One transaction; reuse atlas.admin_check_input; rules in this
--     order (MBA00 bad input -> 400, MBA04 not found -> 404, MBA09 rule broken -> 409; nothing
--     changes and nothing is logged on any error):
--     1. p_slug matches ^[a-z0-9]+(-[a-z0-9]+)*$ and is at most 200 characters; p_name is
--        non-empty after trim and at most 200; p_type is one of the nine entity types
--        (organization, asset, protocol, person, topic, place, event, product, regulation);
--        p_summary is null or at most 1000 characters; p_aliases has at most 10 entries, each
--        1 to 200 characters.
--     2. Every alias and the name must have a non-null atlas.norm_alias(...) (not only symbols);
--        the error names the bad value.
--     3. Duplicates inside the request are collapsed by norm_alias (the name counts as one of them).
--     4. A slug that already exists (any status) is MBA09 'entity slug "x" already exists'.
--     5. For the name and each alias, if atlas.entity_aliases already holds the same
--        (type, norm_alias) for another entity, MBA09 'alias "x" already belongs to entity
--        "slug"' - the answer is to merge (merge-entities), not to create.
--     6. Insert atlas.entities: slug, name (trimmed), type, summary, aliases = the de-duplicated
--        alias list WITHOUT the name, status 'active' (creating it is the approval),
--        show_in_carousel = false, entity_reviewed_at = now().
--     7. Insert one atlas.entity_aliases row for the name and one per alias (type = the entity's type).
--     8. Insert one atlas.admin_actions row: action 'create_entity', target {slug, id},
--        params {slug, name, type, summary, aliases} (the request as given), reason as given,
--        before {} and after {"atlas.entities": {"<id>": row},
--        "atlas.entity_aliases": {"<alias id>": row, ...}}. Return it.
--     Undo: a create is not undoable. atlas.admin_undo refuses any log row whose rows have no
--     before (it is not changed here, and it can never restore a row it did not see): 409.
--     A mistaken entity is fixed with edit-entity or merge-entities.
--   Same function contract as #959: security definer, set search_path = '' and timezone = 'UTC',
--   owned by the migration role; execute revoked from public/anon/authenticated and granted only
--   to service_role. p_caller is the authenticated key name, never request input.
--   DB Guy: apply only after Bibhu's explicit yes on the issue. Back up atlas.entities and
--   atlas.entity_aliases before the production apply.
-- Rollback: supabase/rollbacks/20261212000000_atlas_admin_create_entity.down.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table atlas.admin_actions drop constraint admin_actions_action_check;
-- NOT VALID + an immediate VALIDATE in the same transaction: the check applies to every new
-- insert from the moment it is added (so the table is never unchecked) and the scan of the
-- existing six-value rows cannot fail.
alter table atlas.admin_actions
  add constraint admin_actions_action_check
  check (action in ('edit_entity', 'merge_entities', 'move_item', 'review_entity', 'rerun_signal', 'undo', 'create_entity')) not valid;
alter table atlas.admin_actions validate constraint admin_actions_action_check;

create function atlas.admin_create_entity(p_caller text, p_slug text, p_name text, p_type text, p_summary text default null, p_aliases text[] default '{}', p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_name text := btrim(p_name);
  v_ent atlas.entities;
  v_alias_row atlas.entity_aliases;
  v_seen text[] := '{}'::text[];
  v_dedup text[] := '{}'::text[];
  v_aliases_only text[] := '{}'::text[];
  v_candidates text[] := '{}'::text[];
  v_norm text;
  v_val text;
  v_i int;
  v_holder_alias text;
  v_holder_slug text;
  v_alias_after jsonb := '{}'::jsonb;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);

  -- 1. Shapes.
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 200 then
    raise exception 'slug must match ^[a-z0-9]+(-[a-z0-9]+)*$ and be at most 200 characters' using errcode = 'MBA00';
  end if;
  if v_name is null or v_name = '' or char_length(v_name) > 200 then
    raise exception 'name must be 1 to 200 characters' using errcode = 'MBA00';
  end if;
  if p_type is null or p_type not in ('organization', 'asset', 'protocol', 'person', 'topic', 'place', 'event', 'product', 'regulation') then
    raise exception 'type must be one of organization, asset, protocol, person, topic, place, event, product, regulation' using errcode = 'MBA00';
  end if;
  if p_summary is not null and char_length(p_summary) > 1000 then
    raise exception 'summary is longer than 1000 characters' using errcode = 'MBA00';
  end if;
  if p_aliases is null or coalesce(array_length(p_aliases, 1), 0) > 10 then
    raise exception 'aliases must be an array of at most 10 entries' using errcode = 'MBA00';
  end if;
  for v_i in 1 .. coalesce(array_length(p_aliases, 1), 0) loop
    v_val := p_aliases[v_i];
    if v_val is null or char_length(v_val) < 1 or char_length(v_val) > 200 then
      raise exception 'each alias must be 1 to 200 characters' using errcode = 'MBA00';
    end if;
  end loop;

  -- 2. Every alias and the name must normalise to something (not only symbols).
  -- 3. Duplicates inside the request collapse by norm_alias; the name counts as one of them.
  v_candidates := array[v_name] || p_aliases;
  for v_i in 1 .. coalesce(array_length(v_candidates, 1), 0) loop
    v_val := v_candidates[v_i];
    v_norm := atlas.norm_alias(v_val);
    if v_norm is null then
      if v_i = 1 then
        raise exception 'name "%" normalises to nothing; use letters or digits', v_val using errcode = 'MBA00';
      end if;
      raise exception 'alias "%" normalises to nothing; use letters or digits', v_val using errcode = 'MBA00';
    end if;
    if v_norm = any (v_seen) then
      continue;
    end if;
    v_seen := v_seen || v_norm;
    v_dedup := v_dedup || v_val;
    if v_i > 1 then
      v_aliases_only := v_aliases_only || v_val;
    end if;
  end loop;

  -- 4. The slug must be new, in any status.
  if exists (select 1 from atlas.entities where slug = p_slug) then
    raise exception 'entity slug "%" already exists', p_slug using errcode = 'MBA09';
  end if;

  -- 5. No (type, norm_alias) may already belong to another entity: the answer is to merge, not to create.
  for v_i in 1 .. coalesce(array_length(v_seen, 1), 0) loop
    select a.alias, e.slug into v_holder_alias, v_holder_slug
      from atlas.entity_aliases a join atlas.entities e on e.id = a.entity_id
     where a.type = p_type and a.norm_alias = v_seen[v_i]
     limit 1;
    if found then
      raise exception 'alias "%" already belongs to entity "%"', v_holder_alias, v_holder_slug using errcode = 'MBA09';
    end if;
  end loop;

  -- 6. The entity itself, active: creating it is the approval. Its aliases array holds the
  -- de-duplicated list without the name.
  insert into atlas.entities (slug, name, type, summary, aliases, status, show_in_carousel, entity_reviewed_at)
  values (p_slug, v_name, p_type, p_summary, v_aliases_only, 'active', false, now())
  returning * into v_ent;

  -- 7. One alias row for the name and one per de-duplicated alias.
  v_alias_after := '{}'::jsonb;
  for v_i in 1 .. coalesce(array_length(v_dedup, 1), 0) loop
    insert into atlas.entity_aliases (entity_id, type, alias)
      values (v_ent.id, v_ent.type, v_dedup[v_i])
      returning * into v_alias_row;
    v_alias_after := v_alias_after || jsonb_build_object(v_alias_row.id::text, to_jsonb(v_alias_row));
  end loop;

  -- 8. The log row. A create has no before, so it can never be undone by atlas.admin_undo.
  insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
  values (p_caller, 'create_entity',
          jsonb_build_object('slug', p_slug, 'id', v_ent.id),
          jsonb_build_object('slug', p_slug, 'name', v_name, 'type', p_type, 'summary', p_summary, 'aliases', p_aliases),
          p_reason,
          '{}'::jsonb,
          jsonb_build_object('atlas.entities', jsonb_build_object(v_ent.id::text, to_jsonb(v_ent)),
                             'atlas.entity_aliases', v_alias_after))
  returning * into v_row;
  return v_row;
end $$;

revoke all on function atlas.admin_create_entity(text, text, text, text, text, text[], text) from public, anon, authenticated;
grant execute on function atlas.admin_create_entity(text, text, text, text, text, text[], text) to service_role;

commit;
