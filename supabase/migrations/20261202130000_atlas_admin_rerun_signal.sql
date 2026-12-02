-- #978 Internal API (B) Part 2b (D60): re-run the analyst on one signal, undoable with the #959
-- undo, plus the analyst upsert that lets a re-run replace its own 'none' decision. Needs #977
-- (20261202113000) applied first. Adds atlas.admin_rerun_signal, replaces atlas.admin_undo in
-- place (same signature), and grants analyst_worker what PgHandoffSink.save needs. It does not
-- alter or drop the #959 table or view, and does not touch #977's move function.
--   atlas.admin_rerun_signal(p_caller, p_signal_id, p_reason)
--     One transaction: lock the signal and its decision (if any) for update, check the rules,
--     reset the signal to 'received' (attempts 0, next_attempt_at now, parked/error/claim fields
--     null) so the analyst claims it again, append one atlas.admin_actions row with action
--     'rerun_signal', return it. The decision row is never changed here.
--     Allowed only with no decision, or a decision with em_status 'none'. Anything else is MBA09.
--     before/after hold the signal under atlas.signals keyed by signal_id (its primary key, which
--     is what atlas.signals has in place of an id), and the decision under atlas.decisions keyed
--     by its id when one existed.
--   atlas.admin_undo (replaced in place)
--     Every action except 'rerun_signal' keeps the #959 generic path, unchanged. 'rerun_signal'
--     gets its own branch: lock the signal and decision, refuse when the signal is claimed, when
--     entity_items exist for it, when the decision has moved past none/pending, or when a decision
--     appeared that was not there at the re-run. Otherwise restore the signal and the logged
--     decision to their before rows, even if the analyst changed them since.
--   analyst_worker (PgHandoffSink.save)
--     update on the eight analyst columns of atlas.decisions, select on the three of them it could
--     not read (ON CONFLICT DO UPDATE reads the excluded values), and an UPDATE policy that only
--     sees em_status = 'none' rows and only writes 'none' or 'pending'. Entity-manager columns get
--     no update grant. The decision keeps its id.
-- Fixed SQLSTATEs, mapped by the API: MBA00 bad input -> 400, MBA04 not found -> 404,
-- MBA09 rule broken -> 409. p_caller is the authenticated key name, never request input.
-- Grants: execute on the new function and on admin_undo to service_role only; no table write
-- grant to service_role.
-- Rollback: supabase/rollbacks/20261202130000_atlas_admin_rerun_signal.down.sql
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
  v_before jsonb;
  v_after_rows jsonb;
  v_row atlas.admin_actions;
begin
  perform atlas.admin_check_input(p_caller, p_reason);
  if p_signal_id is null or btrim(p_signal_id) = '' or char_length(p_signal_id) > 200 then
    raise exception 'signal_id is required and must be at most 200 characters' using errcode = 'MBA00';
  end if;

  select * into v_signal from atlas.signals where signal_id = p_signal_id for update;
  if not found then
    raise exception 'signal "%" not found', p_signal_id using errcode = 'MBA04';
  end if;
  if v_signal.status = 'deleted' then
    raise exception 'signal "%" is deleted', p_signal_id using errcode = 'MBA09';
  end if;
  if v_signal.claimed_by is not null and v_signal.claim_expires_at > pg_catalog.now() then
    raise exception 'signal "%" is claimed right now; wait for the claim to end', p_signal_id using errcode = 'MBA09';
  end if;

  select * into v_decision from atlas.decisions where signal_id = p_signal_id for update;
  if found and v_decision.em_status is distinct from 'none' then
    raise exception 'entity work already done; undo that first' using errcode = 'MBA09';
  end if;

  -- An expired claim is not a claim: the reset clears claimed_by, claim_token and claim_expires_at.
  update atlas.signals s set
    status = 'received',
    attempts = 0,
    next_attempt_at = pg_catalog.now(),
    parked_reason = null,
    last_error = null,
    claim_token = null,
    claim_expires_at = null,
    claimed_by = null
  where s.signal_id = p_signal_id
  returning * into v_after;

  v_before := jsonb_build_object('atlas.signals', jsonb_build_object(p_signal_id, to_jsonb(v_signal)));
  v_after_rows := jsonb_build_object('atlas.signals', jsonb_build_object(p_signal_id, to_jsonb(v_after)));
  if v_decision.id is not null then
    -- The decision is untouched by this action, so its before and after rows are the same.
    v_before := v_before || jsonb_build_object('atlas.decisions', jsonb_build_object(v_decision.id::text, to_jsonb(v_decision)));
    v_after_rows := v_after_rows || jsonb_build_object('atlas.decisions', jsonb_build_object(v_decision.id::text, to_jsonb(v_decision)));
  end if;

  insert into atlas.admin_actions (caller, action, target, params, reason, before, after)
  values (p_caller, 'rerun_signal', jsonb_build_object('signal_id', p_signal_id),
          jsonb_build_object('signal_id', p_signal_id), p_reason, v_before, v_after_rows)
  returning * into v_row;
  return v_row;
end $$;

