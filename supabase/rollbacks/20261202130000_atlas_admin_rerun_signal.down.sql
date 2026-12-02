-- squawk-ignore-file ban-drop-function
-- Rollback of 20261202130000 (#978): drop atlas.admin_rerun_signal, put atlas.admin_undo back to its
-- #959 generic body (create or replace, so the function and its grants stay), and take back the
-- analyst_worker update grant, the three select grants and the UPDATE policy this issue added on
-- atlas.decisions. The #959 table, view and functions and the #977 move function stay. Re-run
-- actions already logged stay in atlas.admin_actions, and the signal and decision rows they
-- changed are not reverted here.
-- Idempotent: safe to rerun, and safe if the up never ran. admin_undo returns atlas.admin_actions,
-- so it can only be put back while that table exists (after the #959 down it does not, and then
-- there is nothing to restore).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists atlas.admin_rerun_signal(text, text, text);
drop policy if exists analyst_worker_update on atlas.decisions;
revoke update (schema_version, analyst_version, decision, reason, targets, handoff, handoff_version, em_status)
  on atlas.decisions from analyst_worker;
revoke select (schema_version, analyst_version, reason) on atlas.decisions from analyst_worker;

-- The #959 body of atlas.admin_undo, verbatim, run only while atlas.admin_actions exists.
do $restore$
begin
  if to_regtype('atlas.admin_actions') is not null then
    execute $admin_undo$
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
    $admin_undo$;
    revoke all on function atlas.admin_undo(text, bigint, text) from public, anon, authenticated;
    grant execute on function atlas.admin_undo(text, bigint, text) to service_role;
  end if;
end $restore$;

commit;
