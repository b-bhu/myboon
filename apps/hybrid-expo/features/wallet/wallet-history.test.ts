import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletActivityEvent, WalletActivityPage, WalletEvent } from '@myboon/shared/wallet-summary';
import {
  activityDays,
  activityHistory,
  activityReceipt,
  mergeActivityPage,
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
test('local midnight, search and distinct fills', () => {
  const event: WalletEvent = {
    id: 'fill',
    kind: 'swap',
    at: new Date(2025, 1, 2, 0, 0).toISOString(),
    tx: 'abc',
    status: 'confirmed',
    sources: ['Phoenix'],
    legs: [],
  };
  const earlier = { ...event, id: 'prior', at: new Date(2025, 1, 1, 23, 59).toISOString() };
  const rows = [
    event,
    event,
    earlier,
    { ...event, id: 'two' },
    { ...event, id: 'bad', status: 'ambiguous' as const },
  ];
  assert.deepEqual(
    [...activityDays(rows, 'Trades', 'PHOENIX').values()].map((group) => group.length),
    [2, 1],
  );
  assert.equal(activityDays(rows, 'Transfers', '').size, 0);
  assert.equal(activityDays(rows, 'All', 'abc', true).size, 0);
});

const native = 'solana:native:So11111111111111111111111111111111111111112';
const fee: WalletActivityEvent = {
  id: 'abc:fee', kind: 'fee', at: '2026-12-17T11:00:00Z', tx: 'abc',
  status: 'confirmed', sources: ['Helius'], venue: 'Solana',
  legs: [{ assetKey: native, deltaRaw: '-5000', decimals: 9 }],
};
const fill: WalletActivityEvent = {
  ...fee, id: 'fill', kind: 'swap', sources: ['Phoenix'], venue: 'Phoenix', legs: [],
};
function page(events: WalletActivityEvent[], source: WalletActivityPage['source'] = 'spot'): WalletActivityPage {
  return {
    events, source, asOf: fee.at, coverage: 'complete', gaps: [], nextCursor: null,
    from: '2026-12-01T00:00:00Z', to: '2026-12-18T00:00:00Z',
  };
}
function receiptFor(event: WalletActivityEvent, source: WalletActivityPage['source'], fees: WalletActivityEvent[]) {
  const pages = {
    events: mergeActivityPage(undefined, page([event], source)),
    charges: mergeActivityPage(undefined, page(fees)),
  };
  return activityReceipt(activityHistory(Object.values(pages)), event.id, [
    { id: 'events', source }, { id: 'charges', source: 'spot' },
  ], pages);
}
test('only confirmed same-signature Solana events share the spot fee, never the fee itself', () => {
  assert.equal(receiptFor(fill, 'phoenix', [fee])?.fee, fee);
  assert.equal(receiptFor(fee, 'spot', [fee])?.fee, undefined);
  assert.equal(receiptFor(fill, 'polymarket', [fee])?.fee, undefined);
  assert.equal(receiptFor({ ...fill, status: 'ambiguous' }, 'phoenix', [fee]), undefined);
  for (const tx of [undefined, '', '  ', 'ABC', 'unrelated']) {
    assert.equal(receiptFor({ ...fill, tx }, 'phoenix', [fee])?.fee, undefined);
  }
  assert.equal(activityHistory([mergeActivityPage(undefined, page([fee], 'polymarket'))]).fees.size, 0);
  const sponsored = receiptFor({ ...fill, kind: 'transfer' }, 'spot', []);
  assert.ok(sponsored && !sponsored.fee && !sponsored.unavailable && !sponsored.incomplete);
});

test('malformed or conflicting spot evidence fails closed before ID deduplication, including replays', () => {
  const leg = fee.legs[0];
  const invalid: WalletActivityEvent[] = [
    { ...fee, id: 'wrong' },
    { ...fee, tx: undefined },
    { ...fee, status: 'ambiguous' },
    { ...fee, sources: ['polymarket'] },
    { ...fee, legs: [] },
    { ...fee, legs: [leg, leg] },
    { ...fee, legs: [{ ...leg, assetKey: 'solana:spl:unknown' }] },
    { ...fee, legs: [{ ...leg, decimals: 6 }] },
    ...['0', '-0', '-000', '1', '-1.1', '-1e3', '-9000'].map((deltaRaw) => ({
      ...fee, legs: [{ ...leg, deltaRaw }],
    })),
  ];
  for (const bad of invalid) {
    for (const pair of [[bad, fee], [fee, bad]]) {
      const receipt = receiptFor(fill, 'meteora', pair);
      assert.ok(receipt?.unavailable && !receipt.fee);
      const first = mergeActivityPage(undefined, page([pair[0]]));
      const second = mergeActivityPage(first, page([pair[1]]));
      const replay = mergeActivityPage(second, page([fee]));
      assert.equal(replay.fees.get('abc'), null);
      assert.equal(activityHistory([replay]).rows.size, 0);
      const otherWindow = mergeActivityPage(undefined, page([pair[1]]));
      assert.equal(activityHistory([first, otherWindow]).fees.get('abc'), null);
    }
  }
  const reset = mergeActivityPage(undefined, page([fee, { ...fee }]));
  assert.equal(activityHistory([reset]).rows.size, 1);
  assert.equal(reset.fees.get('abc'), fee);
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
