/**
 * #959 Internal API (B) Part 1, #977 Part 2a (move-item), #978 Part 2b (rerun-signal), #979
 * Part 2c (merge-entities) and #1198 Part 2d (create-entity): the atlas.admin_* functions and the
 * append-only atlas.admin_actions
 * log, on a throwaway LOCAL Postgres (ANALYST_TEST_ADMIN_URL; skipped when unset).
 * createThrowawayDatabase applies every migration, so all of them are on the database. Functions
 * run as service_role, the role the API uses.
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
const RERUN_MIGRATION = '20261202130000_atlas_admin_rerun_signal.sql';
const RERUN_ROLLBACK = '20261202130000_atlas_admin_rerun_signal.down.sql';
const MERGE_MIGRATION = '20261202140000_atlas_admin_merge_entities.sql';
const MERGE_ROLLBACK = '20261202140000_atlas_admin_merge_entities.down.sql';
const CREATE_MIGRATION = '20261212000000_atlas_admin_create_entity.sql';
const CREATE_ROLLBACK = '20261212000000_atlas_admin_create_entity.down.sql';
const FUNCTIONS = [
  'atlas.admin_edit_entity(text,text,jsonb,text)',
  'atlas.admin_review_entity(text,text,text,text)',
  'atlas.admin_undo(text,bigint,text)',
  'atlas.admin_move_item(text,uuid,text,text)',
  'atlas.admin_rerun_signal(text,text,text)',
  'atlas.admin_merge_entities(text,text,text,text)',
  'atlas.admin_create_entity(text,text,text,text,text,text[],text)',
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
  /** #978: p_signal_id as the API sends it (text), reason as given. */
  const rerun = (signalId: unknown, reason: string | null = 'analyst missed it') =>
    as('service_role', 'select * from atlas.admin_rerun_signal($1, $2, $3)', ['bibhu', signalId, reason]);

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

  // #978 rerun-signal: reset a signal so the analyst claims it again, and the undo special case.
  const signalRow = async (id: unknown) => (await q('select * from atlas.signals where signal_id = $1', [id]))[0]!;
  /** The signal row and its decision row (or null) as jsonb, to compare before and after. */
  const snapshot = async (id: unknown) => (await q(
    `select (select to_jsonb(s) from atlas.signals s where s.signal_id = $1) as signal,
            (select to_jsonb(d) from atlas.decisions d where d.signal_id = $1) as decision`, [id]))[0]!;
  /** A decision as PgHandoffSink writes it: keep = pending, ignore/unclear = none; emStatus null = a legacy row. */
  async function newDecision(signalId: unknown, emStatus: string | null, decision = 'ignore'): Promise<Row> {
    return (await q(
      `insert into atlas.decisions (schema_version, signal_id, analyst_version, decision, reason, targets, handoff, handoff_version, em_status)
       values (1, $1, 'analyst-test', $2, 'first pass', '[]'::jsonb, '{"decision":"x"}'::jsonb, 1, $3) returning *`,
      [signalId, decision, emStatus]))[0]!;
  }
  /** A live claim (or an expired one with a negative interval), as signal_claim sets it. */
  const claimSignal = (id: unknown, expiresIn = '5 minutes') => q(
    `update atlas.signals set claimed_by = 'worker-test', claim_token = gen_random_uuid(), claim_expires_at = now() + $2::interval where signal_id = $1`,
    [id, expiresIn]);

  it('#978 rerun with no decision: one log row, before and after hold only the signal, and the signal is reset to received', async () => {
    const id = await newSignal();
    await q(`update atlas.signals set status = 'parked', parked_reason = 'unclear: test', attempts = 2, last_error = 'boom',
             next_attempt_at = now() + interval '1 day' where signal_id = $1`, [id]);
    const beforeSignal = (await snapshot(id)).signal;
    const [row] = await rerun(id);
    expect(row).toMatchObject({
      caller: 'bibhu', action: 'rerun_signal', reason: 'analyst missed it', undo_of: null,
      target: { signal_id: id }, params: { signal_id: id },
    });
    expect(Object.keys(row!.before as Row)).toEqual(['atlas.signals']);
    expect(Object.keys(row!.after as Row)).toEqual(['atlas.signals']);
    expect((row!.before as Row)['atlas.signals']).toEqual({ [id as string]: beforeSignal });
    expect(Object.keys((row!.after as Row)['atlas.signals'] as Row)).toEqual([id]);
    expect(await signalRow(id)).toMatchObject({
      status: 'received', attempts: 0, parked_reason: null, last_error: null, claim_token: null, claim_expires_at: null, claimed_by: null,
    });
    expect((await q('select next_attempt_at <= now() ok from atlas.signals where signal_id = $1', [id]))[0]!.ok).toBe(true);
    expect((await snapshot(id)).decision).toBeNull();
  });

  it('#978 rerun with a none decision: the decision is in before and after, unchanged, and keeps its id', async () => {
    const id = await newSignal();
    const d = await newDecision(id, 'none');
    const before = await snapshot(id);
    const [row] = await rerun(id);
    expect(Object.keys(row!.before as Row).sort()).toEqual(['atlas.decisions', 'atlas.signals']);
    expect(Object.keys(row!.after as Row).sort()).toEqual(['atlas.decisions', 'atlas.signals']);
    expect((row!.before as Row)['atlas.decisions']).toEqual({ [d.id as string]: before.decision });
    expect((row!.after as Row)['atlas.decisions']).toEqual((row!.before as Row)['atlas.decisions']);
    expect(await snapshot(id)).toEqual({ signal: expect.objectContaining({ status: 'received' }), decision: before.decision });
  });

  it('#978 rerun is 409 (MBA09) for a pending, story or legacy null decision, a deleted signal, or a claimed signal; nothing changes and nothing is logged', async () => {
    const pending = await newSignal();
    await newDecision(pending, 'pending', 'keep');
    const story = await newSignal();
    await newDecision(story, 'pending', 'keep');
    await q(`update atlas.decisions set em_status = 'story' where signal_id = $1`, [story]);
    const legacy = await newSignal();
    await newDecision(legacy, null);
    const deleted = await newSignal();
    await q(`update atlas.signals set status = 'deleted' where signal_id = $1`, [deleted]);
    const claimed = await newSignal();
    await claimSignal(claimed);
    const n = await logCount();
    for (const id of [pending, story, legacy, deleted, claimed]) {
      const before = await snapshot(id);
      await expect(rerun(id), id as string).rejects.toMatchObject({ code: 'MBA09' });
      expect(await snapshot(id), id as string).toEqual(before);
    }
    expect(await logCount()).toBe(n);
  });

  it('#978 rerun of an unknown signal gives MBA04 (404); a missing, blank or over-200-character signal id gives MBA00 (400)', async () => {
    const call = (id: unknown) => fails('service_role', 'select * from atlas.admin_rerun_signal($1, $2, $3)', ['bibhu', id, null]);
    expect((await call('no-such-signal')).code).toBe('MBA04');
    for (const bad of [null, '', '   ', 'x'.repeat(201)]) {
      expect((await call(bad)).code, JSON.stringify(bad).slice(0, 12)).toBe('MBA00');
    }
  });

  it('#978 an expired claim is not a claim: the re-run goes ahead and clears the claim fields', async () => {
    const id = await newSignal();
    await claimSignal(id, '-1 minute');
    const [row] = await rerun(id);
    expect(row).toMatchObject({ action: 'rerun_signal' });
    expect(await signalRow(id)).toMatchObject({ status: 'received', claimed_by: null, claim_token: null, claim_expires_at: null });
  });

  it('#978 undo before the analyst picks the re-run up restores the signal and the none decision exactly as before', async () => {
    const id = await newSignal();
    await newDecision(id, 'none');
    await q(`update atlas.signals set status = 'analysed', attempts = 1 where signal_id = $1`, [id]);
    const before = await snapshot(id);
    const [action] = await rerun(id);
    const [u] = await undo(action!.id);
    expect(u).toMatchObject({ caller: 'bibhu', action: 'undo', undo_of: action!.id, reason: 'oops' });
    expect(await snapshot(id)).toEqual(before);
  });

  it('#978 undo after the analyst upserted the none decision to pending (no items) restores the signal and the decision to before; the id is kept', async () => {
    const id = await newSignal();
    const d = await newDecision(id, 'none');
    await q(`update atlas.signals set status = 'analysed' where signal_id = $1`, [id]);
    const before = await snapshot(id);
    const [action] = await rerun(id);
    // The analyst's second save, in place (what the #978 upsert does for a none row).
    await q(`update atlas.signals set status = 'analysed', attempts = 1 where signal_id = $1`, [id]);
    await q(`update atlas.decisions set decision = 'keep', reason = 'second pass', targets = '[]'::jsonb,
             handoff = '{"decision":"keep"}'::jsonb, em_status = 'pending' where signal_id = $1`, [id]);
    expect((await q('select id from atlas.decisions where signal_id = $1', [id]))[0]!.id).toBe(d.id);
    await undo(action!.id);
    expect(await snapshot(id)).toEqual(before);
  });

  it('#978 undo is 409 (MBA09, nothing changes) when the decision moved past none/pending, when entity items exist, when the signal is claimed, when a decision appeared after a no-decision re-run, or when undone twice', async () => {
    const moved = await newSignal();
    await newDecision(moved, 'none');
    const [movedAction] = await rerun(moved);
    await q(`update atlas.decisions set decision = 'keep', em_status = 'pending', targets = '[]'::jsonb, handoff = '{"decision":"keep"}'::jsonb where signal_id = $1`, [moved]);
    await q(`update atlas.decisions set em_status = 'story' where signal_id = $1`, [moved]);

    const withItems = await newSignal();
    await newDecision(withItems, 'none');
    const [itemsAction] = await rerun(withItems);
    await newItem((await newEntity()).id, { signalId: withItems });

    const claimedNow = await newSignal();
    await newDecision(claimedNow, 'none');
    const [claimedAction] = await rerun(claimedNow);
    await claimSignal(claimedNow);

    const appeared = await newSignal();
    const [appearedAction] = await rerun(appeared);
    await newDecision(appeared, 'pending', 'keep');

    const twice = await newSignal();
    await newDecision(twice, 'none');
    const [twiceAction] = await rerun(twice);
    await undo(twiceAction!.id);

    for (const [id, action] of [[moved, movedAction], [withItems, itemsAction], [claimedNow, claimedAction], [appeared, appearedAction], [twice, twiceAction]] as const) {
      const before = await snapshot(id);
      await expect(undo(action!.id), id as string).rejects.toMatchObject({ code: 'MBA09' });
      expect(await snapshot(id), id as string).toEqual(before);
    }
  });

  // #979 merge-entities: move the loser's rows to the winner, retire the loser, undo with the generic undo.
  /** p_winner_slug and p_loser_slug as the API sends them (text), reason as given. */
  const merge = (winnerSlug: unknown, loserSlug: unknown, reason: string | null = 'duplicate entity') =>
    as('service_role', 'select * from atlas.admin_merge_entities($1, $2, $3, $4)', ['bibhu', winnerSlug, loserSlug, reason]);
  const itemRow = async (id: unknown) => (await q('select * from atlas.entity_items where id = $1', [id]))[0]!;
  const aliasRow = async (id: unknown) => (await q('select * from atlas.entity_aliases where id = $1', [id]))[0]!;
  const contextRow = async (id: unknown) => (await q('select * from atlas.entity_context where id = $1', [id]))[0]!;
  async function newAlias(entityId: unknown, alias: string): Promise<Row> {
    return (await q(
      `insert into atlas.entity_aliases (entity_id, type, alias)
       select e.id, e.type, $2 from atlas.entities e where e.id = $1 returning *`,
      [entityId, alias]))[0]!;
  }
  /** A story on an entity (#979: a merge moves the loser's stories). */
  async function newStory(entityId: unknown, status: 'open' | 'closed' = 'open'): Promise<Row> {
    return (await q(
      `insert into atlas.stories (slug, title, entity_id, status) values ($1, 'Merge test story', $2, $3) returning *`,
      [`merge-story-${suffix()}`, entityId, status]))[0]!;
  }
  const storyRow = async (id: unknown) => (await q('select * from atlas.stories where id = $1', [id]))[0]!;
  /** A parked context row for (entity, signal). The signal's decision is created when it has none. */
  async function newContext(entityId: unknown, signalId: unknown): Promise<Row> {
    const found = await q('select id from atlas.decisions where signal_id = $1', [signalId]);
    // The insert guard allows only null, pending or none; parked is set the way the entity manager sets it.
    let decisionId = found[0]?.id
    if (!decisionId) {
      decisionId = (await newDecision(signalId, 'pending')).id
      await q(`update atlas.decisions set em_status = 'parked' where id = $1`, [decisionId])
    }
    return (await q(
      `insert into atlas.entity_context (entity_id, signal_id, decision_id, reason)
       values ($1, $2, $3, 'parked for the merge tests') returning *`,
      [entityId, signalId, decisionId]))[0]!;
  }
  const suffix = () => randomBytes(3).toString('hex');

  it('#979 merge: active items move, a clash tombstones into the winner item, aliases keep their ids, context moves except a clash, the loser retires, and one log row is written', async () => {
    const winner = await newEntity('active');
    await q(`update atlas.entities set aliases = '{Alpha,two}' where id = $1`, [winner.id]);
    const loser = await newEntity('active');
    const sigClash = await newSignal();
    const itemMoves = await newItem(loser.id, { signalId: await newSignal() });
    const itemNoSignal = await newItem(loser.id);
    const itemClash = await newItem(loser.id, { signalId: sigClash });
    const itemWinnerSame = await newItem(winner.id, { signalId: sigClash });
    const itemOther = await newItem(winner.id);
    const itemOldTombstone = await newItem(loser.id, { status: 'merged', mergedInto: itemOther.id });
    const oldTombstoneBefore = comparable(await itemRow(itemOldTombstone.id));
    const aliasA = await newAlias(loser.id, `Loser A ${suffix()}`);
    const aliasB = await newAlias(loser.id, `Loser B ${suffix()}`);
    const ctxMoves = await newContext(loser.id, await newSignal());
    const sigShared = await newSignal();
    const ctxClash = await newContext(loser.id, sigShared);
    await newContext(winner.id, sigShared);
    const storyOpen = await newStory(loser.id, 'open');
    const storyClosed = await newStory(loser.id, 'closed');
    const storyWinner = await newStory(winner.id);
    // Rows the merge leaves on the loser, so the counts in params.left_on_loser are not all zero.
    await q(`insert into atlas.entity_markets (entity_id, rank, symbol, set_by) values ($1, 1, 'BTC', 'manual')`, [loser.id]);
    await q(`insert into atlas.event_releases (entity_id, source_event_id, source_title, country, release_date)
             values ($1, 'backpack:economic:' || substr(md5(random()::text), 1, 24), 'CPI', 'US', '2026-12-01')`, [loser.id]);
    const run = (await q(
      `insert into atlas.latest_update_runs (entity_id, newest_entity_item_id, decision, attempt) values ($1, $2, 'published', 1) returning id`,
      [loser.id, itemMoves.id]))[0]!;
    await q(`insert into atlas.latest_updates (entity_id, headline, what_happened, how_we_got_here, what_to_watch, newest_entity_item_id, editor_version, model, run_id)
             values ($1, 'Headline', 'What', 'How', 'Watch', $2, 'editor-test', 'model-test', $3)`, [loser.id, itemMoves.id, run.id]);
    const n = await logCount();

    const [row] = await merge(winner.slug, loser.slug, 'duplicate entity');
    expect(row).toMatchObject({
      caller: 'bibhu', action: 'merge_entities', reason: 'duplicate entity', undo_of: null,
      target: { winner: { slug: winner.slug, id: winner.id }, loser: { slug: loser.slug, id: loser.id } },
      params: {
        winner: winner.slug, loser: loser.slug,
        left_on_loser: { entity_markets: 1, latest_updates: 1, latest_update_runs: 1, event_releases: 1 },
      },
    });
    expect(await logCount()).toBe(n + 1);

    // before and after: only changed rows, keyed by table then id, and no non-table keys.
    const before = row!.before as Row;
    const after = row!.after as Row;
    expect(Object.keys(before).sort()).toEqual(['atlas.entities', 'atlas.entity_aliases', 'atlas.entity_context', 'atlas.entity_items', 'atlas.stories']);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(Object.keys(before['atlas.entities'] as Row).sort()).toEqual([winner.id, loser.id].map(String).sort());
    expect(Object.keys(before['atlas.entity_items'] as Row).sort()).toEqual([itemMoves.id, itemNoSignal.id, itemClash.id].map(String).sort());
    expect(Object.keys(before['atlas.entity_aliases'] as Row).sort()).toEqual([aliasA.id, aliasB.id].map(String).sort());
    expect(Object.keys(before['atlas.entity_context'] as Row)).toEqual([ctxMoves.id]);
    expect(Object.keys(before['atlas.stories'] as Row).sort()).toEqual([storyOpen.id, storyClosed.id].map(String).sort());

    // stories: open and closed both move to the winner with the same id; the winner's own story is untouched.
    expect(comparable(await storyRow(storyOpen.id))).toEqual(comparable({ ...storyOpen, entity_id: winner.id }));
    expect(comparable(await storyRow(storyClosed.id))).toEqual(comparable({ ...storyClosed, entity_id: winner.id }));
    expect(await storyRow(storyWinner.id)).toEqual(storyWinner);

    // items: non-clashing move; the clash tombstones into the winner's item for that signal; the old tombstone is untouched.
    expect(comparable(await itemRow(itemMoves.id))).toEqual(comparable({ ...itemMoves, main_entity_id: winner.id }));
    expect(comparable(await itemRow(itemNoSignal.id))).toEqual(comparable({ ...itemNoSignal, main_entity_id: winner.id }));
    expect(comparable(await itemRow(itemClash.id))).toEqual(comparable({ ...itemClash, status: 'merged', merged_into_id: itemWinnerSame.id }));
    expect(comparable(await itemRow(itemOldTombstone.id))).toEqual(oldTombstoneBefore);

    // aliases: same ids, now on the winner.
    expect(await aliasRow(aliasA.id)).toEqual({ ...aliasA, entity_id: winner.id });
    expect(await aliasRow(aliasB.id)).toEqual({ ...aliasB, entity_id: winner.id });

    // context: the non-clashing row moves; the clashing row stays on the loser unchanged.
    expect(await contextRow(ctxMoves.id)).toEqual({ ...ctxMoves, entity_id: winner.id });
    expect(await contextRow(ctxClash.id)).toEqual(ctxClash);

    // winner aliases: loser name first, then the loser's aliases, skipping 'two' which the winner already had.
    expect((await entity(winner.slug as string)).aliases).toEqual(['Alpha', 'two', loser.name, 'one']);
    expect((await entity(winner.slug as string)).status).toBe('active');
    expect(comparable(await entity(loser.slug as string))).toEqual(comparable({ ...loser, status: 'retired' }));
  });

  it('#979 merge: a proposed winner and a proposed loser can merge, and the winner keeps its proposed status', async () => {
    const winner = await newEntity('proposed');
    const loser = await newEntity('proposed');
    const [row] = await merge(winner.slug, loser.slug);
    expect(row!.action).toBe('merge_entities');
    expect((await entity(winner.slug as string)).status).toBe('proposed');
    expect((await entity(loser.slug as string)).status).toBe('retired');
  });

  it('#979 merge 409s (MBA09): same entity, different types, retired winner, retired loser; nothing changes and nothing is logged', async () => {
    const a = await newEntity('active');
    const b = await newEntity('active');
    const place = (await q(`insert into atlas.entities (slug, name, type, status) values ($1, 'Place', 'place', 'active') returning *`, [`t-${suffix()}`]))[0]!;
    const retiredWinner = (await q(`insert into atlas.entities (slug, name, type, status) values ($1, 'Gone', 'protocol', 'retired') returning *`, [`t-${suffix()}`]))[0]!;
    const retiredLoser = (await q(`insert into atlas.entities (slug, name, type, status) values ($1, 'Gone', 'protocol', 'retired') returning *`, [`t-${suffix()}`]))[0]!;
    const all = [a, b, place, retiredWinner, retiredLoser];
    const rows = async () => Promise.all(all.map(async (e) => comparable(await entity(e.slug as string))));
    const beforeRows = await rows();
    const n = await logCount();
    const cases: Array<[unknown, unknown]> = [
      [a.slug, a.slug],
      [a.slug, place.slug],
      [retiredWinner.slug, b.slug],
      [b.slug, retiredLoser.slug],
    ];
    for (const [winnerSlug, loserSlug] of cases) {
      await expect(merge(winnerSlug, loserSlug), `${String(winnerSlug)} into ${String(loserSlug)}`).rejects.toMatchObject({ code: 'MBA09' });
    }
    expect(await rows()).toEqual(beforeRows);
    expect(await logCount()).toBe(n);
  });

  it('#979 merge 404s (MBA04) for an unknown slug, and 400s (MBA00) for a missing or blank slug; nothing changes', async () => {
    const e = await newEntity('active');
    const other = await newEntity('active');
    const n = await logCount();
    await expect(merge('no-such-entity', e.slug)).rejects.toMatchObject({ code: 'MBA04' });
    await expect(merge(e.slug, 'no-such-entity')).rejects.toMatchObject({ code: 'MBA04' });
    for (const bad of [null, '', '   ']) {
      await expect(merge(bad, other.slug), JSON.stringify(bad)).rejects.toMatchObject({ code: 'MBA00' });
      await expect(merge(e.slug, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: 'MBA00' });
    }
    await expect(merge(e.slug, other.slug, 'r'.repeat(501))).rejects.toMatchObject({ code: 'MBA00' });
    expect(comparable(await entity(e.slug as string))).toEqual(comparable(e));
    expect(comparable(await entity(other.slug as string))).toEqual(comparable(other));
    expect(await logCount()).toBe(n);
  });

  it('#979 undo of a merge restores every logged row exactly (the tombstone and the alias id included); undo twice gives MBA09', async () => {
    const winner = await newEntity('active');
    const loser = await newEntity('active');
    const sig = await newSignal();
    const moved = await newItem(loser.id, { signalId: await newSignal() });
    const clashLoser = await newItem(loser.id, { signalId: sig });
    const clashWinner = await newItem(winner.id, { signalId: sig });
    const alias = await newAlias(loser.id, `Undo Alias ${suffix()}`);
    const ctx = await newContext(loser.id, await newSignal());
    const story = await newStory(loser.id);
    const [action] = await merge(winner.slug, loser.slug);
    expect(comparable(await entity(loser.slug as string))).not.toEqual(comparable(loser));
    expect((await storyRow(story.id)).entity_id).toBe(winner.id);

    const [u] = await undo(action!.id);
    expect(u).toMatchObject({ caller: 'bibhu', action: 'undo', undo_of: action!.id, reason: 'oops' });
    expect(comparable(await entity(winner.slug as string))).toEqual(comparable(winner));
    expect(comparable(await entity(loser.slug as string))).toEqual(comparable(loser));
    expect(comparable(await itemRow(moved.id))).toEqual(comparable(moved));
    expect(comparable(await itemRow(clashLoser.id))).toEqual(comparable(clashLoser));
    expect(comparable(await itemRow(clashWinner.id))).toEqual(comparable(clashWinner));
    expect(await aliasRow(alias.id)).toEqual(alias);
    expect(await contextRow(ctx.id)).toEqual(ctx);
    expect(comparable(await storyRow(story.id))).toEqual(comparable(story));
    await expect(undo(action!.id)).rejects.toMatchObject({ code: 'MBA09' });
  });

  it('#979 undo after a later change to the winner gives MBA09 and changes nothing', async () => {
    const winner = await newEntity('active');
    const loser = await newEntity('active');
    const [action] = await merge(winner.slug, loser.slug);
    await q(`update atlas.entities set summary = 'edited later' where id = $1`, [winner.id]);
    const winnerNow = await entity(winner.slug as string);
    const loserNow = await entity(loser.slug as string);
    const n = await logCount();
    const err = await undo(action!.id).then(() => null, (e: PgError) => e);
    expect(err?.code).toBe('MBA09');
    expect(err?.message).toContain(`atlas.entities:${winner.id as string}`);
    expect(await entity(winner.slug as string)).toEqual(winnerNow);
    expect(await entity(loser.slug as string)).toEqual(loserNow);
    expect(await logCount()).toBe(n);
  });

  // #1198 create-entity: one entity with its aliases, logged, never undoable.
  /** p_slug, p_name, p_type, p_summary, p_aliases and p_reason as the API sends them. */
  const create = (slug: unknown, name: unknown, entityType: unknown, summary: unknown = null, aliases: unknown = [], reason: string | null = 'new entity') =>
    as('service_role', 'select * from atlas.admin_create_entity($1, $2, $3, $4, $5, $6::text[], $7)', ['bibhu', slug, name, entityType, summary, aliases, reason]);
  const aliasRows = async (entityId: unknown) => (await q('select * from atlas.entity_aliases where entity_id = $1 order by alias', [entityId]));
  /** The admin_actions_action_check values on one client's database, as a sorted list. */
  const checkValues = async (c2: pg.Client) => {
    const def = (await c2.query(`select pg_get_constraintdef(oid) def from pg_constraint where conrelid = 'atlas.admin_actions'::regclass and conname = 'admin_actions_action_check'`)).rows[0]!.def as string;
    return (def.match(/'([a-z_]+)'/g) ?? []).map((v) => v.slice(1, -1)).sort();
  };

  it('#1198 create writes the entity, one alias row for the name and one per de-duplicated alias, and one log row with before = {}', async () => {
    const n = await logCount();
    const [row] = await create('acme-labs', 'Acme Labs', 'organization', 'A fictional lab', ['Acme', 'Acme']);
    expect(row).toMatchObject({
      caller: 'bibhu', action: 'create_entity', reason: 'new entity', undo_of: null,
      target: { slug: 'acme-labs' },
      params: { slug: 'acme-labs', name: 'Acme Labs', type: 'organization', summary: 'A fictional lab', aliases: ['Acme', 'Acme'] },
    });
    expect(row!.before as Row).toEqual({});
    const after = row!.after as Row;
    expect(Object.keys(after)).toEqual(['atlas.entities', 'atlas.entity_aliases']);
    const ent = await entity('acme-labs');
    expect((row!.target as Row).id).toBe(ent.id);
    expect(ent).toMatchObject({ slug: 'acme-labs', name: 'Acme Labs', type: 'organization', summary: 'A fictional lab', status: 'active', show_in_carousel: false, aliases: ['Acme'] });
    expect(ent.entity_reviewed_at).not.toBeNull();
    expect((after['atlas.entities'] as Record<string, Row>)[ent.id as string]!.slug).toBe('acme-labs');
    const aliases = await aliasRows(ent.id);
    expect(aliases.map((a) => [a.alias, a.norm_alias, a.type, a.entity_id])).toEqual([
      ['Acme', 'acme', 'organization', ent.id],
      ['Acme Labs', 'acme labs', 'organization', ent.id],
    ]);
    const afterAliases = after['atlas.entity_aliases'] as Record<string, Row>;
    expect(Object.keys(afterAliases)).toHaveLength(2);
    expect(afterAliases[aliases[0]!.id as string]!.alias).toBe('Acme');
    expect(await logCount()).toBe(n + 1);
  });

  it('#1198 create logs one row when the request collapses to the name alone: a duplicate of the name is not repeated in the aliases array', async () => {
    const [row] = await create('self-labs', 'Alpha', 'protocol', null, ['alpha']);
    expect((await entity('self-labs')).aliases).toEqual([]);
    expect((await q('select count(*) n from atlas.entity_aliases a join atlas.entities e on e.id = a.entity_id where e.slug = $1', ['self-labs']))[0]!.n).toBe('1');
    const afterAliases = (row!.after as Row)['atlas.entity_aliases'] as Record<string, Row>;
    expect(Object.keys(afterAliases)).toHaveLength(1);
    expect(Object.values(afterAliases)[0]!.alias).toBe('Alpha');
  });

  it('#1198 create MBA00s (400) on a bad slug, name, type, summary, alias length or alias count, and names the value that normalises to nothing; nothing changes and nothing is logged', async () => {
    const n = await logCount();
    const bad: Array<[unknown, unknown, unknown, unknown, unknown]> = [
      [null, 'Acme', 'organization', null, []],
      ['mb00-labs', null, 'organization', null, []],
      ['mb00-labs', '', 'organization', null, []],
      ['mb00-labs', '   ', 'organization', null, []],
      ['mb00-labs', `${'n'.repeat(201)}`, 'organization', null, []],
      ['mb00-labs', 'Acme', 'company', null, []],
      ['mb00-labs', 'Acme', null, null, []],
      ['mb00-labs', 'Acme', 'organization', `${'s'.repeat(1001)}`, []],
      ['mb00-labs', 'Acme', 'organization', null, [`${'a'.repeat(201)}`]],
      ['mb00-labs', 'Acme', 'organization', null, ['']],
      ['mb00-labs', 'Acme', 'organization', null, [null]],
      ['mb00-labs', 'Acme', 'organization', null, ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven']],
    ];
    for (const [slug, name, type, summary, aliases] of bad) {
      await expect(create(slug, name, type, summary, aliases), JSON.stringify([slug, name, type, aliases])).rejects.toMatchObject({ code: 'MBA00' });
    }
    await expect(create('mb00-labs', '!!!', 'organization'), 'a symbol-only name').rejects.toMatchObject({ code: 'MBA00' });
    await expect(create('mb00-labs', 'Acme', 'organization', null, ['###']), 'a symbol-only alias').rejects.toMatchObject({ code: 'MBA00' });
    expect((await q('select count(*) n from atlas.entities where slug = $1', ['mb00-labs']))[0]!.n).toBe('0');
    expect(await logCount()).toBe(n);
  });

  it('#1198 create MBA09s (409): a slug that exists in any status, and a name or alias that an existing same-type entity already normalises to (merge instead); nothing is logged', async () => {
    const existing = await newEntity();
    await newAlias(existing.id, 'One');
    await newAlias(existing.id, 'Two');
    const retired = await newEntity('retired');
    await newAlias(retired.id, 'Gone');
    const n = await logCount();
    const dupSlug = await create(existing.slug as string, 'Other', 'protocol').then(() => null, (e: PgError) => e);
    const dupRetired = await create(retired.slug as string, 'Other', 'protocol').then(() => null, (e: PgError) => e);
    const nameClash = await create('clash-labs', 'TwO', 'protocol').then(() => null, (e: PgError) => e);
    const aliasClash = await create('clash-labs', 'Fresh Name', 'protocol', null, ['ONE']).then(() => null, (e: PgError) => e);
    const clashes: Array<[PgError | null, string]> = [
      [dupSlug, 'already exists'],
      [dupRetired, 'already exists'],
      [nameClash, `already belongs to entity "${existing.slug}"`],
      [aliasClash, `already belongs to entity "${existing.slug}"`],
    ];
    for (const [err, msg] of clashes) {
      expect(err?.code, msg).toBe('MBA09');
      expect(err?.message, msg).toContain(msg);
    }
    expect(await logCount()).toBe(n);
  });

  it('#1198 create is refused on undo (MBA09, no before): the entity stays, and a later create of a different type with the same normalised name works', async () => {
    const [row] = await create('undo-labs', 'Undo Labs', 'topic', null, ['Undo It']);
    const n = await logCount();
    const before = comparable(await entity('undo-labs'));
    await expect(undo(row!.id)).rejects.toMatchObject({ code: 'MBA09' });
    expect(comparable(await entity('undo-labs'))).toEqual(before);
    expect((await aliasRows((before.id as unknown))).length).toBe(2);
    expect(await logCount()).toBe(n);
    // (type, norm_alias) is global per type: the same normalised name is fine for another type.
    await create('undo-labs-place', 'undo labs', 'place');
    expect((await entity('undo-labs-place')).status).toBe('active');
  });

  it('#1198 rollback drops the function and restores the six-value check cleanly, and the up reapplies it; the rollback refuses while a create_entity log row exists', async () => {
    // A fresh database with a create log row: the down must refuse and change nothing.
    const guarded = await createThrowawayDatabase(ADMIN_URL);
    const g = new pg.Client({ connectionString: guarded.url });
    await g.connect();
    try {
      await g.query('set role service_role');
      const guard = await g.query(`select * from atlas.admin_create_entity('bibhu', 'rollback-guard', 'Rollback Guard', 'topic', null, array['Guard Co']::text[], null)`);
      await g.query('reset role');
      expect((guard.rows[0] as Row).action).toBe('create_entity');
      await expect(applySqlFile(guarded.url, join(ROLLBACKS_DIR, CREATE_ROLLBACK)), 'must refuse with a create_entity log row').rejects.toThrow(/create_entity log rows/);
      expect((await g.query(`select count(*) n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'atlas' and p.proname = 'admin_create_entity'`)).rows[0]!.n).toBe('1');
    } finally {
      await g.end();
      await guarded.drop();
    }

    // No log rows: the down drops the function and restores the six-value check, reruns idempotently, and the up reapplies.
    const fresh = await createThrowawayDatabase(ADMIN_URL);
    const c = new pg.Client({ connectionString: fresh.url });
    await c.connect();
    try {
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, CREATE_ROLLBACK));
      expect((await c.query(`select count(*) n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'atlas' and p.proname = 'admin_create_entity'`)).rows[0]!.n).toBe('0');
      expect(await checkValues(c)).toEqual(['edit_entity', 'merge_entities', 'move_item', 'rerun_signal', 'review_entity', 'undo']);
      await expect(c.query(`select * from atlas.admin_create_entity('bibhu', 'gone-labs', 'Gone', 'topic', null, '{}', null)`)).rejects.toMatchObject({ code: '42883' });
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, CREATE_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, CREATE_MIGRATION));
      expect(await checkValues(c)).toEqual(['create_entity', 'edit_entity', 'merge_entities', 'move_item', 'rerun_signal', 'review_entity', 'undo']);
      const [r] = (await c.query(`select has_function_privilege('service_role', 'atlas.admin_create_entity(text,text,text,text,text,text[],text)', 'execute') ok`)).rows;
      expect(r!.ok).toBe(true);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });

  it('#979 rollback drops only atlas.admin_merge_entities; the #959 table and the #977 / #978 functions remain, and the up reapplies cleanly', async () => {
    const fresh = await createThrowawayDatabase(ADMIN_URL);
    const c = new pg.Client({ connectionString: fresh.url });
    await c.connect();
    const objects = async () => (await c.query(
      `select 'rel ' || c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'atlas' and c.relname like 'admin\\_%'
       union all select 'fn ' || p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'atlas' and p.proname like 'admin\\_%'
       order by 1`)).rows.map((r) => r.n as string);
    try {
      const up = await objects();
      expect(up).toEqual(expect.arrayContaining(['fn admin_merge_entities', 'rel admin_actions', 'fn admin_undo', 'fn admin_move_item', 'fn admin_rerun_signal']));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MERGE_ROLLBACK));
      expect(await objects()).toEqual(up.filter((o) => o !== 'fn admin_merge_entities'));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MERGE_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MERGE_MIGRATION));
      expect(await objects()).toEqual(up);
      const [r] = (await c.query(`select has_function_privilege('service_role', 'atlas.admin_merge_entities(text,text,text,text)', 'execute') ok`)).rows;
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
      // analyst_worker writes decisions through its own grants, never through the admin functions (#978).
      for (const role of ['anon', 'authenticated', 'public', 'analyst_worker']) {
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
    expect((await fails('anon', `select * from atlas.admin_rerun_signal('bibhu', 'no-such-signal', null)`)).code).toBe('42501');
    expect((await fails('authenticated', `select * from atlas.admin_rerun_signal('bibhu', 'no-such-signal', null)`)).code).toBe('42501');
    expect((await fails('anon', `select * from atlas.admin_merge_entities('bibhu', 'a', 'b', null)`)).code).toBe('42501');
    expect((await fails('authenticated', `select * from atlas.admin_merge_entities('bibhu', 'a', 'b', null)`)).code).toBe('42501');
    expect((await fails('anon', `select * from atlas.admin_undo('bibhu', 1, null)`)).code).toBe('42501');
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
      expect(up).toEqual(expect.arrayContaining(['rel admin_actions', 'rel admin_actions_log', 'fn admin_edit_entity', 'fn admin_review_entity', 'fn admin_undo', 'fn admin_move_item', 'fn admin_rerun_signal', 'fn admin_merge_entities', 'fn admin_create_entity']));
      // Rollbacks run in reverse order of the migrations: admin_move_item, admin_rerun_signal,
      // admin_merge_entities and admin_create_entity RETURN atlas.admin_actions, so the #959 down
      // can only drop the table after all four functions are gone. The rerun down also puts
      // admin_undo back to its #959 body while the table still exists.
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, CREATE_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MERGE_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, RERUN_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK));
      expect(await objects()).toEqual([]);
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, CREATE_ROLLBACK)); // idempotent, also after the #959 down
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MERGE_ROLLBACK)); // idempotent, also after the #959 down
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, RERUN_ROLLBACK)); // idempotent, also after the #959 down
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK)); // idempotent
      expect(await objects()).toEqual([]);
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MOVE_MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, RERUN_MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MERGE_MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, CREATE_MIGRATION));
      expect(await objects()).toEqual(up);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
