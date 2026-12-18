import assert from 'node:assert/strict';
import test from 'node:test';
import { edgeAnnouncements, edgeKey, edgePreferences, edgeText, positionEdge } from './meteora-edge-warning';
import { createPositionSync } from '../../meteora/meteora.position-sync';

const bounds = { lowerBinId: -5, upperBinId: 5, activePrice: 20, activeBinId: -4 };

test('inclusive 11-bin range rounds up to two bins at each end, with signed bins and distinct outside states', () => {
  const at = (activeBinId: number) => positionEdge({ ...bounds, activeBinId }, false, false);
  assert.deepEqual([-6, -5, -4, -3, 0, 3, 4, 5, 6].map(at),
    ['below', 'lower', 'lower', 'inside', 'inside', 'inside', 'upper', 'upper', 'above']);
  assert.equal(positionEdge({ ...bounds, lowerBinId: -4, upperBinId: -4 }, false, false), 'overlap');
  assert.equal(positionEdge({ ...bounds, upperBinId: 4 }, false, false), 'inside');
  assert.equal(positionEdge({ ...bounds, lowerBinId: 1, upperBinId: 70, activeBinId: 64 }, false, false), 'upper');
});

test('fresh transitions announce once, gaps and scenarios never re-arm, an interior read clears', () => {
  const announce = edgeAnnouncements();
  assert.equal(announce('lower', false), null);
  assert.equal(announce('lower', true), edgeText.lower);
  assert.equal(announce('lower', true), null);
  for (const edge of [
    positionEdge(bounds, true, false), positionEdge(bounds, false, true),
    ...[{ activeBinId: null }, { activeBinId: 1.5 }, { activePrice: undefined }, { activePrice: 0 },
      { activePrice: Infinity }, { upperBinId: -6 }].map(patch => positionEdge({ ...bounds, ...patch }, false, false)),
  ]) {
    assert.equal(edge, 'unavailable');
    assert.equal(announce(edge, true), null);
  }
  assert.equal(announce('lower', true), null);
  assert.equal(announce('upper', true), edgeText.upper);
  assert.equal(announce('above', true), edgeText.above);
  assert.equal(announce('inside', true), null);
  assert.equal(announce('above', true), edgeText.above);
});

test('opt-in is isolated, survives reopening, rolls back on failure and clears after a pending save on close', async () => {
  const data = new Map<string, string>();
  let fail = false;
  const storage = {
    async getItem(key: string) { return data.get(key) ?? null; },
    async setItem(key: string, value: string) {
      if (fail) throw Error('storage');
      data.set(key, value);
    },
    async removeItem(key: string) {
      if (fail) throw Error('storage');
      data.delete(key);
    },
  };
  const target = { wallet: 'w', pool: 'p', address: 'a' };
  const key = edgeKey(target);
  const prefs = edgePreferences(storage);
  assert.equal(await prefs.load(key), false);
  fail = true;
  assert.deepEqual(await prefs.save(key, true), { enabled: false, failed: true });
  fail = false;
  assert.deepEqual(await prefs.save(key, true), { enabled: true, failed: false });
  assert.equal(await edgePreferences(storage).load(key), true);
  for (const patch of [{ wallet: 'w2' }, { pool: 'p2' }, { address: 'b' }]) {
    assert.equal(await prefs.load(edgeKey({ ...target, ...patch })), false);
  }
  fail = true;
  assert.deepEqual(await prefs.save(key, false), { enabled: true, failed: true });
  fail = false;
  const sync = createPositionSync();
  const pending: Promise<void>[] = [];
  const unsubscribe = sync.subscribe(change => pending.push(prefs.confirmed(change)));
  sync.confirmed({ ...target, state: 'opened' });
  sync.confirmed({ ...target, address: 'sibling', state: 'closed' });
  assert.equal(await prefs.load(key), true);
  const saving = prefs.save(key, true);
  sync.confirmed({ ...target, state: 'closed' });
  await Promise.all([saving, ...pending]);
  assert.equal(await prefs.load(key), false);
  unsubscribe();
});
