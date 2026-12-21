import { describe, expect, it, vi } from 'vitest';

import { loadRunConfig, type RunConfig } from './config.js';
import { runOnce } from './runner.js';
import { editorialIdentities } from '@myboon/shared/latest-updates';
import type pg from 'pg';
import { createPgStore, loadBundle, record } from './store.js';
import { FIXTURE_NOW, item, passingCase, uuid } from './fixtures.js';
import type { Candidate, DecisionWrite, Store, WriteResult } from './store.js';
import type { Bundle } from './types.js';

const cfg = (over: Partial<RunConfig> = {}): RunConfig => ({ ...loadRunConfig({}), ...over });

function cand(slug: string, at: string): Candidate {
  return { entityId: uuid(), slug, newestItemId: uuid(), newestOccurredAt: at, errorCount: 0 };
}

/** A fake store: serves the same passing bundle for every candidate and records what it is asked to write. */
function fakeStore(candidates: Candidate[], over: Partial<Store> = {}) {
  const writes: DecisionWrite[] = [];
  const listed: Array<{ limit: number; windowHours: number }> = [];
  const store: Store = {
    async listCandidates(o) { listed.push({ limit: o.limit, windowHours: o.windowHours }); return candidates; },
    async loadBundle(c): Promise<Bundle> {
      const { bundle } = passingCase();
      return { ...bundle, entity: { ...bundle.entity, id: c.entityId, slug: c.slug }, newest_item_id: c.newestItemId, new_items: [{ ...bundle.new_items[0]!, id: c.newestItemId }] };
    },
    async record(w): Promise<WriteResult> { writes.push(w); return { outcome: 'written', decision: w.decision, attempt: 1 }; },
    ...over,
  };
  return { store, writes, listed };
}

/** A model reply that writes the passing draft, citing the candidate's newest item (what fakeStore serves). */
const writeReply = (c: Candidate, over: Record<string, unknown> = {}) => async () => JSON.stringify({
  decision: 'write', reason: 'new number', ...passingCase().draft,
  claims: [{ text: 'ETF outflow of $2.1 billion', source_item_id: c.newestItemId, source_signal_id: null }], ...over,
});

