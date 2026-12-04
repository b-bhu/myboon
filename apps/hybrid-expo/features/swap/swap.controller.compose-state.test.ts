import assert from 'node:assert/strict';
import test from 'node:test';
import { createControllerFixture, fixtureUsdc } from './swap.controller.fixture';
import type { SwapFormMemory } from './useSwapController';

test('a failed prepare keeps the last quote on screen and a later edit fetches a fresh one', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(470);
  const shown = h.current.outputUi;
  assert.notEqual(shown, '—');
  h.fixture.balanceError = new Error('Fixture balance unavailable');
  await h.run((c) => c.prepareReview());
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.outputUi, shown);
  h.fixture.balanceError = null;
  await h.run((c) => c.setManualAmount('2'));
  assert.equal(h.current.phase, 'compose');
  await h.settle(470);
  assert.equal(h.fixture.calls.quotes.at(-1)?.amountAtomic, '2000000000');
  assert.equal(h.current.quote?.inAmountAtomic, '2000000000');
});

test('flipping the pair puts the last receive amount into the pay field', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(470);
  const received = h.current.outputUi;
  await h.run((c) => c.reversePair());
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  assert.equal(h.current.amount, received);
});

test('flipping before any quote keeps the typed amount', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1.5'));
  await h.run((c) => c.reversePair());
  assert.equal(h.current.amount, '1.5');
});

test('Max fills at most six fraction digits and never more than the balance share', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.balancePercent(100));
  assert.match(h.current.amount, /^\d+(\.\d{1,6})?$/);
  assert.equal(h.current.amount, '2.995');
});

for (const action of ['max', 'flip', 'typed', 'slippage'] as const) {
  test(`after a failed order, ${action} returns to compose, clears the failure and fetches a fresh quote`, async (t) => {
    const h = await createControllerFixture();
    t.after(() => h.dispose());
    await h.run((c) => c.setManualAmount('1'));
    await h.settle(470);
    h.fixture.orderRequest = async () => { throw new Error('Swap order is unavailable.'); };
    await h.run((c) => c.prepareReview());
    assert.equal(h.current.phase, 'failed');
    h.fixture.orderRequest = null;
    const before = h.fixture.calls.quotes.length;
    if (action === 'max') await h.run((c) => c.balancePercent(100));
    if (action === 'flip') await h.run((c) => c.reversePair());
    if (action === 'typed') await h.run((c) => c.setManualAmount('2'));
    if (action === 'slippage') await h.run((c) => c.setSlippageMode('fixed'));
    assert.equal(h.current.phase, 'compose');
    assert.equal(h.current.failure, null);
    await h.settle(470);
    assert.equal(h.fixture.calls.quotes.length - before, 1);
    assert.ok(h.current.quote);
  });
}

test('a quote that errors after a failed step shows its reason and keeps the amount', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(470);
  h.fixture.orderRequest = async () => { throw new Error('Swap order is unavailable.'); };
  await h.run((c) => c.prepareReview());
  h.fixture.orderRequest = null;
  h.fixture.quoteRequest = async () => { throw new Error('Swap order is unavailable.'); };
  await h.run((c) => c.balancePercent(100));
  await h.settle(470);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.failure, null);
  assert.equal(h.current.quote, null);
  assert.equal(h.current.quoteError, 'Swap order is unavailable.');
  assert.equal(h.current.amount, '2.995');
});

test('a Swap form survives leaving and returning to the Wallet', async (t) => {
  const memory: SwapFormMemory = { current: null };
  const first = await createControllerFixture({ formMemory: memory });
  t.after(() => first.dispose());
  await first.run((c) => c.setManualAmount('1'));
  await first.run((c) => c.reversePair());
  await first.settle(470);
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
