import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act } from 'react-test-renderer';
import { lifecycle, mount, preferences } from './price-chart.harness';
import { Disk, key, record } from './market-chart.preference-fixture';
import type { ChartPreferenceOptions } from './market-chart.preferences';

const { preferenceKey, useMarketChartPreferences } = preferences;
const venue = key('venue', 'A', 'v');
const instrument = key('instrument', 'A', 'v', 'p');
const user = key('user', 'A');
const index = key('index', 'A');
const line = { id: 'a', kind: 'trendline', anchors: [{ timeMs: 0, value: 0 }, { timeMs: 2, value: 1 }] };
const sma = { id: 'sma', parameters: { period: 8 } };
const levels = ['x','y'].map(id => ({ id, label: id, accessibilityLabel: id, value: 900 }));
const options: ChartPreferenceOptions = {
  enabled: true, user: 'A', venue: 'v', instrument: 'p', layout: 'main',
  defaults: { mode: 'candles', auto: true, panelHeight: 120, studies: [sma] },
  capabilities: { mode: true, auto: true, drawings: ['trendline'], studies: ['sma', 'rsi'], levels },
};
type Result = ReturnType<typeof useMarketChartPreferences>;
async function host(storage: Disk, initial: Partial<ChartPreferenceOptions> = {}) {
  const renders: Result[] = [];
  function Probe(props: ChartPreferenceOptions) {
    const result = useMarketChartPreferences(props);
    renders.push(result);
    return null;
  }
  const render = (props: Partial<ChartPreferenceOptions>) => React.createElement(Probe, { ...options, storage, ...props });
  const tree = await mount(render(initial));
  return {
    renders, get current() { return renders[renders.length - 1]; },
    update: (props: Partial<ChartPreferenceOptions>) => tree.update(render(props)),
    close: tree.close,
  };
}

test('MC1520-01/02 omitted, disabled, missing parents, literal opaque tuples and independent child eligibility', async () => {
  for (const props of [{ enabled: undefined }, { enabled: false }, { user: '  ' }, { user: undefined }]) {
    const disk = new Disk();
    const app = await host(disk, props);
    await act(async () => app.current.commit({ mode: 'line', drawings: [line], panelHeight: 100 }));
    assert.equal(app.current.values.mode, 'line');
    assert.deepEqual(app.current.values.drawings, [line]);
    await act(async () => lifecycle.forEach(fn => fn('background')));
    await app.close();
    assert.equal(disk.calls.length, 0);
  }
  assert.equal(preferenceKey('instrument', { user: 'a|b', venue: 'c', instrument: 'd' }), key('instrument','a|b','c','d'));
  assert.notEqual(preferenceKey('instrument', { user: 'a', venue: 'b|c', instrument: 'd' }), key('instrument','a|b','c','d'));
  const disk = new Disk();
  const app = await host(disk, { venue: '' });
  assert.equal(app.current.status.user, 'ready');
  assert.equal(app.current.status.venue, 'disabled');
  assert.equal(app.current.status.instrument, 'disabled');
  await app.update({ instrument: ' ', layout: '' });
  assert.equal(app.current.status.venue, 'ready');
  assert.equal(app.current.status.instrument, 'disabled');
  await act(async () => app.current.commit({ panelHeight: 300, visibility: { x: false } }));
  assert.equal(disk.bytes.get(venue), record({ visibility: { x: false } }));
  assert.equal(disk.count('get', user), 1);
  await app.close();
});

test('MC1520-03 A/B/A renders no stale account even when the first A reply arrives last or first', async () => {
  for (const reversed of [true, false]) {
    const disk = new Disk();
    disk.bytes.set(user, record({ mode: 'line', auto: true }));
    const old = disk.delay('get', user);
    const app = await host(disk);
    const stale = app.current.commit;
    disk.bytes.set(key('user', 'B'), record({ auto: false }));
    await app.update({ user: 'B' });
    assert.equal(app.current.values.auto, false);
    const latest = disk.delay('get', user);
    disk.bytes.set(user, record({ auto: false }));
    const start = app.renders.length;
    await app.update({});
    assert.equal(app.renders[start].values.auto, true);
    for (const wait of reversed ? [latest, old] : [old, latest]) await act(async () => wait.release());
    await act(async () => stale({ mode: 'line' }));
    assert.ok(app.renders.every(r => r.values.mode === 'candles'));
    assert.equal(app.current.values.auto, false);
    assert.equal(disk.count('set'), 0);
    await app.close();
  }
});

