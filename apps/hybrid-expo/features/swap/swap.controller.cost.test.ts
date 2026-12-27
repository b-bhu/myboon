import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createControllerFixture, deferred, fixtureSol, fixtureUsdc } from './swap.controller.fixture';
import { validateSwapTransactionForSigning } from './swap-transaction-validation';
import type { SwapOrderResponse, SwapOrderRequest } from './swap.types';
import type { SwapControllerOptions } from './useSwapController';

const missing = { signatureFeeLamports: null, priorityFeeLamports: null, rentFeeLamports: null };
const changed = 'Fees changed. Review before swapping.';
type Fees = Partial<SwapOrderResponse['fees']>;
const higher = { priorityFeeLamports: '1' };
const rent = { rentFeeLamports: '2039280' };

async function wallet(t: TestContext, preview: Fees = {}, build: Fees = higher, fixed = false) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() });
  const limits: string[][] = [];
  const validated: string[] = [];
  const options: SwapControllerOptions = {
    walletTray: true,
    formMemory: { current: null },
    controllerOptions: {
      validateSwapTransactionForSigning: async (input) => {
        validated.push(input.transactionBase64);
        return validateSwapTransactionForSigning(input);
      },
      simulateValidatedSwap: async (input) => {
        limits.push([input.maximumInputAmountAtomic, input.maximumNetworkCostLamports]);
        return { balanceChanges: { nativeLamports: { before: '0', after: '0', delta: '0' }, tokens: [] } };
      },
    },
  };
  const h = await createControllerFixture(options);
  t.after(() => h.dispose());
  const f = h.fixture;
  f.signError = Error('User rejected the request.');
  f.executeRequest = async () => { throw Error('Must never submit'); };
  const make = (request: SwapOrderRequest, fees: Fees) => {
    const order = h.baseOrder(request);
    return { ...order, requestId: 'repeated', fees: { ...order.fees, ...fees } };
  };
  f.quoteRequest = async (r) => make(r, preview);
  f.orderRequest = async (r) => make(r, build);
  if (fixed) await h.run((c) => c.setSlippageMode('fixed'));
  await h.run((c) => c.setManualAmount('1'));
  const tick = async (ms: number) => h.run(() => { t.mock.timers.tick(ms); });
  await tick(320);
  assert.equal(h.current.quoteCurrent, true);
  const confirm = () => h.run((c) => c.swap());
  return { h, f, make, tick, options, limits, validated, confirm };
}

const cases: [string, Fees, Fees, string, string, boolean?][] = [
  ['priority', {}, higher, '1000000', '5001'],
  ['above safe integer', { rentFeeLamports: '9007199254740992' }, { rentFeeLamports: '9007199254740993' }, '1000000', '9007199254745993'],
  ['rent', {}, rent, '1000000', '2044280'],
  ['lost coverage', {}, missing, '1000000', '5000000'],
  ['zero to paid', { signatureFeeLamports: '0', rentFeeLamports: null }, {}, '1000000', '5000'],
  ['partial', {}, { priorityFeeLamports: null }, '1000000', '5000'],
  ['new coverage, cheaper total', { rentFeeLamports: null }, { signatureFeeLamports: '0', rentFeeLamports: '1' }, '1000000', '1'],
  ['higher amount at fixed rate', { providerFeeBps: 1, providerFeeAtomic: '100' }, { providerFeeBps: 1, providerFeeAtomic: '101' }, '1000101', '5000', true],
  ['input to output', { providerFeeAtomic: '100' }, { providerFeeAtomic: '100', providerFeeMint: fixtureSol }, '1000000', '5000'],
  ['output to input', { providerFeeAtomic: '100', providerFeeMint: fixtureSol }, { providerFeeAtomic: '100' }, '1000100', '5000'],
  ['provider unavailable', {}, { providerFeeAtomic: null }, '1000000', '5000'],
  ['positive provider fee from unknown', { providerFeeAtomic: null }, { providerFeeAtomic: '1' }, '1000001', '5000'],
  ['missing on both', missing, missing, '1000000', '5000000'],
];

