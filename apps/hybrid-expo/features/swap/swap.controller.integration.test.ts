import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import {
  createControllerFixture,
  deferred,
  fixtureSol,
  fixtureUsdc,
} from './swap.controller.fixture';
import type { SwapExecuteResponse, SwapOrderResponse } from './swap.types';
import type { SwapController } from './useSwapController';

const PAST_DEBOUNCE = 350;
const code = (value: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(`raw ${value}`), { code: value, ...extra });
const executeResult = (over: Partial<SwapExecuteResponse> = {}): SwapExecuteResponse => ({
  outcome: 'confirmed', signature: 'fixture-signature', slot: '123', code: null, message: null,
  totalInputAmountAtomic: '1000000000', totalOutputAmountAtomic: '150000000',
  inputAmountResultAtomic: '1000000000', outputAmountResultAtomic: '150000000', ...over,
});

test('inline and routed modes start empty; a quote resolves without building, signing or submitting', async (t) => {
  for (const mode of ['swap', 'buy', 'sell'] as const) {
    const h = await createControllerFixture({
      mode,
      requestedMint: mode === 'swap' ? undefined : fixtureUsdc,
    });
    t.after(() => h.dispose());
    assert.equal(h.current.amount, '');
    assert.equal(h.current.activeOrder, null);
    if (mode === 'buy') assert.equal(h.current.outputToken.address, fixtureUsdc);
    if (mode === 'sell') assert.equal(h.current.inputToken.address, fixtureUsdc);
    await h.run((c) => c.setManualAmount('1'));
    await h.settle(PAST_DEBOUNCE);
    assert.equal(h.current.quote?.kind, 'quote');
    assert.equal(h.current.phase, 'compose');
    assert.equal(h.fixture.calls.orders.length, 0);
    assert.equal(h.fixture.calls.sign, 0);
    assert.equal(h.fixture.calls.execute, 0);
  }
});

test('one press builds, checks, signs and sends once; a second press while it runs does nothing; balances refresh', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const phases: string[] = [];
  await h.run(async (c) => {
    const running = Promise.all([c.swap(), c.swap()]);
    phases.push(h.current.phase);
    await running;
  });
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.fixture.calls.orders.length, 1);
  assert.equal(h.fixture.calls.orders[0].taker, h.fixture.wallet.address);
  assert.equal(h.fixture.calls.validate, 1);
  assert.equal(h.fixture.calls.simulate, 1);
  assert.equal(h.fixture.calls.sign, 1);
  assert.equal(h.fixture.calls.execute, 1);
  assert.equal(h.fixture.calls.refresh, 1);
  assert.deepEqual(await h.fixture.store.list(h.fixture.wallet.address!), []);
  assert.equal(h.current.receivedAtomic, '150000000');
});

test('the cards are locked while the swap runs, one step at a time', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const order = deferred<SwapOrderResponse>();
  h.fixture.orderRequest = () => order.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  assert.equal(h.current.phase, 'preparing');
  assert.equal(h.current.interactionBusy, true);
  order.resolve(h.baseOrder({ inputMint: fixtureSol, outputMint: fixtureUsdc, amountAtomic: '1000000000', taker: h.fixture.wallet.address! }));
  const approval = deferred<VersionedTransaction>();
  h.fixture.signRequest = () => approval.promise;
  await h.settle(20);
  assert.equal(h.current.phase, 'awaiting_signature');
  const response = deferred<SwapExecuteResponse>();
  h.fixture.executeRequest = () => response.promise;
  approval.resolve(VersionedTransaction.deserialize(Buffer.from(h.current.activeOrder!.transaction, 'base64')));
  await h.settle(20);
  assert.equal(h.current.phase, 'executing');
  response.resolve(executeResult());
  await h.run(() => running);
  assert.equal(h.current.phase, 'confirmed');
});

test('confirmation keeps the entered amount and the receive number, and the next edit starts fresh', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const receive = h.current.outputUi;
  h.fixture.balances = { [fixtureSol]: '1500000000', [fixtureUsdc]: '1200000000' };
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.outputUi, receive);
  assert.equal(h.current.inputBalanceAtomic, '1500000000');
  const firstRequestId = h.current.activeOrder?.requestId;
  // A press on a finished swap does not send it again.
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.sign, 1);
  assert.equal(h.fixture.calls.execute, 1);

  await h.run((c) => c.setManualAmount('1.2'));
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.current.resultMessage, null);
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote?.inAmountAtomic, '1200000000');
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.notEqual((h.current as SwapController).activeOrder?.requestId, firstRequestId);
  assert.equal(h.fixture.calls.orders.at(-1)?.amountAtomic, '1200000000');
  assert.equal(h.fixture.calls.sign, 2);
  assert.equal(h.fixture.calls.execute, 2);
});

test('a press without a quote requests one and waits for approval', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.run((c) => c.swap());
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.fixture.calls.quotes.length, 1);
  assert.equal(h.fixture.calls.orders.length, 0);
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 1);
  assert.equal(h.current.phase, 'confirmed');
});

