import type { ResourceSpec } from '../internal/atlas-routes.js'

/**
 * What the paid API sells (#988). Each entry copies the table, sort, id, response key and
 * embed of the internal resource with the same name, then narrows the columns and buyer
 * filters and adds `fixed` params. ATLAS_RESOURCES (the internal list) is not changed.
 * `signals`, `aliases` and `actions` are not sold (see #988, Not in this unit).
 */
export const PUBLIC_ATLAS_RESOURCES: readonly ResourceSpec[] = [
  {
    name: 'entities',
    table: 'entities',
    sortColumn: 'updated_at',
    idColumn: 'id',
    columns: ['id', 'slug', 'name', 'type', 'aliases', 'summary', 'updated_at'],
    responseKey: 'entities',
    filters: [
      { name: 'type', kind: 'enum', column: 'type', values: ['organization', 'asset', 'protocol', 'person', 'topic', 'place', 'event', 'product', 'regulation'] },
      { name: 'q', kind: 'q', searchColumns: ['name', 'slug'] },
    ],
    fixed: { status: 'eq.active' },
  },
  {
    name: 'entity-items',
    table: 'entity_items',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'title', 'summary', 'angle', 'occurred_at', 'created_at', 'image_url'],
    responseKey: 'items',
    embed: { fk: 'entity_items_main_entity_id_fkey', fields: ['slug', 'name'] },
    filters: [
      { name: 'entity', kind: 'entity', column: 'main_entity_id' },
      { name: 'angle', kind: 'enum', column: 'angle', values: ['new_story', 'existing_story', 'plain_update'] },
    ],
    fixed: { status: 'eq.active' },
  },
  {
    name: 'latest-updates',
    table: 'latest_updates',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'headline', 'what_happened', 'how_we_got_here', 'what_to_watch', 'published_at', 'created_at'],
    responseKey: 'latestUpdates',
    embed: { fk: 'latest_updates_entity_id_fkey', fields: ['slug', 'name'] },
    filters: [
      { name: 'entity', kind: 'entity', column: 'entity_id' },
    ],
    fixed: { visibility: 'eq.live' },
  },
  {
    name: 'analyst',
    table: 'decisions',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'signal_id', 'decision', 'reason', 'targets', 'confidence', 'created_at'],
    responseKey: 'decisions',
    filters: [
      { name: 'entity', kind: 'targets' },
    ],
    // Only decisions that name at least one entity: an empty or missing targets list isn't worth selling.
    fixed: { decision: 'eq.keep', targets: 'neq.[]' },
  },
]