describe('runOnce decisions', () => {
  it('model write that clears the bar is published with visibility from config, linking the new items', async () => {
    const c = cand('bitcoin', '2026-11-14T06:00:00Z');
    const { store, writes } = fakeStore([c]);
    const summary = await runOnce({ store, llm: writeReply(c), config: cfg({ visibility: 'live' }) });
    expect(summary.published).toBe(1);
    expect(writes[0]).toMatchObject({ decision: 'published', entityId: c.entityId, newestItemId: c.newestItemId, checkFailures: [] });
    expect(writes[0]!.publish).toMatchObject({ model: 'glm-5.3-flash', visibility: 'live' });
    expect(writes[0]!.publish!.itemIds).toEqual([c.newestItemId]);
  });

  it.each(['ranked', 'sibling'])('publishes HYPE first and material SOL second via a %s link', async mode => {
    const c = cand('hyperliquid', '2026-11-14T06:00:00.000Z');
    const facts = ['HYPE rose 12% over the past 24 hours.', 'SOL fell 5% over the past 6 hours.'];
    const report = item({ id: c.newestItemId, signal_id: 'market-report', title: 'HYPE rose while SOL fell', summary: facts.join(' ') });
    const updateId = uuid();
    const inserts: unknown[][] = [];
    let reads = 0;
    const shortlist = async () => {
      reads++;
      return [...editorialIdentities];
    };
    // Stub only the database responses. The worker builds the prompt and the insert parameters.
    const query = async (sql: string, params: unknown[]) => {
      if (sql.includes('from atlas.entities where')) return { rows: [
        { id: c.entityId, slug: c.slug, name: 'Hyperliquid', type: 'asset', summary: null },
      ] };
      if (sql.includes('occurred_at >= ')) return { rows: [report] };
      if (sql.includes('from atlas.entity_assets where')) return { rows: [
        { asset_key: 'hyperliquid', set_by: 'identity', pinned: false },
        ...(mode === 'ranked' ? [{ asset_key: 'solana', set_by: 'manual', pinned: true }] : []),
      ] };
      if (sql.includes('join atlas.entity_items sibling on sibling.signal_id=i.signal_id') && sql.includes('select distinct')) {
        return { rows: mode === 'sibling' ? [{ sourceItemId: report.id, assetKey: 'solana' }] : [] };
      }
      if (sql.startsWith('insert into atlas.latest_update_runs')) return { rows: [{ id: uuid() }] };
      if (sql.startsWith('insert into atlas.latest_updates')) return { rows: [{ id: updateId }] };
      if (sql.startsWith('insert into atlas.latest_update_assets')) {
        inserts.push(params);
        return { rowCount: 1 };
      }
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as pg.Pool;
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    let prompt = '';
    const result = await runOnce({
      now: () => new Date(FIXTURE_NOW), config: cfg(),
      store: {
        listCandidates: async () => [c],
        loadBundle: (candidate, opts) => loadBundle(pool, candidate, opts, shortlist),
        record: write => record(pool, write, shortlist),
      },
      llm: async messages => {
        prompt = messages[1]!.content;
        return JSON.stringify({
          decision: 'write', reason: 'New measured moves', title: report.title, body: report.summary,
          claims: facts.map(text => ({ text, source_item_id: report.id, source_signal_id: null })),
          assets: [
            { assetKey: 'hyperliquid', sourceItemId: report.id, priceWindowHours: 24 },
            { assetKey: 'solana', sourceItemId: report.id, priceWindowHours: 6 },
            { assetKey: 'bitcoin', sourceItemId: report.id, priceWindowHours: null },
          ],
          priceWindowHours: null, actionKinds: [],
        });
      },
    });
    const line = info.mock.calls[0]?.[0];
    info.mockRestore();
    const candidates = mode === 'ranked' ? ['hyperliquid', 'solana'] : ['hyperliquid'];
    const secondaryKeys = mode === 'sibling' ? ['solana'] : [];
    expect(prompt).toContain('slug: hyperliquid');
    expect(prompt).toContain('RANKED ASSET KEYS: ' + JSON.stringify(candidates));
    expect(prompt).toContain('SECONDARY SUBJECTS BY SOURCE: ' +
      JSON.stringify(secondaryKeys.map(assetKey => ({ sourceItemId: report.id, assetKey }))));
    expect(JSON.parse(line)).toMatchObject({
      event: 'latest_assets_published', updateId, candidates, secondaryKeys,
      requestedKeys: ['hyperliquid', 'solana'], approved: ['hyperliquid', 'solana'],
      savedKeys: ['hyperliquid', 'solana'], eligibleAtPublication: ['hyperliquid', 'solana'],
      publicationShortlist: 'validated', editorShortlistObservedAt: expect.any(String),
      publicationShortlistObservedAt: expect.any(String),
    });
    expect(line).not.toContain(report.id);
    expect(line).not.toContain('bitcoin');
    expect(prompt).toContain(report.id);
    expect(result.published).toBe(1);
    expect(reads).toBe(2);
    expect(inserts.map(row => row.slice(0, 8))).toEqual([
      [updateId, 1, 'hyperliquid', 'coin:hyperliquid', 24, c.newestOccurredAt, [], report.id],
      [updateId, 2, 'solana', 'coin:solana', 6, c.newestOccurredAt, ['swap', 'spot', 'perps'], report.id],
    ]);
  });

  it('defaults to dark', async () => {
    const c = cand('bitcoin', '2026-11-14T06:00:00Z');
    const { store, writes } = fakeStore([c]);
    await runOnce({ store, llm: writeReply(c), config: cfg() });
    expect(writes[0]!.publish!.visibility).toBe('dark');
  });

  it('model write that fails the bar becomes a hold that lists the failed checks', async () => {
    const c = cand('bitcoin', '2026-11-14T06:00:00Z');
    const { store, writes } = fakeStore([c]);
    const { draft } = passingCase();
    const llm = async () => JSON.stringify({ decision: 'write', reason: 'r', ...draft, claims: [] });
    const summary = await runOnce({ store, llm, config: cfg() });
    expect(summary.hold).toBe(1);
    expect(writes[0]).toMatchObject({ decision: 'hold' });
    expect(writes[0]!.publish).toBeUndefined();
    expect(writes[0]!.checkFailures.map((f) => f.check).sort()).toEqual(['claims']);
    expect(writes[0]!.reason).toBe('write bar failed: claims');
  });

  it('model hold and skip are recorded as such, with no draft', async () => {
    const a = cand('a', '2026-11-14T01:00:00Z');
    const b = cand('b', '2026-11-14T02:00:00Z');
    const { store, writes } = fakeStore([a, b]);
    const llm = async (m: Array<{ role: string; content: string }>) => (m[1]!.content.includes('slug: a') ? '{"decision":"hold","reason":"thin"}' : '{"decision":"skip","reason":"repeat"}');
    const s = await runOnce({ store, llm, config: cfg({ concurrency: 1 }) });
    expect(s).toMatchObject({ candidates: 2, hold: 1, skip: 1, published: 0 });
    expect(writes.map((w) => [w.decision, w.reason, w.publish])).toEqual([['hold', 'thin', undefined], ['skip', 'repeat', undefined]]);
  });

  it('a timeout or bad JSON writes an error row and nothing else', async () => {
    const a = cand('a', '2026-11-14T01:00:00Z');
    const b = cand('b', '2026-11-14T02:00:00Z');
    const { store, writes } = fakeStore([a, b]);
    const llm = async (m: Array<{ role: string; content: string }>) => {
      if (m[1]!.content.includes('slug: a')) throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
      return 'not json';
    };
    const s = await runOnce({ store, llm, config: cfg({ concurrency: 1 }) });
    expect(s.error).toBe(2);
    expect(writes.map((w) => [w.decision, w.publish])).toEqual([['error', undefined], ['error', undefined]]);
    expect(writes[0]!.reason).toBe('timeout: model timed out');
    expect(writes[1]!.reason).toMatch(/^bad_json:/);
  });

  it('splits the error count by reason and logs one line per error with its code and reason', async () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((slug, i) => cand(slug, `2026-11-14T0${i + 1}:00:00Z`)) as [Candidate, Candidate, Candidate, Candidate];
    const { store } = fakeStore([a, b, c, d]);
    const llm = async (m: Array<{ role: string; content: string }>) => {
      const body = m[1]!.content;
      if (body.includes('slug: a') || body.includes('slug: b')) throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
      if (body.includes('slug: c')) return '{"decision":"write","reason":"r","title":"t"}';
      throw new Error('LLM HTTP 502: bad gateway');
    };
    const lines: string[] = [];
    const s = await runOnce({ store, llm, config: cfg({ concurrency: 1 }), log: (l) => lines.push(l) });
    expect(s).toMatchObject({ error: 4, error_timeout: 2, error_bad_json: 1, error_other: 1 });
    const logged = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(logged.map((l) => [l.event, l.entity, l.code, l.attempt, l.recorded])).toEqual([
      ['latest_updates_entity_error', 'a', 'timeout', 1, 'error'],
      ['latest_updates_entity_error', 'b', 'timeout', 1, 'error'],
      ['latest_updates_entity_error', 'c', 'bad_json', 1, 'error'],
      ['latest_updates_entity_error', 'd', 'llm_error', 1, 'error'],
    ]);
    expect(logged[0]!.reason).toBe('model timed out');
    expect(logged[2]!.reason).toBe('write draft is missing a body');
    expect(logged[3]!.reason).toBe('LLM HTTP 502: bad gateway');
  });

  it('decisions log nothing, and a clean run reports zero in every error bucket', async () => {
    const lines: string[] = [];
    const { store } = fakeStore([cand('a', '2026-11-14T01:00:00Z')]);
    const s = await runOnce({ store, llm: async () => '{"decision":"hold","reason":"thin"}', config: cfg(), log: (l) => lines.push(l) });
    expect(s).toMatchObject({ hold: 1, error: 0, error_timeout: 0, error_bad_json: 0, error_other: 0 });
    expect(lines).toEqual([]);
  });

  it('a third failure still logs its reason, but counts as retries_exhausted, not in an error bucket', async () => {
    const lines: string[] = [];
    const { store } = fakeStore([cand('a', '2026-11-14T01:00:00Z')], {
      async record(w) { return { outcome: 'written', decision: w.decision === 'error' ? 'hold' : w.decision, attempt: 3 }; },
    });
    const llm = async () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); };
    const s = await runOnce({ store, llm, config: cfg(), log: (l) => lines.push(l) });
    expect(s).toMatchObject({ hold: 1, retries_exhausted: 1, error: 0, error_timeout: 0 });
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: 'latest_updates_entity_error', code: 'timeout', attempt: 3, recorded: 'hold' });
  });

  it('counts a third failed attempt (the store turns it into a hold) as retries_exhausted', async () => {
    const { store } = fakeStore([cand('a', '2026-11-14T01:00:00Z')], {
      async record(w) { return { outcome: 'written', decision: w.decision === 'error' ? 'hold' : w.decision, attempt: 3 }; },
    });
    const s = await runOnce({ store, llm: async () => 'oops', config: cfg() });
    expect(s).toMatchObject({ hold: 1, retries_exhausted: 1, error: 0 });
  });

  it('already_decided and a missing bundle are counted and nothing else happens', async () => {
    const a = cand('a', '2026-11-14T01:00:00Z');
    const b = cand('b', '2026-11-14T02:00:00Z');
    let calls = 0;
    const { store } = fakeStore([a, b], {
      async loadBundle(c) { if (c.slug === 'b') return null; return passingCase().bundle; },
      async record() { return { outcome: 'already_decided' }; },
    });
    const s = await runOnce({ store, llm: async () => { calls += 1; return '{"decision":"hold","reason":"x"}'; }, config: cfg({ concurrency: 1 }) });
    expect(s).toMatchObject({ already_decided: 1, no_bundle: 1, hold: 0 });
    expect(calls).toBe(1);
  });
});

