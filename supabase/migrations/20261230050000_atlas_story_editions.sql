-- squawk-ignore-file require-concurrent-index-creation
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- An edition is a complete immutable order. Revalidation and retirement are the only updates.
create table atlas.story_editions (
  id uuid primary key default gen_random_uuid(),
  reviewed boolean not null,
  evidence_cutoff timestamptz not null,
  fingerprint text not null,
  validated_at timestamptz not null,
  replaced_at timestamptz,
  result jsonb not null,
  check (evidence_cutoff <= validated_at and (replaced_at is null or validated_at <= replaced_at)),
  check ((result @> '{"version":1,"status":"ok","publishable":true,"diagnostics":{"mode":"bounded"}}'
    and jsonb_typeof(result->'ordered')='array'
    and (result->>'cutoff')::timestamptz=evidence_cutoff) is true)
);
create unique index story_editions_current on atlas.story_editions ((true)) where replaced_at is null;
create index story_editions_cleanup on atlas.story_editions (replaced_at) where replaced_at is not null;
alter table atlas.story_editions enable row level security;
revoke all on atlas.story_editions from public, anon, authenticated, entity_worker, service_role;
grant select, insert, delete, update (validated_at, replaced_at) on atlas.story_editions to service_role;
create policy story_editions_service on atlas.story_editions to service_role using (true) with check (true);

-- One service-only read pins both review mode and the edition. A missing header
-- means unavailable. An existing header with no visible entries is a valid page.
create function atlas.story_ranked_page(p_reviewed boolean, p_after integer, p_edition uuid default null)
returns table(edition_id uuid, reviewed boolean, as_of text, age_ms double precision, total integer, items jsonb)
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select d.id, d.reviewed, d.result->>'cutoff',
         (extract(epoch from (statement_timestamp()-d.validated_at))*1000)::double precision,
         jsonb_array_length(d.result->'ordered'),
         coalesce((
           select jsonb_agg(to_jsonb(tile) order by tile.rank)
           from (
             select e.id, e.name, e.slug, e.type, e.card->'image'->>'url' as image,
                    p.id as selected_item_id, r.item->>'occurredAt' as latest_at,
                    r.item->>'headline' as development, r.item->>'reason' as reason,
                    r.position as rank, r.item->'score' as score,
                    (select count(*) from atlas.public_story_items i where i.main_entity_id=e.id) as event_count
               from jsonb_array_elements(d.result->'ordered') with ordinality as r(item, position)
               join atlas.public_story_items p on p.id=(r.item->>'itemId')::uuid
               join atlas.entity_items i on i.id=p.id and i.story_revision::text=r.item->>'storyRevision'
               join atlas.entities e on e.id=p.main_entity_id and e.id=(r.item->>'mainEntityId')::uuid
              where r.position > p_after
                and e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>''
              order by r.position
              limit 31
           ) tile
         ), '[]'::jsonb)
    from atlas.story_editions d join atlas.story_switch s on s.reviewed=d.reviewed
   where d.reviewed=p_reviewed and
     ((p_edition is null and p_after=0 and d.replaced_at is null) or
      (p_edition=d.id and p_after>=30 and p_after<jsonb_array_length(d.result->'ordered')))
$$;
revoke all on function atlas.story_ranked_page(boolean,integer,uuid) from public, anon, authenticated, entity_worker;
grant execute on function atlas.story_ranked_page(boolean,integer,uuid) to service_role;
commit;
