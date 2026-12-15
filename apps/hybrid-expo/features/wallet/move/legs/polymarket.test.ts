/**
 * Tests for the Polymarket Move legs (issue #1046).
 *
 * Every acceptance item of the issue is covered directly: the prepare/submit
 * replay is built from fixtures recorded live from api.myboon.tech (never
 * hand-written shapes, wallet-move-flow.md §5 lesson 1 — the recorded
 * deposit-status for the fresh public svm deposit address is genuinely
 * empty, so the test's one completed row combines the recorded
 * chain/token/amount values with the test's own send), the poll loops are
 * driven by an instantly resolving injected `delay`, and every prompt
 * rejection maps to `MoveStepCancelled`. `@polymarket/client` graphs are
 * never loaded here: the injected `deps` carry replays of the polymarket.api
 * functions (type imports only). Network, SecureClient and signing are
 * stubbed — no live call in this file.
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/wallet/move/legs/polymarket.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connection, Transaction } from '@solana/web3.js';
import type { SecureClient, TransactionHandle } from '@polymarket/client';
import type {
  BridgeQuote,
  BridgeSupportedAsset,
  DepositBridgeTransaction,
} from '@/features/polymarket/polymarket.api';
import { usdcAssociatedTokenAddress } from '@/features/wallet/send-transfer';
import type { SendUsdcSignTransaction } from '@/features/wallet/send-transfer';
import { checkPolymarketDeposit, depositSolanaToPolymarket, POLYMARKET_MAX_POLLS, POLYMARKET_POLL_MS, POLYMARKET_TIMEOUT_MS, withdrawPolymarketToSolana } from './polymarket';
import type { PolymarketLegDeps } from './polymarket';
import { MoveStepCancelled, MoveStepFailed, MoveStepUnknown } from '../move-errors';
import { withdrawalImpactError } from '@/features/polymarket/withdraw-impact';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const loadFixture = <T>(name: string): T => JSON.parse(readFileSync(path.join(fixturesDir, name), 'utf8')) as T;

interface SupportedAssetsFixture {
  _source: { url: string; method: string; note: string };
  supportedAssets: BridgeSupportedAsset[];
  note: string;
}
interface DepositAddressesFixture {
  _source: { url: string; method: string; address: string };
  address: { evm: string; svm: string; tron: string; btc: string };
  note: string;
}
interface DepositStatusFixture {
  _source: { url: string; method: string; address: string };
  transactions: DepositBridgeTransaction[];
  nextCursor: null;
}
interface BridgeQuoteFixture {
  _source: { url: string; method: string; body: Record<string, string>; address: string };
  quoteId: string;
  estCheckoutTimeMs: number;
  estInputUsd: number;
  estOutputUsd: number;
  estToTokenBaseUnit: string;
  estFeeBreakdown: Record<string, number | null | string>;
}
interface BridgeWithdrawFixture {
  _source: { url: string; method: string; body: Record<string, string>; address: string };
  address: { evm: string; svm: string; tron: string; btc: string };
  note: string;
}

const supportedAssetsFixture = loadFixture<SupportedAssetsFixture>('polymarket-supported-assets.json');
const depositAddressesFixture = loadFixture<DepositAddressesFixture>('polymarket-deposit-addresses.json');
const depositStatusFixture = loadFixture<DepositStatusFixture>('polymarket-deposit-status.json');
const bridgeQuoteFixture = loadFixture<BridgeQuoteFixture>('polymarket-bridge-quote.json');
const bridgeWithdrawFixture = loadFixture<BridgeWithdrawFixture>('polymarket-bridge-withdraw.json');

/** The chain/token constants come from the recorded bodies, not new literals. */
const POLYGON_CHAIN_ID = bridgeQuoteFixture._source.body.fromChainId;
const POLYMARKET_PUSD = bridgeQuoteFixture._source.body.fromTokenAddress;
const SOLANA_CHAIN_ID = bridgeQuoteFixture._source.body.toChainId;
const SOLANA_USDC_MINT = bridgeQuoteFixture._source.body.toTokenAddress;

/** The public addresses the fixtures were recorded with (their `_source`). */
const PUBLIC_POLYGON_ADDRESS = depositAddressesFixture._source.address;
const PUBLIC_SOLANA_ADDRESS = bridgeQuoteFixture._source.body.recipientAddress;
const SVM_DEPOSIT = depositAddressesFixture.address.svm;