test('MC1520-04/09 exact safe bytes, stable venue across pools and explicit empty replacements on restart', async () => {
  const disk = new Disk();
  const first = await host(disk);
  const unsafe = { ...line, token: 'secret', anchors: line.anchors.map(a => ({ ...a, quote: 99 })) };
  await act(async () => first.current.commit({ drawings: [unsafe, { ...line, kind: 'marker', id: 'feed' }],
    studies: [sma, { id: 'reference', parameters: { value: 900 } }] }));
  assert.equal(disk.bytes.get(instrument), record({ drawings: [line] }));
  assert.equal(disk.bytes.get(venue), record({ studies: [sma] }));
  assert.deepEqual(JSON.parse(disk.bytes.get(index)!).keys.sort(), [instrument, venue].sort());
  assert.equal(disk.bytes.size, 3);
  await first.update({ instrument: 'other' });
  assert.deepEqual(first.current.values.drawings, []);
  await act(async () => first.current.commit({ drawings: [{ ...line, id: 'b' }] }));
  await first.update({ venue: 'other' });
  await act(async () => first.current.commit({ studies: [{ id: 'sma', parameters: { period: 15 } }] }));
  await first.close();
  const second = await host(disk.restart());
  assert.deepEqual(second.current.values.drawings, [line]);
  assert.deepEqual(second.current.values.studies, [sma]);
  await act(async () => second.current.commit({ drawings: [], studies: [] }));
  await second.close();
  const third = await host(disk.restart());
  assert.equal(third.current.values.drawings?.length, 0);
  assert.equal(third.current.values.studies?.length, 0);
  await third.update({ venue: 'other' });
  assert.equal(third.current.values.studies![0].parameters.period, 15);
  await third.update({ instrument: 'other' });
  assert.equal(third.current.values.drawings![0].id, 'b');
  await third.close();
});

test('MC1520-05/06 field and entry revisions survive hydration and serialize conflicts across subscribers', async () => {
  const disk = new Disk();
  disk.bytes.set(venue, record({ studies: [], visibility: { y: false }, layouts: { main: 95 } }));
  const read = disk.delay('get', venue);
  const first = await host(disk);
  const second = await host(disk, { layout: 'side' });
  assert.equal(disk.count('get', venue), 1);
  const write = disk.delay('set', venue);
  await act(async () => {
    first.current.commit({ studies: [sma], panelHeight: 140 });
    second.current.commit({ visibility: { x: false, y: true }, panelHeight: 180 });
    read.release();
  });
  assert.equal(first.current.values.panelHeight, 140);
  assert.equal(second.current.values.panelHeight, 180);
  assert.deepEqual(second.current.values.studies, [sma]);
  assert.deepEqual(first.current.values.visibility, { x: false, y: false });
  await act(async () => first.current.commit({ visibility: { x: true } }));
  await act(async () => second.current.commit({ visibility: { y: true }, studies: [] }));
  assert.equal(disk.count('set', venue), 1);
  await act(async () => write.release());
  assert.equal(disk.count('set', venue), 2);
  assert.deepEqual(JSON.parse(disk.bytes.get(venue)!), { version: 2, studies: [], visibility: { x: true, y: true },
    layouts: { main: 140, side: 180 } });
  assert.deepEqual(first.current.values.studies, second.current.values.studies);
  await first.close();
  await second.close();
});

