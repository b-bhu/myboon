import assert from 'node:assert/strict';
import test from 'node:test';
import { createControllerFixture, deferred, fixtureSol, fixtureUsdc } from './swap.controller.fixture';
import type { SwapToken } from './swap.types';

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const held = [
  { mint: fixtureUsdc, symbol: 'USDC', name: 'USD Coin', icon: null, decimals: 6, amount: '1000000000', uiAmount: 1000, priceUsd: 1, valueUsd: 1000 },
  { mint: fixtureSol, symbol: 'SOL', name: 'Solana', icon: null, decimals: 9, amount: '3000000000', uiAmount: 3, priceUsd: 150, valueUsd: 450 },
  { mint: BONK, symbol: 'BONK', name: 'Bonk', icon: null, decimals: 5, amount: '5000000', uiAmount: 50, priceUsd: null, valueUsd: null },
  { mint: 'ZeroBalance1111111111111111111111111111111111', symbol: 'ZERO', name: 'Zero', icon: null, decimals: 6, amount: '0', uiAmount: 0, priceUsd: null, valueUsd: 0 },
];
const token = (symbol: string, address = `mint-${symbol}`): SwapToken => ({ address, symbol, name: symbol, decimals: 6, verified: true });

test('the picker lists what the wallet holds, biggest USD value first, from the balances already loaded', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  h.fixture.heldTokens = held;
  await h.update({ active: true });
  assert.deepEqual(h.current.heldTokens.map((entry) => entry.symbol), ['USDC', 'SOL', 'BONK']);
  assert.equal(h.current.heldTokens[0].balanceAtomic, '1000000000');
  assert.equal(h.current.heldTokens[0].usdValue, 1000);
  assert.equal(h.fixture.calls.balance, 1, 'no extra balance request for the picker');
});

test('Popular loads once when the sheet opens and stays for the next open', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  let searches = 0;
  h.fixture.searchRequest = async () => { searches += 1; return [token('JUP')]; };
  await h.run((c) => c.openPicker('input'));
  await h.settle(30);
  assert.equal(h.current.tokenResultsFor, '');
  assert.deepEqual(h.current.tokenResults.map((entry) => entry.symbol), ['JUP']);
  assert.equal(h.current.tokenLoading, false);
  await h.run((c) => c.cancelPicker());
  await h.run((c) => c.openPicker('output'));
  assert.deepEqual(h.current.tokenResults.map((entry) => entry.symbol), ['JUP'], 'rows are there the moment it opens');
  await h.settle(30);
  assert.equal(searches, 1);
});

test('typing never clears the list: old rows stay, the spinner flag is on, and the new rows replace them', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const answer = deferred<SwapToken[]>();
  h.fixture.searchRequest = async (query) => (query === '' ? [token('JUP'), token('USDT')] : answer.promise);
  await h.run((c) => c.openPicker('input'));
  await h.settle(30);
  await h.run((c) => c.setTokenQuery('bon'));
  assert.equal(h.current.tokenLoading, true, 'spinner starts with the typing');
  assert.equal(h.current.tokenResults.length, 2, 'old rows stay');
  await h.settle(300);
  assert.equal(h.current.tokenLoading, true);
  assert.equal(h.current.tokenResults.length, 2, 'still the old rows while the search runs');
  assert.equal(h.current.tokenResultsFor, '');
  answer.resolve([token('BONK', BONK)]);
  await h.settle(10);
  assert.deepEqual(h.current.tokenResults.map((entry) => entry.symbol), ['BONK']);
  assert.equal(h.current.tokenResultsFor, 'bon');
  assert.equal(h.current.tokenLoading, false);
});

test('remote search waits about 250 ms after the last key', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const asked: string[] = [];
  h.fixture.searchRequest = async (query) => { asked.push(query); return [token('BONK', BONK)]; };
  await h.run((c) => c.openPicker('input'));
  await h.settle(30);
  asked.length = 0;
  await h.run((c) => c.setTokenQuery('b'));
  await h.settle(120);
  await h.run((c) => c.setTokenQuery('bo'));
  await h.settle(120);
  assert.deepEqual(asked, []);
  await h.settle(200);
  assert.deepEqual(asked, ['bo']);
});

test('a late answer for an old query cannot replace the rows for a newer one', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const old = deferred<SwapToken[]>();
  h.fixture.searchRequest = async (query) => (query === 'USDC' ? old.promise : query === '' ? [token('JUP')] : [token('BONK', BONK)]);
  await h.run((c) => c.openPicker('input'));
  await h.settle(30);
  await h.run((c) => c.setTokenQuery('USDC'));
  await h.settle(300);
  await h.run((c) => c.setTokenQuery('bonk'));
  await h.settle(300);
  assert.equal(h.current.tokenResultsFor, 'bonk');
  old.resolve([token('USDC', fixtureUsdc)]);
  await h.settle(10);
  assert.equal(h.current.tokenResultsFor, 'bonk');
  assert.deepEqual(h.current.tokenResults.map((entry) => entry.symbol), ['BONK']);
});

test('an empty answer is recorded for its query; a search error keeps the rows and offers a retry', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.searchRequest = async (query) => (query === 'zzz' ? [] : [token('JUP')]);
  await h.run((c) => c.openPicker('input'));
  await h.settle(30);
  await h.run((c) => c.setTokenQuery('zzz'));
  await h.settle(300);
  assert.equal(h.current.tokenResultsFor, 'zzz');
  assert.deepEqual(h.current.tokenResults, []);

  h.fixture.searchRequest = async () => { throw Object.assign(new Error('raw search failure'), { code: 'NETWORK_ERROR' }); };
  await h.run((c) => c.setTokenQuery('jup'));
  await h.settle(300);
  assert.equal(h.current.tokenError, true);
  assert.equal(h.current.tokenLoading, false);
  assert.deepEqual(h.current.tokenResults, [], 'the last answer stays; nothing is blanked by the error');
  h.fixture.searchRequest = async () => [token('JUP')];
  await h.run((c) => c.retryTokenSearch());
  await h.settle(300);
  assert.equal(h.current.tokenError, false);
  assert.equal(h.current.tokenResultsFor, 'jup');
});

test('picking the token already on the other side swaps them, and the typed amount is kept', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('0.123456789'));
  await h.run((c) => c.openPicker('input'));
  await h.run((c) => c.selectToken(h.fixture.tokens[1]));
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  assert.equal(h.current.outputToken.address, fixtureSol);
  assert.equal(h.current.amount, '0.123456', 'cut to what USDC can hold, nothing else lost');
  assert.equal(h.current.phase, 'compose');
  await h.settle(350);
  assert.equal(h.current.quote?.inAmountAtomic, '123456');
});

test('picking a new pay token keeps the amount and drops the old quote', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(350);
  assert.ok(h.current.quote);
  await h.run((c) => c.openPicker('output'));
  await h.run((c) => c.selectToken({ address: BONK, symbol: 'BONK', name: 'Bonk', decimals: 5, verified: false }));
  assert.equal(h.current.outputToken.address, BONK);
  assert.equal(h.current.outputToken.verified, false);
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.quote, null);
});
