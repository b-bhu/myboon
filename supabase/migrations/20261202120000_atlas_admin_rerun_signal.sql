-- #978 Internal API (B) Part 2b (D60): re-run the analyst on a signal, undoable with the
-- existing #959 undo. Creates atlas.admin_rerun_signal, replaces atlas.admin_undo (same #959
-- signature) with a rerun_signal branch, and grants the analyst's decision-update path. It does
-- not alter or drop the #959 table, view or edit/review functions or the #977 move function;
-- action 'rerun_signal' is already allowed by the #959 admin_actions check constraint.
--   atlas.admin_rerun_signal(p_caller, p_signal_id, p_reason)
--     One transaction: lock the signal for update, check the rules, reset it so the analyst
--     picks it up on its next claim (status='received', attempts=0, next_attempt_at=now(),
--     parked_reason/last_error and the claim fields null; no other column changes), append one
--     atlas.admin_actions row, return it. target and params hold {signal_id}; before/after hold
--     the signal row under atlas.signals keyed by its id, plus the decision row under
--     atlas.decisions keyed by its id when one exists, with that decision's after = before
--     (the action never changes it; the id then stays stable across the analyst's upsert).
--     Rules: p_signal_id required, at most 200 characters (missing/empty MBA00, unknown MBA04).
--     A deleted signal, a currently claimed signal (claimed_by set and claim_expires_at in the
--     future; an expired claim is not a claim — the reset clears the claim fields), and a
--     decision whose em_status is not 'none' (pending, claimed, story, parked, duplicate,
--     new_entity, failed, or a legacy null) are all MBA09. MBA00 -> 400, MBA04 -> 404,
--     MBA09 -> 409 via the internal API. Same function contract as #959: security definer,
--     set search_path = '' and timezone = 'UTC', owned by the migration role; execute revoked
--     from public/anon/authenticated and granted only to service_role; no table-level write
--     grant to anyone but the owner.
--   atlas.admin_undo(p_caller, p_action_id, p_reason default null)
--     Replaced in place with create or replace. The generic path — every action other than
--     rerun_signal, including #977 move_item — keeps #959 behaviour byte for behaviour: restore
--     before only if every logged after-row still equals its current row. For action=
--     'rerun_signal' only, after the usual exists / not-an-undo / not-already-undone checks,
--     undo refuses a currently claimed signal and a decision that has moved past the analyst's
--     own work: a logged decision may only restore when its current row still equals the logged
--     before row, or when its em_status is 'none' or 'pending' and no atlas.entity_items row
--     exists for the signal; when the re-run logged no decision, one must not have appeared
--     since (the API never hard-deletes, so an undo removes nothing). The signal — and the
--     logged decision, when one was logged — then restore from before even if the analyst has
--     since claimed and finished the signal or upserted the decision in place. The undo log row
--     is appended exactly as #959 already does.
--   Grants: update on the analyst's eight atlas.decisions columns (schema_version,
--     analyst_version, decision, reason, targets, handoff, handoff_version, em_status) to
--     analyst_worker and service_role — the analyst's pool runs as service_role, which bypasses
--     RLS, so its upsert needs the column grant; select on the three columns it could not read
--     (schema_version, analyst_version, reason) to analyst_worker; and an UPDATE policy
--     analyst_worker_update on atlas.decisions for analyst_worker: using (em_status = 'none')
--     with check (em_status in ('none','pending')) — so an analyst_worker row whose em_status
--     is not 'none' can never be updated, tight even against a missed WHERE. Entity-manager
--     columns (em_claim_*, em_duplicate_of, ...) stay untouched.
-- Rollback: supabase/rollbacks/20261202120000_atlas_admin_rerun_signal.down.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function atlas.admin_rerun_signal(p_caller text, p_signal_id text, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_signal atlas.signals;
  v_after atlas.signals;
  v_decision atlas.decisions;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_signal_id is null or btrim(p_signal_id) = '' then
    raise exception 'signal_id is required' using errcode = 'MBA00';
  end if;
  if char_length(p_signal_id) > 200 then
    raise exception 'signal_id is longer than 200 characters' using errcode = 'MBA00';
  end if;

  select * into v_signal from atlas.signals where signal_id = p_signal_id for update;
  if not found then
    raise exception 'signal "%" not found', p_signal_id using errcode = 'MBA04';
  end if;
  if v_signal.status = 'deleted' then
    raise exception 'signal "%" is deleted and cannot be re-run', p_signal_id using errcode = 'MBA09';
  end if;
  if v_signal.claimed_by is not null and v_signal.claim_expires_at > now() then
    raise exception 'signal "%" is currently claimed', p_signal_id using errcode = 'MBA09';
  end if;
  select * into v_decision from atlas.decisions where signal_id = p_signal_id;
  if found and v_decision.em_status is distinct from 'none' then
    raise exception 'entity work already done; undo that first' using errcode = 'MBA09';
  end if;

  update atlas.signals s set
    status = 'received',
    attempts = 0,
    next_attempt_at = now(),
    parked_reason = null,
    last_error = null,
    claim_token = null,
    claim_expires_at = null,
    claimed_by = null
  where s.signal_id = v_signal.signal_id
  returning * into v_after;

  if v_decision.id is null then
    insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
    values (p_caller, 'rerun_signal', jsonb_build_object('signal_id', p_signal_id),
            jsonb_build_object('signal_id', p_signal_id), p_reason,
            jsonb_build_object('atlas.signals', jsonb_build_object(v_signal.signal_id, to_jsonb(v_signal))),
            jsonb_build_object('atlas.signals', jsonb_build_object(v_after.signal_id, to_jsonb(v_after))))
    returning * into v_row;
  else
    insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
    values (p_caller, 'rerun_signal', jsonb_build_object('signal_id', p_signal_id),
            jsonb_build_object('signal_id', p_signal_id), p_reason,
            jsonb_build_object('atlas.signals', jsonb_build_object(v_signal.signal_id, to_jsonb(v_signal)),
                               'atlas.decisions', jsonb_build_object(v_decision.id::text, to_jsonb(v_decision))),
            jsonb_build_object('atlas.signals', jsonb_build_object(v_after.signal_id, to_jsonb(v_after)),
                               'atlas.decisions', jsonb_build_object(v_decision.id::text, to_jsonb(v_decision))))
    returning * into v_row;
  end if;
  return v_row;
end $$;

revoke all on function atlas.admin_rerun_signal(text, text, text) from public, anon, authenticated;
grant execute on function atlas.admin_rerun_signal(text, text, text) to service_role;

-- #978 undo special case, replacing the #959 function in place. The generic loop is unchanged
-- from 20261201053000; only an if for rerun_signal is added in front of it.
create or replace function atlas.admin_undo(p_caller text, p_action_id bigint, p_reason text default null)
returns atlas.admin_actions
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_orig atlas.admin_actions;
  v_signal atlas.signals;
  v_signal_id text;
  v_table text;
  v_pkcol text;
  v_rows jsonb;
  v_n bigint;
  v_dec_before_id text;
  v_dec_before jsonb;
  v_dec_cur atlas.decisions;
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

  if v_orig.action = 'rerun_signal' then
    v_signal_id := v_orig.params ->> 'signal_id';
    if v_signal_id is null or btrim(v_signal_id) = '' then
      raise exception 'action % names no signal to undo', p_action_id using errcode = 'MBA09';
    end if;
    select * into v_signal from atlas.signals where signal_id = v_signal_id for update;
    if not found then
      raise exception 'signal "%" of action % is gone; nothing was undone', v_signal_id, p_action_id using errcode = 'MBA09';
    end if;
    if v_signal.claimed_by is not null and v_signal.claim_expires_at > now() then
      raise exception 'signal "%" is currently claimed; undo waits for the claim to expire', v_signal_id using errcode = 'MBA09';
    end if;

    -- Decision precondition. A logged decision restores only untouched, or as analyst-own work;
    -- a decision that appeared after a decision-less re-run is never removed by an undo.
    v_rows := v_orig.before -> 'atlas.decisions';
    select count(*) into v_n from jsonb_object_keys(v_rows);
    if v_n > 1 then
      raise exception 'action % logs more than one decision and cannot be undone', p_action_id using errcode = 'MBA09';
    end if;
    if v_n = 0 then
      if exists (select 1 from atlas.decisions d where d.signal_id = v_signal_id) then
        raise exception 'a decision for signal "%" appeared after the re-run; nothing was undone', v_signal_id using errcode = 'MBA09';
      end if;
    else
      select key, value into v_dec_before_id, v_dec_before from jsonb_each(v_rows);
      select * into v_dec_cur from atlas.decisions where signal_id = v_signal_id;
      if not found then
        raise exception 'the decision logged by action % is gone; nothing was undone', p_action_id using errcode = 'MBA09';
      end if;
      if v_dec_cur.id::text <> v_dec_before_id then
        raise exception 'a decision for signal "%" appeared after the re-run; nothing was undone', v_signal_id using errcode = 'MBA09';
      end if;
      -- Entity items for the signal mean the entity manager worked from that decision: never
      -- undo past them, even when the decision row itself is untouched. A changed row is only
      -- undoable while it is still the analyst's own (none or pending), and untouched when it
      -- is byte-identical (null em_status included). Anything else is entity work done.
      if exists (select 1 from atlas.entity_items ei where ei.signal_id = v_signal_id)
         or (to_jsonb(v_dec_cur) <> v_dec_before
             and coalesce(v_dec_cur.em_status not in ('none', 'pending'), true)) then
        raise exception 'entity work already done; undo that first' using errcode = 'MBA09';
      end if;
    end if;

    -- Restore every logged before-row even if the current row no longer equals the re-run's
    -- after (the analyst may have claimed and finished the signal). Key columns differ per
    -- table (atlas.signals keys on signal_id), so resolve the primary-key column dynamically.
    for v_table, v_rows in select key, value from jsonb_each(v_orig.before) loop
      v_rel := case when v_table ~ '^atlas\.[a-z_]+$' and v_table not in ('atlas.admin_actions', 'atlas.history')
                    then to_regclass(v_table) end;
      if v_rel is null then
        raise exception 'action % touched % and cannot be undone', p_action_id, v_table using errcode = 'MBA09';
      end if;
      select a.attname into v_pkcol
        from pg_catalog.pg_index i
        join pg_catalog.pg_attribute a on a.attrelid = v_rel and a.attnum = i.indkey[0]
       where i.indrelid = v_rel and i.indisprimary;
      select string_agg(format('%I', a.attname), ', ' order by a.attnum),
             string_agg(format('r.%I', a.attname), ', ' order by a.attnum)
        into v_cols, v_src
        from pg_catalog.pg_attribute a
       where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped
         and a.attgenerated = '' and a.attidentity = '' and a.attname <> v_pkcol;

      for v_pk in select jsonb_object_keys(v_rows) loop
        execute format('select to_jsonb(t) from %s t where t.%I = %L for update', v_rel, v_pkcol, v_pk) into v_current;
        if v_current is null then
          raise exception 'row %:% is gone; nothing was undone', v_table, v_pk using errcode = 'MBA09';
        end if;
        execute format('update %s t set (%s) = (select %s from jsonb_populate_record(null::%s, $1) r) where t.%I = %L returning to_jsonb(t)',
                       v_rel, v_cols, v_src, v_rel, v_pkcol, v_pk)
          using v_rows -> v_pk
          into v_restored;
        v_before := jsonb_set(v_before, array[v_table], coalesce(v_before -> v_table, '{}'::jsonb) || jsonb_build_object(v_pk, v_current));
        v_after := jsonb_set(v_after, array[v_table], coalesce(v_after -> v_table, '{}'::jsonb) || jsonb_build_object(v_pk, v_restored));
      end loop;
    end loop;
  else
    -- Generic undo: for every row in the action's `after`, lock it, require it still equals
    -- `after`, then write back every column from `before` (updated_at is re-stamped by
    -- atlas.touch_updated_at where the table has it). Any 409 raises, so the whole call rolls
    -- back and nothing changes.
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
  end if;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after, undo_of)
  values (p_caller, 'undo', jsonb_build_object('action_id', p_action_id, 'action', v_orig.action),
          '{}'::jsonb, p_reason, v_before, v_after, p_action_id)
  returning * into v_row;
  return v_row;
end $$;

revoke all on function atlas.admin_undo(text, bigint, text) from public, anon, authenticated;
grant execute on function atlas.admin_undo(text, bigint, text) to service_role;

-- The analyst re-run upsert (#978): analyst_worker gets its own columns only, no entity-manager
-- columns; service_role (the analyst pool's role) gets the same eight columns so the upsert's
-- update arm stays permitted. No table-level write grant for either.
drop policy if exists analyst_worker_update on atlas.decisions;
create policy analyst_worker_update on atlas.decisions for update to analyst_worker
  using (em_status = 'none') with check (em_status in ('none', 'pending'));
grant update (schema_version, analyst_version, decision, reason, targets, handoff, handoff_version, em_status)
  on atlas.decisions to analyst_worker, service_role;
grant select (schema_version, analyst_version, reason) on atlas.decisions to analyst_worker;

commit;