test('MC1520-07 reset invalidates reads, waits for writes and exposes failed deletion until retry', async () => {
  const disk = new Disk();
  disk.bytes.set(venue, record({ panelHeight: 50, studies: [] }));
  const old = disk.delay('get', venue);
  const app = await host(disk);
  const callback = app.current.commit;
  await act(async () => { await app.current.reset('venue'); });
  await act(async () => { old.release(); callback({ studies: [] }); });
  assert.deepEqual(app.current.values.studies, [sma]);
  const write = disk.delay('set', venue);
  await act(async () => app.current.commit({ studies: [] }));
  const removal = disk.delay('remove', venue);
  await act(async () => { void app.current.reset('venue'); });
  assert.equal(disk.count('remove', venue), 1);
  await act(async () => write.release());
  await act(async () => removal.fail());
  assert.equal(app.current.failures.venue, 'remove');
  await act(async () => { await app.current.retry('venue'); });
  await app.close();
  assert.equal(disk.bytes.has(venue), false);
  const fresh = await host(disk.restart());
  assert.deepEqual(fresh.current.values.studies, [sma]);
  await fresh.close();
});

test('MC1520-07 D3 durable failed erasure blocks restoration, drains writer and preserves B, RSI and unrelated bytes', async t => {
  const disk = new Disk();
  disk.bytes.set('market_screen_rsi_pane_open', 'true');
  disk.bytes.set('foreign', '{}');
  const app = await host(disk, { user: 'B' });
  await act(async () => app.current.commit({ drawings: [line], auto: false }));
  const keep = new Map(disk.bytes);
  await app.update({});
  await act(async () => app.current.commit({ drawings: [line], mode: 'line', studies: [] }));
  await app.update({ venue: 'another', instrument: 'q' });
  await act(async () => app.current.commit({ drawings: [line], studies: [sma] }));
  await app.close();
  const restart = disk.restart();
  const next = await host(restart);
  assert.equal(next.current.values.mode, 'line');
  const writer = restart.delay('set', user);
  await act(async () => next.current.commit({ auto: false }));
  const failure = restart.delay('remove', instrument);
  const stale = next.current.commit;
  let result!: Promise<void>;
  await act(async () => { result = next.current.signOut(); });
  assert.equal(next.current.values.mode, 'candles');
  assert.equal(restart.count('remove'), 0);
  await act(async () => writer.release());
  await act(async () => { failure.fail(); await assert.rejects(result); stale({ auto: true }); });
  assert.equal(JSON.parse(disk.bytes.get(index)!).erasing, true);
  await next.close();
  const fresh = disk.restart();
  const cleanup = fresh.delay('remove', instrument);
  const restored = await host(fresh);
  assert.equal(fresh.count('get', instrument), 0);
  await act(async () => cleanup.release());
  assert.deepEqual(restored.current.values.drawings, []);
  assert.deepEqual(fresh.bytes, keep);
  await restored.update({ user: 'B' });
  assert.deepEqual(restored.current.values.drawings, [line]);
  t.diagnostic(JSON.stringify({ failedRemoval: 1, recoveredRemovals: fresh.count('remove') }));
  await restored.close();
});

