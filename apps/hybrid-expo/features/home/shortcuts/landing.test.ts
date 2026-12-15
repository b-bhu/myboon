import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, launcherOrder, marketOrder, selection, initial, readPreferences, changePin } from './preferences';
import { quotedUsdc, swapPreview, earnMetric } from './reference';
import type { SwapOrderResponse } from '@/features/swap/swap.types';
import type { EarnResult } from '@myboon/shared/earn';

test('launcher puts Polymarket last while shortcuts lead with Phoenix and Meteora', () => {
  assert.deepEqual(launcherOrder, ['spot','swap','phoenix','meteora','orca','raydium','kamino','polymarket']);
  assert.deepEqual(marketOrder.slice(0, 4), ['phoenix','meteora','polymarket','swap']);
  assert.equal(byId.spot.route, '/spot');
  assert.equal(byId.swap.route, 'swap');
});

const options = ['SOL','ETH','BTC'].map(label => ({ id: 'phoenix:' + label, label }));
const source = { options, defaults: options.map(row => row.id) };

test('editing one market saves only its group and preserves explicitly empty sets', () => {
  let prefs = changePin(initial, 'phoenix', source, 'phoenix:ETH');
  assert.deepEqual(selection(prefs, 'phoenix', source).visible, ['phoenix:SOL', 'phoenix:BTC']);
  assert.equal(prefs.pins.meteora, undefined);
  prefs = changePin(prefs, 'phoenix', source, 'phoenix:SOL');
  prefs = changePin(prefs, 'phoenix', source, 'phoenix:BTC');
  assert.deepEqual(selection(readPreferences(JSON.stringify(prefs)), 'phoenix', source).ids, []);
  assert.deepEqual(readPreferences('bad data'), initial);
});

test('an unavailable pin stays removable without silently substituting a different market', () => {
  const prefs = readPreferences(JSON.stringify({ pins: { phoenix: [options[1]] } }));
  const subset = { options: [options[0]], defaults: ['phoenix:SOL'] };
  const view = selection(prefs,'phoenix',subset);
  assert.equal(view.unavailable,1);
  assert.equal(view.visible.length,0);
  assert.equal(view.options[1]?.label, 'ETH');
  assert.deepEqual(changePin(prefs,'phoenix',subset,'phoenix:ETH').pins.phoenix, []);
});

test('swap preview only accepts an unsigned, unexpired quote in the requested direction', () => {
  assert.equal('taker' in swapPreview, false);
  const row = { ...swapPreview, inAmountAtomic: swapPreview.amountAtomic, outAmountAtomic: '55440000',
    kind: 'quote', taker: null, transaction: null, expiresAt: null } as unknown as SwapOrderResponse;
  assert.equal(quotedUsdc(row, 1000), '55.44 USDC');
  for (const override of [{kind:'signable'}, {taker:'someone'}, {transaction:'signed'}, {inputMint:'other'},
    {outputMint:'other'}, {inAmountAtomic:'1'}, {expiresAt:new Date(900).toISOString()}, {outAmountAtomic:'0'}]) {
    assert.equal(quotedUsdc({ ...row, ...override } as SwapOrderResponse, 1000), null);
  }
});

test('read-only shortcuts validate the exact pair, venue and freshness', () => {
  const row = {venue:'orca',asset:{address:swapPreview.outputMint},quote:{address:swapPreview.inputMint},liquidityUsd:20};
  const fresh = { stale:false, items:[row,{...row,liquidityUsd:30}] } as unknown as EarnResult;
  assert.equal(earnMetric('orca',fresh), '$30.00');
  assert.equal(earnMetric('orca',{...fresh,stale:true}), null);
  assert.equal(earnMetric('raydium',fresh), null);
  assert.equal(earnMetric('kamino',fresh), null);
});

test('Kamino uses the largest supplied USDC reserve regardless of order and yield', () => {
  const reserve = (totalSupply: string, supplyApy: number) => ({
    asset: { address: swapPreview.outputMint }, venue: 'kamino', totalSupply, supplyApy,
  });
  const data = { stale: false, items: [reserve('0.1', 0), reserve('25', 0.11), reserve('85276420', 0.04)] };
  assert.equal(earnMetric('kamino', data as EarnResult), '4.00%');
  assert.equal(earnMetric('kamino', { ...data, stale: true } as EarnResult), null);
});
