import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { TransactionHandle } from '@polymarket/client';
import type { BridgeQuote, DepositBridgeTransaction } from './polymarket.api';
import * as guard from './operationGuard';
import * as projection from './accountOverview';
import * as transfers from './moveTransfer';
import { beginFunding, takeFunding } from './fundingReturn';
import { navigationFixture } from './navigationSession.fixture';
import { MoveStepUnknown } from '../wallet/move/move-errors';
import { checkPolymarketWithdrawal, checkPolymarketDeposit, withdrawPolymarketToSolana,
  type PolymarketLegDeps } from '../wallet/move/legs/polymarket';
import type { MoveRunContext, MoveRunDependencies } from '../wallet/move/move-run-store';
import type { MovePlace } from '../wallet/move/move-plan';
import recorded from '../wallet/move/legs/__fixtures__/polymarket-bridge-quote.json';
import deposit from '../wallet/move/__fixtures__/polymarket-bridge-quote-deposit.json';

const disk = new Map<string, string>();
const storage = {
  getItem: async (key: string) => disk.get(key) ?? null,
  setItem: async (key: string, value: string) => { disk.set(key, value); },
};
const path = require.resolve('@react-native-async-storage/async-storage');
require.cache[path] = { id: path, filename: path, loaded: true, exports: storage } as never;
const store = createRequire(import.meta.url)('../wallet/move/move-run-store') as typeof import('../wallet/move/move-run-store');
const owner = { signer: '0xSigner', wallet: '0xWallet' };
const solana = recorded._source.body.recipientAddress;
const mint = recorded._source.body.toTokenAddress;
const asset = {
  chainId: recorded._source.body.toChainId, chainName: 'Solana', minCheckoutUsd: 2,
  token: { symbol: 'USDC', name: 'USDC', decimals: 6, address: mint },
};
const poly: MovePlace = { kind: 'app', app: 'polymarket' };
const usdc: MovePlace = { kind: 'token', token: asset.token };
const history = () => transfers.loadTransferEvidence(storage, owner, solana);
const supported = () => true;
const quote = (value: BridgeQuote, amount: number) => ({
  polymarket: transfers.bridgeTerms(value, amount), timeSeconds: 120, receiveUi: Number(value.estToTokenBaseUnit) / 1e6,
  receiveSymbol: 'USDC', fees: { appUsd: 0, networkUsd: .01, swapUsd: 0, totalUsd: .01 },
});

beforeEach(() => { store.resetMoveRunStateForTests(); disk.clear(); });