test('MC1520-08 malformed, future, inaccessible and full storage require explicit recovery', async t => {
  const disk = new Disk();
  disk.bytes.set(user, '{');
  disk.bytes.set(instrument, '{"version":3, "drawings":[]}');
  disk.bytes.set(venue, record({ visibility: { x: false, y: 0 } }));
  const bytes = new Map(disk.bytes);
  const read = disk.delay('get', venue);
  const app = await host(disk);
  await act(async () => read.fail());
  assert.equal(app.current.status.user, 'degraded');
  assert.equal(app.current.status.instrument, 'unsupported');
  await act(async () => app.current.commit({ panelHeight: 0, mode: 'line', drawings: [line] }));
  assert.deepEqual(disk.bytes, bytes);
  assert.equal(disk.count('set'), 0);
  await act(async () => { await app.current.retry('venue'); });
  assert.equal(app.current.values.panelHeight, 0);
  assert.deepEqual(app.current.values.visibility, { x: false });
  const quota = disk.delay('set', venue);
  await act(async () => app.current.commit({ panelHeight: 110 }));
  await act(async () => quota.fail());
  await act(async () => app.current.commit({ panelHeight: 190 }));
  assert.equal(app.current.dirty.venue, true);
  assert.equal(app.current.failures.venue, 'write');
  assert.deepEqual(app.current.dirtyFields.venue, ['layouts']);
  assert.equal(disk.count('set', venue), 2);
  await act(async () => { await app.current.retry('venue'); });
  assert.equal(JSON.parse(disk.bytes.get(venue)!).layouts.main, 190);
  assert.equal(app.current.dirty.venue, false);
  assert.equal(disk.bytes.get(instrument), bytes.get(instrument));
  await act(async () => { await app.current.reset('instrument'); });
  assert.equal(disk.bytes.has(instrument), false);
  t.diagnostic(JSON.stringify({ quotaFailures: 1, venueWritesIncludingRetry: disk.count('set', venue) }));
  await app.close();
});

test('MC1520-08/09 validate siblings, override false, hide incompatible tools and replace the lower slot', async () => {
  const disk = new Disk();
  disk.bytes.set(user, record({ auto: true, mode: 'invalid' }));
  disk.bytes.set(instrument, record({ drawings: [line, line, { ...line, anchors: [null] },
    { ...line, id: 'flat', anchors: [line.anchors[0], line.anchors[0]] },
    { ...line, id: 'bad', anchors: [{ timeMs: null, value: 1 }, line.anchors[0]] }] }));
  const hidden = { id: 'atr', parameters: { period: 9 } };
  disk.bytes.set(venue, record({ interval: 'unsupported', studies: [hidden, { id: 'sma', parameters: { period: -1 } }, { id: 'unknown' }] }));
  const app = await host(disk, { accessibility: { auto: false }, overrides: { mode: 'line' } });
  assert.equal(app.current.values.auto, false);
  assert.equal(app.current.values.mode, 'line');
  assert.equal(app.current.values.interval, undefined);
  assert.deepEqual(app.current.values.drawings, [line]);
  assert.deepEqual(app.current.values.studies, []);
  assert.equal(disk.count('set'), 0);
  await act(async () => app.current.commit({ studies: [sma] }));
  assert.deepEqual(JSON.parse(disk.bytes.get(venue)!).studies, [sma, hidden]);
  await act(async () => app.current.commit({ studies: [{ id: 'rsi', parameters: { period: 8 } }] }));
  assert.deepEqual(JSON.parse(disk.bytes.get(venue)!).studies.map((s: { id: string }) => s.id), ['rsi']);
  await app.close();
});

test('MC1520-07/09 hostile index cannot erase foreign keys, late account reads cannot revive erased records', async () => {
  const disk = new Disk();
  const other = key('user', 'B');
  disk.bytes.set(other, record({ mode: 'line' }));
  disk.bytes.set(index, record({ erasing: true, keys: [other, 'market_screen_rsi_pane_open'] }));
  const app = await host(disk);
  assert.equal(app.current.failures.user, 'cleanup');
  assert.equal(disk.count('remove'), 0);
  assert.equal(disk.count('get', user), 0);
  await app.close();

  disk.bytes.set(index, record({ erasing: false, keys: [user] }));
  disk.bytes.set(user, record({ mode: 'line' }));
  const old = disk.delay('get', user);
  const active = await host(disk);
  const stale = active.current;
  await act(async () => active.current.signOut());
  await act(async () => { old.release(); stale.commit({ auto: true }); });
  assert.equal(active.current.values.mode, 'candles');
  assert.equal(disk.bytes.size, 1);
  assert.equal(disk.bytes.get(other), record({ mode: 'line' }));
  await active.close();
});