for (const [name, preview, build, input, network, fixed] of cases) {
  test('Wallet reviews ' + name + ' before validating the same unsigned order once', async (t) => {
    const { h, f, make, limits, validated, confirm, tick, options } = await wallet(t, preview, build, fixed);
    let unsigned = '';
    f.orderRequest = async (request) => {
      const order = make(request, build);
      unsigned = order.transaction!;
      return order;
    };
    const stale = h.current.swap;
    const before = f.calls.balance;
    const revision = h.current.quoteRevision;
    await confirm();
    assert.equal(h.current.phase, 'compose');
    assert.equal(h.current.interactionBusy, false);
    assert.equal(h.current.activeOrder, null);
    assert.equal(h.current.quote?.transaction, null);
    assert.equal(h.current.feeReview?.prepared, true);
    assert.equal(h.current.feeReview?.notice, preview === missing ? 'Review the fee limit before swapping.' : changed);
    assert.notEqual(h.current.quoteRevision, revision);
    assert.equal(f.calls.orders[0].slippageBps, fixed ? 50 : undefined);
    assert.ok(unsigned);
    assert.equal(JSON.stringify(options.formMemory).includes(unsigned), false);
    assert.deepEqual(await f.store.list(f.wallet.address!), []);
    await h.run(stale);
    await tick(10_500);
    await h.update();
    assert.equal(h.current.quoteCurrent, true);
    assert.equal(f.calls.quotes.length, 1);
    assert.deepEqual([validated.length, limits.length, f.calls.sign, f.calls.execute], [0, 0, 0, 0]);
    f.orderRequest = async () => { throw Error('Cannot rebuild'); };
    const second = h.current.swap;
    await h.run(async () => { await Promise.all([second(), second()]); });
    await h.run(second);
    assert.deepEqual(validated, [unsigned]);
    assert.deepEqual(limits, [[input, network]]);
    assert.equal(f.calls.orders.length, 1);
    assert.equal(f.calls.balance, before + 2);
    assert.equal(f.calls.sign, 1);
    assert.equal(f.calls.execute, 0);
    assert.equal(h.current.failure?.kind, 'rejected');
    assert.equal(h.current.feeReview, undefined);
    assert.equal(h.current.amount, '1');
  });
}

for (const [label, preview, build, limit] of [
  ['redistributed', {}, { signatureFeeLamports: '4900', priorityFeeLamports: '100' }, '5000'],
  ['cheaper', { priorityFeeLamports: '20' }, { priorityFeeLamports: '19' }, '5019'],
  ['new zero', missing, { ...missing, rentFeeLamports: '0' }, '0'],
  ['unknown provider', { providerFeeAtomic: null }, { providerFeeAtomic: null }, '5000'],
  ['zero denomination', {}, { providerFeeMint: fixtureSol }, '5000'],
] as const) {
  test('Wallet accepts comparable ' + label + ' costs without another hold', async (t) => {
    const { f, confirm, limits } = await wallet(t, preview, build);
    await confirm();
    assert.deepEqual(limits, [['1000000', limit]]);
    assert.equal(f.calls.orders.length, 1);
    assert.equal(f.calls.sign, 1);
  });
}

for (const stage of ['quote', 'build']) {
  test('a price retry stops at the first higher-cost ' + stage, async (t) => {
    const { h, f, make, confirm, limits } = await wallet(t);
    f.orderRequest = async (r) => f.calls.orders.length === 1
      ? { ...make(r, higher), minimumOutAmountAtomic: '149249999' }
      : make(r, rent);
    f.quoteRequest = async (r) => make(r, stage === 'quote' ? rent : {});
    await confirm();
    assert.equal(f.calls.quotes.length, 2);
    assert.equal(f.calls.orders.length, stage === 'quote' ? 1 : 2);
    assert.equal(h.current.feeReview?.prepared, stage === 'build');
    assert.equal(h.current.quote?.fees.rentFeeLamports, '2039280');
    assert.equal(f.calls.sign, 0);
    assert.equal(limits.length, 0);
    await confirm();
    assert.equal(f.calls.orders.length, 2);
    assert.deepEqual(limits, [['1000000', '2044280']]);
  });
}