function fixture() {
  const events: DepositBridgeTransaction[] = [];
  const state = {
    sends: 0, live: true, wallet: 100, cash: 100, release: true, submit: 'ok', relayer: 'STATE_CONFIRMED',
    prepared: { amount: 25, solanaAddress: solana, bridgeAddress: '0xBridge', asset, quote: recorded as BridgeQuote },
  };
  const context: MoveRunContext = {
    solanaAddress: solana, connection: {
      getSignatureStatuses: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
    } as never,
    preview: true, signTransaction: async () => assert.fail('Signing not allowed'),
    signAndSendTransaction: null, signMessage: null, polymarketClient: { account: owner },
    polymarketDepositWalletAddress: owner.wallet,
    readBalances: async () => new Map([[mint, state.wallet]]),
    prediction: { owner, guard: guard.createOperationGuard(storage, () => state.release),
      current: () => state.live, credit: async () => state.cash },
    review: { expires: Date.now() + 10_000, reviewedId: null, current: () => state.live, verify: async () => true },
  };
  const bridge: PolymarketLegDeps = {
    preparePolymarketWithdrawal: async () => state.prepared,
    submitPreparedWithdrawal: async () => {
      state.sends++;
      if (state.submit === 'reject') throw { code: 4001 };
      if (state.submit === 'lost') throw Error('Request timed out after submission');
      return { transactionId: 'relay', transactionHash: '0xHash', wait: () => assert.fail('No polling before checkpoint') } as unknown as TransactionHandle;
    },
    fetchWithdrawalTransferStatus: async () => ({
      transactionId: 'relay', transactionHash: '0xHash', state: state.relayer, errorMessage: null,
    }),
    fetchDepositAddresses: async () => ({ svm: 'Bridge' }),
    fetchDepositStatus: async (_, strict, recentPage) => {
      assert.equal(strict, true);
      recentPage?.(true);
      return events;
    },
  };
  const deps: MoveRunDependencies = {
    withdrawPolymarketToSolana: input => withdrawPolymarketToSolana(input, bridge),
    checkPolymarketWithdrawal: input => checkPolymarketWithdrawal(input, bridge),
    depositSolanaToPolymarket: async input => {
      assert.equal(input.protectedMove?.direction, 'deposit');
      await input.beforeBroadcast('Signature', {
        svm: 'Bridge', startedAt: Date.now(), amountAtomic: input.amountAtomic, baselineTransactionKeys: [],
      }, 10);
      state.sends++;
      throw new MoveStepUnknown('Signature');
    },
    checkPolymarketDeposit: input => checkPolymarketDeposit(input, bridge),
  };
  const send = (kind: 'deposit' | 'withdraw' = 'withdraw') => {
    const inbound = kind === 'deposit';
    const amount = inbound ? 10 : 25;
    return store.startMoveRunFromPanel({ ok: true, steps: [{ kind, app: 'polymarket', name: kind }] },
      quote(inbound ? deposit : recorded, amount), inbound ? usdc : poly, inbound ? poly : usdc, amount, context, deps);
  };
  const check = () => store.retryMoveRun(context, deps);
  const restart = async () => {
    store.resetMoveRunStateForTests();
    context.prediction!.guard = guard.createOperationGuard(storage, () => state.release);
    await store.ensureMoveRunsLoaded(context, deps);
  };
  const attempt = async () => (await context.prediction!.guard.list(owner))[0];
  const row = (kind: 'deposit' | 'withdraw'): DepositBridgeTransaction => ({
    ...(kind === 'deposit' ? deposit : recorded)._source.body, createdTimeMs: Date.now(), status: 'COMPLETED',
    txHash: kind === 'deposit' ? 'Signature' : '0xHash',
  });
  return { context, state, events, send, check, restart, attempt, row, deps };
}

test('a private reservation arriving during the final withdrawal save stops dispatch', async () => {
  const h = fixture();
  let valid = true;
  h.context.review!.ordersCurrent = () => valid;
  h.deps.save = async run => { if (run.polymarket?.phase === 'sending') valid = false; };
  await h.send();
  assert.equal(valid, false, 'the invalidation occurred after the final review');
  assert.equal(h.state.sends, 0);
  assert.equal((await h.attempt()).state, 'failed');
});

test('source acknowledgement survives restart and requires matching bridge evidence and destination credit', async () => {
  const h = fixture();
  assert.equal(await h.send(), true);
  const run = store.moveRunSnapshot().run!;
  assert.equal(run.polymarket?.phase, 'accepted');
  assert.equal(run.polymarket?.truncated, true);
  assert.equal((await h.attempt()).transactionId, 'relay');
  assert.equal((await h.attempt()).transactionHash, '0xHash');
  assert.equal((await h.attempt()).runId, run.id);
  h.state.release = false;
  h.context.preview = false;
  await h.restart();
  await h.check();
  assert.equal(store.moveRunSnapshot().run?.polymarket?.phase, 'bridging');
  h.state.wallet = 124.9;
  h.events.push({ ...h.row('withdraw'), txHash: 'other' });
  await h.check();
  assert.equal((await h.attempt()).state, 'pending');
  h.events.push(h.row('withdraw'));
  h.state.wallet = 100;
  await h.check();
  assert.equal((await h.attempt()).state, 'pending');
  h.state.wallet = 124.9;
  await h.check();
  assert.equal(store.moveRunSnapshot().phase, 'done');
  assert.equal((await h.attempt()).state, 'completed');
  assert.equal((await history())[0].received, 24.9);
  await store.dismissMoveRun();
  await h.restart();
  assert.equal(store.moveRunSnapshot().run, null);
  assert.equal((await history())[0].id, run.id);
  assert.equal(h.state.sends, 1);
});

