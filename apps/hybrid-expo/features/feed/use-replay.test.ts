import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { coinIdentity, SOL_POOL_INSTRUMENT, SOL_MINT, type TimelineAsset, type TimelineUpdate } from '@myboon/shared/latest-updates';
import type { Window } from './inline-replay';
import { prefetchLatestPreviews, useReplay } from './use-replay';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const when = (hour: number) => new Date(Date.UTC(2026, 9, 1, hour)).toISOString();
function attachment(key: string): TimelineAsset {
  return { ...coinIdentity(key)!, actions: [], chart: { from: when(0), to: when(3), interval: '1h', currency: 'USD', kind: 'evidence' } };
}
const post: TimelineUpdate = {
  id: 'first', body: 'Text', entityName: 'Bitcoin', entityType: 'asset', entitySlug: 'bitcoin', headline: 'First',
  publishedAt: when(3), asset: null, chart: null, actions: [], imageUrl: null, assets: [attachment('bitcoin'), attachment('ethereum')],
};
const series = (instrument: string) => ({
  ...post.assets![0]!.chart!, instrument, coverage: 'complete', asOf: when(4), attribution: 'Data by Coingecko API',
  opening: { time: when(0), close: 60 },
  points: [1, 2, 3].map(i => ({ time: when(i), close: 60 - i, volume: null })),
});
function harness() {
  let root: ReactTestRenderer;
  let current: ReturnType<typeof useReplay>;
  const renders: boolean[] = [];
  function Probe({ row, view, preview, active }: { row: TimelineUpdate; view: Window; preview: boolean; active: boolean }) {
    current = useReplay(row, active, view, preview);
    renders.push(current.loading);
    return null;
  }
  return {
    renders,
    read: () => current,
    async render(row = post, view: Window = 'at', preview = false, active = true) {
      const element = React.createElement(Probe, { row, view, preview, active });
      await act(async () => { if (root) root.update(element); else root = create(element); });
    },
    async close() { await act(async () => root?.unmount()); },
  };
}

test('preview + detail share history, retries skip successes, cached window switches and inspection stay local', async () => {
  const original = globalThis.fetch;
  const card = harness(), detail = harness();
  const calls: string[] = [];
  try {
    globalThis.fetch = async url => {
      const { pathname, searchParams } = new URL(String(url));
      const history = pathname === '/market/history';
      const key = searchParams.get(history ? 'assetKey' : 'assetId')!;
      const call = (history ? 'history-' : 'activity-') + key;
      const first = !calls.includes(call);
      calls.push(call);
      if (searchParams.get('view') === 'since') return new Response(null, { status: 404 });
      if (first && call === 'history-ethereum') return new Response(null, { status: 503 });
      const data = series('coin:' + key);
      return Response.json(history ? data : { ...data, buckets: data.points.map(({ time }) => ({
        time, volumeUsd: 10, tradeCount: null, buyVolumeUsd: null, sellVolumeUsd: null,
      })) });
    };
    await card.render(post, 'at', true, false);
    assert.equal(calls.length, 0);
    await card.render(post, 'at', true);
    assert.deepEqual(calls, ['history-bitcoin']);
    await detail.render();
    assert.deepEqual(detail.read().states.bitcoin, { history: 'ready', activity: 'absent' });
    assert.equal(detail.read().lines[0].history.points.length, 4);
    assert.equal(detail.read().states.ethereum.history, 'error');
    await act(async () => { detail.read().retry(); detail.read().retry(); });
    assert.equal(detail.read().error, false);
    assert.equal(detail.read().lines.length, 2);
    assert.deepEqual(calls.sort(), ['history-bitcoin', 'history-ethereum', 'history-ethereum']);
    await detail.render(post, 'since');
    assert.equal(detail.read().states.bitcoin.history, 'absent');
    assert.equal(detail.read().lines.length, 0);
    detail.renders.length = 0;
    await detail.render();
    await detail.render();
    assert.equal(detail.renders.includes(true), false);
    assert.equal(detail.read().lines.length, 2);
    assert.equal(calls.length, 5);
  } finally {
    await card.close();
    await detail.close();
    globalThis.fetch = original;
  }
});

