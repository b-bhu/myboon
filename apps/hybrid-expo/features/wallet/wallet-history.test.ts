import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletActivityEvent, WalletEvent } from '@myboon/shared/wallet-summary';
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
  const pages = monthWindows(month, new Date(2025, 3, 2).getTime());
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

test('every word and the selected type must match one confirmed event, even within a signature', () => {
  const transfer: WalletActivityEvent = {
    id: 'one',
    tx: 'sample.tx[42]',
    executionId: 'fill*87',
    kind: 'transfer',
    action: 'Sent',
    trade: false,
    venue: 'Solana',
    sources: ['spot'],
    status: 'confirmed',
    at: new Date(2026, 11, 17).toISOString(),
    legs: [{ assetKey: 'solana:native:So11111111111111111111111111111111111111112', deltaRaw: '-3456789', decimals: 6 }],
  };
  const swap: WalletActivityEvent = {
    ...transfer,
    id: 'two',
    kind: 'swap',
    action: 'Exchanged',
    executionId: 'fill*99',
    legs: [{ assetKey: 'solana:spl:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', deltaRaw: '2300000', decimals: 6 }],
  };
  const rows = [transfer, swap, { ...swap, id: 'unverified', status: 'unverified' as const }];
  const ids = (query: string, hidden = false, filter = 'All') =>
    [...activityDays(rows, filter, query, hidden).values()].flat().map((e) => e.id);
  assert.deepEqual(ids('  \t '), ['one', 'two']);
  assert.deepEqual(ids('  SOL\tSent  spot SOLANA transfers\n2026  ', true), ['one']);
  assert.deepEqual(ids('swap trades USDC', true), ['two']);
  assert.deepEqual(ids('usdc transfer'), []);
  assert.deepEqual(ids('usdc', false, 'Transfers'), []);
  assert.deepEqual(ids('sent', false, 'Trades'), []);
  assert.deepEqual(ids('fill*87 usdc'), []);
  assert.deepEqual(ids('tx.*'), []);
  assert.deepEqual(ids('one'), []);
  for (const term of ['sample.tx[42]', 'fill*87', '−3.456789']) {
    assert.deepEqual(ids('transfer ' + term), ['one']);
    assert.deepEqual(ids('transfer ' + term, true), []);
  }
  assert.deepEqual(ids('+2.3'), ['two']);
  assert.deepEqual(ids('+2.3', true), []);
});

test('search uses the displayed local month and year across UTC New Year', () => {
  const originalZone = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const event: WalletActivityEvent = {
      id: 'late',
      at: '2027-01-01T01:00:00Z',
      kind: 'transfer',
      status: 'confirmed',
      sources: ['spot'],
      legs: [],
    };
    const december = new Date(2026, 11, 31).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    assert.deepEqual([...activityDays([event], 'All', december).keys()], [new Date(2026, 11, 31).toDateString()]);
    assert.equal(activityDays([event], 'All', '2027').size, 0);
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
});