describe('cap, order, budget, isolation', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => cand(`e${String(i).padStart(2, '0')}`, `2026-11-14T0${Math.floor(i / 10)}:${String((i % 10) * 5).padStart(2, '0')}:00Z`));
  const hold = async () => '{"decision":"hold","reason":"x"}';

  it('asks the store for at most MAX_PER_RUN, oldest first, and never handles more', async () => {
    const list = many(10);
    const { store, writes, listed } = fakeStore(list);
    const s = await runOnce({ store, llm: hold, config: cfg({ maxPerRun: 4, concurrency: 1 }) });
    expect(listed).toEqual([{ limit: 4, windowHours: 24 }]);
    expect(s.candidates).toBe(4);
    expect(writes.map((w) => w.entityId)).toEqual(list.slice(0, 4).map((c) => c.entityId));
  });

  it('defaults to a cap of 25', async () => {
    const { store, writes } = fakeStore(many(40));
    await runOnce({ store, llm: hold, config: cfg() });
    expect(writes).toHaveLength(25);
  });

  it('stops starting entities when the run budget is spent, and exits cleanly', async () => {
    let t = 0;
    const clock = () => t;
    const { store, writes } = fakeStore(many(6));
    const llm = async () => { t += 400; return '{"decision":"hold","reason":"x"}'; };
    const s = await runOnce({ store, llm, config: cfg({ runBudgetMs: 1000, concurrency: 1 }), clock });
    expect(writes).toHaveLength(3);
    expect(s.budget_stopped).toBe(3);
    expect(s.failed).toBe(0);
  });

  it('never has more than `concurrency` model calls in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const { store } = fakeStore(many(8));
    const llm = async () => { inFlight += 1; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight -= 1; return '{"decision":"hold","reason":"x"}'; };
    await runOnce({ store, llm, config: cfg({ concurrency: 3 }) });
    expect(peak).toBe(3);
  });

  it('one entity failing in the store does not stop the others, and is logged without secrets', async () => {
    const logs: string[] = [];
    const { store, writes } = fakeStore(many(3), {
      async record(w) { if (writes.length === 1) { writes.push(w); throw new Error('connection terminated'); } writes.push(w); return { outcome: 'written', decision: w.decision, attempt: 1 }; },
    });
    const s = await runOnce({ store, llm: hold, config: cfg({ concurrency: 1 }), log: (l) => logs.push(l) });
    expect(s.failed).toBe(1);
    expect(s.hold).toBe(2);
    expect(JSON.parse(logs[0]!)).toMatchObject({ level: 'error', event: 'latest_updates_entity_failed', error: 'store_failure' });
  });

  it('with no candidates it does nothing', async () => {
    const { store, writes } = fakeStore([]);
    const s = await runOnce({ store, llm: async () => { throw new Error('must not be called'); }, config: cfg() });
    expect(s.candidates).toBe(0);
    expect(writes).toEqual([]);
  });
});