test('a stale quote is replaced for review before another approval', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.fixture.calls.quotes.length, 1);
  // A fresh quote is not fetched again.
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.quotes.length, 1);
  assert.equal(h.current.phase, 'confirmed');

  await h.run((c) => c.setManualAmount('2'));
  await h.settle(PAST_DEBOUNCE);
  const quotes = h.fixture.calls.quotes.length;
  const realNow = Date.now;
  t.mock.method(Date, 'now', () => realNow() + 31_000);
  await h.run((c) => c.swap());
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.fixture.calls.quotes.length, quotes + 1);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.fixture.calls.orders.length, 1);
  assert.equal(h.current.failure, null);
});

test('a price that fell below the minimum the user saw asks again instead of building a worse swap', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.orderRequest = async (request) => ({ ...h.baseOrder(request), outAmountAtomic: '140000000', minimumOutAmountAtomic: '139300000' });
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.failure?.kind, 'price-changed');
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.current.quote?.outAmountAtomic, '140000000', 'the new price is what is on screen now');
  await h.run((c) => c.retry());
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.failure, null);
});

test('same-tick press blocks reverse and input, and leaving the Wallet discards a late preparation', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const balance = deferred<Record<string, string>>();
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.balanceRequest = () => balance.promise;
  let preparation!: Promise<void>;
  await h.run((c) => {
    preparation = c.swap();
    c.reversePair();
    c.setManualAmount('2');
  });
  assert.equal(h.current.inputToken.address, fixtureSol);
  assert.equal(h.current.amount, '1');
  await h.update({ active: false });
  balance.resolve(h.fixture.balances);
  await h.run(async () => {
    await preparation;
  });
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.fixture.calls.orders.length, 0);
  await h.update({ active: true });
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.phase, 'compose');
  await h.run((c) => c.setManualAmount('2'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.amount, '2');
});

test('a stale quote cannot overwrite a newer input, including clearing invalid input', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const old = deferred<SwapOrderResponse>();
  h.fixture.quoteRequest = async (request) =>
    request.amountAtomic === '1000000000' ? old.promise : h.baseOrder(request);
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.setManualAmount('2'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote?.inAmountAtomic, '2000000000');
  await h.run((c) => c.setManualAmount(''));
  old.resolve(
    h.baseOrder({ inputMint: fixtureSol, outputMint: fixtureUsdc, amountAtomic: '1000000000' }),
  );
  await h.settle();
  assert.equal(h.current.quote, null);
  assert.equal(h.current.activeOrder, null);
});

test('slippage above 15% needs CONFIRM before a press builds anything, and resets across sessions', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.run((c) => c.setSlippageMode('custom'));
  await h.run((c) => c.setCustomSlippage('20'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 0);
  assert.equal(h.current.phase, 'compose');
  await h.run((c) => c.setExtremeConfirmation('CONFIRM'));
  await h.run((c) => c.swap());
  assert.equal(h.current.activeOrder?.slippageBps, 2000);
  await h.update({ active: false });
  await h.update({ active: true });
  // Only the acknowledgement is session-bound. Preserve the choice, as in compose-state.
  assert.equal(h.current.slippageMode, 'custom');
  assert.equal(h.current.extremeConfirmation, '');
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.current.amount, '1');
});

test('an unresolved pending status check blocks a press', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.storageReadError = new Error('Fixture pending status is still unavailable');
  await h.run((c) => c.reconcilePending());
  assert.equal(h.current.pendingReady, false);
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 0);
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.fixture.calls.execute, 0);
});

test('not enough balance or SOL for fees builds nothing and the slider says why; a balance outage is plain words', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('2.996'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.balanceError, 'Keep 0.005 SOL for fees');
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.fixture.calls.orders.length, 0);
  await h.run((c) => c.setManualAmount('4'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.balanceError, 'Not enough SOL');
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.balanceError = new Error('Fixture balance unavailable');
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.failure?.kind, 'other');
  assert.doesNotMatch(JSON.stringify(h.current.failure), /Fixture balance/);
  assert.equal(h.current.balancesResolved, false);
  assert.match(h.current.balancesError ?? '', /unavailable/);
  h.fixture.balanceError = null;
  await h.run((c) => c.retryBalances());
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.balancesResolved, true);
});

test('a refused check never reaches the wallet; an unavailable simulation is refused, not skipped', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.simulationError = code('SIMULATED_OUTPUT_BELOW_MINIMUM');
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.failure?.kind, 'price-changed');
  assert.equal(h.fixture.calls.sign, 0);

  h.fixture.simulationError = code('SIMULATION_DATA_UNAVAILABLE');
  await h.run((c) => c.retry());
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.failure?.kind, 'unavailable');
  assert.equal(h.fixture.calls.sign, 0);

  h.fixture.simulationError = null;
  h.fixture.validationError = code('WRONG_FEE_PAYER');
  await h.run((c) => c.retry());
  await h.run((c) => c.swap());
  assert.equal(h.current.failure?.kind, 'other');
  assert.doesNotMatch(JSON.stringify(h.current.failure), /FEE_PAYER|raw/);
  assert.equal(h.fixture.calls.sign, 0);

  h.fixture.validationError = null;
  await h.run((c) => c.retry());
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.fixture.calls.sign, 1);
});

