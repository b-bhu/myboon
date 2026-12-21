import assert from 'node:assert/strict';
import test from 'node:test';
import type { VersionedTransaction } from '@solana/web3.js';
import { createControllerFixture, deferred, fixtureSol, fixtureUsdc } from './swap.controller.fixture';
import type { SwapFormMemory } from './useSwapController';
import type { SwapOrderResponse } from './swap.types';

const PAST_DEBOUNCE = 350;

test('flipping keeps the typed number in the pay field and swaps the tokens', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('0.3'));
  await h.settle(PAST_DEBOUNCE);
  assert.ok(h.current.quote);
  await h.run((c) => c.reversePair());
  assert.equal(h.current.amount, '0.3');
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  assert.equal(h.current.outputToken.address, fixtureSol);
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote?.inputMint, fixtureUsdc);
  assert.equal(h.current.quote?.inAmountAtomic, '300000');
});

test('flipping to a token with fewer decimals cuts the typed number to what it can hold', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('0.123456789'));
  await h.run((c) => c.reversePair());
  assert.equal(h.current.amount, '0.123456');
});

test('Max fills the exact spendable balance with no digit cut', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.balancePercent(100));
  assert.equal(h.current.amount, '2.995');
  h.fixture.balances = { ...h.fixture.balances, [fixtureSol]: '3000000001' };
  await h.run((c) => c.retryBalances());
  await h.run((c) => c.balancePercent(100));
  assert.equal(h.current.amount, '2.995000001');
});

test('typing keeps the previous quote on screen until the new one lands, and never blanks', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote?.inAmountAtomic, '1000000000');
  assert.equal(h.current.quoteCurrent, true);
  const next = deferred<SwapOrderResponse>();
  h.fixture.quoteRequest = () => next.promise;
  await h.run((c) => c.setManualAmount('2'));
  assert.equal(h.current.quote?.inAmountAtomic, '1000000000', 'old numbers stay');
  assert.equal(h.current.outputUi, '150');
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote?.inAmountAtomic, '1000000000', 'still the old quote while the new one is on its way');
  assert.equal(h.current.quoteCurrent, false);
  assert.equal(h.current.quoteRefreshing, true);
  next.resolve(h.baseOrder({ inputMint: fixtureSol, outputMint: fixtureUsdc, amountAtomic: '2000000000' }));
  await h.settle();
  assert.equal(h.current.quote?.inAmountAtomic, '2000000000');
  assert.equal(h.current.quoteCurrent, true);
  assert.equal(h.current.quoteRefreshing, false);
});

test('quotes follow typing after about 300 ms and building waits for Swap', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(150);
  assert.equal(h.fixture.calls.quotes.length, 0);
  await h.settle(200);
  assert.equal(h.fixture.calls.quotes.length, 1);
  assert.equal(h.fixture.calls.orders.length, 0);
  assert.equal(h.current.phase, 'compose');
});

test('an idle screen with a valid amount re-quotes every 20 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.fixture.calls.quotes.length, 1);
  await h.run(() => t.mock.timers.tick(20_000));
  await h.settle(30);
  assert.equal(h.fixture.calls.quotes.length, 2);
  assert.equal(h.current.quoteCurrent, true);
});

test('a quote that fails says so plainly and keeps the amount', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.quoteRequest = async () => { throw Object.assign(new Error('raw upstream text'), { code: 'UPSTREAM_UNAVAILABLE', status: 502 }); };
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote, null);
  assert.equal(h.current.quoteError?.kind, 'unavailable');
  assert.doesNotMatch(JSON.stringify(h.current.quoteError), /raw upstream/);
  assert.equal(h.current.amount, '1');
  // One tap tries again.
  h.fixture.quoteRequest = null;
  await h.run((c) => c.retry());
  await h.settle(30);
  assert.ok(h.current.quote);
  assert.equal(h.current.quoteError, null);
});

test('no route: a refused quote is "no-route", not "unavailable"', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.quoteRequest = async () => { throw Object.assign(new Error('x'), { code: 'ORDER_BELOW_MINIMUM' }); };
  await h.run((c) => c.setManualAmount('0.000001'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quoteError?.kind, 'no-route');
});

for (const action of ['max', 'flip', 'typed', 'slippage'] as const) {
  test(`after a failed order, ${action} returns to compose, clears the failure and fetches a fresh quote`, async (t) => {
    const h = await createControllerFixture();
    t.after(() => h.dispose());
    await h.run((c) => c.setManualAmount('1'));
    await h.settle(PAST_DEBOUNCE);
    h.fixture.orderRequest = async () => { throw Object.assign(new Error('x'), { code: 'ORDER_UNAVAILABLE' }); };
    await h.run((c) => c.swap());
    assert.equal(h.current.phase, 'failed');
    assert.equal(h.current.failure?.kind, 'unavailable');
    h.fixture.orderRequest = null;
    const before = h.fixture.calls.quotes.length;
    if (action === 'max') await h.run((c) => c.balancePercent(100));
    if (action === 'flip') await h.run((c) => c.reversePair());
    if (action === 'typed') await h.run((c) => c.setManualAmount('2'));
    if (action === 'slippage') await h.run((c) => c.setSlippageMode('fixed'));
    assert.equal(h.current.phase, 'compose');
    assert.equal(h.current.failure, null);
    await h.settle(PAST_DEBOUNCE);
    assert.equal(h.fixture.calls.quotes.length - before, 1);
    assert.ok(h.current.quote);
  });
}