describe('editorial publication batches', () => {
  const enabled = loadRunConfig({ LATEST_UPDATES_VISIBILITY: 'live', LATEST_UPDATES_NOTIFICATIONS_ENABLED: 'true' });
  const c = cand('bitcoin', FIXTURE_NOW);
  const d = passingCase().draft;
  const notification = { importance: 86, audience: 'general', headline: d.title, body: d.body.split('\n')[0] };
  it.each([
    [enabled, undefined, 'missing'],
    [enabled, null, 'missing'],
    [enabled, { ...notification, headline: 'untrusted text' }, 'invalid'],
    [enabled, notification, undefined],
    [enabled, { ...notification, audience: 'none' }, undefined],
    [cfg({ visibility: 'live' }), undefined, undefined],
  ] as const)('reports metadata drops safely for case %#', async (config, value, reason) => {
    const { store } = fakeStore([c], { openBatch: vi.fn(), completeBatch: vi.fn() });
    const log = vi.fn();
    const result = await runOnce({ store, llm: writeReply(c, { notification: value }), config, log });
    expect(result.published).toBe(1);
    expect(log.mock.calls.filter(([line]) => line.includes('notification_metadata_dropped'))).toEqual(
      reason ? [[JSON.stringify({ level: 'warn', event: 'notification_metadata_dropped', reason })]] : []);
  });

  it('uses one batch per pass across workers and closes only after every publication', async () => {
    const other = cand('solana', FIXTURE_NOW);
    const openBatch = vi.fn(async (_id: string) => {});
    const completeBatch = vi.fn(async (_id: string) => {});
    const { store, writes } = fakeStore([c, other], { openBatch, completeBatch });
    const llm = vi.fn(async (messages: { content: string }[]) => {
      expect(messages[0]!.content).toContain('notification');
      return writeReply(messages[1]!.content.includes(c.newestItemId) ? c : other, { notification })();
    });
    await runOnce({ store, llm, config: enabled });
    const id = openBatch.mock.calls[0]![0];
    expect(writes.map(w => w.publish?.batchId)).toEqual([id, id]);
    expect(writes[0]!.publish?.draft.notification).toEqual(notification);
    expect(completeBatch).toHaveBeenCalledWith(id);
    expect(llm).toHaveBeenCalledTimes(2);
    await runOnce({ store, llm, config: enabled });
    expect(openBatch.mock.calls[1]![0]).not.toBe(id);
  });

  it.each([cfg({ visibility: 'live' }), { ...enabled, visibility: 'dark' as const }, { ...enabled, windowHours: 120 }])(
    'skips batching when disabled, dark, or backfilling', async config => {
      const openBatch = vi.fn();
      const { store, writes } = fakeStore([c], { openBatch, completeBatch: vi.fn() });
      await runOnce({ store, llm: writeReply(c, { notification }), config });
      expect(openBatch).not.toHaveBeenCalled();
      expect(writes[0]!.publish?.batchId).toBeUndefined();
    });

  it.each(['open', 'event', 'complete'])('continues publishing through %s failure', async stage => {
    const sql: string[] = [];
    const query = async (s: string) => {
      sql.push(s);
      if (s.includes('insert into atlas.latest_update_runs')) return { rows: [{ id: uuid() }] };
      if (s.includes('insert into atlas.latest_updates')) return { rows: [{ id: uuid() }] };
      if ((stage === 'open' && s.includes('insert into atlas.notification_batches')) ||
          (stage === 'event' && s.includes('insert into atlas.notification_events')) ||
          (stage === 'complete' && s.startsWith('insert into atlas.notification_completions'))) throw Error('unavailable');
      return { rows: [] };
    };
    const pgStore = createPgStore({ query, connect: async () => ({ query, release() {} }) } as unknown as pg.Pool);
    const { store } = fakeStore([c], { openBatch: pgStore.openBatch, completeBatch: pgStore.completeBatch, record: pgStore.record });
    const result = await runOnce({ store, config: enabled, llm: writeReply(c, { notification }), log: vi.fn() });
    expect(result.published).toBe(1);
    expect(sql).toContain('commit');
    if (stage === 'event') expect(sql).toContain('rollback to savepoint notification_event');
    if (stage === 'complete') expect(sql.at(-1)).toContain('notification_completions');
  });
});