const solanaUsdcAsset = supportedAssetsFixture.supportedAssets.find(
  (asset) => asset.chainId === SOLANA_CHAIN_ID && asset.token.address === SOLANA_USDC_MINT,
) as BridgeSupportedAsset;

const recordedQuote: BridgeQuote = {
  quoteId: bridgeQuoteFixture.quoteId,
  estCheckoutTimeMs: bridgeQuoteFixture.estCheckoutTimeMs,
  estInputUsd: bridgeQuoteFixture.estInputUsd,
  estOutputUsd: bridgeQuoteFixture.estOutputUsd,
  estToTokenBaseUnit: bridgeQuoteFixture.estToTokenBaseUnit,
  estFeeBreakdown: bridgeQuoteFixture.estFeeBreakdown as unknown as BridgeQuote['estFeeBreakdown'],
};

const POLYMARKET_WITHDRAW_FAILED_MESSAGE = "Polymarket couldn't send the money. Nothing left Polymarket.";
const POLYMARKET_DEPOSITS_UNAVAILABLE = 'Polymarket deposits are unavailable right now.';

const client = {} as SecureClient;

/** The prepare replay returns exactly what preparePolymarketWithdrawal returns. */
interface PreparedWithdrawalLike {
  amount: number;
  solanaAddress: string;
  bridgeAddress: string;
  asset: BridgeSupportedAsset;
  quote: BridgeQuote;
}

interface ReplayState {
  prepareCalls: { amount: number; solanaAddress: string }[];
  submitCalls: PreparedWithdrawalLike[];
  statusRequests: string[];
  depositAddressRequests: string[];
  depositStatusRequests: string[];
  delays: number;
}

interface ReplayOptions {
  /** States handed to fetchWithdrawalTransferStatus one per call. */
  withdrawStates?: string[];
  /** Responses handed to fetchDepositStatus one per call; baseline first. */
  depositStatusResponses?: DepositBridgeTransaction[][];
  submitError?: unknown;
  /** fetchDepositAddresses returns no svm key, or throws when given. */
  svmMissing?: boolean;
  depositAddressesError?: unknown;
  /** Replace the recorded quote's swapImpact for the impact-cap refusal. */
  impactOverride?: number;
}

/**
 * Replays of the five polymarket.api functions the legs call, each built
 * from its live-recorded fixture; the queues replace only the *outcomes*
 * (poll states, new deposit rows) with the contract's scenarios.
 */
function replayDeps(options: ReplayOptions = {}): { deps: PolymarketLegDeps; state: ReplayState } {
  const state: ReplayState = {
    prepareCalls: [],
    submitCalls: [],
    statusRequests: [],
    depositAddressRequests: [],
    depositStatusRequests: [],
    delays: 0,
  };
  const withdrawStates = options.withdrawStates ?? [];
  const depositStatusResponses = options.depositStatusResponses ?? [];

  const deps: PolymarketLegDeps = {
    preparePolymarketWithdrawal: async (_client, params) => {
      state.prepareCalls.push({ amount: params.amount, solanaAddress: params.solanaAddress });
      if (!Number.isFinite(params.amount) || params.amount <= 0) {
        throw new Error('Enter a valid withdrawal amount.');
      }
      if (params.amount < solanaUsdcAsset.minCheckoutUsd) {
        throw new Error(`Minimum withdrawal is $${solanaUsdcAsset.minCheckoutUsd.toFixed(2)} USDC.`);
      }
      const impact = options.impactOverride ?? (recordedQuote.estFeeBreakdown.swapImpact as number);
      // The real rule (percent limit plus dollar floor), not a copy of it.
      const refusal = withdrawalImpactError(impact, params.amount);
      if (refusal) throw new Error(refusal);
      return {
        amount: params.amount,
        solanaAddress: params.solanaAddress,
        bridgeAddress: bridgeWithdrawFixture.address.evm,
        asset: solanaUsdcAsset,
        quote: recordedQuote,
      };
    },
    submitPreparedWithdrawal: async (_client, prepared) => {
      state.submitCalls.push(prepared);
      if (options.submitError !== undefined) throw options.submitError;
      return { transactionId: 'relayer-tx-1', transactionHash: '0xrelayer-hash' } as unknown as TransactionHandle;
    },
    fetchWithdrawalTransferStatus: async (_client, transactionId) => {
      state.statusRequests.push(transactionId);
      const stateName = withdrawStates.shift();
      if (stateName === undefined) throw new Error('withdrawal state queue exhausted');
      return {
        state: stateName,
        transactionId,
        transactionHash: '0xrelayer-hash',
        errorMessage: stateName === 'STATE_FAILED' ? 'bridge transfer failed upstream' : null,
      };
    },
    fetchDepositAddresses: async (walletAddress) => {
      state.depositAddressRequests.push(walletAddress);
      if (options.depositAddressesError !== undefined) throw options.depositAddressesError;
      if (options.svmMissing) return { evm: depositAddressesFixture.address.evm };
      return depositAddressesFixture.address;
    },
    fetchDepositStatus: async (depositAddress) => {
      state.depositStatusRequests.push(depositAddress);
      const queued = depositStatusResponses.shift();
      if (queued === undefined) throw new Error('deposit status queue exhausted');
      return queued;
    },
    delay: async () => {
      state.delays += 1;
    },
    solanaChainId: SOLANA_CHAIN_ID,
    polygonChainId: POLYGON_CHAIN_ID,
    solanaUsdcMint: SOLANA_USDC_MINT,
    polymarketPusd: POLYMARKET_PUSD,
  };
  return { deps, state };
}