-- Generic undo (#959): for every row in the action's `after`, lock it, require it still equals
-- `after`, then write back every column from `before` (updated_at is re-stamped by atlas.touch_updated_at).
-- 'rerun_signal' (#978) takes its own branch below. Any 409 raises, so the whole call rolls back
-- and nothing changes.
create or replace function atlas.admin_undo(p_caller text, p_action_id bigint, p_reason text default null)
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
  -- rerun_signal only (#978)
  v_sig_id text;
  v_sig_logged jsonb;
  v_sig atlas.signals;
  v_sig_restored jsonb;
  v_dec_key text;
  v_dec_logged jsonb;
  v_dec atlas.decisions;
  v_dec_restored jsonb;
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
    -- #978: lock the signal, then its decision (the same order as admin_rerun_signal).
    v_sig_id := v_orig.target ->> 'signal_id';
    v_sig_logged := v_orig.before -> 'atlas.signals' -> v_sig_id;
    if v_sig_logged is null then
      raise exception 'action % has no logged signal and cannot be undone', p_action_id using errcode = 'MBA09';
    end if;

    select * into v_sig from atlas.signals where signal_id = v_sig_id for update;
    if not found then
      raise exception 'signal "%" no longer exists; nothing was undone', v_sig_id using errcode = 'MBA09';
    end if;
    if v_sig.claimed_by is not null and v_sig.claim_expires_at > pg_catalog.now() then
      raise exception 'signal "%" is claimed right now; nothing was undone', v_sig_id using errcode = 'MBA09';
    end if;
    if exists (select 1 from atlas.entity_items where signal_id = v_sig_id) then
      raise exception 'signal "%" has entity items; nothing was undone', v_sig_id using errcode = 'MBA09';
    end if;

    select key, value into v_dec_key, v_dec_logged from jsonb_each(v_orig.before -> 'atlas.decisions') limit 1;
    select * into v_dec from atlas.decisions where signal_id = v_sig_id for update;
    if v_dec_logged is null then
      if found then
        raise exception 'a decision for signal "%" appeared after the re-run; nothing was undone', v_sig_id using errcode = 'MBA09';
      end if;
    else
      if not found or v_dec.id::text <> v_dec_key then
        raise exception 'the decision for signal "%" no longer exists; nothing was undone', v_sig_id using errcode = 'MBA09';
      end if;
      -- coalesce: a legacy row with em_status null is not none or pending, so it must not pass.
      if to_jsonb(v_dec) is distinct from v_dec_logged and coalesce(v_dec.em_status, '') not in ('none', 'pending') then
        raise exception 'the decision for signal "%" has moved past none or pending; nothing was undone', v_sig_id using errcode = 'MBA09';
      end if;
    end if;

    -- Restore every column except the key, even if the analyst changed the row since the re-run.
    select string_agg(format('%I', a.attname), ', ' order by a.attnum),
           string_agg(format('r.%I', a.attname), ', ' order by a.attnum)
      into v_cols, v_src
      from pg_catalog.pg_attribute a
     where a.attrelid = 'atlas.signals'::regclass and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity = '' and a.attname <> 'signal_id';
    execute format('update atlas.signals t set (%s) = (select %s from jsonb_populate_record(null::atlas.signals, $1) r) where t.signal_id = $2 returning to_jsonb(t)',
                   v_cols, v_src)
      using v_sig_logged, v_sig_id
      into v_sig_restored;

    v_before := jsonb_build_object('atlas.signals', jsonb_build_object(v_sig_id, to_jsonb(v_sig)));
    v_after := jsonb_build_object('atlas.signals', jsonb_build_object(v_sig_id, v_sig_restored));
    if v_dec_logged is not null then
      select string_agg(format('%I', a.attname), ', ' order by a.attnum),
             string_agg(format('r.%I', a.attname), ', ' order by a.attnum)
        into v_cols, v_src
        from pg_catalog.pg_attribute a
       where a.attrelid = 'atlas.decisions'::regclass and a.attnum > 0 and not a.attisdropped
         and a.attgenerated = '' and a.attidentity = '' and a.attname <> 'id';
      execute format('update atlas.decisions t set (%s) = (select %s from jsonb_populate_record(null::atlas.decisions, $1) r) where t.id = $2 returning to_jsonb(t)',
                     v_cols, v_src)
        using v_dec_logged, v_dec_key::uuid
        into v_dec_restored;
      v_before := v_before || jsonb_build_object('atlas.decisions', jsonb_build_object(v_dec_key, to_jsonb(v_dec)));
      v_after := v_after || jsonb_build_object('atlas.decisions', jsonb_build_object(v_dec_key, v_dec_restored));
    end if;
  else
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

revoke all on function atlas.admin_rerun_signal(text, text, text) from public, anon, authenticated;
grant execute on function atlas.admin_rerun_signal(text, text, text) to service_role;
-- create or replace keeps the #959 grants; restated so the privileges are explicit in this file.
revoke all on function atlas.admin_undo(text, bigint, text) from public, anon, authenticated;
grant execute on function atlas.admin_undo(text, bigint, text) to service_role;

-- PgHandoffSink.save upserts with ON CONFLICT (signal_id) DO UPDATE. Postgres needs UPDATE on the
-- SET columns and SELECT on every target column the excluded.* values are read from.
grant update (schema_version, analyst_version, decision, reason, targets, handoff, handoff_version, em_status)
  on atlas.decisions to analyst_worker;
grant select (schema_version, analyst_version, reason) on atlas.decisions to analyst_worker;
drop policy if exists analyst_worker_update on atlas.decisions;
create policy analyst_worker_update on atlas.decisions for update to analyst_worker
  using (em_status = 'none') with check (em_status in ('none', 'pending'));

commit;