test('closing the wallet popup goes back to ready with no error; a failed swap on chain says why in plain words', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.signError = new Error('User rejected the request.');
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.failure, null);
  assert.equal(h.fixture.calls.sign, 1);
  assert.equal(h.fixture.calls.execute, 0);
  assert.equal(h.current.pendingReady, true);
  assert.deepEqual(await h.fixture.store.list(h.fixture.wallet.address!), []);

  h.fixture.signError = null;
  h.fixture.executeRequest = async () => executeResult({ outcome: 'failed', code: 6001, message: 'Price moved beyond the reviewed slippage limit.', signature: null });
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal((h.current as SwapController).failure?.kind, 'slippage');
  assert.equal(h.fixture.calls.execute, 1);

  h.fixture.executeRequest = async () => executeResult({ outcome: 'failed', code: null, message: 'Fixture execution failed', signature: null });
  await h.run((c) => c.retry());
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal((h.current as SwapController).failure?.kind, 'other');
  assert.doesNotMatch(JSON.stringify(h.current.failure), /Fixture execution/);
});

test('unknown execution persists reviewed parameters across navigation and reconciles on resume', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.executionOutcome = 'unknown';
  h.fixture.statusError = new Error('Fixture RPC offline');
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'unknown');
  assert.equal(h.current.activeOrder?.requestId, h.current.unknownRequestId);
  const before = await h.fixture.store.list(h.fixture.wallet.address!);
  assert.equal(before.length, 1);
  await h.update({ active: false });
  await h.update({ active: true });
  await h.run((c) => {
    c.retry();
    c.reversePair();
    c.setManualAmount('2');
  });
  assert.equal(h.current.phase, 'unknown');
  assert.equal(h.fixture.calls.execute, 1);
  assert.equal(h.current.amount, '1');
  assert.deepEqual(await h.fixture.store.list(h.fixture.wallet.address!), before);
  h.fixture.statusError = null;
  h.fixture.signatureStatus = { err: null, confirmationStatus: 'confirmed' };
  await h.resume();
  await h.settle();
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.fixture.calls.execute, 1);
  assert.equal((await h.fixture.store.list(h.fixture.wallet.address!)).length, 0);
});

test('an unknown outcome keeps checking the chain by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.executionOutcome = 'unknown';
  h.fixture.statusError = new Error('Fixture RPC offline');
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'unknown');
  h.fixture.statusError = null;
  h.fixture.signatureStatus = { err: null, confirmationStatus: 'confirmed' };
  await h.run(() => t.mock.timers.tick(5_000));
  await h.settle(30);
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.fixture.calls.execute, 1);
});

test('guest entry offers Solana connection; locked routed sides cannot open pickers', async (t) => {
  const guest = await createControllerFixture({ active: false });
  t.after(() => guest.dispose());
  guest.fixture.wallet = {
    ...guest.fixture.wallet,
    connected: false,
    address: null,
    sessionKey: 'disconnected',
  } as typeof guest.fixture.wallet;
  await guest.update({ active: true });
  await guest.run((c) => c.swap());
  assert.equal(guest.fixture.calls.connect, 1);
  assert.equal(Object.keys(guest.current.balances).length, 0);
  assert.equal(guest.fixture.calls.sign, 0);
  for (const mode of ['buy', 'sell'] as const) {
    const h = await createControllerFixture({ mode, requestedMint: fixtureUsdc });
    t.after(() => h.dispose());
    await h.run((c) => c.openPicker(mode === 'buy' ? 'output' : 'input'));
    assert.equal(h.current.phase, 'compose');
  }
});

test('blocked changes while a swap runs leave the in-flight order intact', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run(async (c) => {
    const running = c.swap();
    c.reversePair();
    c.setManualAmount('2');
    c.openPicker('output');
    c.setSlippageMode('custom');
    await running;
  });
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.inputToken.address, fixtureSol);
  assert.equal(h.current.slippageMode, 'auto');
  assert.equal(h.current.activeOrder?.inAmountAtomic, '1000000000');
  assert.equal(h.fixture.calls.execute, 1);
  assert.equal(h.current.phase, 'confirmed');
});

test('a wallet change during signing discards the old order and its late signature', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const approval = deferred<VersionedTransaction>();
  h.fixture.signRequest = () => approval.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  assert.equal(h.current.phase, 'awaiting_signature');
  const signed = VersionedTransaction.deserialize(Buffer.from(h.current.activeOrder!.transaction, 'base64'));
  const address = Keypair.generate().publicKey.toBase58();
  h.fixture.wallet = {
    ...h.fixture.wallet,
    address,
    sessionKey: `privy:${address}`,
    source: 'privy',
  } as typeof h.fixture.wallet;
  await h.update();
  approval.resolve(signed);
  await h.run(() => running);
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.fixture.calls.execute, 0);
});

test('previous wallet balance response cannot replace current wallet balances', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  const old = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => old.promise;
  await h.update({ active: true });
  h.fixture.balanceRequest = null;
  h.fixture.balances = { [fixtureSol]: '5000000000' };
  const address = Keypair.generate().publicKey.toBase58();
  h.fixture.wallet = {
    ...h.fixture.wallet,
    address,
    sessionKey: `mwa:${address}`,
  } as typeof h.fixture.wallet;
  await h.update();
  old.resolve({ [fixtureSol]: '9999999999' });
  await h.settle();
  assert.equal(h.current.inputBalanceAtomic, '5000000000');
});