for (const direction of ['withdraw', 'deposit'] as const) {
  test(direction + ': only one exact failed bridge row establishes failure after the source debit', async () => {
    const h = fixture();
    await h.send(direction);
    const failed: DepositBridgeTransaction = { ...h.row(direction), status: 'FAILED' };
    const id = (await h.attempt()).runId;
    for (const ambiguous of [
      [{ ...failed, txHash: undefined }], [{ ...failed, txHash: 'different' }],
      [{ ...failed, fromAmountBaseUnit: '1' }], [{ ...failed, toChainId: 'other' }],
      [failed, failed], [failed, h.row(direction)],
    ]) {
      h.events.splice(0, h.events.length, ...ambiguous);
      await h.check();
      assert.equal(store.moveRunSnapshot().run?.unknownAt, 0);
      assert.equal((await h.attempt()).state, 'pending');
      assert.equal((await history())[0].sourceDebitRisk, undefined);
    }
    h.events.splice(0, h.events.length, failed);
    await h.check();
    const run = store.moveRunSnapshot().run!;
    assert.equal(run.failedAt, 0);
    assert.equal(run.unknownAt, null);
    assert.equal(run.polymarket?.phase, 'failed');
    assert.equal(run.polymarket?.sourceDebitRisk, true);
    assert.match(store.moveRunErrorLine(run), /refund has not been verified/);
    await h.restart();
    await h.check();
    assert.equal(store.moveRunSnapshot().run?.id, id);
    assert.equal(store.moveRunSnapshot().run?.polymarket?.sourceDebitRisk, true);
    await store.dismissMoveRun();
    const receipt = (await history())[0];
    assert.equal(receipt.id, id);
    assert.equal(receipt.phase, 'failed');
    assert.equal(receipt.sourceDebitRisk, true);
    assert.equal(receipt.received, undefined);
    const attempt = await h.attempt();
    assert.equal(attempt.state, 'pending', 'source debit unresolved, keep the replay lock');
    h.context.review!.reviewedId = attempt.id;
    await assert.rejects(h.send(direction), /Review the current wallet/);
    assert.equal(h.state.sends, 1);
    h.context.preview = false;
    h.state.release = false;
    await h.restart();
    await h.send(direction);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(store.moveRunSnapshot().phase, 'failed');
    assert.match(store.moveRunSnapshot().run?.failedMessage ?? '', /previous Polymarket request/);
    await h.check();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await h.attempt()).state, 'pending');
    assert.equal(h.state.sends, 1, 'legacy retry cannot resend the outstanding debit');
  });
}

test('a restart between the durable acknowledgement and extended receipt save restores the same transfer', async () => {
  const h = fixture();
  await h.send();
  const key = 'wallet.move.runs.v1';
  const rows = JSON.parse(disk.get(key)!);
  rows[0].stepResults = [''];
  rows[0].polymarket.phase = 'sending';
  rows[0].polymarket.withdrawal.transactionId = null;
  rows[0].polymarket.withdrawal.transactionHash = null;
  rows[0].polymarket.withdrawal.status = 'SUBMITTING';
  disk.set(key, JSON.stringify(rows));
  await h.restart();
  h.events.push(h.row('withdraw'));
  h.state.wallet = 124.9;
  await h.check();
  assert.equal(store.moveRunSnapshot().phase, 'done');
  assert.equal(h.state.sends, 1);
});

test('unknown response cannot be dismissed, replayed on restart or re-sent under another quote', async () => {
  const h = fixture();
  h.state.submit = 'lost';
  await h.send();
  const id = (await h.attempt()).runId;
  await h.restart();
  await h.check();
  await store.dismissMoveRun();
  assert.equal(store.moveRunSnapshot().run?.id, id);
  assert.equal((await h.attempt()).state, 'pending');
  h.context.review!.reviewedId = (await h.attempt()).id;
  assert.equal(await h.send('deposit'), false);
  assert.equal(h.state.sends, 1);
});

