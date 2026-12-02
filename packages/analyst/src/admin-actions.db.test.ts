/**
 * #959 Internal API (B) Part 1 + #977 Part 2a (move-item) + #978 Part 2b (re-run the analyst):
 * the atlas.admin_* functions and the append-only atlas.admin_actions log, on a throwaway LOCAL
 * Postgres (ANALYST_TEST_ADMIN_URL; skipped when unset). createThrowawayDatabase applies every
 * migration, so #959's, #977's and #978's are all on the database. Functions run as service_role,
 * the role the API uses.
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
const RERUN_MIGRATION = '20261202120000_atlas_admin_rerun_signal.sql';
const RERUN_ROLLBACK = '20261202120000_atlas_admin_rerun_signal.down.sql';
const FUNCTIONS = [
  'atlas.admin_edit_entity(text,text,jsonb,text)',
  'atlas.admin_review_entity(text,text,text,text)',
  'atlas.admin_undo(text,bigint,text)',
  'atlas.admin_move_item(text,uuid,text,text)',
  'atlas.admin_rerun_signal(text,text,text)',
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
  /** #978: p_signal_id straight through like PostgREST's JSON round-trip does. */
  const rerun = (signalId: unknown) =>
    as('service_role', 'select * from atlas.admin_rerun_signal($1, $2, $3)', ['bibhu', signalId, 'second look']);
  /** #978: a seeded atlas.decisions row; the insert guard allows only null (legacy), 'none' or 'pending' — 'story' is updated afterwards. */
  async function newDecision(signalId: string, emStatus: 'none' | 'pending' | null): Promise<Row> {
    return (await q(
      `insert into atlas.decisions (schema_version, signal_id, analyst_version, decision_type, decision, reason, targets, handoff, handoff_version, em_status)
       values (1, $1, 'analyst-test-v1', 'file', 'ignore', 'first take', '[]'::jsonb, $2::jsonb, 1, $3) returning *`,
      [signalId,
       JSON.stringify({ schema_version: 1, analyst_version: 'analyst-test-v1', signal_id: signalId, decision: 'ignore', reason: 'first take', entity: null, signal: {} }),
       emStatus]))[0]!;
  }
  /** #978: the analyst's claim — claimed_by with a matching token and expiry (future or expired). */
  const claim = (signalId: string, interval: string) =>
    q(`update atlas.signals set claimed_by = 'analyst-1', claim_token = '00000000-0000-7000-8000-000000000001', claim_expires_at = now() + $2::interval
       where signal_id = $1`, [signalId, interval]);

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

  // ---- #978 re-run the analyst on a signal ----

  it('#978 re-run with no decision: the signal is reset to received, claim/error/parked cleared, one log row', async () => {
    const id = await newSignal();
    await q(`update atlas.signals set status = 'analysed', attempts = 3, last_error = 'LLM HTTP 500',
             parked_reason = 'backlog_skip_24h' where signal_id = $1`, [id]);
    await claim(id, '-5 minutes'); // an expired claim is not a claim; the reset still clears its fields
    const beforeJ = (await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j as Row;
    const t0 = Date.now();
    const n0 = await logCount();
    const [row] = await rerun(id);
    expect(row).toMatchObject({
      caller: 'bibhu', action: 'rerun_signal', reason: 'second look', undo_of: null,
      target: { signal_id: id }, params: { signal_id: id },
    });
    expect(Object.keys(row!.before as object)).toEqual(['atlas.signals']);
    expect(Object.keys(row!.after as object)).toEqual(['atlas.signals']);
    const logSignal = (row!.before as Row)['atlas.signals'] as Record<string, Row>;
    expect(Object.keys(logSignal)).toEqual([id]);
    expect(logSignal[id]).toEqual(beforeJ);
    const s = (await q('select * from atlas.signals where signal_id = $1', [id]))[0]!;
    expect(s).toMatchObject({
      status: 'received', attempts: 0, parked_reason: null, last_error: null,
      claim_token: null, claim_expires_at: null, claimed_by: null,
    });
    expect((s.next_attempt_at as Date).valueOf()).toBeGreaterThanOrEqual(t0);
    const sJ = (await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j as Row;
    const reset = ['status', 'attempts', 'next_attempt_at', 'parked_reason', 'last_error', 'claim_token', 'claim_expires_at', 'claimed_by'];
    const without = (r: Row) => Object.fromEntries(Object.entries(r).filter(([k]) => !reset.includes(k)));
    expect(without(sJ)).toEqual(without(beforeJ));
    expect(await logCount()).toBe(n0 + 1);
  });

  it('#978 re-run with an em_status=none decision: the decision is logged untouched (after = before) and keeps its id', async () => {
    const id = await newSignal();
    const d = await newDecision(id, 'none');
    const [row] = await rerun(id);
    expect(Object.keys(row!.before as object).sort()).toEqual(['atlas.decisions', 'atlas.signals']);
    const beforeDec = (row!.before as Row)['atlas.decisions'] as Record<string, Row>;
    const afterDec = (row!.after as Row)['atlas.decisions'] as Record<string, Row>;
    expect(Object.keys(afterDec)).toEqual([d.id as string]);
    expect(beforeDec[d.id as string]).toEqual(afterDec[d.id as string]);
    expect(beforeDec[d.id as string]).toEqual((await q('select to_jsonb(t) j from atlas.decisions t where id = $1', [d.id]))[0]!.j as Row);
    expect((await q('select * from atlas.signals where signal_id = $1', [id]))[0]!).toMatchObject({ status: 'received', attempts: 0 });
  });

  it('#978 re-run 409s: pending, story, legacy-null decision, deleted signal, currently claimed — nothing changes, nothing logged', async () => {
    const pending = await newDecision(await newSignal(), 'pending');
    const story = await newDecision(await newSignal(), 'none');
    await q(`update atlas.decisions set em_status = 'story' where id = $1`, [story.id]);
    const legacy = await newDecision(await newSignal(), null);
    const deleted = await newSignal();
    await q(`update atlas.signals set status = 'deleted' where signal_id = $1`, [deleted]);
    const claimed = await newSignal();
    await claim(claimed, '5 minutes');
    const n = await logCount();
    for (const sig of [pending.signal_id, story.signal_id, legacy.signal_id, deleted, claimed]) {
      await expect(rerun(sig), String(sig)).rejects.toMatchObject({ code: 'MBA09' });
    }
    const refused = async (sig: unknown) => fails('service_role', 'select * from atlas.admin_rerun_signal($1, $2, null)', ['bibhu', sig]);
    expect((await refused(pending.signal_id)).message).toBe('entity work already done; undo that first');
    expect((await refused(legacy.signal_id)).message).toBe('entity work already done; undo that first');
    expect(await logCount()).toBe(n);
    expect((await q('select em_status from atlas.decisions where id = $1', [story.id]))[0]!.em_status).toBe('story');
    // An expired claim is not a claim: the reset clears the claim fields.
    const expired = await newSignal();
    await claim(expired, '-5 minutes');
    const [done] = await rerun(expired);
    expect(done!.action).toBe('rerun_signal');
    expect((await q('select * from atlas.signals where signal_id = $1', [expired]))[0]!).toMatchObject({
      status: 'received', attempts: 0, claimed_by: null, claim_token: null, claim_expires_at: null,
    });
  });

  it('#978 re-run 404s on an unknown signal; MBA00 on an empty or over-200 signal_id', async () => {
    const n = await logCount();
    await expect(rerun('no-such-signal')).rejects.toMatchObject({ code: 'MBA04' });
    await expect(rerun('')).rejects.toMatchObject({ code: 'MBA00' });
    await expect(rerun('s'.repeat(201))).rejects.toMatchObject({ code: 'MBA00' });
    await expect(rerun(null)).rejects.toMatchObject({ code: 'MBA00' });
    expect(await logCount()).toBe(n);
  });

  it('#978 undo of a re-run before the analyst picks it up restores the exact rows; undo twice gives MBA09', async () => {
    const id = await newSignal();
    const sigJ = (await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j as Row;
    const d = await newDecision(id, 'none');
    const decJ = (await q('select to_jsonb(t) j from atlas.decisions t where id = $1', [d.id]))[0]!.j as Row;
    const [action] = await rerun(id);
    const resetJ = (await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j as Row;
    const [u] = await undo(action!.id);
    expect(u).toMatchObject({ caller: 'bibhu', action: 'undo', undo_of: action!.id, reason: 'oops' });
    expect(Object.keys(u!.before as object).sort()).toEqual(['atlas.decisions', 'atlas.signals']);
    expect(Object.keys(u!.after as object).sort()).toEqual(['atlas.decisions', 'atlas.signals']);
    expect(((u!.before as Row)['atlas.signals'] as Record<string, Row>)[id]).toEqual(resetJ);
    expect(((u!.after as Row)['atlas.signals'] as Record<string, Row>)[id]).toEqual(sigJ);
    expect(((u!.after as Row)['atlas.decisions'] as Record<string, Row>)[d.id as string]).toEqual(decJ);
    expect((await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j).toEqual(sigJ);
    expect((await q('select to_jsonb(t) j from atlas.decisions t where id = $1', [d.id]))[0]!.j).toEqual(decJ);
    await expect(undo(action!.id)).rejects.toMatchObject({ code: 'MBA09' });
  });

  it('#978 undo of a re-run after the analyst re-saved an em_status none or pending handoff restores both rows', async () => {
    for (const em of ['none', 'pending'] as const) {
      const id = await newSignal();
      const sigJ = (await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j as Row;
      const d = await newDecision(id, 'none');
      const decJ = (await q('select to_jsonb(t) j from atlas.decisions t where id = $1', [d.id]))[0]!.j as Row;
      const [action] = await rerun(id);
      // The analyst's re-run upsert: same decision id, its own columns re-stamped, no entity items.
      await q(`update atlas.decisions set analyst_version = 'analyst-rerun-v1', reason = 'second take',
               handoff = $2::jsonb, em_status = $3 where id = $1`,
        [d.id, JSON.stringify({ schema_version: 1, analyst_version: 'analyst-rerun-v1', signal_id: id, decision: 'ignore', reason: 'second take', entity: null, signal: {} }), em]);
      await undo(action!.id);
      expect((await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j, em).toEqual(sigJ);
      expect((await q('select to_jsonb(t) j from atlas.decisions t where id = $1', [d.id]))[0]!.j, em).toEqual(decJ);
    }
  });

  it('#978 undo of a re-run still restores after the analyst claimed and finished the signal', async () => {
    const id = await newSignal();
    const sigJ = (await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j as Row;
    const [action] = await rerun(id);
    await q(`update atlas.signals set status = 'analysed', attempts = 2 where signal_id = $1`, [id]);
    await undo(action!.id);
    expect((await q('select to_jsonb(t) j from atlas.signals t where signal_id = $1', [id]))[0]!.j).toEqual(sigJ);
  });

  it('#978 undo 409s: story decision, entity_items present, a decision appeared after a decision-less re-run, a claimed signal', async () => {
    // story: the decision moved past the analyst's own statuses after the re-run.
    const story = await newSignal();
    const ds = await newDecision(story, 'none');
    const [rs] = await rerun(story);
    await q(`update atlas.decisions set em_status = 'story' where id = $1`, [ds.id]);

    // entity_items: entity work for that signal, so the logged decision no longer restores.
    const withItems = await newSignal();
    const di = await newDecision(withItems, 'none');
    const [ri] = await rerun(withItems);
    await newItem((await newEntity()).id, { signalId: withItems });

    // appeared: the re-run had no decision, one exists now — an undo removes nothing, ever.
    const appeared = await newSignal();
    const [ra] = await rerun(appeared);
    await newDecision(appeared, 'none');

    // claimed: the analyst has claimed the reset signal; the undo waits.
    const held = await newSignal();
    const [rh] = await rerun(held);
    await claim(held, '5 minutes');

    const n = await logCount(); // the four re-runs logged one row each; the undos below log none
    await expect(undo(rs!.id)).rejects.toMatchObject({ code: 'MBA09' });
    await expect(undo(ri!.id)).rejects.toMatchObject({ code: 'MBA09' });
    await expect(undo(ra!.id)).rejects.toMatchObject({ code: 'MBA09' });
    await expect(undo(rh!.id)).rejects.toMatchObject({ code: 'MBA09' });
    expect(await logCount()).toBe(n);
    expect((await q('select em_status from atlas.decisions where id = $1', [ds.id]))[0]!.em_status).toBe('story');
    expect((await q('select signal_id from atlas.entity_items where signal_id = $1', [withItems])).length).toBe(1);
    expect((await q('select em_status from atlas.decisions where id = $1', [di.id]))[0]!.em_status).toBe('none');
    expect((await q('select * from atlas.signals where signal_id = $1', [held]))[0]!.status).toBe('received');
    expect((await q('select count(*)::int n from atlas.decisions where signal_id = $1', [appeared]))[0].n).toBe(1);
  });

  it('#978 rollback drops only admin_rerun_signal, the analyst decision grants and the policy; the #959 undo is back and the up reapplies', async () => {
    const fresh = await createThrowawayDatabase(ADMIN_URL);
    const c = new pg.Client({ connectionString: fresh.url });
    await c.connect();
    const objects = async () => (await c.query(
      `select 'rel ' || c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'atlas' and c.relname like 'admin\\_%'
       union all select 'fn ' || p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'atlas' and p.proname like 'admin\\_%'
       order by 1`)).rows.map((r) => r.n as string);
    try {
      const up = await objects();
      expect(up).toEqual(expect.arrayContaining(['fn admin_rerun_signal', 'fn admin_undo', 'fn admin_move_item', 'rel admin_actions']));
      expect((await c.query(`select count(*)::int n from pg_policies where schemaname = 'atlas' and tablename = 'decisions' and policyname = 'analyst_worker_update'`)).rows[0].n).toBe(1);
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, RERUN_ROLLBACK));
      expect((await objects()).filter((o) => o === 'fn admin_rerun_signal')).toEqual([]);
      expect(await objects()).toEqual(up.filter((o) => o !== 'fn admin_rerun_signal'));
      expect((await c.query(`select count(*)::int n from pg_policies where schemaname = 'atlas' and tablename = 'decisions' and policyname = 'analyst_worker_update'`)).rows[0].n).toBe(0);
      expect((await c.query(`select has_column_privilege('analyst_worker', 'atlas.decisions', 'schema_version', 'update') ok`)).rows[0].ok).toBe(false);
      expect((await c.query(`select has_column_privilege('analyst_worker', 'atlas.decisions', 'reason', 'select') ok`)).rows[0].ok).toBe(false);
      expect((await c.query(`select has_column_privilege('service_role', 'atlas.decisions', 'em_status', 'update') ok`)).rows[0].ok).toBe(false);
      // The restored #959 admin_undo behaves generically again: restore-before-if-unchanged.
      await c.query(`insert into atlas.entities (slug, name, type, aliases, summary, status, card)
                     values ('rb-entity', 'Rb', 'protocol', '{one,two}', 'first summary', 'active', '{"image":{"url":"https://x.test/a.png"}}')`);
      const act = (await c.query(`select * from atlas.admin_edit_entity('bibhu', 'rb-entity', '{"name":"Rb2"}', null)`)).rows[0]!;
      await c.query(`select * from atlas.admin_undo('bibhu', $1, null)`, [act.id]);
      expect((await c.query(`select name from atlas.entities where slug = 'rb-entity'`)).rows[0].name).toBe('Rb');
      expect((await c.query(`select has_function_privilege('service_role', 'atlas.admin_undo(text,bigint,text)', 'execute') ok`)).rows[0].ok).toBe(true);
      expect((await c.query(`select has_function_privilege('anon', 'atlas.admin_undo(text,bigint,text)', 'execute') ok`)).rows[0].ok).toBe(false);
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, RERUN_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, RERUN_MIGRATION));
      expect(await objects()).toEqual(up);
    } finally {
      await c.end();
      await fresh.drop();
    }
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
      expect(up).toEqual(expect.arrayContaining(['rel admin_actions', 'rel admin_actions_log', 'fn admin_edit_entity', 'fn admin_review_entity', 'fn admin_undo', 'fn admin_move_item', 'fn admin_rerun_signal']));
      // Rollbacks run in reverse order of the migrations: admin_rerun_signal and admin_move_item
      // RETURN atlas.admin_actions, so the #959 down can only drop the table after they are gone
      // (#978's up replaced admin_undo, so its down runs first to restore the #959 body).
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, RERUN_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK));
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK));
      expect(await objects()).toEqual([]);
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, RERUN_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, MOVE_ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(ROLLBACKS_DIR, ROLLBACK)); // idempotent
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, MOVE_MIGRATION));
      await applySqlFile(fresh.url, join(MIGRATIONS_DIR, RERUN_MIGRATION));
      expect(await objects()).toEqual(up);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
