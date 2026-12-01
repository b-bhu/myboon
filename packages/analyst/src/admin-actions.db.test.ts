/**
 * #959 Internal API (B) Part 1: the atlas.admin_* functions and the append-only
 * atlas.admin_actions log, on a throwaway LOCAL Postgres (ANALYST_TEST_ADMIN_URL;
 * skipped when unset). Functions run as service_role, the role the API uses.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { MIGRATIONS_DIR, ROLLBACKS_DIR, applySqlFile, createThrowawayDatabase, type ThrowawayDatabase } from '@myboon/atlas-schema';

const ADMIN_URL = process.env.ANALYST_TEST_ADMIN_URL?.trim() ?? '';
const MIGRATION = '20261201053000_atlas_admin_actions.sql';
const ROLLBACK = '20261201053000_atlas_admin_actions.down.sql';
const FUNCTIONS = [
  'atlas.admin_edit_entity(text,text,jsonb,text)',
  'atlas.admin_review_entity(text,text,text,text)',
  'atlas.admin_undo(text,bigint,text)',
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
      expect(up).toEqual(expect.arrayContaining(['rel admin_actions', 'rel admin_actions_log', 'fn admin_edit_entity', 'fn admin_review_entity', 'fn admin_undo']));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK));
      expect(await objects()).toEqual([]);
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MIGRATION));
      expect(await objects()).toEqual(up);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
