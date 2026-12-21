import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletEvent } from '@myboon/shared/wallet-summary';
import {
  activityDays,
  matchingFee,
  mergeHistory,
  monthWindows,
  quantity,
  walletWindow,
} from './wallet-history';
test('overlapping pages preserve grouped events and exact quantities', () => {
  const row = { id: 'a', at: '2026-01-01T00:00:00Z' } as WalletEvent;
  assert.equal(mergeHistory([row], [row, { ...row, id: 'b' }]).length, 2);
  assert.equal(quantity('-100000000000000000001', 9, true), '−100000000000.000000001');
  const { from, to } = walletWindow(7);
  assert.equal(Date.parse(to) - Date.parse(from), 7 * 86400000);
});

test('a local 31-day month has no overlap even when the UTC offset changes', () => {
  const month = new Date(2025, 2, 14);
  const pages = monthWindows(month);
  assert.equal(pages.length, 2);
  assert.equal(pages[1].from, new Date(2025, 2, 1).toISOString());
  assert.equal(pages[0].to, new Date(2025, 3, 1).toISOString());
  assert.equal(pages[1].to, pages[0].from);
  assert.ok(pages.every((p) => Date.parse(p.to) - Date.parse(p.from) <= 30 * 86400000));
});
test('local midnight, search, distinct fills and exact fee linkage', () => {
  const event: WalletEvent = {
    id: 'fill',
    kind: 'swap',
    at: new Date(2025, 1, 2, 0, 0).toISOString(),
    tx: 'abc',
    status: 'confirmed',
    sources: ['Phoenix'],
    legs: [],
  };
  const fee: WalletEvent = { ...event, id: 'fee', kind: 'fee' };
  const earlier = { ...event, id: 'prior', at: new Date(2025, 1, 1, 23, 59).toISOString() };
  const rows = [
    event,
    event,
    earlier,
    fee,
    { ...event, id: 'two' },
    { ...event, id: 'bad', status: 'ambiguous' as const },
  ];
  assert.deepEqual(
    [...activityDays(rows, 'Trades', 'PHOENIX').values()].map((group) => group.length),
    [2, 1],
  );
  assert.equal(activityDays(rows, 'Transfers', '').size, 0);
  assert.equal(activityDays(rows, 'All', 'abc', true).size, 0);
  assert.equal(matchingFee(event, rows), fee);
  assert.equal(matchingFee({ ...event, tx: undefined }, rows), undefined);
  assert.equal(matchingFee(fee, rows), undefined);
});
