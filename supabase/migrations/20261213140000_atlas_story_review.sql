-- squawk-ignore-file require-concurrent-index-creation
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
alter table atlas.entity_items
  add column story_legacy boolean not null default true,
  add column story_automated boolean,
  add column story_override boolean,
  add column story_reason text,
  add column story_reviewed_at timestamptz,
  add column story_revision bigint not null default 1;
alter table atlas.entity_items alter column story_legacy set default false;
grant insert (story_automated, story_reason, story_reviewed_at) on atlas.entity_items to entity_worker;

create function atlas.invalidate_story_review() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.title,new.summary,new.main_entity_id,new.occurred_at,new.status,new.merged_into_id,new.signal_id)
      is distinct from (old.title,old.summary,old.main_entity_id,old.occurred_at,old.status,old.merged_into_id,old.signal_id) then
    -- The generic admin undo restores the complete logged row after its
    -- optimistic check. Keep the original review in that restored context,
    -- but never reuse a revision that an outstanding review may still hold.
    if new.story_revision < old.story_revision then
      new.story_revision := old.story_revision + 1;
      return new;
    end if;
    new.story_revision := old.story_revision + 1;
    new.story_automated := null;
    new.story_reason := null;
    new.story_reviewed_at := null;
    new.story_legacy := false;
  end if;
  return new;
end $$;
create trigger invalidate_story_review before update on atlas.entity_items
  for each row execute function atlas.invalidate_story_review();

create table atlas.story_switch (
  singleton boolean primary key default true check (singleton),
  reviewed boolean not null default false
);
insert into atlas.story_switch default values;
create table atlas.story_review_audit (
  item_id uuid not null, revision bigint not null, actor text not null default session_user,
  prior_automated boolean, prior_override boolean, automated boolean, manual boolean,
  reason text not null, at timestamptz not null default now(), primary key(item_id,revision)
);
alter table atlas.story_switch enable row level security;
alter table atlas.story_review_audit enable row level security;
revoke all on atlas.story_switch,atlas.story_review_audit from public,anon,authenticated,service_role;
grant select on atlas.story_switch to service_role;
create policy story_switch_read on atlas.story_switch for select to service_role using (true);

-- Only story decisions enter entity_items. Parked context and duplicate decisions never enter this set.
create view atlas.story_candidates with (security_invoker=true) as
select i.id,i.title,i.summary,i.occurred_at,i.main_entity_id,i.status,i.merged_into_id,i.image_url,i.signal_id,
       i.story_override,i.story_automated,i.story_legacy,i.story_revision,i.story_reason,i.story_reviewed_at
from atlas.entity_items i join atlas.entities e on e.id=i.main_entity_id
where e.status='active' and i.status='active' and i.merged_into_id is null and i.occurred_at is not null
  and isfinite(i.occurred_at) and coalesce(nullif(trim(i.summary),''),nullif(trim(i.title),'')) is not null;
create view atlas.public_story_items with (security_invoker=true) as
select c.id,c.title,c.summary,c.occurred_at,c.main_entity_id,c.status,c.merged_into_id,c.image_url,c.signal_id
from atlas.story_candidates c cross join atlas.story_switch s
where c.occurred_at <= now() and coalesce(c.story_override,
  case when c.story_legacy and not s.reviewed then true else c.story_automated end,false);

create index story_public_order on atlas.entity_items(main_entity_id,occurred_at desc,id desc)
  where status='active' and merged_into_id is null;
create view atlas.story_discovery with (security_invoker=true) as
with ranked as (
  select main_entity_id, count(*) as event_count,max(occurred_at) as latest_at
  from atlas.public_story_items group by main_entity_id having count(*)>=3
)
select e.id,e.name,e.type,e.slug,e.card->'image'->>'url' as image,r.latest_at,r.event_count,latest.development
from ranked r join atlas.entities e on e.id=r.main_entity_id
cross join lateral (
  select coalesce(nullif(trim(i.summary),''),trim(i.title)) as development from atlas.public_story_items i
  where i.main_entity_id=r.main_entity_id order by i.occurred_at desc,i.id desc limit 1
) latest where e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>'';

