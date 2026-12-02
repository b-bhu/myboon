/**
 * #959 Internal API (B) Part 1 + #977 Part 2a (move-item): the atlas.admin_* functions and the
 * append-only atlas.admin_actions log, on a throwaway LOCAL Postgres (ANALYST_TEST_ADMIN_URL;
 * skipped when unset). createThrowawayDatabase applies every migration, so both this issue's
 * and #959's are on the database. Functions run as service_role, the role the API uses.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { MIGRATIONS_DIR, ROLLBACKS_DIR, applySqlFile, createThrowawayDatabase, type ThrowawayDatabase } from '@myboon/atlas-schema';

const ADMIN_URL = process.env.ANALYST_TEST_ADMIN_URL?.trim() ?? '';
const MIGRATION = '20261201053000_atlas_admin_actions.sql';
const ROLLBACK = '20261201053000_atlas_admin_actions.down.sql';
const MOVE_MIGRATION = '20261202113000_atlas_admin_move_item.sql';
const MOVE_ROLLBACK = '20261202113000_atlas_admin_move_item.down.sql';
const FUNCTIONS = [
  'atlas.admin_edit_entity(text,text,jsonb,text)',
  'atlas.admin_review_entity(text,text,text,text)',
  'atlas.admin_undo(text,bigint,text)',
  'atlas.admin_move_item(text,uuid,text,text)',
];

type Row = Record<string, unknown>;
type PgError = Error & { code?: string };

describe.skipIf(ADMIN_URL === '')('#959 admin actions: edit, review, undo, append-only log (local Postgres)', () => {
  let db: ThrowawayDatabase;
  let client: pg.Client;

  beforeAll(async () => {
    db = await createThrowawayDatabase(ADMIN_URL);
    client = new pg.Client({ connectionString: db.url });
    await client.connect();
  });
  afterAll(async () => { await client?.end(); await db?.drop(); });

  const q = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as Row[];
  /** Run one statement as `role` (service_role is what PostgREST uses for the API). */
  async function as(role: string, sql: string, params: unknown[] = []): Promise<Row[]> {
    await client.query(`set role ${role}`);
    try {
      return (await client.query(sql, params)).rows as Row[];
    } finally {
      await client.query('reset role');
    }
  }
  async function fails(role: string, sql: string, params: unknown[] = []): Promise<PgError> {
    try {
      await as(role, sql, params);
    } catch (err) {
      return err as PgError;
    }
    throw new Error(`expected failure: ${sql}`);
  }
  const edit = (slug: string, patch: unknown, caller = 'bibhu', reason: string | null = null) =>
    as('service_role', 'select * from atlas.admin_edit_entity($1, $2, $3::jsonb, $4)', [caller, slug, JSON.stringify(patch), reason]);
  const review = (slug: string, verdict: string) =>
    as('service_role', 'select * from atlas.admin_review_entity($1, $2, $3, $4)', ['bibhu', slug, verdict, 'checked']);
  const undo = (id: unknown) => as('service_role', 'select * from atlas.admin_undo($1, $2, $3)', ['bibhu', id, 'oops']);
  /** #977: p_to_slug by slug; p_item_id cast from text like PostgREST's JSON round-trip does. */
  const move = (itemId: unknown, toSlug: string) =>
    as('service_role', 'select * from atlas.admin_move_item($1, $2::uuid, $3, $4)', ['bibhu', itemId, toSlug, 'wrong entity']);

  async function newSignal(): Promise<string> {
    const id = `sig-${randomBytes(6).toString('hex')}`;
    await q(`insert into atlas.signals (signal_id, schema_version, source, source_id, type, text, link, occurred_at)
             values ($1, 1, 'tokens_xyz', $1, 'news', 'a signal for the move tests', null, now())`, [id]);
    return id;
  }
  async function newItem(entityId: unknown, opts: { signalId?: string | null; status?: 'active' | 'merged'; mergedInto?: unknown } = {}): Promise<Row> {
    return (await q(
      `insert into atlas.entity_items (item_key, title, summary, main_entity_id, signal_id, angle, status, merged_into_id, occurred_at)
       values ($1, 'An item', 'A summary', $2, $3, 'plain_update', $4, $5, now()) returning *`,
      [`item-${randomBytes(6).toString('hex')}`, entityId, opts.signalId ?? null, opts.status ?? 'active', opts.mergedInto ?? null]))[0]!;
  }

  async function newEntity(status = 'active'): Promise<Row> {
    const slug = `e-${randomBytes(4).toString('hex')}`;
    return (await q(
      `insert into atlas.entities (slug, name, type, aliases, summary, status, card)
       values ($1, $2, 'protocol', '{one,two}', 'first summary', $3, '{"image":{"url":"https://x.test/a.png"}}') returning *`,
      [slug, `Name ${slug}`, status]))[0]!;
  }
  const entity = async (slug: string) => (await q('select * from atlas.entities where slug = $1', [slug]))[0]!;
  const logCount = async () => Number((await q('select count(*) n from atlas.admin_actions'))[0]!.n);
  /** Every column except updated_at, which the touch trigger stamps on each write. */
  const comparable = (row: Row) => { const { updated_at: _u, ...rest } = row; return rest; };

  it('edit name: one log row with caller, action, before and after; the entity changes', async () => {
    const e = await newEntity();
    const [row] = await edit(e.slug as string, { name: 'Renamed' }, 'bibhu', 'typo');
    expect(row).toMatchObject({ caller: 'bibhu', action: 'edit_entity', reason: 'typo', undo_of: null });
    const before = (row!.before as Row)['atlas.entities'] as Record<string, Row>;
    const after = (row!.after as Row)['atlas.entities'] as Record<string, Row>;
    expect(before[e.id as string]!.name).toBe(e.name);
    expect(after[e.id as string]!.name).toBe('Renamed');
    expect((await entity(e.slug as string)).name).toBe('Renamed');
  });

  it('edit with slug, type, status, aliases or an unknown key gives MBA00 (400) and changes and logs nothing', async () => {
    const e = await newEntity();
    const n = await logCount();
    for (const patch of [{ slug: 'x' }, { type: 'asset' }, { status: 'retired' }, { aliases: [] }, { colour: 'red' }, { name: 'ok', slug: 'x' }, {}, { name: '' }, { show_in_carousel: 'yes' }, { summary: 3 }]) {
      const err = await fails('service_role', 'select * from atlas.admin_edit_entity($1, $2, $3::jsonb, null)', ['bibhu', e.slug, JSON.stringify(patch)]);
      expect(err.code, JSON.stringify(patch)).toBe('MBA00');
    }
    expect(comparable(await entity(e.slug as string))).toEqual(comparable(e));
    expect(await logCount()).toBe(n);
  });

  it('edit of an unknown slug gives MBA04 (404); a reason over 500 characters gives MBA00', async () => {
    expect((await fails('service_role', `select * from atlas.admin_edit_entity('bibhu', 'no-such-entity', '{"name":"x"}', null)`)).code).toBe('MBA04');
    const e = await newEntity();
    expect((await fails('service_role', 'select * from atlas.admin_edit_entity($1, $2, $3, $4)', ['bibhu', e.slug, '{"name":"x"}', 'r'.repeat(501)])).code).toBe('MBA00');
  });

  it('summary and show_in_carousel can be patched together; summary can be cleared to null', async () => {
    const e = await newEntity();
    await edit(e.slug as string, { summary: null, show_in_carousel: true });
    const now = await entity(e.slug as string);
    expect(now.summary).toBeNull();
    expect(now.show_in_carousel).toBe(true);
    expect(now.name).toBe(e.name);
  });

  it('approving a non-proposed entity gives MBA09 (409) and changes nothing', async () => {
    const e = await newEntity('active');
    const n = await logCount();
    expect((await fails('service_role', `select * from atlas.admin_review_entity('bibhu', $1, 'approve', null)`, [e.slug])).code).toBe('MBA09');
    expect(comparable(await entity(e.slug as string))).toEqual(comparable(e));
    expect(await logCount()).toBe(n);
  });

  it('approve sets active, reject sets retired, both stamp entity_reviewed_at; a bad verdict gives MBA00', async () => {
    const a = await newEntity('proposed');
    const [row] = await review(a.slug as string, 'approve');
    expect(row).toMatchObject({ action: 'review_entity', params: { verdict: 'approve' } });
    const approved = await entity(a.slug as string);
    expect(approved.status).toBe('active');
    expect(approved.entity_reviewed_at).not.toBeNull();

    const r = await newEntity('proposed');
    await review(r.slug as string, 'reject');
    const rejected = await entity(r.slug as string);
    expect(rejected.status).toBe('retired');
    expect(rejected.entity_reviewed_at).not.toBeNull();
    expect((await q('select count(*) n from atlas.entities where slug = $1', [r.slug]))[0]!.n).toBe('1');

    const p = await newEntity('proposed');
    expect((await fails('service_role', `select * from atlas.admin_review_entity('bibhu', $1, 'maybe', null)`, [p.slug])).code).toBe('MBA00');
    expect((await fails('service_role', `select * from atlas.admin_review_entity('bibhu', 'no-such-entity', 'approve', null)`)).code).toBe('MBA04');
  });

  it('undo of an edit restores every column as before and is logged as undo with undo_of', async () => {
    const e = await newEntity();
    const [action] = await edit(e.slug as string, { name: 'Changed', summary: null, show_in_carousel: true });
    const [u] = await undo(action!.id);
    expect(u).toMatchObject({ caller: 'bibhu', action: 'undo', undo_of: action!.id, reason: 'oops' });
    expect(comparable(await entity(e.slug as string))).toEqual(comparable(e));
    expect((u!.before as Row)).toEqual(action!.after);
  });

  it('undo of a review restores status and entity_reviewed_at', async () => {
    const e = await newEntity('proposed');
    const [action] = await review(e.slug as string, 'reject');
    await undo(action!.id);
    const now = await entity(e.slug as string);
    expect(comparable(now)).toEqual(comparable(e));
    expect(now.status).toBe('proposed');
    expect(now.entity_reviewed_at).toBeNull();
  });

  it('undoing twice, or undoing an undo, gives MBA09 (409); an unknown id gives MBA04', async () => {
    const e = await newEntity();
    const [action] = await edit(e.slug as string, { name: 'Once' });
    const [u] = await undo(action!.id);
    expect((await fails('service_role', `select * from atlas.admin_undo('bibhu', $1, null)`, [action!.id])).code).toBe('MBA09');
    expect((await fails('service_role', `select * from atlas.admin_undo('bibhu', $1, null)`, [u!.id])).code).toBe('MBA09');
    expect((await fails('service_role', `select * from atlas.admin_undo('bibhu', 999999999, null)`)).code).toBe('MBA04');
  });

  it('undo after the row changed since gives MBA09 naming the row, and changes and logs nothing', async () => {
    const e = await newEntity();
    const [action] = await edit(e.slug as string, { name: 'Mine' });
    await q(`update atlas.entities set summary = 'pipeline wrote this' where id = $1`, [e.id]);
    const changed = await entity(e.slug as string);
    const n = await logCount();
    const err = await fails('service_role', `select * from atlas.admin_undo('bibhu', $1, null)`, [action!.id]);
    expect(err.code).toBe('MBA09');
    expect(err.message).toContain(`atlas.entities:${e.id as string}`);
    expect(await entity(e.slug as string)).toEqual(changed);
    expect(await logCount()).toBe(n);
  });

  it('#977 move: sets main_entity_id and logs one row with target {item_id, to, from}, params {item_id, to}, before/after of the item only', async () => {
    const from = await newEntity();
    const to = await newEntity();
    const item = await newItem(from.id as string, { signalId: await newSignal() });
    const beforeJ = (await q('select to_jsonb(t) j from atlas.entity_items t where id = $1', [item.id]))[0]!.j as Row;
    const [row] = await move(item.id as string, to.slug as string);
    expect(row).toMatchObject({
      caller: 'bibhu', action: 'move_item', reason: 'wrong entity', undo_of: null,
      target: { item_id: item.id, to: to.slug, from: { id: from.id, slug: from.slug } },
      params: { item_id: item.id, to: to.slug },
    });
    const before = (row!.before as Row)['atlas.entity_items'] as Record<string, Row>;
    const after = (row!.after as Row)['atlas.entity_items'] as Record<string, Row>;
    expect(Object.keys(before)).toEqual([item.id as string]);
    expect(Object.keys(after)).toEqual([item.id as string]);
    expect(Object.keys(row!.before as Row)).toEqual(['atlas.entity_items']);
    expect(Object.keys(row!.after as Row)).toEqual(['atlas.entity_items']);
    expect(before[item.id as string]!).toEqual(beforeJ);
    expect(after[item.id as string]!).toEqual((await q('select to_jsonb(t) j from atlas.entity_items t where id = $1', [item.id]))[0]!.j as Row);
    expect(after[item.id as string]!.main_entity_id).toBe(to.id);
  });

  it('#977 move onto a proposed, differently-typed entity works, as does a signal-less item', async () => {
    const from = await newEntity();
    const to = (await q(
      `insert into atlas.entities (slug, name, type, status) values ($1, 'Cross Type', 'place', 'proposed') returning *`,
      [`t-${randomBytes(4).toString('hex')}`]))[0]!;
    const item = await newItem(from.id as string);
    const [row] = await move(item.id as string, to.slug as string);
    expect(row!.action).toBe('move_item');
    expect((await q('select main_entity_id from atlas.entity_items where id = $1', [item.id]))[0]!.main_entity_id).toBe(to.id);
  });

  it('#977 move rule 409s: target already has the signal, item not active, retired target, already on target — nothing changes, nothing logged', async () => {
    const clashFrom = await newEntity();
    const clashTarget = await newEntity();
    const signalId = await newSignal();
    const clashItem = await newItem(clashFrom.id, { signalId });
    await newItem(clashTarget.id, { signalId });
    const mergedEntity = await newEntity();
    const tombstone = await newItem(mergedEntity.id, { status: 'merged', mergedInto: (await newItem(mergedEntity.id)).id });
    const retired = (await q(
      `insert into atlas.entities (slug, name, type, status) values ($1, 'Gone', 'protocol', 'retired') returning *`,
      [`t-${randomBytes(4).toString('hex')}`]))[0]!;
    const own = await newItem(clashFrom.id);
    const placement = async (itemId: unknown) => (await q('select main_entity_id from atlas.entity_items where id = $1', [itemId]))[0]!.main_entity_id;
    const cases: Array<[unknown, string, unknown]> = [
      [clashItem.id, clashTarget.slug as string, clashItem.main_entity_id],
      [tombstone.id, clashFrom.slug as string, tombstone.main_entity_id],
      [own.id, retired.slug as string, own.main_entity_id],
      [own.id, clashFrom.slug as string, own.main_entity_id],
    ];
    const n = await logCount();
    for (const [itemId, toSlug, was] of cases) {
      await expect(move(itemId, toSlug)).rejects.toMatchObject({ code: 'MBA09' });
      expect(await placement(itemId), JSON.stringify({ itemId, toSlug })).toBe(was);
    }
    expect(await logCount()).toBe(n);
  });

  it('#977 move 404s: unknown item id and unknown slug give MBA04', async () => {
    const n = await logCount();
    await expect(move('00000000-0000-7000-8000-000000000000', 'no-such-target-or-item')).rejects.toMatchObject({ code: 'MBA04' });
    const from = await newEntity();
    const item = await newItem(from.id);
    await expect(move(item.id as string, 'no-such-entity')).rejects.toMatchObject({ code: 'MBA04' });
    expect((await q('select main_entity_id from atlas.entity_items where id = $1', [item.id]))[0]!.main_entity_id).toBe(from.id);
    expect(await logCount()).toBe(n);
  });

  it('#977 undo of a move restores the item exactly; undo twice, or after the item changed, gives MBA09', async () => {
    const from = await newEntity();
    const to = await newEntity();
    const item = await newItem(from.id);
    const [action] = await move(item.id as string, to.slug as string);
    const [u] = await undo(action!.id);
    expect(u).toMatchObject({ caller: 'bibhu', action: 'undo', undo_of: action!.id, reason: 'oops' });
    expect(comparable((await q('select * from atlas.entity_items where id = $1', [item.id]))[0]!)).toEqual(comparable(item));
    await expect(undo(action!.id)).rejects.toMatchObject({ code: 'MBA09' });

    const changed = await newItem(from.id);
    const [moved2] = await move(changed.id as string, to.slug as string);
    await q(`update atlas.entity_items set title = 'pipeline touched this' where id = $1`, [changed.id]);
    await expect(undo(moved2!.id)).rejects.toMatchObject({ code: 'MBA09' });
    const now = (await q('select * from atlas.entity_items where id = $1', [changed.id]))[0]!;
    expect(now.main_entity_id).toBe(to.id);
    expect(now.title).toBe('pipeline touched this');
  });

  it('#977 rollback drops only atlas.admin_move_item; the #959 table and functions remain and the up reapplies cleanly', async () => {
    const fresh = await createThrowawayDatabase(ADMIN_URL);
    const c = new pg.Client({ connectionString: fresh.url });
    await c.connect();
    const objects = async () => (await c.query(
      `select 'rel ' || c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'atlas' and c.relname like 'admin\\_%'
       union all select 'fn ' || p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'atlas' and p.proname like 'admin\\_%'
       order by 1`)).rows.map((r) => r.n as string);
    try {
      const up = await objects();
      expect(up).toEqual(expect.arrayContaining(['fn admin_move_item', 'rel admin_actions', 'fn admin_undo']));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK));
      const gone = (await objects()).filter((o) => o === 'fn admin_move_item');
      expect(gone).toEqual([]);
      expect(await objects()).toEqual(up.filter((o) => o !== 'fn admin_move_item'));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MOVE_MIGRATION));
      expect(await objects()).toEqual(up);
      const [r] = (await c.query(`select has_function_privilege('service_role', 'atlas.admin_move_item(text,uuid,text,text)', 'execute') ok`)).rows;
      expect(r!.ok).toBe(true);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });

  it('update, delete and truncate on atlas.admin_actions raise errors, even for the owner', async () => {
    const e = await newEntity();
    const [action] = await edit(e.slug as string, { name: 'Logged' });
    for (const sql of [
      `update atlas.admin_actions set reason = 'x' where id = ${action!.id as string}`,
      `delete from atlas.admin_actions where id = ${action!.id as string}`,
      'truncate atlas.admin_actions',
    ]) {
      await expect(client.query(sql), sql).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('caller comes from p_caller only; a malformed caller gives MBA00', async () => {
    const e = await newEntity();
    expect((await fails('service_role', 'select * from atlas.admin_edit_entity($1, $2, $3, null)', ['', e.slug, '{"name":"x"}'])).code).toBe('MBA00');
    expect((await fails('service_role', 'select * from atlas.admin_edit_entity($1, $2, $3, null)', ['Bad Caller', e.slug, '{"name":"x"}'])).code).toBe('MBA00');
  });

  it('anon and authenticated cannot execute any admin_* function; service_role has no write grants on the log', async () => {
    for (const fn of FUNCTIONS) {
      for (const role of ['anon', 'authenticated', 'public']) {
        const [r] = await q(`select has_function_privilege($1, $2, 'execute') ok`, [role, fn]);
        expect(r!.ok, `${role} ${fn}`).toBe(false);
      }
      const [s] = await q(`select has_function_privilege('service_role', $1, 'execute') ok`, [fn]);
      expect(s!.ok, fn).toBe(true);
    }
    const e = await newEntity('proposed');
    expect((await fails('anon', `select * from atlas.admin_review_entity('bibhu', $1, 'approve', null)`, [e.slug])).code).toBe('42501');
    expect((await fails('authenticated', `select * from atlas.admin_edit_entity('bibhu', $1, '{"name":"x"}', null)`, [e.slug])).code).toBe('42501');
    expect((await fails('anon', `select * from atlas.admin_move_item('bibhu', '00000000-0000-7000-8000-000000000000', 'x', null)`)).code).toBe('42501');
    expect((await fails('authenticated', `select * from atlas.admin_move_item('bibhu', '00000000-0000-7000-8000-000000000000', 'x', null)`)).code).toBe('42501');
    for (const priv of ['insert', 'update', 'delete', 'truncate']) {
      const [r] = await q(`select has_table_privilege('service_role', 'atlas.admin_actions', $1) ok`, [priv]);
      expect(r!.ok, priv).toBe(false);
    }
    const [sel] = await q(`select has_table_privilege('service_role', 'atlas.admin_actions_log', 'select') ok`);
    expect(sel!.ok).toBe(true);
    expect((await fails('service_role', `insert into atlas.admin_actions (caller, action, before, after) values ('bibhu', 'edit_entity', '{}', '{}')`)).code).toBe('42501');
  });

  it('atlas_analyst gets permission denied reading the log table and the view (DB Guy, PR #962)', async () => {
    for (const rel of ['atlas.admin_actions', 'atlas.admin_actions_log']) {
      const [r] = await q(`select has_table_privilege('atlas_analyst', $1, 'select') ok`, [rel]);
      expect(r!.ok, rel).toBe(false);
      const err = await fails('atlas_analyst', `select count(*) from ${rel}`);
      expect(err.code, rel).toBe('42501');
      expect(err.message, rel).toMatch(/permission denied/);
    }
  });

  it('admin_actions_log shows undone_by for undone actions', async () => {
    const e = await newEntity();
    const [a] = await edit(e.slug as string, { name: 'A' });
    const [b] = await edit(e.slug as string, { name: 'B' });
    const [u] = await undo(b!.id);
    const rows = await as('service_role', 'select id, undone_by from atlas.admin_actions_log where id = any($1::bigint[]) order by id', [[a!.id, b!.id]]);
    expect(rows).toEqual([{ id: a!.id, undone_by: null }, { id: b!.id, undone_by: u!.id }]);
  });

  it('rollback removes the table, view, functions and grants; the migration then applies again cleanly', async () => {
    const fresh = await createThrowawayDatabase(ADMIN_URL);
    const c = new pg.Client({ connectionString: fresh.url });
    await c.connect();
    const objects = async () => (await c.query(
      `select 'rel ' || c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'atlas' and c.relname like 'admin\\_%'
       union all select 'fn ' || p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'atlas' and p.proname like 'admin\\_%'
       order by 1`)).rows.map((r) => r.n as string);
    try {
      const up = await objects();
      expect(up).toEqual(expect.arrayContaining(['rel admin_actions', 'rel admin_actions_log', 'fn admin_edit_entity', 'fn admin_review_entity', 'fn admin_undo', 'fn admin_move_item']));
      // Rollbacks run in reverse order of the migrations: admin_move_item RETURNS
      // atlas.admin_actions, so the #959 down can only drop the table after the move function is gone.
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK));
      expect(await objects()).toEqual([]);
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MOVE_MIGRATION));
      expect(await objects()).toEqual(up);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