test('MC1520-06/08 failed index registration writes no orphan, committed edits flush on background and unmount', async () => {
  const disk = new Disk();
  const app = await host(disk);
  const failure = disk.delay('set', index);
  await act(async () => {
    app.current.commit({ auto: true });
    app.current.commit({ auto: false });
    lifecycle.forEach(listener => listener('background'));
  });
  await act(async () => failure.fail());
  assert.equal(app.current.failures.user, 'write');
  assert.equal(disk.count('set', user), 0);
  await act(async () => { await app.current.retry('user'); });
  assert.equal(disk.bytes.get(user), record({ auto: false }));
  const write = disk.delay('set', user);
  await act(async () => app.current.commit({ mode: 'line' }));
  await app.close();
  await act(async () => write.release());
  const restarted = await host(disk.restart());
  assert.equal(restarted.current.values.mode, 'line');
  assert.equal(restarted.current.values.auto, false);
  assert.equal(disk.count('set', user), 2);
  await restarted.close();
});

test('MC1520-07/08 sign-out deletes after marker rejection and gates restart after combined failures', async () => {
  for (const failure of ['none', 'index', 'remove', 'both', 'quota'] as const) {
    const disk = new Disk();
    disk.bytes.set('market_screen_rsi_pane_open', 'true');
    disk.bytes.set('unrelated', 'unchanged');
    const app = await host(disk, { user: 'B' });
    await act(async () => app.current.commit({ mode: 'line', drawings: [line] }));
    const keep = new Map(disk.bytes);
    await app.update({});
    await act(async () => app.current.commit({ mode: 'line', drawings: [line] }));
    const marker = ['index', 'both', 'quota'].includes(failure) && disk.delay('set', index);
    const backup = failure === 'quota' && disk.delay('set', key('cleanup', 'A'));
    const removal = ['remove', 'both', 'quota'].includes(failure) && disk.delay('remove', instrument);
    let result!: Promise<void>;
    await act(async () => { result = app.current.signOut(); });
    if (marker) await act(async () => marker.fail());
    if (backup) await act(async () => backup.fail());
    assert.equal(disk.count('remove', instrument), 1);
    assert.equal(disk.count('remove', user), 1);
    if (removal) {
      removal.fail();
      await assert.rejects(result);
      assert.equal(disk.bytes.has(instrument), true);
    } else {
      await result;
      assert.deepEqual(disk.bytes, keep);
    }
    await app.close();
    const fresh = disk.restart();
    const wait = removal && fresh.delay('remove', instrument);
    const restored = await host(fresh);
    if (wait) {
      assert.equal(fresh.count('get', instrument), 0);
      assert.equal(fresh.count('get', user), 0);
      await act(async () => wait.release());
    }
    assert.equal(restored.current.status.instrument, 'ready');
    assert.equal(restored.current.values.mode, 'candles');
    assert.deepEqual(restored.current.values.drawings, []);
    assert.deepEqual(fresh.bytes, keep);
    await restored.close();
  }
});

