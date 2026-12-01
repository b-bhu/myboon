-- #959 Internal API (B) Part 1 (D60): the write side's append-only action log and three named
-- actions. Each action is one security-definer function = one transaction: lock the rows, check
-- the rules, change them, append one log row, return it. Soft deletes only: nothing here deletes.
--   atlas.admin_actions         append-only log (update/delete/truncate raise, like atlas.history)
--   atlas.admin_actions_log     the log plus undone_by (read by GET /internal/atlas/actions)
--   atlas.admin_edit_entity     patch name / summary / show_in_carousel on one entity
--   atlas.admin_review_entity   proposed -> active (approve) or retired (reject), stamps entity_reviewed_at
--   atlas.admin_undo            restore the rows of one earlier action, only if unchanged since
-- before/after hold full rows keyed by table and primary key: {"atlas.entities": {"<id>": {...}}}.
-- Fixed SQLSTATEs, mapped by the API: MBA00 bad input -> 400, MBA04 not found -> 404,
-- MBA09 rule broken -> 409. p_caller is the authenticated key name, never request input.
-- Grants: execute on the three actions to service_role only; select on the log and view to
-- service_role (atlas_analyst's default-ACL select is revoked); no table write grant to anyone
-- but the owner (the migration role).
-- Part 2 (#961) action names are allowed by the check so it can log without altering the table.
-- Rollback: supabase/rollbacks/20261201053000_atlas_admin_actions.down.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table atlas.admin_actions (
  id bigint generated always as identity primary key,
  caller text not null check (caller ~ '^[a-z0-9-]{2,40}$'),
  action text not null check (action in ('edit_entity', 'merge_entities', 'move_item', 'review_entity', 'rerun_signal', 'undo')),
  target jsonb not null default '{}'::jsonb,
  params jsonb not null default '{}'::jsonb,
  reason text check (reason is null or char_length(reason) <= 500),
  before jsonb not null,
  after jsonb not null,
  undo_of bigint unique references atlas.admin_actions (id),
  created_at timestamptz not null default now(),
  constraint admin_actions_undo_of_only_on_undo check ((action = 'undo') = (undo_of is not null))
);
create index admin_actions_created_at_idx on atlas.admin_actions (created_at desc, id desc);
alter table atlas.admin_actions enable row level security;

create function atlas.admin_actions_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'atlas.admin_actions is append-only (% blocked)', tg_op using errcode = '42501';
end $$;
create trigger admin_actions_append_only before update or delete on atlas.admin_actions
  for each row execute function atlas.admin_actions_guard();
create trigger admin_actions_no_truncate before truncate on atlas.admin_actions
  for each statement execute function atlas.admin_actions_guard();

create view atlas.admin_actions_log with (security_invoker = true) as
  select a.id, a.caller, a.action, a.target, a.params, a.reason, a.before, a.after, a.undo_of, a.created_at,
         u.id as undone_by
    from atlas.admin_actions a
    left join atlas.admin_actions u on u.undo_of = a.id;

-- Shared input checks for the three actions (callable only by the owner, i.e. from inside them).
create function atlas.admin_check_input(p_caller text, p_reason text) returns void
language plpgsql set search_path = '' as $$
begin
  if p_caller is null or p_caller !~ '^[a-z0-9-]{2,40}$' then
    raise exception 'invalid caller' using errcode = 'MBA00';
  end if;
  if p_reason is not null and char_length(p_reason) > 500 then
    raise exception 'reason is longer than 500 characters' using errcode = 'MBA00';
  end if;
end $$;

create function atlas.admin_edit_entity(p_caller text, p_slug text, p_patch jsonb, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_key text;
  v_before atlas.entities;
  v_after atlas.entities;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_slug is null or p_slug = '' then
    raise exception 'slug is required' using errcode = 'MBA00';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'patch must be a non-empty object' using errcode = 'MBA00';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key not in ('name', 'summary', 'show_in_carousel') then
      raise exception 'patch key "%" is not allowed (name, summary, show_in_carousel)', v_key using errcode = 'MBA00';
    end if;
  end loop;
  if p_patch ? 'name' and (jsonb_typeof(p_patch -> 'name') <> 'string' or btrim(p_patch ->> 'name') = '') then
    raise exception 'name must be a non-empty string' using errcode = 'MBA00';
  end if;
  if p_patch ? 'summary' and jsonb_typeof(p_patch -> 'summary') not in ('string', 'null') then
    raise exception 'summary must be a string or null' using errcode = 'MBA00';
  end if;
  if p_patch ? 'show_in_carousel' and jsonb_typeof(p_patch -> 'show_in_carousel') <> 'boolean' then
    raise exception 'show_in_carousel must be true or false' using errcode = 'MBA00';
  end if;

  select * into v_before from atlas.entities where slug = p_slug for update;
  if not found then
    raise exception 'entity "%" not found', p_slug using errcode = 'MBA04';
  end if;

  update atlas.entities e set
    name = case when p_patch ? 'name' then p_patch ->> 'name' else e.name end,
    summary = case when p_patch ? 'summary' then p_patch ->> 'summary' else e.summary end,
    show_in_carousel = case when p_patch ? 'show_in_carousel' then (p_patch ->> 'show_in_carousel')::boolean else e.show_in_carousel end
  where e.id = v_before.id
  returning * into v_after;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
  values (p_caller, 'edit_entity', jsonb_build_object('slug', p_slug, 'id', v_before.id),
          jsonb_build_object('patch', p_patch), p_reason,
          jsonb_build_object('atlas.entities', jsonb_build_object(v_before.id::text, to_jsonb(v_before))),
          jsonb_build_object('atlas.entities', jsonb_build_object(v_after.id::text, to_jsonb(v_after))))
  returning * into v_row;
  return v_row;
end $$;

create function atlas.admin_review_entity(p_caller text, p_slug text, p_verdict text, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_before atlas.entities;
  v_after atlas.entities;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_verdict is null or p_verdict not in ('approve', 'reject') then
    raise exception 'verdict must be approve or reject' using errcode = 'MBA00';
  end if;
  if p_slug is null or p_slug = '' then
    raise exception 'slug is required' using errcode = 'MBA00';
  end if;

  select * into v_before from atlas.entities where slug = p_slug for update;
  if not found then
    raise exception 'entity "%" not found', p_slug using errcode = 'MBA04';
  end if;
  if v_before.status <> 'proposed' then
    raise exception 'entity "%" is %, not proposed', p_slug, v_before.status using errcode = 'MBA09';
  end if;

  update atlas.entities e set
    status = case p_verdict when 'approve' then 'active' else 'retired' end,
    entity_reviewed_at = now()
  where e.id = v_before.id
  returning * into v_after;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
  values (p_caller, 'review_entity', jsonb_build_object('slug', p_slug, 'id', v_before.id),
          jsonb_build_object('verdict', p_verdict), p_reason,
          jsonb_build_object('atlas.entities', jsonb_build_object(v_before.id::text, to_jsonb(v_before))),
          jsonb_build_object('atlas.entities', jsonb_build_object(v_after.id::text, to_jsonb(v_after))))
  returning * into v_row;
  return v_row;
end $$;

-- Generic undo: for every row in the action's `after`, lock it, require it still equals `after`,
-- then write back every column from `before` (updated_at is re-stamped by atlas.touch_updated_at).
-- Any 409 raises, so the whole call rolls back and nothing changes. Part 2 actions are covered
-- as long as they log rows of atlas tables keyed by `id` (rerun_signal gets its own case in #961).
create function atlas.admin_undo(p_caller text, p_action_id bigint, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_orig atlas.admin_actions;
  v_table text;
  v_rows jsonb;
  v_pk text;
  v_rel regclass;
  v_cols text;
  v_src text;
  v_current jsonb;
  v_restored jsonb;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_action_id is null then
    raise exception 'action id is required' using errcode = 'MBA00';
  end if;

  select * into v_orig from atlas.admin_actions where id = p_action_id for update;
  if not found then
    raise exception 'action % not found', p_action_id using errcode = 'MBA04';
  end if;
  if v_orig.action = 'undo' then
    raise exception 'action % is an undo and cannot be undone', p_action_id using errcode = 'MBA09';
  end if;
  if exists (select 1 from atlas.admin_actions where undo_of = p_action_id) then
    raise exception 'action % is already undone', p_action_id using errcode = 'MBA09';
  end if;

  for v_table, v_rows in select key, value from jsonb_each(v_orig.after) loop
    v_rel := case when v_table ~ '^atlas\.[a-z_]+$' and v_table not in ('atlas.admin_actions', 'atlas.history')
                  then to_regclass(v_table) end;
    if v_rel is null then
      raise exception 'action % touched % and cannot be undone', p_action_id, v_table using errcode = 'MBA09';
    end if;
    select string_agg(format('%I', a.attname), ', ' order by a.attnum),
           string_agg(format('r.%I', a.attname), ', ' order by a.attnum)
      into v_cols, v_src
      from pg_catalog.pg_attribute a
     where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity = '' and a.attname <> 'id';

    for v_pk in select jsonb_object_keys(v_rows) loop
      if v_orig.before -> v_table -> v_pk is null then
        raise exception 'action % has no before for %:% and cannot be undone', p_action_id, v_table, v_pk using errcode = 'MBA09';
      end if;
      execute format('select to_jsonb(t) from %s t where t.id = %L for update', v_rel, v_pk) into v_current;
      if v_current is null or v_current <> v_rows -> v_pk then
        raise exception 'row %:% changed since action %; nothing was undone', v_table, v_pk, p_action_id using errcode = 'MBA09';
      end if;
      execute format('update %s t set (%s) = (select %s from jsonb_populate_record(null::%s, $1) r) where t.id = %L returning to_jsonb(t)',
                     v_rel, v_cols, v_src, v_rel, v_pk)
        using v_orig.before -> v_table -> v_pk
        into v_restored;
      v_before := jsonb_set(v_before, array[v_table], coalesce(v_before -> v_table, '{}'::jsonb) || jsonb_build_object(v_pk, v_current));
      v_after := jsonb_set(v_after, array[v_table], coalesce(v_after -> v_table, '{}'::jsonb) || jsonb_build_object(v_pk, v_restored));
    end loop;
  end loop;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after, undo_of)
  values (p_caller, 'undo', jsonb_build_object('action_id', p_action_id, 'action', v_orig.action),
          '{}'::jsonb, p_reason, v_before, v_after, p_action_id)
  returning * into v_row;
  return v_row;
end $$;

revoke all on table atlas.admin_actions from public, anon, authenticated, service_role;
revoke all on table atlas.admin_actions_log from public, anon, authenticated, service_role;
grant select on table atlas.admin_actions, atlas.admin_actions_log to service_role;

revoke all on function atlas.admin_actions_guard() from public, anon, authenticated, service_role;
revoke all on function atlas.admin_check_input(text, text) from public, anon, authenticated, service_role;
revoke all on function atlas.admin_edit_entity(text, text, jsonb, text) from public, anon, authenticated;
revoke all on function atlas.admin_review_entity(text, text, text, text) from public, anon, authenticated;
revoke all on function atlas.admin_undo(text, bigint, text) from public, anon, authenticated;
grant execute on function atlas.admin_edit_entity(text, text, jsonb, text) to service_role;
grant execute on function atlas.admin_review_entity(text, text, text, text) to service_role;
grant execute on function atlas.admin_undo(text, bigint, text) to service_role;
-- The atlas default ACL grants atlas_analyst select on every new table and view; the log is
-- read by service_role only (GET /internal/atlas/actions), so take it back (DB Guy, PR #962).
revoke select on table atlas.admin_actions, atlas.admin_actions_log from atlas_analyst;

commit;