test('a prepared order near block expiry cannot authorize a costlier rebuild', async (t) => {
  const { h, f, make, confirm, limits } = await wallet(t);
  f.orderRequest = async (r) => ({ ...make(r, higher), lastValidBlockHeight: '110' }) as SwapOrderResponse;
  await confirm();
  f.quoteRequest = async (r) => make(r, higher);
  f.orderRequest = async (r) => make(r, rent);
  await confirm();
  assert.equal(f.calls.sign, 0);
  assert.deepEqual(limits, [['1000000', '5001']]);
  assert.equal(h.current.feeReview?.notice, changed);
  assert.equal(h.current.quote?.fees.rentFeeLamports, '2039280');
  await confirm();
  assert.equal(f.calls.orders.length, 2);
  assert.deepEqual(limits[1], ['1000000', '2044280']);
});

test('the initial approval survives a changed response while awaiting balance', async (t) => {
  const { h, f, limits } = await wallet(t);
  const balances = deferred<typeof f.balances>();
  f.balanceRequest = () => balances.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  h.current.quote!.fees.priorityFeeLamports = '100';
  balances.resolve(f.balances);
  await h.run(() => running);
  assert.equal(h.current.feeReview?.notice, changed);
  assert.equal(limits.length, 0);
});

for (const reason of ['wallet', 'session', 'blur', 'background', 'slippage', 'edit', 'inactive', 'reverse']) {
  test('a pending fee review cannot survive ' + reason, async (t) => {
    const { h, f, options, confirm, validated } = await wallet(t);
    await confirm();
    assert.ok(h.current.feeReview);
    const previous = h.current.swap;
    if (reason === 'wallet' || reason === 'session') {
      f.wallet = { ...f.wallet, [reason === 'wallet' ? 'address' : 'sessionKey']: 'another' };
      await h.update();
    } else if (reason === 'inactive') await h.update({ ...options, active: false });
    else if (reason === 'blur' || reason === 'background') await h.appState(reason);
    else if (reason === 'slippage') await h.run((c) => c.setSlippageMode('fixed'));
    else if (reason === 'reverse') await h.run((c) => c.reversePair());
    else await h.run((c) => c.setManualAmount('2'));
    await h.run(previous);
    assert.equal(h.current.feeReview, undefined);
    assert.equal(f.calls.orders.length, 1);
    assert.equal(validated.length, 0);
  });
}

for (const lifetime of [5_000, 15_000]) {
  test('expiry resumes preview at ' + lifetime + 'ms even through rerenders', async (t) => {
    const { h, f, make, tick, confirm } = await wallet(t);
    f.orderRequest = async (r) => ({
      ...make(r, higher), expiresAt: new Date(Date.now() + (lifetime === 5_000 ? lifetime : 60_000)).toISOString(),
    });
    await confirm();
    const previous = h.current.swap;
    await tick(lifetime - 1);
    await h.update();
    assert.ok(h.current.feeReview);
    await tick(1);
    assert.equal(h.current.feeReview, undefined);
    await tick(320);
    assert.equal(f.calls.quotes.length, 2);
    await h.run(previous);
    assert.equal(f.calls.orders.length, 1);
    assert.equal(f.calls.sign, 0);
  });
}

for (const reason of ['invalid transaction', 'unavailable balance', 'insufficient funds']) {
  test('a fresh hold rechecks ' + reason + ' before signing', async (t) => {
    const { h, f, make, confirm, limits } = await wallet(t);
    if (reason === 'invalid transaction')
      f.orderRequest = async (r) => ({ ...make(r, higher), transaction: 'unreadable' }) as SwapOrderResponse;
    await confirm();
    if (reason === 'unavailable balance') f.balanceError = Error('offline');
    if (reason === 'insufficient funds') f.balances[fixtureUsdc] = '0';
    await confirm();
    assert.equal(h.current.feeReview, undefined);
    assert.deepEqual([f.calls.sign, f.calls.execute, limits.length], [0, 0, 0]);
  });
}