test('a Swap form survives leaving and returning to the Wallet', async (t) => {
  const memory: SwapFormMemory = { current: null };
  const first = await createControllerFixture({ formMemory: memory });
  t.after(() => first.dispose());
  await first.run((c) => c.setManualAmount('1'));
  await first.run((c) => c.reversePair());
  await first.settle(PAST_DEBOUNCE);
  const pay = first.current.inputToken.address;
  const receive = first.current.outputToken.address;
  await first.dispose();

  // A new fixture makes a new wallet; reuse the first one so it is the same wallet session.
  const second = await createControllerFixture({
    formMemory: memory,
    controllerOptions: { wallet: first.fixture.wallet },
  });
  t.after(() => second.dispose());
  assert.equal(second.current.inputToken.address, pay);
  assert.equal(second.current.outputToken.address, receive);
  assert.equal(second.current.amount, first.current.amount);
});

test('the slippage choice survives leaving Swap and coming back', async (t) => {
  // The same composer that stays mounted under another tab.
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setSlippageMode('fixed'));
  assert.equal(h.current.slippageMode, 'fixed');
  await h.update({ active: false });
  await h.update({ active: true });
  assert.equal(h.current.slippageMode, 'fixed');
  // A composer that unmounted and mounts again from the Wallet's memory.
  const memory: SwapFormMemory = { current: null };
  const first = await createControllerFixture({ formMemory: memory });
  t.after(() => first.dispose());
  await first.run((c) => c.setSlippageMode('fixed'));
  await first.dispose();
  const second = await createControllerFixture({
    formMemory: memory,
    controllerOptions: { wallet: first.fixture.wallet },
  });
  t.after(() => second.dispose());
  assert.equal(second.current.slippageMode, 'fixed');
  assert.equal(second.current.customSlippage, '0.5');
});

test('a custom slippage of 1.2 is remembered across leaving and returning', async (t) => {
  const memory: SwapFormMemory = { current: null };
  const first = await createControllerFixture({ formMemory: memory });
  t.after(() => first.dispose());
  await first.run((c) => c.setSlippageMode('custom'));
  await first.run((c) => c.setCustomSlippage('1.2'));
  assert.equal(first.current.slippageMode, 'custom');
  assert.equal(first.current.customSlippage, '1.2');
  await first.dispose();
  const second = await createControllerFixture({
    formMemory: memory,
    controllerOptions: { wallet: first.fixture.wallet },
  });
  t.after(() => second.dispose());
  assert.equal(second.current.slippageMode, 'custom');
  assert.equal(second.current.customSlippage, '1.2');
  assert.equal(second.current.slippageBps, 120);
  assert.equal(second.current.isExtremeSlippage, false);
});

test('a different wallet starts at Auto even when the memory holds a choice', async (t) => {
  const memory: SwapFormMemory = { current: null };
  const first = await createControllerFixture({ formMemory: memory });
  t.after(() => first.dispose());
  await first.run((c) => c.setSlippageMode('custom'));
  await first.run((c) => c.setCustomSlippage('1.2'));
  await first.dispose();
  // A new fixture means a new wallet: the memory is not this wallet's form.
  const second = await createControllerFixture({ formMemory: memory });
  t.after(() => second.dispose());
  assert.equal(second.current.slippageMode, 'auto');
  assert.equal(second.current.customSlippage, '0.5');
  assert.equal(second.current.inputToken.address, fixtureSol);
  assert.equal(second.current.outputToken.address, fixtureUsdc);
});

test('a custom value that was not valid when the user left restores Auto', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setSlippageMode('custom'));
  await h.run((c) => c.setCustomSlippage('77'));
  assert.equal(h.current.customSlippageError, 'Slippage must be between 0% and 50%.');
  await h.update({ active: false });
  await h.update({ active: true });
  assert.equal(h.current.slippageMode, 'auto');
  assert.equal(h.current.customSlippage, '0.5');
  // The Wallet's memory cannot carry an invalid value into a fresh composer.
  const memory: SwapFormMemory = {
    current: {
      walletKey: h.fixture.wallet.sessionKey!,
      inputToken: { address: fixtureSol, symbol: 'SOL', name: 'Solana', decimals: 9 },
      outputToken: { address: fixtureUsdc, symbol: 'USDC', name: 'USD Coin', decimals: 6 },
      amount: '',
      slippageMode: 'custom',
      customSlippage: '77',
    },
  };
  const fresh = await createControllerFixture({
    formMemory: memory,
    controllerOptions: { wallet: h.fixture.wallet },
  });
  t.after(() => fresh.dispose());
  assert.equal(fresh.current.slippageMode, 'auto');
  assert.equal(fresh.current.customSlippage, '0.5');
});

