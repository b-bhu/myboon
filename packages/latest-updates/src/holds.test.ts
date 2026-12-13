/** Current time words and publication-level repeat behavior. */
import { describe, expect, it } from 'vitest';

import { checkRepeatPublication, runWriteBar } from './checks.js';
import { loadRunConfig } from './config.js';
import { bundle, draft, item, passingCase, publishedLast, uuid } from './fixtures.js';
import { runOnce } from './runner.js';
import type { Candidate, DecisionWrite, Store, WriteResult } from './store.js';
import { checkStaleTimeframe } from './timeframe.js';
import type { Bundle, Draft } from './types.js';

describe('stale_timeframe', () => {
  const monday = (now: string) => {
    const { bundle: b, draft: d } = passingCase();
    return checkStaleTimeframe({ ...d, body: `${d.body} Stocks fell in Monday's session.` }, { ...b, now });
  };

  it('holds a closed session phrase and passes the same wording during that session', () => {
    expect(monday('2026-11-16T21:00:00.000Z').map((f) => f.check)).toEqual(['stale_timeframe']);
    expect(monday('2026-11-17T05:07:00.000Z').map((f) => f.check)).toEqual(['stale_timeframe']);
    expect(monday('2026-11-16T15:00:00.000Z')).toEqual([]);
  });

  it('checks today/yesterday and this week against new item timestamps', () => {
    const b = bundle({ new_items: [item({ title: 'x', occurred_at: '2026-11-14T06:00:00.000Z' })] });
    expect(checkStaleTimeframe(draft({ body: 'ETF outflows hit $2.1 billion today.' }), { ...b, now: '2026-11-14T08:00:00.000Z' })).toEqual([]);
    expect(checkStaleTimeframe(draft({ body: 'ETF outflows hit $2.1 billion yesterday.' }), { ...b, now: '2026-11-14T19:00:00.000Z' })).toEqual([]);
    expect(checkStaleTimeframe(draft({ body: 'Spot funds kept selling this week.' }), { ...b, now: '2026-11-16T05:00:00.000Z' }).map((f) => f.check)).toEqual(['stale_timeframe']);
  });

  it('a forward session phrase is not stale', () => {
    const { bundle: b, draft: d } = passingCase();
    expect(checkStaleTimeframe({ ...d, body: "Watch next Monday's open." }, b)).toEqual([]);
  });
});

describe('publication-level repeats', () => {
  it('allows a repeated background paragraph when the body includes a genuinely new fact', () => {
    const { bundle: b, draft: d } = passingCase();
    const withLast = { ...b, last_update: publishedLast({ title: 'Earlier', what_happened: 'Spot funds have seen steady selling through the week.' }) };
    const body = `Spot funds have seen steady selling through the week.\n\n${d.body}`;
    expect(checkRepeatPublication({ ...d, body }, withLast)).toEqual([]);
    expect(runWriteBar({ ...d, body }, withLast)).toEqual([]);
  });

  it('does not allow a repeated publication body through substring matching when it adds no new supported fact', () => {
    const { bundle: b, draft: d } = passingCase();
    const priorBody = `${d.body} Traders continued watching the ETF outflow trend.`;
    const withLast = { ...b, last_update: publishedLast({ title: 'Earlier', what_happened: priorBody }) };
    expect(checkRepeatPublication({ ...d, body: priorBody }, withLast)).toHaveLength(1);
  });

  it('lets one new sourced claim through even when the new body mostly repeats the previous publication', () => {
    const { bundle: b, draft: d } = passingCase();
    const previous = 'Spot funds saw steady selling through the week while Bitcoin traded in a narrow range and investors watched ETF flows for signs that the selling pressure might ease before another market catalyst arrived.';
    const withLast = { ...b, last_update: publishedLast({ title: 'Earlier', what_happened: previous }) };
    const body = `${previous} New ETF outflows reached $2.1 billion.`;
    expect(checkRepeatPublication({ ...d, body }, withLast)).toEqual([]);
  });
});

describe('through the runner', () => {
  const candidate = (): Candidate => ({ entityId: uuid(), slug: 'bitcoin', newestItemId: uuid(), newestOccurredAt: '2026-11-14T06:00:00Z', errorCount: 0 });
  const setup = (c: Candidate, override: Partial<Bundle> = {}) => {
    const writes: DecisionWrite[] = [];
    const store: Store = {
      async listCandidates() { return [c]; },
      async loadBundle(): Promise<Bundle> {
        const { bundle: b } = passingCase();
        return { ...b, newest_item_id: c.newestItemId, new_items: [{ ...b.new_items[0]!, id: c.newestItemId }], ...override };
      },
      async record(write): Promise<WriteResult> { writes.push(write); return { outcome: 'written', decision: write.decision, attempt: 1 }; },
    };
    return { store, writes };
  };
  const write = (c: Candidate, override: Partial<Draft> = {}) => async () => JSON.stringify({
    decision: 'write', reason: 'new number', ...passingCase().draft,
    claims: [{ text: 'ETF outflow of $2.1 billion', source_item_id: c.newestItemId, source_signal_id: null }], ...override,
  });
  const config = loadRunConfig({});

  it('holds stale body wording but does not require an outlook or watch line', async () => {
    const c = candidate();
    const { store, writes } = setup(c, { now: '2026-11-17T05:07:00.000Z' });
    const base = passingCase().draft;
    await runOnce({ store, llm: write(c, { body: `${base.body} Stocks fell in Monday's session.` }), config, log: () => {} });
    expect(writes[0]).toMatchObject({ decision: 'hold', reason: 'write bar failed: stale_timeframe' });
    expect(writes[0]!.publish).toBeUndefined();
  });

  it('publishes a supported post whose body has no watch line', async () => {
    const c = candidate();
    const body = 'Jupiter launched recurring purchases with USDC.';
    const source = item({ id: c.newestItemId, title: body });
    const { store, writes } = setup(c, bundle({ new_items: [source],
      entity: { id: c.entityId, slug: 'jupiter', name: 'Jupiter', type: 'protocol', summary: null },
    }));
    const llm = write(c, { title: 'Jupiter adds recurring purchases', body,
      claims: [{ text: body, source_item_id: c.newestItemId, source_signal_id: null }] });
    const summary = await runOnce({ store, llm, config, log: () => {} });
    expect(writes[0]!.checkFailures).toEqual([]);
    expect(summary.published).toBe(1);
    expect(writes[0]!.publish!.draft).toMatchObject({ body, priceWindowHours: null, actionKinds: [] });
  });
});