test('a late build cannot replace a newer review after backgrounding', async (t) => {
  const { h, f, make, tick, confirm } = await wallet(t);
  const first = deferred<SwapOrderResponse>();
  f.orderRequest = () => first.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  await h.appState('background');
  await h.resume();
  await tick(320);
  f.orderRequest = async (r) => make(r, rent);
  await confirm();
  first.resolve(make(f.calls.orders[0], higher));
  await h.run(() => running);
  assert.equal(h.current.quote?.fees.rentFeeLamports, '2039280');
  assert.equal(f.calls.sign, 0);
});

for (const invalid of [
  { rentFeeLamports: '-1' }, { providerFeeAtomic: '0.1' },
  { providerFeeAtomic: '3', providerFeeMint: 'invalid' },
  { priorityFeeLamports: '18446744073709551616' },
]) {
  test('a malformed cost fails closed ' + JSON.stringify(invalid), async (t) => {
    const { h, f, validated, confirm } = await wallet(t, {}, invalid);
    await confirm();
    assert.equal(h.current.phase, 'failed');
    assert.equal(validated.length, 0);
    assert.equal(h.current.feeReview, undefined);
    assert.equal(f.calls.sign, 0);
    await h.run((c) => c.retry());
    assert.equal(h.current.quoteRefreshing, true);
  });
}

test('pending work arriving during review gets reconciled and prevents another prompt', async (t) => {
  const { h, f, confirm, validated } = await wallet(t);
  await confirm();
  const now = new Date().toISOString();
  await f.store.save({
    version: 1, outcome: 'unknown', requestId: 'other', walletAddress: f.wallet.address!,
    inputMint: fixtureUsdc, outputMint: fixtureSol, inAmountAtomic: '1000000',
    minimumOutAmountAtomic: '149250000', lastValidBlockHeight: '1111',
    signature: null, createdAt: now, updatedAt: now,
  });
  await confirm();
  assert.equal(h.current.phase, 'unknown');
  assert.equal(h.current.pendingReady, false);
  assert.equal(h.current.feeReview, undefined);
  assert.equal(validated.length, 0);
  assert.equal(f.calls.sign, 0);
});

test('a changed session while awaiting balance cannot consume the prepared order', async (t) => {
  const { h, f, confirm, validated } = await wallet(t);
  await confirm();
  const slow = deferred<typeof f.balances>();
  f.balanceRequest = () => slow.promise;
  let running!: Promise<void>;
  await h.run((c) => { running = c.swap(); });
  f.wallet = { ...f.wallet, sessionKey: 'replacement' };
  await h.update();
  slow.resolve(f.balances);
  await h.run(() => running);
  assert.equal(h.current.feeReview, undefined);
  assert.equal(validated.length, 0);
  assert.equal(f.calls.sign, 0);
});

test('a rate change still takes priority over newly disclosed costs', async (t) => {
  const { h, f, confirm, validated } = await wallet(t, {}, { ...higher, providerFeeBps: 1 });
  await confirm();
  assert.equal(h.current.failure?.kind, 'price-changed');
  assert.equal(h.current.feeReview, undefined);
  assert.equal(f.calls.orders.length, 2);
  assert.equal(f.calls.quotes.length, 2);
  assert.equal(validated.length, 0);
  assert.equal(f.calls.sign, 0);
});

test('reopening settings without edits still leaves the refreshed hold usable', async (t) => {
  const { h, tick, confirm, f } = await wallet(t, {}, {});
  const previous = h.current.swap;
  for (let i = 0; i < 3; i++) {
    await h.run((c) => { c.invalidatePreparedTrade(); });
    await tick(320);
  }
  await h.run(previous);
  assert.equal(f.calls.orders.length, 0);
  await confirm();
  assert.equal(f.calls.orders.length, 1);
  assert.equal(f.calls.sign, 1);
});