test('user denial and a verified relay rejection require a new hold and preserve both failed receipts', async () => {
  const h = fixture();
  h.state.submit = 'reject';
  await h.send();
  await h.check();
  assert.equal(h.state.sends, 1);
  const denied = await h.attempt();
  assert.equal(denied.state, 'failed');
  await store.dismissMoveRun();
  h.context.review!.reviewedId = denied.id;
  h.state.submit = 'ok';
  h.state.relayer = 'STATE_FAILED';
  await h.send();
  await h.check();
  assert.equal((await h.attempt()).state, 'failed');
  assert.equal(h.state.sends, 2);
  const rows = await history();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.phase === 'failed' && row.received === undefined));
});

test('exact deposit signature plus confirmed credit required to return, old and mismatched drafts never resume', async () => {
  const h = fixture();
  const token = beginFunding({ ...owner, user: 'u' });
  assert.equal(takeFunding('other'), undefined);
  const finish = takeFunding(owner.wallet)!;
  assert.equal(takeFunding(owner.wallet), undefined);
  await h.send('deposit');
  assert.equal((await h.attempt()).transactionHash, 'Signature');
  await h.restart();
  h.events.push({ ...h.row('deposit'), txHash: 'Unrelated' });
  h.state.cash += 9.99;
  await h.check();
  assert.equal((await h.attempt()).state, 'pending');
  h.events[0] = h.row('deposit');
  h.state.cash = 100;
  await h.check();
  finish(store.moveRunSnapshot().run!);
  assert.equal(token.credited(), false);
  assert.equal(store.moveRunSnapshot().run?.polymarket?.phase, 'bridging');
  h.state.cash = 109.98;
  await h.check();
  assert.equal((await h.attempt()).state, 'completed');
  const run = store.moveRunSnapshot().run!;
  const wrong = structuredClone(run);
  wrong.polymarket!.owner.wallet = 'other';
  finish(wrong);
  assert.equal(token.credited(), false);
  finish(run);
  assert.equal(token.credited(), true);
  token.cancel();
  finish(run);
  assert.equal(token.credited(), false);
  assert.equal(h.state.sends, 1);
});

test('case-sensitive Solana profile, trading wallet and active session isolate status and receipts', async () => {
  const h = fixture();
  await h.send();
  assert.equal((await transfers.loadTransferEvidence(storage, owner, solana.toLowerCase())).length, 0);
  assert.equal((await transfers.loadTransferEvidence(storage, { ...owner, signer: 'another' }, solana)).length, 0);
  const original = h.context.prediction!.owner;
  h.context.prediction!.owner = { ...owner, wallet: 'other' };
  await h.restart();
  assert.equal(store.moveRunSnapshot().run, null);
  h.context.prediction!.owner = original;
  await h.restart();
  h.state.live = false;
  h.events.push(h.row('withdraw'));
  h.state.wallet = 124.95;
  await h.check();
  assert.equal((await h.attempt()).state, 'pending');
  assert.equal(h.state.sends, 1);
});

test('expired quote, insufficient USDC, stale owner and unreleased operations stop before dispatch', async () => {
  for (const reason of ['expired', 'cash', 'owner', 'disabled', 'switched', 'changed']) {
    store.resetMoveRunStateForTests();
    disk.clear();
    const h = fixture();
    if (reason === 'expired') h.context.review!.expires = Date.now();
    if (reason === 'cash') h.state.wallet = 9;
    if (reason === 'owner') h.context.polymarketDepositWalletAddress = 'other';
    if (reason === 'disabled') h.state.release = false;
    if (reason === 'switched') h.context.review!.verify = async () => { h.state.live = false; return true; };
    if (reason === 'changed') h.state.prepared.quote = { ...recorded, estToTokenBaseUnit: '24980000' };
    await h.send(reason === 'cash' ? 'deposit' : 'withdraw').catch(() => false);
    assert.equal(h.state.sends, 0, reason);
  }
});

