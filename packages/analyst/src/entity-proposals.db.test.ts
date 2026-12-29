import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createThrowawayDatabase, type ThrowawayDatabase } from '@myboon/atlas-schema';
import { parseAnalystHandoff, type EntityType, type SignalMetadata } from '@myboon/contracts';
import { PgHandoffSink, SIGNAL_METADATA_COLUMNS, signalMetadataFromRow, type SignalRow } from './signal-worker.js';
import type { PrimaryMiss } from './entity-proposals.js';

const ADMIN_URL = process.env.ANALYST_TEST_ADMIN_URL?.trim() ?? '';
const subject = 'North Wing';
const types: EntityType[] = ['organization', 'product'];

describe.skipIf(!ADMIN_URL)('#1688 entity proposals (isolated Postgres)', () => {
  let db: ThrowawayDatabase;
  let admin: Pool;
  let worker: Pool;
  let service: Pool;
  let sink: PgHandoffSink;
  const rolePool = (role: 'analyst_worker' | 'service_role') => {
    const pool = new Pool({ connectionString: db.url, max: 4 });
    pool.on('connect', (client) => client.query('set role ' + role));
    return pool;
  };
  beforeAll(async () => {
    db = await createThrowawayDatabase(ADMIN_URL);
    admin = new Pool({ connectionString: db.url, max: 4 });
    worker = rolePool('analyst_worker');
    service = rolePool('service_role');
    sink = new PgHandoffSink(worker, { issuerHosts: new Map([['northwing.example', 'north wing']]) });
  });
  afterAll(async () => {
    await Promise.all([admin?.end(), worker?.end(), service?.end()]);
    await db?.drop();
  });
  beforeEach(async () => {
    await admin.query('truncate atlas.entity_proposals, atlas.entity_alias_conflicts, atlas.entities, atlas.signals cascade');
  });

  const seed = async (id: string, raw: Partial<SignalMetadata> = {}, miss: Partial<PrimaryMiss> = {}) => {
    const { rows } = await admin.query<SignalRow>(
      'insert into atlas.signals(signal_id, schema_version, source, source_id, type, text, link, raw_ids, occurred_at) ' +
      "values ($1, 1, 'tokens_xyz', $1, $5, $2, $3, $4, '2026-12-01T00:00Z') returning " + SIGNAL_METADATA_COLUMNS,
      [id, raw.text ?? 'News article ' + id, raw.link ?? 'https://journal.example/' + id, raw.raw_ids ?? { outlet: id }, raw.type ?? 'news'],
    );
    const handoff = parseAnalystHandoff({
      schema_version: 1, analyst_version: 'test', decision: 'keep', reason: 'No match', entity: null,
      signal_id: id, signal: signalMetadataFromRow(rows[0]),
    });
    const primary = { signal_id: id, name: subject, types, ...miss };
    return { handoff, save: async () => {
      const result = await sink.save(handoff, primary);
      if (!result) throw new Error('missing proposal result');
      return result;
    } };
  };
  const observe = async (...args: Parameters<typeof seed>) => (await seed(...args)).save();
  const queue = async () => (await service.query('select * from atlas.entity_proposal_queue order by created_at')).rows;
  const review = async (id: string, decision: 'approved' | 'rejected', actor = 'operator') =>
    (await service.query('select * from atlas.review_entity_proposal($1,$2,$3,$4)', [id, actor, decision, 'manual check'])).rows[0];
  const entity = async (name: string, status = 'active', type = 'organization') =>
    (await admin.query('insert into atlas.entities (name,slug,status,type) values ($1,$2,$3,$4) returning id',
      [name, name.toLowerCase().replace(/ /g, '-') + '-' + type, status, type])).rows[0].id as string;
  const alias = async (id: string, value: string) => admin.query(
    'insert into atlas.entity_aliases(entity_id,type,alias) select id,type,$2 from atlas.entities where id = $1', [id, value]);

  it('keeps every observation but counts only identifiable original, independent reports', async () => {
    const first = await seed('first', { text: 'North Wing breaks ground!', link: 'https://one.example/news',
      raw_ids: { outlet: 'News One' } });
    const p = await first.save();
    expect(p).toMatchObject({ classification: 'new', disposition: 'collecting', observations: 1,
      independent_sources: 1, qualifying_rule: null, matched_entity_id: null });
    expect(await first.save()).toEqual(p);
    await observe('unknown', { raw_ids: { feed_source: 'coingecko' } });
    await observe('same', { raw_ids: { outlet: 'NEWS ONE' } });
    await observe('mirror', { text: 'North Wing breaks ground.', link: 'https://mirror.example/other' });
    await observe('document', { link: 'https://www.one.example/news/?utm_source=social#top' });
    const copy = await observe('syndicated', { raw_ids: { outlet: 'Another', original_source: 'News One' } });
    expect(copy).toMatchObject({ id: p.id, observations: 6, independent_sources: 1, disposition: 'collecting' });
    await expect(review(p.id, 'approved')).rejects.toThrow('ineligible');
    const next = await observe('independent', { text: 'Another observer confirms the new development' });
    expect(next).toMatchObject({ id: p.id, disposition: 'awaiting_approval', observations: 7,
      independent_sources: 2, qualifying_rule: 'independent_sources', qualified_at: expect.any(String) });
    expect(next.evidence_refs).toEqual(['first', 'unknown', 'same', 'mirror', 'document', 'syndicated', 'independent']);
    const [stored] = await queue();
    expect(stored.evidence[0]).toMatchObject({ signal_id: 'first', decision_id: expect.any(String), norm_name: 'north wing',
      types, source: 'tokens_xyz', source_id: 'first', canonical_link: 'one.example/news',
      excerpt: 'North Wing breaks ground!' });
    expect(Date.parse(stored.evidence[0].source_time)).toBe(Date.parse('2026-12-01T00:00:00Z'));
    expect(stored.evidence[1].original_source).toBeNull();
  });

  it('counts rewritten posts citing one original document or one via attribution only once', async () => {
    await observe('wire', { type: 'post', raw_ids: { handle: '@WireNews' },
      text: 'North Wing starts trading https://wire.example/article' });
    const rewrite = await observe('rewrite', { type: 'post', raw_ids: { handle: '@AnotherDesk' },
      text: 'North Wing trading begins https://wire.example/article via @WireNews' });
    expect(rewrite).toMatchObject({ independent_sources: 1, observations: 2, disposition: 'collecting' });
    await observe('via', { type: 'post', raw_ids: { handle: '@DailyNews' },
      text: 'Company makes debut via @WireNews.' });
    const cited = await observe('link', { type: 'post', raw_ids: { handle: '@Third' },
      text: 'Investors can now trade North Wing https://www.wire.example/article?utm_source=social.' });
    expect(cited).toMatchObject({ independent_sources: 1, observations: 4, disposition: 'collecting' });
    const [stored] = await queue();
    expect(stored.evidence[1]).toMatchObject({ original_source: 'wirenews',
      document_keys: expect.arrayContaining(['url:wire.example/article']) });
  });

  it('serializes normalized variants and simultaneous retries onto a single review record', async () => {
    const one = await seed('one');
    const two = await seed('two', {}, { name: 'north-WING' });
    const results = await Promise.all([one.save(), two.save(), one.save(), two.save()]);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    const rows = await queue();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ norm_name: 'north wing', disposition: 'awaiting_approval' });
    expect(rows[0].evidence.map((e: PrimaryMiss) => e.name).sort()).toEqual([subject, 'north-WING']);
    expect((await two.save()).observations).toBe(2);
  });

  it('classifies exact canonical names and known aliases across every lifecycle status without routing', async () => {
    for (const [status, classification] of [['active', 'existing'], ['proposed', 'proposed'], ['retired', 'retired']]) {
      const name = 'Company ' + status;
      const id = await entity(name, status);
      await alias(id, 'Other name ' + status);
      const first = await observe('first-' + status, {}, { name });
      const second = await observe('second-' + status, {}, { name: 'Other-name ' + status });
      expect(second).toMatchObject({ id: first.id, matched_entity_id: id, classification, disposition: 'matched',
        observations: 2, independent_sources: 2, qualifying_rule: null });
      await expect(review(first.id, 'approved')).rejects.toThrow('resolved');
    }
    expect(await queue()).toHaveLength(3);
    expect((await admin.query('select status from atlas.entities order by status')).rows.map((e) => e.status)).toEqual(['active', 'proposed', 'retired']);
    expect((await admin.query("select 1 from atlas.decisions where em_status <> 'pending' or targets <> '[]'")).rows).toEqual([]);
  });

  it('distinguishes related businesses and foundations, and holds ticker, conflicting alias and type matches', async () => {
    const parent = await entity('North', 'active', 'protocol');
    const exchange = await entity('Platform');
    const exchangeRecord = await observe('parent', {}, { name: 'Platform' });
    expect((await observe('foundation', {}, { name: 'North Foundation' })).classification).toBe('new');
    expect((await observe('regional', {}, { name: 'Platform US' })).classification).toBe('new');
    await alias(exchange, 'Platform US');
    expect(await observe('regional2', {}, { name: 'Platform US' })).toMatchObject({ classification: 'review', reason: 'qualified_name' });
    await alias(exchange, 'Platform UK');
    const uk = await observe('regional3', {}, { name: 'Platform UK' });
    expect(uk.id).not.toBe(exchangeRecord.id);
    expect(uk.classification).toBe('review');
    expect(await observe('parent2', {}, { name: 'Platform' })).toMatchObject({ id: exchangeRecord.id, classification: 'existing', observations: 2 });
    await alias(parent, 'NTH');
    expect(await observe('ticker', {}, { name: 'NTH', types: ['protocol', 'asset'] })).toMatchObject({ classification: 'review', reason: 'ticker_only' });
    expect(await observe('wrong-type', {}, { name: 'North' })).toMatchObject({ classification: 'review', reason: 'contradictory_types' });
    await alias(parent, 'Shared Identity');
    await alias(exchange, 'Shared Identity');
    expect(await observe('ambiguous', {}, { name: 'Shared Identity' })).toMatchObject({ classification: 'review', reason: 'ambiguous_identity' });
    await observe('pending');
    expect(await observe('contradiction', {}, { types: ['protocol', 'asset'] })).toMatchObject({ classification: 'review', reason: 'contradictory_types' });
  });

  const disclosure = {
    raw_ids: { outlet: 'North Wing' }, link: 'https://northwing.example/incident/disclosure',
    text: 'North Wing confirms a major exploit of its bridge.',
  };
  const conflict = async () => admin.query(
    "insert into atlas.entity_alias_conflicts(type, alias, norm_alias, wanted_entity_id, holder_entity_id, source) " +
    "values ('organization', 'North Wing', 'north wing', gen_random_uuid(), gen_random_uuid(), 'merge')");

  it('a confirmed direct disclosure qualifies at once, but a rumor or unresolved conflict cannot', async () => {
    const rumor = await observe('rumor', { ...disclosure, text: 'Rumor of a major exploit', raw_ids: { outlet: 'South' } },
      { name: 'South' });
    expect(rumor.disposition).toBe('collecting');
    const incident = await observe('incident', disclosure);
    expect(incident).toMatchObject({ disposition: 'awaiting_approval', qualifying_rule: 'major_exploit', independent_sources: 1 });
    expect((await queue())[1].evidence[0]).toMatchObject({ exception_category: 'major_exploit',
      primary_reference: disclosure.link, excerpt: disclosure.text });
    await conflict();
    await expect(review(incident.id, 'approved')).rejects.toThrow('alias_conflict');
    const disputed = await observe('disputed', disclosure);
    expect(disputed).toMatchObject({ id: incident.id, disposition: 'review', classification: 'review', reason: 'alias_conflict' });
    await expect(review(disputed.id, 'approved')).rejects.toThrow('ineligible');
  });

  it('rechecks a newly available canonical match before staging and preserves decision IDs on rerun', async () => {
    const first = await observe('first');
    const id = await entity(subject);
    const next = await seed('next');
    await sink.save({ ...next.handoff, decision: 'ignore' });
    const before = (await admin.query("select id from atlas.decisions where signal_id = 'next'")).rows[0].id;
    const second = await next.save();
    expect(second).toMatchObject({ id: first.id, disposition: 'matched', matched_entity_id: id, classification: 'existing' });
    expect((await queue())[0].evidence[1].decision_id).toEqual(before);
    const protectedRow = await seed('protected');
    await sink.save(protectedRow.handoff);
    await expect(protectedRow.save()).rejects.toThrow('missing proposal result');
    expect((await queue())[0].evidence).toHaveLength(2);
  });

  const rerun = async (id: string) => (await service.query(
    "select id from atlas.admin_rerun_signal('operator', $1, 'reconsider')", [id])).rows[0].id;
  const undo = (id: string) => service.query("select * from atlas.admin_undo('operator', $1, 'restore')", [id]);

  it('withdraws support on #978 undo and lets the same decision identify a different primary on a fresh rerun', async () => {
    const first = await observe('first');
    const next = await seed('next');
    await sink.save({ ...next.handoff, decision: 'ignore' });
    const action = await rerun('next');
    expect(await next.save()).toMatchObject({ id: first.id, independent_sources: 2, disposition: 'awaiting_approval' });
    const previous = (await queue())[0].evidence[1];
    await undo(action);
    const [restored] = await queue();
    expect(restored).toMatchObject({ disposition: 'collecting', qualifying_rule: null, qualified_at: null,
      evidence: [expect.objectContaining({ signal_id: 'first' })],
      withdrawn_evidence: [expect.objectContaining({ ...previous, withdrawn_at: expect.any(String) })] });
    expect(Number(restored.independent_sources)).toBe(1);
    expect(Number(restored.observations)).toBe(1);
    await expect(review(first.id, 'approved')).rejects.toThrow('ineligible');
    await rerun('next');
    const changed = { signal_id: 'next', name: 'South Wing', types };
    const second = await sink.save(next.handoff, changed);
    expect(second).toMatchObject({ disposition: 'collecting', observations: 1, independent_sources: 1, evidence_refs: ['next'] });
    expect(await sink.save(next.handoff, changed)).toEqual(second);
    const records = await queue();
    expect(records).toHaveLength(2);
    expect(records[1].evidence[0]).toMatchObject({ name: 'South Wing', decision_id: previous.decision_id });
    expect(records[1].evidence[0].id).not.toBe(previous.id);
    await expect(review(first.id, 'approved')).rejects.toThrow('ineligible');
  });

  it('requires fresh human approval after an approved disclosure is undone and rerun', async () => {
    const next = await seed('incident', disclosure);
    await sink.save({ ...next.handoff, decision: 'ignore' });
    const action = await rerun('incident');
    const p = await next.save();
    await review(p.id, 'approved');
    await undo(action);
    const [withdrawn] = await queue();
    expect(withdrawn).toMatchObject({ disposition: 'collecting', evidence: [], qualifying_rule: null, qualified_at: null });
    expect(withdrawn.reviews[0]).toMatchObject({ decision: 'approved', observation_ids: [withdrawn.withdrawn_evidence[0].id] });
    await expect(review(p.id, 'approved')).rejects.toThrow('ineligible');
    await rerun('incident');
    expect(await next.save()).toMatchObject({ id: p.id, observations: 1, disposition: 'awaiting_approval' });
    await review(p.id, 'approved');
    const [current] = await queue();
    expect(current.reviews).toHaveLength(2);
    expect(current.reviews[1].observation_ids).toEqual([current.evidence[0].id]);
    expect(current.evidence[0].id).not.toBe(current.withdrawn_evidence[0].id);
  });

  it('limits reviewer access and records a manual decision without mutating identities, links or publication', async () => {
    const report = await seed('official', disclosure);
    const p = await report.save();
    const original = (await admin.query('select * from atlas.decisions')).rows;
    for (const role of ['anon', 'authenticated', 'atlas_analyst', 'analyst_worker']) {
      const access = (await admin.query(
        "select has_table_privilege($1, 'atlas.entity_proposal_queue', 'select') as read, " +
        "has_function_privilege($1, 'atlas.review_entity_proposal(uuid,text,text,text)', 'execute') as review, " +
        "has_function_privilege($1, 'atlas.save_entity_miss(jsonb,jsonb)', 'execute') as save", [role])).rows[0];
      expect(access).toEqual({ read: false, review: false, save: role === 'analyst_worker' });
    }
    await expect(worker.query('select * from atlas.entity_proposal_queue')).rejects.toMatchObject({ code: '42501' });
    await expect(worker.query("select atlas.review_entity_proposal($1,'worker','approved','bad')", [p.id])).rejects.toMatchObject({ code: '42501' });
    await expect(service.query("update atlas.entity_proposals set disposition = 'approved'")).rejects.toMatchObject({ code: '42501' });
    await expect(review(p.id, 'approved', ' ')).rejects.toThrow('actor');
    expect((await review(p.id, 'approved')).disposition).toBe('approved');
    expect((await report.save()).disposition).toBe('approved');
    await expect(review(p.id, 'rejected')).rejects.toThrow('resolved');
    expect((await queue())[0].reviews).toEqual([expect.objectContaining({
      actor: 'operator', decision: 'approved', reason: 'manual check', reviewed_at: expect.any(String), evidence_refs: ['official'],
    })]);
    expect((await admin.query('select * from atlas.decisions')).rows).toEqual(original);
    for (const table of ['entities', 'entity_aliases', 'entity_items', 'item_signals', 'latest_updates']) {
      expect((await admin.query('select 1 from atlas.' + table)).rows).toEqual([]);
    }
  });

  it('a rejected candidate cannot reopen on retry or on new evidence', async () => {
    const report = await seed('first');
    const p = await report.save();
    await review(p.id, 'rejected');
    expect((await report.save()).disposition).toBe('rejected');
    expect(await observe('extra', disclosure)).toMatchObject({ id: p.id, observations: 2, disposition: 'rejected', qualifying_rule: null });
    expect((await queue())[0].reviews).toEqual([expect.objectContaining({ decision: 'rejected', evidence_refs: ['first'] })]);
    await expect(review(p.id, 'approved')).rejects.toThrow('resolved');
  });
});