test('legacy SOL news reads spot while explicit Orca coverage retries only pool activity', async () => {
  const original = globalThis.fetch;
  const detail = harness();
  const asset = { ...attachment('solana'), instrumentId: SOL_POOL_INSTRUMENT };
  const row = { ...post, id: 'sol-post', headline: 'Solana ETF inflows rise', assets: [asset] };
  const calls: string[] = [];
  try {
    globalThis.fetch = async url => {
      const { pathname, searchParams } = new URL(String(url));
      calls.push(pathname);
      if (searchParams.has('instrument')) {
        assert.equal(searchParams.get('instrument'), 'coin:solana');
        const data = series('coin:solana');
        return Response.json({ ...data, opening: undefined, from: when(-1),
          points: [{ ...data.opening, volume: null }, ...data.points] });
      }
      if (pathname.endsWith('/activity')) return new Response(null, { status: calls.length === 3 ? 503 : 404 });
      return Response.json({ ...series(SOL_POOL_INSTRUMENT), baseAddress: SOL_MINT,
        quoteAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' });
    };
    await detail.render(row);
    assert.equal(detail.read().lines[0].history.instrument, 'coin:solana');
    assert.equal(detail.read().states.solana.activity, 'absent');
    await detail.render({ ...row, headline: 'Liquidity on the Orca SOL/USDC pool' });
    assert.equal(detail.read().lines[0].history.instrument, SOL_POOL_INSTRUMENT);
    assert.equal(detail.read().states.solana.activity, 'error');
    await act(async () => detail.read().retry());
    assert.equal(detail.read().states.solana.activity, 'absent');
    assert.deepEqual(calls, ['/market/history', '/market/history', '/latest-updates/sol-post/activity', '/latest-updates/sol-post/activity']);
  } finally {
    await detail.close();
    globalThis.fetch = original;
  }
});

test('an earlier server supplies the extra close only at the approved boundary', async () => {
  const original = globalThis.fetch;
  const detail = harness();
  let reads = 0;
  try {
    globalThis.fetch = async url => {
      const params = new URL(String(url)).searchParams;
      const data = { ...series('coin:bitcoin'), opening: undefined };
      if (params.has('updateId')) return Response.json(data);
      assert.equal(params.get('from'), when(-1));
      assert.equal(params.get('to'), when(0));
      return Response.json({ ...data, from: when(-1), to: when(0),
        points: [{ time: when(reads++), close: 60, volume: null }] });
    };
    await detail.render({ ...post, id: 'legacy', assets: [attachment('bitcoin')] });
    assert.equal(detail.read().lines[0].history.points[0].close, 60);
    await detail.render({ ...post, id: 'misaligned', assets: [attachment('bitcoin')] });
    assert.equal(detail.read().lines.length, 0);
  } finally {
    await detail.close();
    globalThis.fetch = original;
  }
});

test('last subscriber cancels, late responses cannot overwrite revised intent on the same post', async () => {
  const original = globalThis.fetch;
  const card = harness(), detail = harness();
  let resolve!: (response: Response) => void;
  let signal!: AbortSignal;
  let calls = 0;
  const row = { ...post, id: 'second', assets: [attachment('bitcoin')] };
  try {
    globalThis.fetch = async (_, init) => {
      if (++calls > 1) return new Response(null, { status: 404 });
      signal = init!.signal!;
      return new Promise<Response>(complete => { resolve = complete; });
    };
    await card.render(row, 'at', true);
    await detail.render(row);
    await card.close();
    assert.equal(signal.aborted, false);
    assert.equal(calls, 1);
    await detail.render({ ...row, publishedAt: when(4) });
    assert.equal(signal.aborted, true);
    assert.equal(calls, 2);
    await act(async () => resolve(Response.json(series('coin:bitcoin'))));
    assert.equal(detail.read().lines.length, 0);
    assert.equal(detail.read().states.bitcoin.history, 'absent');
    assert.equal(calls, 2);
  } finally {
    await detail.close();
    globalThis.fetch = original;
  }
});

test('refocusing an expired card refreshes even while another reader still holds the prior request', async () => {
  const original = globalThis.fetch, clock = Date.now;
  const card = harness(), other = harness();
  let now = Date.parse(when(5)), calls = 0;
  const row = { ...post, id: 'expiry' };
  try {
    Date.now = () => now;
    globalThis.fetch = async () => ++calls === 1 ? Response.json(series('coin:bitcoin')) : new Response(null, { status: 404 });
    await card.render(row, 'at', true);
    await other.render(row, 'at', true);
    assert.equal(calls, 1);
    assert.equal(card.read().lines.length, 1);
    await card.render(row, 'at', true, false);
    assert.equal(card.read().lines.length, 1);
    now += 60_001;
    await card.render(row, 'at', true);
    assert.equal(calls, 1);
    assert.equal(card.read().lines.length, 1);
    await card.render(row, 'at', true, false);
    now += 29 * 60_000;
    await card.render(row, 'at', true);
    assert.equal(calls, 2);
    assert.equal(card.read().states.bitcoin.history, 'absent');
    assert.equal(card.read().lines.length, 0);
  } finally {
    await card.close();
    await other.close();
    Date.now = clock;
    globalThis.fetch = original;
  }
});

test('Since rechecks the closed hour even across a short warm switch', async () => {
  const original = globalThis.fetch, clock = Date.now;
  const detail = harness();
  let now = Date.parse(when(5)) - 1, calls = 0;
  const row = { ...post, id: 'hour', assets: [attachment('bitcoin')] };
  try {
    Date.now = () => now;
    globalThis.fetch = async url => {
      if (String(url).includes('/activity')) return new Response(null, { status: 404 });
      const count = ++calls;
      return Response.json({ ...series('coin:bitcoin'), opening: undefined, from: when(3), to: when(3 + count), asOf: when(3 + count),
        baseline: { time: when(3), close: 60 },
        points: Array.from({ length: count }, (_, i) => ({ time: when(i + 4), close: 61 + i, volume: null })) });
    };
    await detail.render(row, 'since');
    assert.equal(detail.read().lines[0].history.to, when(4));
    await detail.render(row, 'since', false, false);
    now += 2;
    await detail.render(row, 'since');
    assert.equal(calls, 2);
    assert.equal(detail.read().lines[0].history.to, when(5));
  } finally {
    await detail.close();
    Date.now = clock;
    globalThis.fetch = original;
  }
});

test('prefetch shares the first visible preview and leaves all other rows to viewability', async () => {
  const original = globalThis.fetch;
  const card = harness();
  const requests = new Map<string, AbortSignal>();
  const rows = ['warm', 'invalid', 'unused', 'fourth'].map(id => ({ ...post, id }));
  rows[1]!.assets = [{ ...attachment('bitcoin'), chart: null }, attachment('ethereum')];
  try {
    globalThis.fetch = async (url, init) => {
      requests.set(String(url), init!.signal!);
      return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    };
    prefetchLatestPreviews(rows.slice(1))();
    assert.equal(requests.size, 0, 'an ineligible first asset does not trigger its secondary or the next row');
    const release = prefetchLatestPreviews(rows);
    await card.render(rows[0], 'at', true, false);
    assert.equal(card.read().loading, true, 'reserve the chart while measuring the first row');
    assert.equal(requests.size, 1);
    await card.render(rows[0], 'at', true);
    assert.deepEqual([...requests.keys()].map(url => new URL(url).pathname + new URL(url).search), [
      '/market/history?updateId=warm&assetKey=bitcoin&view=at',
    ]);
    release();
    await Promise.resolve();
    assert.deepEqual([...requests.values()].map(signal => signal.aborted), [false]);
    prefetchLatestPreviews(rows.slice(2))();
    await Promise.resolve();
    assert.deepEqual([...requests.values()].map(signal => signal.aborted), [false, true]);
    await card.close();
    assert.ok([...requests.values()].every(signal => signal.aborted));
  } finally {
    globalThis.fetch = original;
  }
});

test('only 32 validated publication series survive the short cache lifetime', async () => {
  const original = globalThis.fetch, clock = Date.now;
  const card = harness();
  const row = (id: string) => ({ ...post, id });
  let now = Date.parse(when(6)), calls = 0;
  try {
    Date.now = () => now;
    globalThis.fetch = async url => {
      calls++;
      return Response.json(series(String(url).includes('invalid') ? 'coin:ethereum' : 'coin:bitcoin'));
    };
    for (let i = 0; i < 33; i++) await card.render(row('bounded-' + i), 'at', true);
    await card.render(row('invalid-series'), 'at', true);
    assert.equal(card.read().lines.length, 0);
    now += 60_001;
    card.renders.length = 0;
    await card.render(row('bounded-1'), 'at', true, false);
    assert.equal(card.read().lines.length, 1);
    await card.render(row('bounded-1'), 'at', true);
    assert.equal(card.renders.includes(true), false);
    assert.equal(calls, 34);
    await card.render(row('bounded-0'), 'at', true);
    assert.equal(calls, 35);
    await card.render(row('invalid-series'), 'at', true);
    assert.equal(calls, 36);
    await card.render({ ...row('bounded-32'), publishedAt: when(4) }, 'at', true);
    assert.equal(calls, 37);
  } finally {
    await card.close();
    globalThis.fetch = original;
    Date.now = clock;
  }
});