-- Tie an update only to its explicit newest source. One development can supply several
-- updates; keep each post independently reachable. Never join by timestamp.
create view atlas.story_markers with (security_invoker=true) as
with updates as (
  select u.entity_id,a.asset_key,u.id,u.newest_entity_item_id,u.published_at,u.headline
  from atlas.latest_update_timeline t join atlas.latest_updates u on u.id=t.id
  join atlas.latest_update_assets a on a.latest_update_id=u.id
  union all
  select u.entity_id,'solana',u.id,u.newest_entity_item_id,u.published_at,u.headline
  from atlas.latest_update_timeline t join atlas.latest_updates u on u.id=t.id
  where not u.assets_reviewed and t.entity_slug='solana' and t.entity_type='asset'
)
select m.entity_id,m.symbol,p.*
from atlas.entity_markets m
cross join lateral (
  select coalesce(i.occurred_at,u.published_at) as occurred_at,
    case when u.id is null then 'development:'||i.id else 'update:'||u.id end as marker_id,
    i.id as development_id,u.id as update_id,coalesce(u.headline,nullif(trim(i.summary),''),i.title) as marker_text
  from (select * from atlas.public_story_items where main_entity_id=m.entity_id) i
  full join (select * from updates where entity_id=m.entity_id and asset_key=case m.symbol
    when 'BTC' then 'bitcoin' when 'ETH' then 'ethereum' when 'SOL' then 'solana' when 'HYPE' then 'hyperliquid' end) u
    on i.id=u.newest_entity_item_id
) p;
revoke all on atlas.story_candidates,atlas.public_story_items,atlas.story_discovery,atlas.story_markers from public,anon,authenticated;
grant select on atlas.story_candidates,atlas.public_story_items,atlas.story_discovery,atlas.story_markers to service_role;

create function atlas.review_story(item uuid, expected bigint, mode text, decision boolean, why text)
returns void language plpgsql security definer set search_path='' as $$
declare prior atlas.entity_items%rowtype;
begin
  if mode not in ('automated','override') or mode is null or nullif(trim(why),'') is null
      or (mode='automated' and decision is null) then raise exception 'Ineligible item'; end if;
  select i.* into prior from atlas.entity_items i join atlas.entities e on e.id=i.main_entity_id
    where i.id=item and e.status='active' and i.status='active' and i.merged_into_id is null
      and i.occurred_at is not null and isfinite(i.occurred_at)
      and coalesce(nullif(trim(i.summary),''),nullif(trim(i.title),'')) is not null for update of i,e;
  if not found then raise exception 'Ineligible item'; end if;
  if prior.story_revision is distinct from expected then raise exception 'Review conflict'; end if;
  update atlas.entity_items set story_revision=story_revision+1,
    story_automated=case when mode='automated' then decision else story_automated end,
    story_override=case when mode='override' then decision else story_override end,
    story_legacy=story_legacy and mode='automated',
    story_reason=case when mode='automated' then why else story_reason end,
    story_reviewed_at=case when mode='automated' then now() else story_reviewed_at end where id=item;
  insert into atlas.story_review_audit(item_id,revision,prior_automated,prior_override,automated,manual,reason)
    select item,expected,prior.story_automated,prior.story_override,story_automated,story_override,why
    from atlas.entity_items where id=item;
end $$;

-- Service operator must supply the exact digest from a reconciled report. No reverse
-- switch to the legacy predicate: a rollback must never resurrect hidden material.
create view atlas.story_reconciliation with (security_invoker=true) as
select count(*) filter(where story_automated is null) as pending,
  md5(coalesce(string_agg(id::text||':'||story_revision::text,',' order by id),'')) as digest
from atlas.story_candidates;
create function atlas.activate_story_reviews(confirmed_digest text) returns void
language plpgsql security definer set search_path='' as $$
begin
  lock table atlas.entities,atlas.entity_items in share mode;
  if not exists(select 1 from atlas.story_reconciliation where pending=0 and digest=confirmed_digest)
    then raise exception 'Review conflict'; end if;
  update atlas.story_switch set reviewed=true;
end $$;
revoke all on atlas.story_reconciliation from public,anon,authenticated;
grant select on atlas.story_reconciliation,atlas.story_review_audit to service_role;
revoke all on function atlas.review_story(uuid,bigint,text,boolean,text),atlas.activate_story_reviews(text) from public,anon,authenticated;
grant execute on function atlas.review_story(uuid,bigint,text,boolean,text),atlas.activate_story_reviews(text) to service_role;
commit;