test('pending startup blocks a press; expiry reconciliation releases the gate', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  await h.fixture.store.save({
    version: 1,
    requestId: 'previous',
    walletAddress: h.fixture.wallet.address!,
    inputMint: fixtureSol,
    outputMint: fixtureUsdc,
    inAmountAtomic: '1000000000',
    minimumOutAmountAtomic: '149250000',
    signature: null,
    lastValidBlockHeight: '150',
    outcome: 'unknown',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await h.update({ active: true });
  assert.equal(h.current.phase, 'unknown');
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 0);
  h.fixture.blockHeight = 151;
  await h.resume();
  await h.settle();
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.pendingReady, true);
  assert.equal((await h.fixture.store.list(h.fixture.wallet.address!)).length, 0);
});

test('strict effect remount keeps balance and quote requests functional', async (t) => {
  const h = await createControllerFixture({}, true);
  t.after(() => h.dispose());
  assert.equal(h.current.balancesResolved, true);
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.quote?.kind, 'quote');
});

test('previous wallet balance rejection cannot clear current resolved balances', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  const old = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => old.promise;
  await h.update({ active: true });
  h.fixture.balanceRequest = null;
  h.fixture.balances = { [fixtureSol]: '5000000000' };
  const address = Keypair.generate().publicKey.toBase58();
  h.fixture.wallet = {
    ...h.fixture.wallet,
    address,
    sessionKey: `mwa:${address}`,
  } as typeof h.fixture.wallet;
  await h.update();
  old.reject(new Error('Previous wallet balance failed'));
  await h.settle();
  assert.equal(h.current.balancesResolved, true);
  assert.equal(h.current.balancesError, null);
  assert.equal(h.current.inputBalanceAtomic, '5000000000');
});

test('leaving during wallet approval cannot submit a late signature and releases the draft', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const approval = deferred<VersionedTransaction>();
  h.fixture.signRequest = () => approval.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  const transaction = VersionedTransaction.deserialize(
    Buffer.from(h.current.activeOrder!.transaction, 'base64'),
  );
  await h.update({ active: false });
  approval.resolve(transaction);
  await h.run(() => running);
  await h.update({ active: true });
  assert.equal(h.fixture.calls.execute, 0);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.activeOrder, null);
  await h.run((c) => c.setManualAmount('2'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.amount, '2');
  // And the draft can be swapped afterwards: nothing is left locked.
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
});

test('leaving after submission preserves recovery and return never resubmits', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const response = deferred<SwapExecuteResponse>();
  h.fixture.executeRequest = () => response.promise;
  h.fixture.statusError = new Error('Fixture status unavailable');
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  assert.equal(h.fixture.calls.execute, 1);
  const before = await h.fixture.store.list(h.fixture.wallet.address!);
  await h.update({ active: false });
  response.resolve(executeResult({ outcome: 'unknown', slot: null }));
  await h.run(() => running);
  await h.update({ active: true });
  assert.equal(h.current.phase, 'unknown');
  assert.equal(h.current.pendingReady, false);
  assert.equal(h.fixture.calls.execute, 1);
  const pending = await h.fixture.store.list(h.fixture.wallet.address!);
  assert.equal(pending[0].inAmountAtomic, before[0].inAmountAtomic);
  assert.equal(pending[0].minimumOutAmountAtomic, before[0].minimumOutAmountAtomic);
  h.fixture.statusError = null;
  h.fixture.signatureStatus = { err: null, confirmationStatus: 'confirmed' };
  await h.run((c) => c.reconcilePending());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.fixture.calls.execute, 1);
});

test('a context change during pending persistence cannot start submission', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const persisted = deferred<void>();
  h.fixture.storageWriteRequest = () => persisted.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  assert.equal(h.fixture.calls.sign, 1);
  assert.equal(h.fixture.calls.execute, 0);
  await h.update({ active: false });
  h.fixture.storageWriteRequest = null;
  persisted.resolve();
  await h.run(() => running);
  assert.equal(h.fixture.calls.execute, 0);
  await h.update({ active: true });
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.current.phase, 'compose');
  assert.equal((await h.fixture.store.list(h.fixture.wallet.address!)).length, 0);
});

test('pending-store read failure is visible and a manual status check safely retries', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  h.fixture.storageReadError = new Error('Fixture storage unavailable');
  await h.update({ active: true });
  assert.equal(h.current.pendingReady, false);
  assert.match(h.current.pendingError ?? '', /unavailable/);
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 0);
  h.fixture.storageReadError = null;
  await h.run((c) => c.reconcilePending());
  assert.equal(h.current.pendingReady, true);
  assert.equal(h.current.pendingError, null);
  assert.equal(h.fixture.calls.execute, 0);
});

test('unmount during wallet approval cannot submit a late signature', async () => {
  const h = await createControllerFixture();
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const approval = deferred<VersionedTransaction>();
  h.fixture.signRequest = () => approval.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  const transaction = VersionedTransaction.deserialize(
    Buffer.from(h.current.activeOrder!.transaction, 'base64'),
  );
  await h.dispose();
  approval.resolve(transaction);
  await running;
  assert.equal(h.fixture.calls.execute, 0);
  assert.equal((await h.fixture.store.list(h.fixture.wallet.address!)).length, 0);
});