test('leaving still throws away the prepared order while the slippage choice stays', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.setSlippageMode('fixed'));
  await h.settle(PAST_DEBOUNCE);
  const approval = deferred<VersionedTransaction>();
  h.fixture.signRequest = () => approval.promise;
  // The wallet never signs; the promise stays pending and nobody reads it again.
  await h.run((c) => { void c.swap(); });
  await h.settle(20);
  assert.equal(h.current.phase, 'awaiting_signature');
  assert.ok(h.current.activeOrder);
  await h.update({ active: false });
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.activeOrder, null);
  await h.update({ active: true });
  assert.equal(h.current.slippageMode, 'fixed');
});

test('leaving clears the extreme-slippage confirmation text but keeps the choice', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setSlippageMode('custom'));
  await h.run((c) => c.setCustomSlippage('20'));
  assert.equal(h.current.isExtremeSlippage, true);
  await h.run((c) => c.setExtremeConfirmation('CONFIRM'));
  assert.equal(h.current.extremeConfirmation, 'CONFIRM');
  await h.update({ active: false });
  assert.equal(h.current.extremeConfirmation, '');
  await h.update({ active: true });
  assert.equal(h.current.extremeConfirmation, '');
  assert.equal(h.current.slippageMode, 'custom');
  assert.equal(h.current.customSlippage, '20');
});

const PAIR_KEY = '@myboon/swap/last-pair/v1';
const usdcToken = { address: fixtureUsdc, symbol: 'USDC', name: 'USD Coin', decimals: 6 };
const solToken = { address: fixtureSol, symbol: 'SOL', name: 'Solana', decimals: 9 };

test('the first time a wallet swaps SOL to USDC; afterwards its last pair comes back', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  const address = h.fixture.wallet.address!;
  await h.update({ active: true });
  await h.settle();
  assert.equal(h.current.inputToken.address, fixtureSol);
  assert.equal(h.current.outputToken.address, fixtureUsdc);
  // Nothing was written for a pair nobody chose... and choosing one is remembered per wallet.
  await h.run((c) => c.reversePair());
  await h.settle();
  const saved = JSON.parse((await h.fixture.storage.getItem(PAIR_KEY))!);
  assert.equal(saved[address].input.address, fixtureUsdc);
  assert.equal(saved[address].output.address, fixtureSol);
});

test('a remembered pair is applied for the same wallet only', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  const address = h.fixture.wallet.address!;
  await h.fixture.storage.setItem(PAIR_KEY, JSON.stringify({
    [address]: { input: usdcToken, output: solToken },
    'someone-else': { input: solToken, output: { ...usdcToken, address: 'OtherMint1111111111111111111111111111111111' } },
  }));
  await h.update({ active: true });
  await h.settle();
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  assert.equal(h.current.outputToken.address, fixtureSol);
});

test('the pair the user picks is saved and is still there after leaving and coming back', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.reversePair());
  await h.settle();
  await h.update({ active: false });
  await h.update({ active: true });
  await h.settle();
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  assert.equal(h.current.outputToken.address, fixtureSol);
});

test('Wallet tray reverses with the quoted units and reopens with a fresh quote', async t => {
  const memory: SwapFormMemory = {current:null};
  const h = await createControllerFixture({walletTray:true,formMemory:memory});
  t.after(() => h.dispose());
  assert.equal(h.current.inputToken.address,fixtureUsdc);
  assert.equal(h.current.outputToken.address,fixtureSol);
  h.fixture.quoteRequest = async request => ({ ...h.baseOrder(request), outAmountAtomic:'200000000' });
  await h.run(c => c.setManualAmount('30'));
  await h.settle(PAST_DEBOUNCE);
  await h.run(c => c.reversePair());
  assert.equal(h.current.amount,'0.2');
  assert.equal(h.current.quoteCurrent,false);
  await h.run(c => c.reversePair());
  assert.equal(h.current.amount,'30');
  await h.dispose();
  const next = await createControllerFixture({walletTray:true,formMemory:memory,controllerOptions:{wallet:h.fixture.wallet}});
  t.after(() => next.dispose());
  assert.equal(next.current.amount,'30');
  assert.equal(next.current.quoteCurrent,false);
  await next.settle(PAST_DEBOUNCE);
  assert.equal(next.current.quoteCurrent,true);
});

test('Wallet tray never sizes from a stale response after an edit and reversal', async t => {
  const h = await createControllerFixture({walletTray:true});
  t.after(() => h.dispose());
  const late = deferred<SwapOrderResponse>();
  h.fixture.quoteRequest = () => late.promise;
  await h.run(c => c.setManualAmount('30'));
  await h.settle(PAST_DEBOUNCE);
  await h.run(c => c.reversePair());
  assert.equal(h.current.amount,'');
  await h.run(c => c.setManualAmount('1'));
  await h.run(c => c.reversePair());
  assert.equal(h.current.amount,'');
  late.resolve(h.baseOrder(h.fixture.calls.quotes[0]));
  await h.settle(1);
  assert.equal(h.current.quoteCurrent,false);
  assert.equal(h.current.amount,'');
});