test('minimum actual output, fees and impact matter even if USD estimate stays constant', () => {
  const prior = quote(recorded, 25);
  assert.equal(transfers.reviewedQuote(prior, prior, 1000, 999), true);
  assert.equal(transfers.reviewedQuote(prior, prior, 1000, 1000), false);
  for (const change of [{ minReceived: 23 }, { gasUsd: 0.5 }, { swapImpact: 0.9 }]) {
    const next = quote({ ...recorded, estFeeBreakdown: { ...recorded.estFeeBreakdown, ...change } }, 25);
    assert.equal(transfers.reviewedQuote(prior, next, 1000, 999), false);
  }
  assert.throws(() => quote({ ...recorded, estFeeBreakdown: { ...recorded.estFeeBreakdown, gasUsd: null } }, 25));
});


test('mounted Move uses current reservations, rechecks before withdrawal and retires a changed or blurred account', async t => {
  const f = navigationFixture();
  const state = { orders: '5', reads: 0, enabled: true, partial: false, revision: 0, changeDuringRead: false };
  const api = {
    fetchPortfolio: async () => {
      state.reads++;
      if (state.changeDuringRead) state.revision++;
      return { address: owner.wallet, positions: [], redeemablePositions: [], openOutcomes: [], closedPositions: [],
        summary: { openValue: 0, totalPnl: 0, cashOutNow: 0, readyToCollect: 0, totalsPartial: state.partial } };
    },
    fetchOpenOrders: async () => {
      const revision = state.revision;
      return Object.assign([{ id: 'reserved', asset_id: 'yes', side: 'BUY',
        original_size: state.orders, size_matched: '0', price: '0.4' }], { current: () => state.revision === revision });
    },
    fetchClobBalance: async () => ({ balance: 5 }),
    fetchBridgeSupportedAssets: async () => [asset], selectSupportedDepositAssets: (list: unknown) => list,
    SOLANA_CHAIN_ID: asset.chainId, SOLANA_USDC_MINT: mint,
  };
  const { usePolymarketMove } = f.load('usePolymarketMove.ts', {
    './polymarket.api': api, './operationGuard': guard, './moveTransfer': transfers, './accountOverview': projection,
    './OperationConfirm': { operationsEnabled: () => state.enabled, operations: guard.createOperationGuard(storage, supported) },
    './operationRecovery': { matchesOwner: () => true },
    './navigationSession': { isPolymarketPreviewEnabled: supported },
    '@react-native-async-storage/async-storage': storage,
  });
  const polyWallet = { client: {}, signer: { descriptor: { address: owner.signer } }, depositWalletAddress: owner.wallet };
  let result!: ReturnType<typeof import('./usePolymarketMove').usePolymarketMove>;
  function Probe({ selected, active }: { selected: boolean; active: boolean }) {
    result = usePolymarketMove(polyWallet, solana, 'session', active ? supported : inactive, 0, selected);
    return null;
  }
  const inactive = () => false;
  const render = (selected = true, active = true) => React.createElement(Probe, { selected, active });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render(false)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(state.reads, 0);
  await act(async () => { tree.update(render()); });
  assert.equal(result.available, 3);
  assert.equal(await result.verify('withdraw', 3.01), false);
  assert.equal(await result.verify('deposit', 1), false);
  assert.equal(await result.verify('withdraw', 3), true);
  state.orders = '10';
  assert.equal(await result.verify('withdraw', 3), false);
  state.partial = true;
  assert.equal(await result.verify('withdraw', 2), false);
  state.partial = false;
  state.changeDuringRead = true;
  await assert.rejects(result.verify('withdraw', 1), /Orders changed/);
  state.changeDuringRead = false;
  assert.equal(await result.verify('withdraw', 1), false, 'new order invalidates the previous withdrawal approval');
  const prior = result;
  state.enabled = false;
  assert.equal(await prior.verify('deposit', 2), false);
  const reads = state.reads;
  await act(async () => tree.update(render(true, false)));
  assert.equal(prior.session!.current(), false);
  assert.equal(state.reads, reads);
  assert.equal(result.available, null);
  const failed = fixture();
  await failed.send();
  failed.events.push({ ...failed.row('withdraw'), status: 'FAILED' });
  await failed.check();
  await store.dismissMoveRun();
  state.enabled = true;
  await act(async () => tree.update(render()));
  assert.equal(result.sourceDebitRisk, true);
  assert.equal(result.enabled, false);
  assert.equal((await failed.attempt()).state, 'pending');
  assert.equal(state.reads, reads, 'reopening Move keeps the source lock before sizing another transfer');
});