function captureWarnings(): { warnings: string[]; restore(): void } {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
  return { warnings, restore: () => (console.warn = originalWarn) };
}

// --- the Solana side of the deposit leg (send-transfer.test harness style) ---

const WIRE = new Uint8Array([1, 2, 3]);

interface WireCalls {
  accountInfo: number;
  send: number;
}

function fakeWire(): { connection: Connection; calls: WireCalls } {
  const calls: WireCalls = { accountInfo: 0, send: 0 };
  // Polymarket's svm deposit address already has a USDC token account, so
  // the send is the plain transfer-checked instruction.
  const connection = {
    getAccountInfo: async () => {
      calls.accountInfo += 1;
      return {};
    },
    getMinimumBalanceForRentExemption: async () => 2_090_160,
    getLatestBlockhash: async () => ({ blockhash: 'fake-blockhash', lastValidBlockHeight: 12_345 }),
    getSignatureStatuses: async (signatures: string[]) => ({ value: signatures.map(() => ({ err: null, confirmationStatus: 'confirmed' })) }),
    sendRawTransaction: async () => {
      calls.send += 1;
      return '1'.repeat(64);
    },
    confirmTransaction: async () => ({ value: { err: null } }),
  } as unknown as Connection;
  return { connection, calls };
}

function signingHarness(mode: 'sign' | 'reject' = 'sign'): { signTransaction: SendUsdcSignTransaction; unsigned: Transaction[] } {
  const unsigned: Transaction[] = [];
  const signTransaction = async (transaction: Transaction): Promise<Transaction> => {
    unsigned.push(transaction);
    if (mode === 'reject') throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    return { signature: new Uint8Array(64), serialize: () => WIRE } as unknown as Transaction;
  };
  return { signTransaction, unsigned };
}

const depositInput = (connection: Connection, signTransaction: SendUsdcSignTransaction) => ({
  depositWalletAddress: PUBLIC_POLYGON_ADDRESS,
  beforeBroadcast: async () => {},
  amountAtomic: '25000000',
  balanceAtomic: '30000000',
  wallet: { address: PUBLIC_SOLANA_ADDRESS, signTransaction },
  connection,
});

/**
 * The one completed deposit row: every chain/token/decimals value is the
 * recorded one, the amount is the test send, and createdTimeMs is inside
 * the tracking window.
 */
function completedDepositRow(): DepositBridgeTransaction {
  return {
    fromChainId: SOLANA_CHAIN_ID,
    fromTokenAddress: SOLANA_USDC_MINT,
    fromAmountBaseUnit: '25000000',
    toChainId: POLYGON_CHAIN_ID,
    toTokenAddress: POLYMARKET_PUSD,
    status: 'COMPLETED',
    txHash: '0xdeposit-hash',
    createdTimeMs: Date.now() + 8000,
  };
}