test('switching wallet during execution isolates recovery and a late response cannot block the new wallet', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const oldAddress = h.fixture.wallet.address!;
  const response = deferred<SwapExecuteResponse>();
  h.fixture.executeRequest = () => response.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  assert.equal(h.current.phase, 'executing');
  const address = Keypair.generate().publicKey.toBase58();
  h.fixture.wallet = {
    ...h.fixture.wallet,
    address,
    sessionKey: `privy:${address}`,
    source: 'privy',
  } as typeof h.fixture.wallet;
  await h.update();
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.pendingReady, true);
  assert.equal(h.current.activeOrder, null);
  response.resolve(executeResult());
  await h.run(() => running);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.fixture.calls.refresh, 0);
  assert.equal((await h.fixture.store.list(address)).length, 0);
  assert.equal((await h.fixture.store.list(oldAddress)).length, 1);
  h.fixture.executeRequest = null;
  assert.equal(h.current.quoteCurrent, false);
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal((h.current as SwapController).activeOrder?.taker, address);
  assert.equal(h.fixture.calls.execute, 2);
});

test('changing the routed token during a swap discards it before any late signature can go out', async (t) => {
  const h = await createControllerFixture({ mode: 'buy', requestedMint: fixtureUsdc });
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const approval = deferred<VersionedTransaction>();
  h.fixture.signRequest = () => approval.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  const transaction = VersionedTransaction.deserialize(
    Buffer.from(h.current.activeOrder!.transaction, 'base64'),
  );
  const mint = Keypair.generate().publicKey.toBase58();
  h.fixture.tokens.push({
    address: mint,
    symbol: 'TEST',
    name: 'Disposable test token',
    decimals: 6,
  });
  await h.update({ mode: 'buy', requestedMint: mint });
  approval.resolve(transaction);
  await h.run(() => running);
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.outputToken.address, mint);
  assert.equal(h.current.amount, '');
  assert.equal(h.fixture.calls.execute, 0);
  assert.equal(h.current.pendingReady, true);
  h.fixture.signRequest = null;
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal((h.current as SwapController).activeOrder?.outputMint, mint);
});

test('a cancelled preparation can stay unresolved without locking the next compose session', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const oldBalance = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => oldBalance.promise;
  let oldPreparation!: Promise<void>;
  await h.run((c) => {
    oldPreparation = c.swap();
  });
  await h.update({ active: false });
  h.fixture.balanceRequest = null;
  await h.update({ active: true });
  await h.run((c) => c.setManualAmount('2'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.amount, '2');
  await h.run((c) => c.swap());
  const currentRequestId = h.current.activeOrder?.requestId;
  assert.equal(h.current.phase, 'confirmed');
  oldBalance.resolve({ [fixtureSol]: '1' });
  await h.run(() => oldPreparation);
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.current.activeOrder?.requestId, currentRequestId);
  assert.equal(h.current.activeOrder?.inAmountAtomic, '2000000000');
});

test('manual pending-status storage failure is reported without rejecting or authorizing a trade', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.storageReadError = new Error('Fixture manual status storage unavailable');
  await h.run((c) => c.reconcilePending());
  assert.equal(h.current.pendingReady, false);
  assert.match(h.current.pendingError ?? '', /manual status storage unavailable/);
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 0);
  assert.equal(h.fixture.calls.execute, 0);
  h.fixture.storageReadError = null;
  await h.run((c) => c.reconcilePending());
  assert.equal(h.current.pendingReady, true);
  assert.equal(h.current.pendingError, null);
});

test('an unresolved swap belongs to its original wallet and cannot restore itself into another wallet', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.executionOutcome = 'unknown';
  h.fixture.statusError = new Error('Fixture RPC unavailable');
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const oldAddress = h.fixture.wallet.address!;
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'unknown');
  const originalPending = await h.fixture.store.list(oldAddress);
  const address = Keypair.generate().publicKey.toBase58();
  h.fixture.wallet = {
    ...h.fixture.wallet,
    address,
    sessionKey: `privy:${address}`,
    source: 'privy',
  } as typeof h.fixture.wallet;
  await h.update();
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.pendingReady, true);
  assert.equal(h.current.activeOrder, null);
  assert.equal(h.current.unknownRequestId, null);
  assert.equal(h.current.resultMessage, null);
  assert.deepEqual(await h.fixture.store.list(oldAddress), originalPending);
  assert.equal((await h.fixture.store.list(address)).length, 0);
  assert.equal(h.fixture.calls.execute, 1);
});

test('the connected wallet name is passed through to the composer', async (t) => {
  const h = await createControllerFixture({ active: false });
  t.after(() => h.dispose());
  assert.equal(h.current.walletName, null);
  h.fixture.wallet = { ...h.fixture.wallet, walletName: 'Solflare' } as typeof h.fixture.wallet;
  await h.update({ active: true });
  assert.equal(h.current.walletName, 'Solflare');
});

// The issue's numbers: after a confirmed swap the receive token's balance is read
// again every 3 s, for at most 30 s.
const RECEIVED_POLL_MS = 3_000;
const RECEIVED_POLL_LIMIT_MS = 30_000;

/**
 * Mocks the interval clock the balance poll runs on and shifts Date.now: `shift(ms)`
 * says how many milliseconds past confirmation the next tick runs at. The fixtures
 * capture the sandbox globals when they are created, so this reads first.
 */
function mockSwapClock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const realNow = Date.now;
  let timeShiftMs = 0;
  t.mock.method(Date, 'now', () => realNow() + timeShiftMs);
  return (ms: number) => {
    timeShiftMs = ms;
  };
}