test('strict bridge reads reject HTTP failures, incomplete pages, malformed responses and rows', async () => {
  let body: unknown = { transactions: [], nextCursor: null };
  let ok = false;
  const { fetchDepositStatus } = navigationFixture().load('polymarket.api.ts', {
    '@polymarket/client': {}, '@polymarket/client/actions': {}, '@myboon/shared/wallet-summary': {},
    './polymarket.errors': {}, './polymarket.signing': {}, './datedOrder': {}, './withdraw-impact': {},
    './catalog/search': {}, './catalog/feed': {}, './catalog/crypto': {}, './catalog/reads': {},
    '@/lib/api': { resolveApiBaseUrl: () => 'mock', fetchWithTimeout: async () => ({ ok, json: async () => body }) },
  });
  const read = () => fetchDepositStatus('bridge', true);
  assert.equal((await fetchDepositStatus('bridge')).length, 0);
  await assert.rejects(read());
  ok = true;
  assert.equal((await read()).length, 0);
  for (body of [{}, null, { transactions: [] }, { transactions: [], nextCursor: 'more' },
    { transactions: [], nextCursor: null, partial: true }, { transactions: [null], nextCursor: null },
    { transactions: [{ status: 'COMPLETED' }], nextCursor: null }]) {
    await assert.rejects(read());
  }
  body = { transactions: [fixture().row('deposit')], nextCursor: null };
  assert.equal((await read()).length, 1);
  const route = deposit._source.body;
  body = { transactions: [
    { ...route, status: 'DEPOSIT_DETECTED' },
    { ...route, status: 'PROCESSING', createdTimeMs: 1757646914535 },
    { ...route, status: 'FAILED', createdTimeMs: 1757531217339 },
    fixture().row('deposit'),
  ], nextCursor: 'more' };
  let truncated = false;
  const page = await fetchDepositStatus('bridge', true, (partial: boolean) => { truncated = partial; });
  assert.equal(truncated, true);
  assert.equal(page.length, 4);
});


const sol: MovePlace = { kind: 'token', token: { symbol: 'SOL', name: 'Solana', address: 'native', decimals: 9 } };
function startSwap(h: ReturnType<typeof fixture>, runSwapStep: MoveRunDependencies['runSwapStep']) {
  return store.startMoveRunFromPanel({ ok: true, steps: [
    { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swap' },
    { kind: 'deposit', app: 'polymarket', name: 'Deposit' },
  ] }, quote(deposit, 10), sol, poly, 1, h.context, { runSwapStep });
}

test('an old swap quote, expired signer or changed trading owner cannot broadcast a precursor', async () => {
  for (const point of ['before', 'during', 'after']) {
    store.resetMoveRunStateForTests();
    disk.clear();
    const h = fixture();
    let prompts = 0;
    let sent = 0;
    h.context.signTransaction = async input => {
      prompts++;
      if (point === 'during') h.state.live = false;
      return input;
    };
    await startSwap(h, async input => {
      if (point === 'before') h.state.live = false;
      await input.wallet.signTransaction({} as never);
      if (point === 'after') h.context.review!.expires = Date.now();
      await input.beforeSubmit!('Swap');
      sent++;
      throw new MoveStepUnknown('Swap');
    });
    assert.equal(prompts, point === 'before' ? 0 : 1);
    assert.equal(sent, 0);
    assert.equal((await h.attempt()).state, 'failed');
  }
});

test('a confirmed swap after restart does not authorize the next step or report a completed deposit', async () => {
  const h = fixture();
  await startSwap(h, async input => {
    await input.beforeSubmit!('Swap');
    throw new MoveStepUnknown('Swap');
  });
  assert.equal((await h.attempt()).state, 'pending');
  await h.restart();
  await h.check();
  const run = store.moveRunSnapshot().run!;
  assert.equal(run.completed, 1);
  assert.equal(run.needsOutputReview, true);
  assert.equal((await h.attempt()).state, 'failed');
  assert.equal((await history())[0].phase, 'failed');
  assert.equal(h.state.sends, 0);
});