describe('Polymarket leg constants', () => {
  it('export the issue numbers once', () => {
    assert.equal(POLYMARKET_POLL_MS, 5000);
    assert.equal(POLYMARKET_TIMEOUT_MS, 600_000);
    assert.equal(POLYMARKET_MAX_POLLS, POLYMARKET_TIMEOUT_MS / POLYMARKET_POLL_MS);
    assert.equal(POLYMARKET_MAX_POLLS, 120);
  });
});

describe('withdrawPolymarketToSolana', () => {
  it('resolves with the transaction id after the 3rd poll reaches STATE_CONFIRMED', async () => {
    const { deps, state } = replayDeps({ withdrawStates: ['STATE_NEW', 'STATE_NEW', 'STATE_CONFIRMED'] });

    const result = await withdrawPolymarketToSolana(
      { client, amountUsd: 25, solanaAddress: PUBLIC_SOLANA_ADDRESS },
      deps,
    );

    assert.equal(result.transactionId, 'relayer-tx-1');
    assert.deepEqual(state.prepareCalls, [{ amount: 25, solanaAddress: PUBLIC_SOLANA_ADDRESS }]);
    assert.equal(state.submitCalls.length, 1);
    assert.equal(state.submitCalls[0].bridgeAddress, bridgeWithdrawFixture.address.evm);
    assert.equal(state.submitCalls[0].quote.quoteId, bridgeQuoteFixture.quoteId);
    assert.equal(state.submitCalls[0].amount, 25);
    assert.equal(state.submitCalls[0].asset.token.decimals, solanaUsdcAsset.token.decimals);
    assert.deepEqual(state.statusRequests, ['relayer-tx-1', 'relayer-tx-1', 'relayer-tx-1']);
    assert.equal(state.delays, 3);
  });

  it('refuses an amount below the bridge minimum before anything is submitted', async () => {
    const { deps, state } = replayDeps();

    await assert.rejects(
      () => withdrawPolymarketToSolana({ client, amountUsd: solanaUsdcAsset.minCheckoutUsd - 1, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps),
      (err: unknown) => err instanceof MoveStepFailed
        && (err as MoveStepFailed).step === 'withdraw'
        && err.message === `Minimum withdrawal is $${solanaUsdcAsset.minCheckoutUsd.toFixed(2)} USDC.`,
    );

    assert.equal(state.prepareCalls.length, 1);
    assert.equal(state.submitCalls.length, 0);
    assert.deepEqual(state.statusRequests, []);
  });

  it('surfaces the swap-impact refusal message', async () => {
    // 0.15% of $500 is 75 cents: over the limit and over the dollar floor.
    const { deps, state } = replayDeps({ impactOverride: 0.15 });

    await assert.rejects(
      () => withdrawPolymarketToSolana({ client, amountUsd: 500, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps),
      (err: unknown) => err instanceof MoveStepFailed
        && err.message === withdrawalImpactError(0.15, 500)
        && err.message.startsWith('Bridge swap impact is 0.150%'),
    );
    assert.equal(state.submitCalls.length, 0);
  });

  it('a small amount over the percent limit still goes ahead (cents, not dollars)', async () => {
    // 0.5% of $3 is about a cent and a half: the quote is accepted.
    const { deps, state } = replayDeps({ impactOverride: 0.51, withdrawStates: ['STATE_CONFIRMED'] });

    await withdrawPolymarketToSolana({ client, amountUsd: 3, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps);
    assert.equal(state.submitCalls.length, 1);
  });

  it('a final failure state rejects with the money-safe message and warns the raw text', async () => {
    const { deps, state } = replayDeps({ withdrawStates: ['STATE_FAILED'] });
    const { warnings, restore } = captureWarnings();

    try {
      await assert.rejects(
        () => withdrawPolymarketToSolana({ client, amountUsd: 25, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps),
        (err: unknown) => err instanceof MoveStepFailed
          && (err as MoveStepFailed).step === 'withdraw'
          && err.message === POLYMARKET_WITHDRAW_FAILED_MESSAGE,
      );
      assert.ok(warnings.some((line) => line.includes('STATE_FAILED') && line.includes('bridge transfer failed upstream')));
      assert.deepEqual(state.statusRequests, ['relayer-tx-1']);
    } finally {
      restore();
    }
  });

  it('10 minutes of non-final states time out as unknown, carrying the transaction id', async () => {
    const { deps, state } = replayDeps({ withdrawStates: Array.from({ length: POLYMARKET_MAX_POLLS }, () => 'STATE_NEW') });

    await assert.rejects(
      () => withdrawPolymarketToSolana({ client, amountUsd: 25, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps),
      (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === 'relayer-tx-1',
    );
    assert.equal(state.delays, POLYMARKET_MAX_POLLS);
    assert.equal(state.statusRequests.length, POLYMARKET_MAX_POLLS);
  });

  it('a rejected signature prompt is cancelled, nothing was submitted', async () => {
    const { deps, state } = replayDeps({
      submitError: Object.assign(new Error('User rejected the request'), { code: 4001 }),
    });
    const { restore } = captureWarnings();

    try {
      await assert.rejects(
        () => withdrawPolymarketToSolana({ client, amountUsd: 25, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps),
        (err: unknown) => err instanceof MoveStepCancelled,
      );
      assert.equal(state.submitCalls.length, 1);
      assert.deepEqual(state.statusRequests, []);
    } finally {
      restore();
    }
  });

  it('a status fetch that fails after the submit is unknown with the transaction id, never the money-safe Failed (#1060)', async () => {
    // withdrawStates: [] — every status read throws ('queue exhausted'),
    // exactly as an API outage would after the withdrawal was submitted.
    const { deps, state } = replayDeps({ withdrawStates: [] });
    const { warnings, restore } = captureWarnings();

    try {
      await assert.rejects(
        () => withdrawPolymarketToSolana({ client, amountUsd: 25, solanaAddress: PUBLIC_SOLANA_ADDRESS }, deps),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === 'relayer-tx-1',
      );
      assert.equal(state.submitCalls.length, 1); // submitted once; no tap or retry can submit again
      assert.equal(state.statusRequests.length, 1);
      assert.ok(warnings.some((line) => line.includes('status read failed after submit')));
    } finally {
      restore();
    }
  });
});

describe('depositSolanaToPolymarket', () => {
  it('refuses when Polymarket returns no svm deposit address, and nothing is sent', async () => {
    const { calls, connection } = fakeWire();
    const { signTransaction } = signingHarness();
    const { deps, state } = replayDeps({ svmMissing: true });

    await assert.rejects(
      () => depositSolanaToPolymarket(depositInput(connection, signTransaction), deps),
      (err: unknown) => err instanceof MoveStepFailed
        && (err as MoveStepFailed).step === 'deposit'
        && err.message === POLYMARKET_DEPOSITS_UNAVAILABLE,
    );

    assert.equal(calls.send, 0);
    assert.deepEqual(state.depositStatusRequests, []);
    assert.deepEqual(state.depositAddressRequests, [PUBLIC_POLYGON_ADDRESS]);
  });

  it('sends USDC to the svm deposit address and resolves with the send signature once the matching deposit completes', async () => {
    const { calls, connection } = fakeWire();
    const { signTransaction, unsigned } = signingHarness();
    const { deps, state } = replayDeps({
      // The recorded baseline (empty for the fresh svm), then a poll with
      // nothing new, then the completed matching deposit.
      depositStatusResponses: [depositStatusFixture.transactions, [], [completedDepositRow()]],
    });
    const { restore } = captureWarnings();

    try {
      const result = await depositSolanaToPolymarket(depositInput(connection, signTransaction), deps);

      assert.equal(result.signature, '1'.repeat(64));
      assert.equal(calls.send, 1);
      assert.equal(unsigned.length, 1);
      const transfer = unsigned[0].instructions.at(-1)!;
      assert.equal(transfer.keys[2].pubkey.toBase58(), usdcAssociatedTokenAddress(SVM_DEPOSIT).toBase58());
      assert.equal(unsigned[0].feePayer!.toBase58(), PUBLIC_SOLANA_ADDRESS);
      assert.deepEqual(state.depositAddressRequests, [PUBLIC_POLYGON_ADDRESS]);
      assert.deepEqual(state.depositStatusRequests, [SVM_DEPOSIT, SVM_DEPOSIT, SVM_DEPOSIT]);
      assert.equal(state.delays, 2);
    } finally {
      restore();
    }
  });

  it('a rejected Solana prompt is cancelled before any USDC moves', async () => {
    const { calls, connection } = fakeWire();
    const { signTransaction } = signingHarness('reject');
    const { deps, state } = replayDeps({ depositStatusResponses: [depositStatusFixture.transactions] });

    await assert.rejects(
      () => depositSolanaToPolymarket(depositInput(connection, signTransaction), deps),
      (err: unknown) => err instanceof MoveStepCancelled,
    );

    assert.equal(calls.send, 0);
    assert.equal(state.depositStatusRequests.length, 1);
    assert.deepEqual(state.depositAddressRequests, [PUBLIC_POLYGON_ADDRESS]);
  });

  it('no completed matching deposit within 10 minutes is unknown, carrying the send signature', async () => {
    const { calls, connection } = fakeWire();
    const { signTransaction } = signingHarness();
    // Baseline recorded snapshot only: every later poll throws ("queue
    // exhausted"), which the leg treats as a blip and keeps polling.
    const { deps, state } = replayDeps({ depositStatusResponses: [depositStatusFixture.transactions] });
    const { warnings, restore } = captureWarnings();

    try {
      await assert.rejects(
        () => depositSolanaToPolymarket(depositInput(connection, signTransaction), deps),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === '1'.repeat(64),
      );
      assert.equal(calls.send, 1);
      assert.equal(state.delays, POLYMARKET_MAX_POLLS);
      assert.equal(state.depositStatusRequests.length, 1 + POLYMARKET_MAX_POLLS);
      assert.ok(warnings.some((line) => line.includes('[move][deposit] deposit status fetch failed')));
    } finally {
      restore();
    }
  });
});

it('a saved USDC.e deposit needs one exact bridge record, the same address and a settled source signature', async () => {
  const { connection } = fakeWire();
  const row = { ...completedDepositRow(), toTokenAddress: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174' };
  const { deps } = replayDeps({ depositStatusResponses: [[row], [row, { ...row, txHash: 'other' }]] });
  const bridge = { svm: SVM_DEPOSIT, startedAt: Date.now(), amountAtomic: '25000000', baselineTransactionKeys: [] };
  const input = { bridge, signature: '1'.repeat(64), connection, depositWalletAddress: PUBLIC_POLYGON_ADDRESS,
    intendedAmountUi: 25, startedAt: bridge.startedAt, owner: PUBLIC_SOLANA_ADDRESS };
  assert.equal(await checkPolymarketDeposit({ ...input, signature: '' }, deps), 'pending');
  assert.equal(await checkPolymarketDeposit({ ...input, bridge: { ...bridge, svm: 'other' } }, deps), 'pending');
  assert.equal(await checkPolymarketDeposit(input, deps), 'confirmed');
  assert.equal(await checkPolymarketDeposit(input, deps), 'pending');
  connection.getSignatureStatuses = async () => ({ context: { slot: 1 }, value: [null] });
  assert.equal(await checkPolymarketDeposit(input, deps), 'pending');
});

it('a legacy USDC.e receipt requires a parsed transfer to this SVM recipient from this wallet', async () => {
  const { connection } = fakeWire();
  const row = { ...completedDepositRow(), fromAmountBaseUnit: '3000000', toTokenAddress: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174' };
  const { deps } = replayDeps({ depositStatusResponses: [[row]] });
  const startedAt = Date.now();
  const info = { mint: SOLANA_USDC_MINT, tokenAmount: { amount: '3000000' },
    authority: PUBLIC_SOLANA_ADDRESS, destination: usdcAssociatedTokenAddress(SVM_DEPOSIT).toBase58() };
  connection.getParsedTransaction = async () => ({
    meta: { err: null }, blockTime: Math.floor(startedAt / 1000),
    transaction: { message: { instructions: [{ program: 'spl-token', parsed: { type: 'transferChecked', info } }] } },
  } as never);
  const input = { signature: '1'.repeat(64), connection, depositWalletAddress: PUBLIC_POLYGON_ADDRESS,
    intendedAmountUi: 3, startedAt, owner: PUBLIC_SOLANA_ADDRESS };
  assert.equal(await checkPolymarketDeposit({ ...input, owner: 'different' }, deps), 'pending');
  const destination = info.destination;
  info.destination = 'different';
  assert.equal(await checkPolymarketDeposit(input, deps), 'pending');
  info.destination = destination;
  assert.equal(await checkPolymarketDeposit(input, deps), 'confirmed');
});