test('a confirmed swap re-reads the receive balance until it rises above what the wallet had', async (t) => {
  const shiftClock = mockSwapClock(t);
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  // The confirm read answers the pre-swap balances: the feed is behind.
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.current.outputBalanceWait, 'polling');
  const readsAtConfirm = h.fixture.calls.balance;
  const refreshAtConfirm = h.fixture.calls.refresh;
  // A later read shows the received token above its recorded pre-swap balance.
  h.fixture.balances = { [fixtureSol]: '2000000000', [fixtureUsdc]: '1150000000' };
  shiftClock(3_100);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
  await h.settle(30);
  assert.equal(h.current.outputBalanceWait, null);
  assert.equal(h.current.outputBalanceAtomic, '1150000000');
  assert.equal(h.fixture.calls.balance, readsAtConfirm + 1);
  assert.equal(h.fixture.calls.refresh, refreshAtConfirm + 1, 'the Wallet surfaces are told to re-read');
  shiftClock(6_100);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
  await h.settle(30);
  assert.equal(h.fixture.calls.balance, readsAtConfirm + 1, 'the poll stopped after the change');
  assert.equal(h.current.outputBalanceWait, null);
});

test('every read within the limit still shows the old balance: the receive line says the balance is still updating', async (t) => {
  const shiftClock = mockSwapClock(t);
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  // The wallet had none of the receive token before the swap and no read produces one.
  h.fixture.balances = { [fixtureSol]: '3000000000' };
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.current.outputBalanceWait, 'polling');
  // The read is behind: the line keeps a loading state instead of a made-up "0".
  assert.equal(h.current.balancesResolved, true);
  assert.equal(h.current.outputBalanceAtomic, undefined);
  const readsAtConfirm = h.fixture.calls.balance;
  for (let at = RECEIVED_POLL_MS; at < RECEIVED_POLL_LIMIT_MS; at += RECEIVED_POLL_MS) {
    shiftClock(at + 100);
    await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
    await h.settle(30);
    assert.equal(h.current.outputBalanceWait, 'polling');
  }
  assert.equal(h.fixture.calls.balance, readsAtConfirm + 9);
  shiftClock(RECEIVED_POLL_LIMIT_MS + 100);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
  await h.settle(30);
  assert.equal(h.current.outputBalanceWait, 'waiting');
  const readsAtLimit = h.fixture.calls.balance;
  shiftClock(RECEIVED_POLL_LIMIT_MS * 3);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS * 2));
  await h.settle(30);
  assert.equal(h.fixture.calls.balance, readsAtLimit, 'the poll stopped at the limit');
  assert.equal(h.current.outputBalanceWait, 'waiting');
  // The screen is still usable: a later read that shows the token ends the wait.
  h.fixture.balances = { [fixtureSol]: '2000000000', [fixtureUsdc]: '1150000000' };
  await h.run((c) => c.retryBalances());
  assert.equal(h.current.outputBalanceWait, null);
  assert.equal(h.current.outputBalanceAtomic, '1150000000');
});

test('an edit while the receive balance is catching up stops the catch-up', async (t) => {
  const shiftClock = mockSwapClock(t);
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.current.outputBalanceWait, 'polling');
  shiftClock(3_100);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
  await h.settle(30);
  const readsAfterFirstTick = h.fixture.calls.balance;
  assert.equal(h.current.outputBalanceWait, 'polling');
  await h.run((c) => c.setManualAmount('1.2'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.outputBalanceWait, null);
  shiftClock(6_100);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
  await h.settle(30);
  assert.equal(h.fixture.calls.balance, readsAfterFirstTick, 'the catch-up poll stopped with the edit');
  assert.equal(h.current.outputBalanceWait, null);
});

test('a failed balance read keeps the refresh-wallet line while the catch-up polls on', async (t) => {
  const shiftClock = mockSwapClock(t);
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  // The pre-swap read succeeds; every read from the one after the swap onwards fails.
  let balanceReads = 0;
  h.fixture.balanceRequest = async () => {
    balanceReads += 1;
    if (balanceReads >= 2) throw new Error('Fixture balance feed is unavailable');
    return h.fixture.balances;
  };
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  assert.equal(h.current.resultMessage, 'Swap confirmed. Refresh Wallet to update balances.');
  assert.equal(h.current.outputBalanceWait, 'polling');
  h.fixture.balanceRequest = null;
  h.fixture.balances = { [fixtureSol]: '2000000000', [fixtureUsdc]: '1150000000' };
  shiftClock(3_100);
  await h.run(() => t.mock.timers.tick(RECEIVED_POLL_MS));
  await h.settle(30);
  assert.equal(h.current.outputBalanceWait, null);
  assert.equal(h.current.outputBalanceAtomic, '1150000000');
  assert.equal(h.current.resultMessage, 'Swap confirmed. Refresh Wallet to update balances.');
});

// The confirmed transaction the ledger hands back for the submitted signature:
// the wallet spent 1 SOL for 149000000 of the receive token's atomic units.
const settledChainTransaction = (walletAddress: string) => () => ({
  transaction: { message: { accountKeys: [{ toBase58: () => walletAddress }] } },
  meta: {
    preBalances: [3_000_000_000],
    postBalances: [2_000_000_000],
    preTokenBalances: [
      { accountIndex: 1, mint: fixtureUsdc, owner: walletAddress, uiTokenAmount: { amount: '1000000000' } },
    ],
    postTokenBalances: [
      { accountIndex: 1, mint: fixtureUsdc, owner: walletAddress, uiTokenAmount: { amount: '1149000000' } },
    ],
  },
});