test('MC1520-07/08 sign-out intent survives index and cleanup reads failing before or during sign-out', async () => {
  const cleanup = key('cleanup', 'A');
  for (const target of [index, cleanup]) {
    for (const order of ['uninterrupted', 'reject first', 'sign out first', 'late success']) {
      const disk = new Disk();
      disk.bytes.set('market_screen_rsi_pane_open', 'true');
      disk.bytes.set('foreign', 'untouched');
      const seed = await host(disk, { user: 'B' });
      await act(async () => seed.current.commit({ mode: 'line', drawings: [line] }));
      const keep = new Map(disk.bytes);
      await seed.update({});
      await act(async () => seed.current.commit({ mode: 'line', drawings: [line] }));
      await seed.close();

      const current = disk.restart();
      const read = current.delay('get', target);
      const app = await host(current);
      assert.equal(current.count('get', target), 1);
      if (order === 'uninterrupted') {
        await act(async () => read.release());
        assert.equal(app.current.values.mode, 'line');
        assert.deepEqual(app.current.values.drawings, [line]);
      } else if (order === 'reject first') {
        await act(async () => read.fail());
        assert.equal(app.current.failures.user, 'cleanup');
      }
      let signedOut!: Promise<void>;
      await act(async () => { signedOut = app.current.signOut(); });
      if (order === 'sign out first' || order === 'late success') {
        assert.equal(current.bytes.get(cleanup), record({ erasing: true }));
        assert.equal(current.count('remove'), 0);
      }
      if (order === 'sign out first') {
        await act(async () => { read.fail(); await assert.rejects(signedOut); });
        assert.equal(current.bytes.get(cleanup), record({ erasing: true }));
        assert.equal(current.count('get', instrument), 0);
      } else {
        if (order === 'late success') read.release();
        await signedOut;
        assert.deepEqual(current.bytes, keep);
      }
      await app.close();

      const fresh = disk.restart();
      const removal = order === 'sign out first' && fresh.delay('remove', instrument);
      const restored = await host(fresh);
      if (removal) {
        assert.equal(fresh.count('get', user) + fresh.count('get', instrument), 0);
        assert.equal(fresh.bytes.has(cleanup), true);
        await act(async () => removal.release());
      }
      assert.equal(restored.current.status.instrument, 'ready');
      assert.ok(restored.renders.every(r => r.values.mode === 'candles' && !r.values.drawings.length));
      assert.deepEqual(fresh.bytes, keep);
      await restored.close();
    }
  }
});

test('MC1520-07 interrupted sign-out before the first index cannot erase a later session', async () => {
  const disk = new Disk();
  const read = disk.delay('get', index);
  const first = await host(disk);
  let closing!: Promise<void>;
  await act(async () => { closing = first.current.signOut(); });
  await act(async () => { read.fail(); await assert.rejects(closing); });
  await first.close();
  assert.equal(disk.bytes.has(index), false);
  assert.equal(disk.bytes.has(key('cleanup', 'A')), true);

  const next = await host(disk.restart());
  await act(async () => next.current.commit({ mode: 'line', drawings: [line] }));
  await next.close();
  assert.equal(disk.bytes.has(key('cleanup', 'A')), false);
  const restored = await host(disk.restart());
  assert.equal(restored.current.values.mode, 'line');
  assert.deepEqual(restored.current.values.drawings, [line]);
  await restored.close();
});

test('MC1520-07/08 interrupted sign-out protects both sides of index registration and record settlement', async () => {
  for (const stage of ['registration', 'record', 'settled']) {
    const disk = new Disk();
    disk.bytes.set('market_screen_rsi_pane_open', 'true');
    disk.bytes.set('unrelated', 'leave intact');
    const app = await host(disk, { user: 'B' });
    await act(async () => app.current.commit({ mode: 'line', drawings: [line] }));
    const keep = new Map(disk.bytes);
    await app.update({});
    await act(async () => app.current.commit({ drawings: [line] }));
    assert.equal(disk.bytes.get(instrument), record({ drawings: [line] }));

    const pending = stage !== 'settled' && disk.delay('set', stage === 'registration' ? index : user);
    await act(async () => app.current.commit({ mode: 'line' }));
    assert.equal(disk.count('set', index), 2);
    const markIndex = disk.delay('set', index);
    let closing!: Promise<void>;
    await act(async () => { closing = app.current.signOut(); });
    const before = new Map(disk.bytes);
    if (pending) await act(async () => pending.release());
    const after = new Map(disk.bytes);
    assert.equal(disk.count('set', index), 3);
    assert.equal(disk.count('set', user), stage === 'registration' ? 0 : 1);
    await act(async () => { markIndex.release(); await closing; });
    await app.close();
    assert.deepEqual(disk.bytes, keep);

    // A terminated process cannot finish its outstanding operations on the restarted disk.
    for (const snapshot of [before, after]) {
      assert.equal(snapshot.get(key('cleanup', 'A')), record({ erasing: true }));
      assert.equal(JSON.parse(snapshot.get(index)!).erasing, false);
      const fresh = new Disk(snapshot);
      const restored = await host(fresh);
      assert.equal(restored.current.status.instrument, 'ready');
      assert.ok(restored.renders.every(r => r.values.mode === 'candles' && !r.values.drawings.length));
      assert.deepEqual(fresh.bytes, keep);
      await restored.close();
    }
  }
});

