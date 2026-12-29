begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
-- #1692. Append-only, independent of story publication and of the optional asset registry.
create table atlas.item_market_evidence (
  item_id uuid not null references atlas.entity_items(id),
  revision bigint not null check (revision > 0),
  asset_id uuid not null,
  instrument text not null,
  cutoff timestamptz not null,
  policy text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  primary key (item_id, revision, asset_id, instrument, cutoff, policy)
);
alter table atlas.item_market_evidence enable row level security;
revoke all on atlas.item_market_evidence from public, anon, authenticated, entity_worker, service_role;
grant select on atlas.item_market_evidence to entity_worker, service_role;
grant insert(item_id, revision, asset_id, instrument, cutoff, policy, snapshot) on atlas.item_market_evidence to entity_worker;
create policy item_market_read on atlas.item_market_evidence for select to entity_worker, service_role using (true);
create policy item_market_append on atlas.item_market_evidence for insert to entity_worker with check (cutoff <= recorded_at);

-- Only the public item ID, its predecessor and published entity's optional asset
-- are needed. Do not grant the worker access to review decisions or the switch.
create function atlas.item_market_context(target uuid, as_of timestamptz)
returns table(entity_id uuid, signal_id text, revision bigint, event_at timestamptz, primary_id text,
              predecessor_at timestamptz)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select p.main_entity_id, p.signal_id::text, i.story_revision, p.occurred_at,
         to_jsonb(e)->>'primary_asset_id',
         (select prior.occurred_at from atlas.public_story_items prior
          join atlas.entity_items prev on prev.id=prior.id
          left join atlas.signals sig on sig.signal_id=prior.signal_id
          where prev.created_at <= as_of and prev.updated_at <= as_of
            and (prior.signal_id is null or (sig.occurred_at is not null and sig.created_at <= as_of))
            and prior.main_entity_id=p.main_entity_id and prior.occurred_at < p.occurred_at
          order by prior.occurred_at desc, prior.id desc limit 1)
    from atlas.public_story_items p
    join atlas.entity_items i on i.id=p.id
    join atlas.entities e on e.id=p.main_entity_id
    left join atlas.signals origin on origin.signal_id=p.signal_id
   where p.id=target and p.occurred_at <= as_of and i.created_at <= as_of
     and (p.signal_id is null or (origin.occurred_at is not null and origin.created_at <= as_of))
$$;
revoke all on function atlas.item_market_context(uuid,timestamptz) from public, anon, authenticated;
grant execute on function atlas.item_market_context(uuid,timestamptz) to entity_worker, service_role;
commit;