test('the chain settles an unknown server answer, and the cards and receipt come from the transaction', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  h.fixture.executionOutcome = 'unknown';
  h.fixture.signatureStatus = { err: null, confirmationStatus: 'confirmed' };
  h.fixture.settledTransaction = settledChainTransaction(h.fixture.wallet.address!);
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'confirmed');
  // The receipt shows what the chain received, not the server's number.
  assert.equal(h.current.receivedAtomic, '149000000');
  assert.equal(h.current.heldTokens.find((row) => row.address === fixtureUsdc)?.balanceAtomic, '1149000000');
  assert.equal(h.current.heldTokens.find((row) => row.address === fixtureSol)?.balanceAtomic, '2000000000');
  // The cards hold the transaction's balances at once, before any 3 second poll.
  assert.equal(h.current.inputBalanceAtomic, '2000000000');
  assert.equal(h.current.outputBalanceAtomic, '1149000000');
  assert.equal(h.current.outputBalanceWait, 'polling');
  assert.equal(h.fixture.calls.execute, 1);
  assert.deepEqual(await h.fixture.store.list(h.fixture.wallet.address!), []);
});

test('the chain wins over a failed server answer while the transaction lands', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const response = deferred<SwapExecuteResponse>();
  h.fixture.executeRequest = () => response.promise;
  h.fixture.signatureStatus = { err: null, confirmationStatus: 'confirmed' };
  h.fixture.settledTransaction = settledChainTransaction(h.fixture.wallet.address!);
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  assert.equal(h.current.phase, 'confirmed');
  response.resolve(
    executeResult({
      outcome: 'failed',
      code: 6001,
      message: 'Price moved beyond the reviewed slippage limit.',
      signature: null,
    }),
  );
  await h.run(() => running);
  assert.equal(
    h.current.phase,
    'confirmed',
    "the chain's confirmation stands over the failure report",
  );
  assert.equal(h.current.receivedAtomic, '149000000');
  assert.equal(h.fixture.calls.execute, 1);
  assert.deepEqual(await h.fixture.store.list(h.fixture.wallet.address!), []);
});

test('an unseen order whose last valid block height is past fails with the money-safe copy', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const response = deferred<SwapExecuteResponse>();
  h.fixture.executeRequest = async () => {
    // The order's blockhash aged out while the server was still answering: the
    // chain then reports no status and a height past the order's expiry.
    h.fixture.blockHeight = 1500;
    return response.promise;
  };
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.settle(20);
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.failure?.kind, 'other');
  assert.equal(h.current.resultMessage, null, "the chain's expiry decided, not the server's answer");
  response.resolve(
    executeResult({ outcome: 'failed', code: 4901, message: 'Fixture submission failed.', signature: null }),
  );
  await h.run(() => running);
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.fixture.calls.execute, 1);
  assert.deepEqual(await h.fixture.store.list(h.fixture.wallet.address!), []);
});



test('Wallet sizes spendable units, reverses quoted amounts exactly and floors SOL dollar entry', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  h.fixture.balances = { [fixtureUsdc]: '125280000', [fixtureSol]: '1300000000' };
  await h.run((c) => c.retryBalances().then(() => {}));
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  assert.equal(h.current.outputToken.address, fixtureSol);
  h.fixture.quoteRequest = async (request) => ({ ...h.baseOrder(request), outAmountAtomic: '8333333' });
  await h.run((c) => c.setManualAmount('1.25'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(BigInt(h.current.inputBalanceAtomic!) - BigInt(h.current.quote!.inAmountAtomic), 124030000n);
  assert.equal(BigInt(h.current.outputBalanceAtomic!) + BigInt(h.current.quote!.outAmountAtomic), 1308333333n);
  await h.run((c) => c.balancePercent(50));
  assert.equal(h.current.amount, '62.64');
  h.fixture.quoteRequest = async (request) => ({ ...h.baseOrder(request), outAmountAtomic: '200000000' });
  await h.run((c) => c.setManualAmount('30'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.reversePair());
  assert.equal(h.current.amount, '0.2');
  assert.equal(h.current.quote, null);
  await h.run((c) => c.reversePair());
  assert.equal(h.current.amount, '30');
  assert.equal(h.current.quote, null);
  await h.run((c) => c.setManualAmount('200'));
  assert.ok(h.current.balanceError);
  await h.run((c) => c.reversePair());
  assert.equal(h.current.amount, '');
  await h.run((c) => c.balancePercent(100));
  assert.equal(h.current.amount, '1.295');
  await h.run((c) => c.toggleDollars?.());
  await h.run((c) => c.editDollars?.('1.25'));
  assert.equal(h.current.amount, '0.008333333');
  await h.run((c) => c.editDollars?.('1.20'));
  const before = h.current.amount;
  await h.run((c) => c.balancePercent(100));
  assert.equal(h.current.solDollars, undefined);
  await h.run((c) => c.restoreSizing?.(before, '1.20'));
  assert.equal(h.current.amount, before);
  assert.equal(h.current.solDollars, '1.20');
  await h.run((c) => c.reversePair());
  await h.run((c) => c.reversePair());
  assert.equal(h.current.solDollars, '1.20');
  assert.equal(h.fixture.calls.sign, 0);
});

test('Wallet rejection retains the draft, retry only quotes and stale discovery cannot cross sides', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  h.fixture.signError = new Error('User rejected the request.');
  await h.run((c) => c.swap());
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.failure?.kind, 'rejected');
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.quote, null);
  await h.run((c) => c.retry());
  await h.settle(30);
  assert.ok(h.current.quoteCurrent);
  assert.equal(h.fixture.calls.sign, 1);
  assert.equal(h.fixture.calls.execute, 0);
  const delayed = deferred<typeof h.fixture.tokens>();
  h.fixture.searchRequest = async (q) => (q === 'old' ? delayed.promise : Promise.reject(new Error('offline')));
  await h.run((c) => c.openPicker('output'));
  await h.run((c) => c.setTokenQuery('old'));
  await h.settle(PAST_DEBOUNCE);
  await h.run((c) => c.setTokenQuery('new'));
  await h.settle(PAST_DEBOUNCE);
  assert.equal(h.current.tokenError, true);
  await h.run((c) => c.cancelPicker());
  await h.run((c) => c.openPicker('input'));
  delayed.resolve(h.fixture.tokens);
  await h.settle();
  assert.notEqual(h.current.tokenResultsFor, 'old');
  assert.equal(h.current.amount, '1');
});

