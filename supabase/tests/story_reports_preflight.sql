-- Run with a ledger-readable operator connection before and after a staged rollout.
-- Compare both columns. An object alone does not prove its migration completed.
begin read only;
set local statement_timeout = '5s';
with required(stage, version, object_name) as (values
  ('read', '20261230010000', 'atlas.entity_proposals'),
  ('read', '20261230020000', 'atlas.item_asset_runs'),
  ('read', '20261230030000', 'atlas.item_market_evidence'),
  ('read', '20261230050000', 'atlas.story_editions'),
  ('read', '20261230070000', 'atlas.profile_batch_approvals'),
  ('read', '20261230080000', 'atlas.live_story_items'),
  ('read', '20261230110000', 'atlas.story_item_reports'),
  ('write','20261230132000', 'atlas.publish_entity_story(uuid,bigint,uuid,text)')
)
select stage, version, object_name, exists (
  select 1 from supabase_migrations.schema_migrations m where m.version=r.version
) as recorded, case when stage='write' then to_regprocedure(object_name) is not null
  else to_regclass(object_name) is not null end as installed
from required r order by version;

-- Missing roles or NULL/false checks must be reconciled before enabling that stage.
select has_schema_privilege('service_role','atlas','usage') as api_schema,
  has_table_privilege('service_role',to_regclass('atlas.story_item_reports'),'select') as api_reports,
  has_table_privilege('service_role',to_regclass('atlas.story_latest_destinations'),'select') as api_legacy,
  has_function_privilege('service_role',to_regprocedure('atlas.item_report_valid(jsonb,uuid)'),'execute') as api_citations,
  has_function_privilege('service_role',to_regprocedure('atlas.story_report_assets(uuid,timestamptz)'),'execute') as api_assets,
  to_regprocedure('atlas.publish_item_report(jsonb)') is not null as publication_installed,
  has_schema_privilege('entity_worker','atlas','usage') as writer_schema,
  has_function_privilege('entity_worker',to_regprocedure('atlas.publish_entity_story(uuid,bigint,uuid,text)'),'execute') as writer_enabled;
rollback;