test('MC1520-07 registration cannot retire a newer cleanup intent after a delayed orphan check', async () => {
  const disk = new Disk();
  const cleanup = key('cleanup', 'A');
  disk.bytes.set(cleanup, record({ erasing: true }));
  const app = await host(disk);
  const read = disk.delay('get', cleanup);
  await act(async () => app.current.commit({ mode: 'line' }));
  assert.equal(disk.count('get', cleanup), 1);
  let closing!: Promise<void>;
  await act(async () => { closing = app.current.signOut(); });
  const indexRemoval = disk.delay('remove', index);
  await act(async () => read.release());
  assert.equal(disk.count('remove', index), 1);
  assert.equal(disk.count('remove', cleanup), 0);
  assert.equal(disk.bytes.get(cleanup), record({ erasing: true }));
  await act(async () => { indexRemoval.release(); await closing; });
  assert.equal(disk.bytes.size, 0);
  await app.close();
});

test('MC1520-07/08 failed final cleanup marker removal remains discoverable on restart', async () => {
  const disk = new Disk();
  const app = await host(disk);
  await act(async () => app.current.commit({ drawings: [line] }));
  const cleanup = key('cleanup', 'A');
  const removal = disk.delay('remove', cleanup);
  let closing!: Promise<void>;
  await act(async () => { closing = app.current.signOut(); });
  assert.equal(disk.bytes.has(instrument), false);
  assert.equal(disk.bytes.has(index), false);
  assert.equal(disk.bytes.has(cleanup), true);
  removal.fail();
  await assert.rejects(closing);
  await app.close();
  const restored = await host(disk.restart());
  assert.equal(restored.current.status.instrument, 'ready');
  assert.deepEqual(restored.current.values.drawings, []);
  assert.equal(disk.bytes.size, 0);
  await restored.close();
});

test('MC1520-04/05/09 colliding host IDs reserve hidden and visible siblings during replay', async () => {
  const hidden = ['custom', 'custom-1'].map(id => ({ id, kind: 'horizontal', anchors: [{ timeMs: 0, value: 0 }] }));
  const sibling = { ...line, id: 'custom-2' };
  const first = { ...line, id: 'custom' };
  const edited = { ...first, anchors: [first.anchors[0], { timeMs: 3, value: 4 }] };
  let control: string | undefined;
  for (const order of ['ready', 'between edits', 'after edits']) {
    const disk = new Disk();
    disk.bytes.set(instrument, record({ drawings: hidden }));
    const read = disk.delay('get', instrument);
    const app = await host(disk);
    if (order === 'ready') await act(async () => read.release());
    await act(async () => app.current.commit({ drawings: [first, sibling] }));
    if (order === 'between edits') await act(async () => read.release());
    const accepted = app.current.values.drawings[0].id;
    await act(async () => app.current.commit({ drawings: [{ ...edited, id: accepted }, sibling] }));
    if (order === 'after edits') await act(async () => read.release());
    const resolved = app.current.values.drawings[0];
    assert.ok(![...hidden, sibling].some(d => d.id === resolved.id));
    assert.deepEqual(resolved.anchors, edited.anchors);
    assert.deepEqual(app.current.values.drawings[1], sibling);
    if (control === undefined) control = resolved.id;
    else assert.equal(resolved.id, control);
    await app.close();

    const both = { capabilities: { drawings: ['trendline', 'horizontal'] as const } };
    const restored = await host(disk.restart(), both);
    assert.deepEqual(restored.current.values.drawings, [resolved, sibling, ...hidden]);
    await restored.close();
    const limited = await host(disk.restart());
    await act(async () => limited.current.commit({ drawings: [sibling] }));
    await limited.close();
    const final = await host(disk.restart(), both);
    assert.deepEqual(final.current.values.drawings, [sibling, ...hidden]);
    await final.close();
  }
});