test('Wallet SOL prefill never conflicts with the default Receive', async (t) => {
  const h = await createControllerFixture({ walletTray: true, requestedMint: fixtureSol });
  t.after(() => h.dispose());
  assert.equal(h.current.inputToken.address, fixtureSol);
  assert.equal(h.current.outputToken.address, fixtureUsdc);
});

test('invalid forced balance reads clear the picker and cannot create orders or reach signing', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  assert.ok(h.current.heldTokens.length);
  const wallet = h.fixture.wallet.address;
  const sol = { mint: fixtureSol, kind: 'native', decimals: 9, amount: '3000000000', uiAmount: 3,
    valueUsd: null, priceUsd: null, symbol: 'SOL', name: 'Solana', icon: null };
  h.fixture.swapFetch = async () => Response.json({ wallet: fixtureUsdc, tokens: [sol] });
  await h.run((c) => c.swap());
  assert.equal(h.current.balancesResolved, false);
  assert.equal(h.current.heldTokens.length, 0);
  assert.equal(h.current.inputBalanceAtomic, undefined);
  assert.ok(h.current.balancesError);
  h.fixture.swapFetch = async () => Response.json({ wallet, tokens: [sol, sol] });
  await h.run((c) => c.retryBalances().catch(() => {}));
  assert.equal(h.current.balancesResolved, false);
  h.fixture.swapFetch = async () => Response.json({ wallet, tokens: [sol] });
  await h.run((c) => c.retryBalances());
  assert.equal(h.current.balancesResolved, true);
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.amount, '1');
  assert.equal(h.current.heldTokens.length, 1);
  h.fixture.swapFetch = null;
  h.fixture.balanceState = 'stale';
  await h.run((c) => c.retryBalances().catch(() => {}));
  assert.equal(h.current.heldTokens.length, 0);
  assert.ok(h.current.balancesError);
  await h.run((c) => c.swap());
  assert.equal(h.fixture.calls.orders.length, 0);
  assert.equal(h.fixture.calls.sign + h.fixture.calls.execute, 0);
});

test('superseded, dismissed and prior-session reads never replace the current map or picker', async (t) => {
  const h = await createControllerFixture();
  t.after(() => h.dispose());
  const old = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => old.promise;
  let pending!: Promise<void>;
  await h.run((c) => { pending = c.retryBalances(); });
  h.fixture.balanceRequest = null;
  h.fixture.balances = { [fixtureSol]: '55555555' };
  await h.run((c) => c.retryBalances());
  old.resolve({ [fixtureSol]: '1' });
  await h.run(() => pending);
  assert.equal(h.current.heldTokens[0].balanceAtomic, '55555555');
  const previous = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => previous.promise;
  h.fixture.wallet = { ...h.fixture.wallet, sessionKey: 'new-session' };
  await h.update();
  assert.equal(h.current.inputBalanceAtomic, undefined);
  assert.equal(h.current.heldTokens.length, 0);
  await h.update({ active: false });
  previous.reject(new Error('dismissed'));
  await h.settle();
  assert.equal(h.current.balancesError, null);
  assert.equal(h.current.heldTokens.length, 0);
  h.fixture.balanceRequest = null;
  h.fixture.balances = { [fixtureUsdc]: '11' };
  await h.update({ active: true });
  assert.equal(h.current.outputBalanceAtomic, '11');
  assert.equal(h.current.heldTokens[0].address, fixtureUsdc);
});

test('a forced read with valid but conflicting input precision cannot authorize an order', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  assert.equal(h.current.inputToken.address, fixtureUsdc);
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(PAST_DEBOUNCE);
  const wallet = h.fixture.wallet.address;
  h.fixture.swapFetch = async () => Response.json({ wallet, tokens: [{
    mint: fixtureUsdc, kind: 'spl', decimals: 9, amount: '1000000000', uiAmount: 1,
    valueUsd: null, priceUsd: null, symbol: 'USDC', name: null, icon: null,
  }] });
  await h.run((c) => c.swap());
  assert.ok(h.current.balancesError);
  assert.equal(h.current.heldTokens.length, 0);
  assert.equal(h.fixture.calls.orders.length, 0);
});
