import { canExecutePosition } from '@/lib/app-availability';
import {
  Keypair,
  PublicKey,
  Transaction,
  type BlockhashWithExpiryBlockHeight,
  type Commitment,
  type SignatureStatus,
} from '@solana/web3.js';
import {
  createMeteoraPendingStore,
  isPositionSyncOnly,
  type MeteoraExecutionController,
  type MeteoraExecutionError,
  type MeteoraExecutionErrorCode,
  type MeteoraExecutionProgress,
  type MeteoraExecutionRequest,
  type MeteoraExecutionResult,
  type MeteoraExecutionStage,
  type MeteoraExecutionWallet,
  type MeteoraPendingExecution,
  type MeteoraPendingStatus,
  type MeteoraPendingStep,
  type MeteoraPendingStorage,
  type MeteoraPendingStore,
  type MeteoraReconcileContext,
  type MeteoraTransactionBundleLike,
  type MeteoraWalletReadiness,
} from './meteora.pending';

export * from './meteora.pending';
export { createNativeMeteoraPendingStorage as createMeteoraPendingStorage };

type SimulationResponse = {
  value: {
    err: unknown;
    logs?: string[] | null;
  };
};

type SignatureStatusesResponse = { value: (SignatureStatus | null)[] };

export interface MeteoraExecutionConnection {
  getLatestBlockhash(commitment?: Commitment): Promise<BlockhashWithExpiryBlockHeight>;
  simulateTransaction(transaction: Transaction): Promise<SimulationResponse>;
  getSignatureStatuses(
    signatures: string[],
    config?: { searchTransactionHistory?: boolean },
  ): Promise<SignatureStatusesResponse>;
  getBlockHeight?(commitment?: Commitment): Promise<number>;
}

export interface MeteoraExecutionDependencies {
  connection: MeteoraExecutionConnection;
  pendingStore?: MeteoraPendingStore;
  pendingStorage?: MeteoraPendingStorage;
  getWalletSnapshot?: () => MeteoraExecutionWallet<Transaction>;
  commitment?: Commitment;
  confirmationTimeoutMs?: number;
  confirmationPollIntervalMs?: number;
  confirmationSignal?: AbortSignal;
  maxTransactions?: number;
  explorerBaseUrl?: string;
  now?: () => number;
}

export type NativeMeteoraExecutionRequest = MeteoraExecutionRequest<Transaction, Keypair>;
export type NativeMeteoraExecutionController = MeteoraExecutionController<Transaction, Keypair> & {
  canReviewHandoff(pending: MeteoraPendingExecution): Promise<boolean>;
  releaseReviewedHandoff(pending: MeteoraPendingExecution, isCurrentWallet: () => boolean): Promise<boolean>;
};

const activeWalletScopes = new Map<string, string>();

// Once all signatures have confirmed we only need to serialize reconciliation
// for this receipt. The persisted record still protects its position.
function recoveryScope(record: MeteoraPendingExecution) {
  const wallet = walletScope(record.network, record.walletAddress);
  return isPositionSyncOnly(record) ? wallet + ':sync:' + record.intentId : wallet;
}

const DEFAULT_CONFIRMATION_TIMEOUT_MS = 45_000;
const RECONCILE_TIMEOUT_MS = 5_000;
// First read is immediate. Check recent submissions more often, then back
// off on long waits. The existing timeout and block-height bounds still apply.
const POLL_DELAYS_MS = [350, 600, 1_000, 1_500, 2_000, 2_000, 3_000] as const;
export function confirmationPollDelay(retry: number): number {
  return POLL_DELAYS_MS[Math.min(retry, POLL_DELAYS_MS.length - 1)];
}
const DEFAULT_MAX_TRANSACTIONS = 10;

class MeteoraExecutionFailure extends Error {
  constructor(
    readonly code: MeteoraExecutionErrorCode,
    message: string,
    readonly retryable = false,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'MeteoraExecutionFailure';
  }
}

export function createNativeMeteoraPendingStorage(): MeteoraPendingStorage {
  async function storage() {
    const module = await import('@react-native-async-storage/async-storage');
    return module.default;
  }

  return {
    async getItem(key) {
      return (await storage()).getItem(key);
    },
    async setItem(key, value) {
      await (await storage()).setItem(key, value);
    },
    async removeItem(key) {
      await (await storage()).removeItem(key);
    },
  };
}

function toExecutionError(error: unknown): MeteoraExecutionError {
  if (error instanceof MeteoraExecutionFailure) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      cause: error.cause,
    };
  }

  return {
    code: 'TX_SEND_FAILED',
    message: error instanceof Error ? error.message : 'Meteora execution failed.',
    retryable: false,
    cause: error,
  };
}

function result(
  intentId: string,
  status: MeteoraExecutionStage,
  signatures: string[],
  explorerUrls: string[],
  resourceAddress: string | null,
  pending: MeteoraPendingExecution | null,
  error: MeteoraExecutionError | null,
): MeteoraExecutionResult {
  return {
    intentId,
    status,
    signatures,
    explorerUrls,
    resourceAddress,
    pending,
    error,
  };
}

function walletScope(network: string, address: string): string {
  return `${network}:${address.trim()}`;
}

function parseExpiry(value: string | number | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date
    ? value.getTime()
    : typeof value === 'number'
      ? value
      : Date.parse(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new MeteoraExecutionFailure('INVALID_REQUEST', 'Execution expiry is invalid.');
  }
  return parsed;
}

function earliestExpiry(
  requestValue: string | number | Date | null | undefined,
  bundleValue: string | undefined,
): number | null {
  const values = [parseExpiry(requestValue), parseExpiry(bundleValue)].filter(
    (value): value is number => value !== null,
  );
  return values.length ? Math.min(...values) : null;
}

function assertNotExpired(expiresAt: number | null, now: number): void {
  if (expiresAt !== null && now >= expiresAt) {
    throw new MeteoraExecutionFailure(
      'PREVIEW_EXPIRED',
      'The Meteora preview expired before submission. Refresh it before trying again.',
      true,
    );
  }
}

function normalizeSignature(value: string | { signature?: string | null }): string {
  const signature = typeof value === 'string' ? value : value.signature;
  if (!signature || typeof signature !== 'string') {
    throw new MeteoraExecutionFailure(
      'TX_SEND_FAILED',
      'The wallet did not return a transaction signature.',
    );
  }
  return signature;
}

function isWalletRejection(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (code === 4001 || code === '4001' || code === 'WALLET_REJECTED') return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /\buser (?:rejected|declined|denied|cancelled|canceled)\b|\b(?:rejected|declined|denied|cancelled|canceled) by (?:the )?user\b/i.test(message);
}

function explorerUrl(baseUrl: string, signature: string, network: string): string {
  const root = baseUrl.replace(/\/+$/, '');
  const cluster = network === 'devnet' ? '?cluster=devnet' : '';
  return `${root}/tx/${encodeURIComponent(signature)}${cluster}`;
}

function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return 'Unknown on-chain error';
  }
}

function emitProgress(
  request: Pick<NativeMeteoraExecutionRequest, 'intentId' | 'onProgress'>,
  stage: MeteoraExecutionStage,
  currentStep: number,
  totalSteps: number,
  signatures: string[],
  explorerUrls: string[],
  message: string,
  error: MeteoraExecutionError | null = null,
  pending: MeteoraPendingExecution | null = null,
): MeteoraExecutionProgress {
  const progress: MeteoraExecutionProgress = {
    intentId: request.intentId,
    stage,
    currentStep,
    totalSteps,
    signatures: [...signatures],
    explorerUrls: [...explorerUrls],
    message,
    error,
    pending,
  };
  request.onProgress?.(progress);
  return progress;
}

function validateRequest(request: NativeMeteoraExecutionRequest): PublicKey {
  if (!canExecutePosition(request.action)) {
    throw new MeteoraExecutionFailure('INVALID_REQUEST', 'This operation is unavailable in this build.');
  }
  if (!request.intentId.trim() || request.intentId.length > 160) {
    throw new MeteoraExecutionFailure('INVALID_REQUEST', 'A valid execution intent ID is required.');
  }
  if (!request.poolAddress.trim() || !request.action.trim()) {
    throw new MeteoraExecutionFailure('INVALID_REQUEST', 'Pool address and action are required.');
  }

  const readiness = getMeteoraWalletReadiness(request.wallet);
  if (readiness.status === 'wallet_preparing') {
    throw new MeteoraExecutionFailure('WALLET_PREPARING', readiness.message, true);
  }
  if (readiness.status === 'disconnected') {
    throw new MeteoraExecutionFailure('WALLET_DISCONNECTED', readiness.message, true);
  }
  if (readiness.status === 'wallet_unsupported') {
    throw new MeteoraExecutionFailure('WALLET_TX_UNSUPPORTED', readiness.message);
  }

  try {
    return new PublicKey(readiness.walletAddress as string);
  } catch (cause) {
    throw new MeteoraExecutionFailure(
      'INVALID_REQUEST',
      'The connected wallet address is not a valid Solana address.',
      false,
      cause,
    );
  }
}

function validateBundle(
  request: NativeMeteoraExecutionRequest,
  bundle: MeteoraTransactionBundleLike<Transaction, Keypair>,
  maxTransactions: number,
): void {
  if (bundle.poolAddress !== request.poolAddress) {
    throw new MeteoraExecutionFailure(
      'INVALID_TRANSACTION_PLAN',
      'The transaction plan does not match the selected pool.',
    );
  }
  if (bundle.action !== request.action) {
    throw new MeteoraExecutionFailure(
      'INVALID_TRANSACTION_PLAN',
      'The transaction plan does not match the requested action.',
    );
  }
  if (
    !Array.isArray(bundle.transactions)
    || bundle.transactions.length < 1
    || bundle.transactions.length > maxTransactions
    || bundle.transactions.some((transaction) => !(transaction instanceof Transaction))
  ) {
    throw new MeteoraExecutionFailure(
      'INVALID_TRANSACTION_PLAN',
      `The transaction plan must contain between 1 and ${maxTransactions} legacy Solana transactions.`,
    );
  }
  if (
    !Array.isArray(bundle.additionalSigners)
    || bundle.additionalSigners.some((signer) => !(signer instanceof Keypair))
  ) {
    throw new MeteoraExecutionFailure(
      'INVALID_TRANSACTION_PLAN',
      'The transaction plan contains an invalid additional signer.',
    );
  }
}

function requiredAdditionalSigners(
  transaction: Transaction,
  walletAddress: string,
  additionalSigners: Keypair[],
): Keypair[] {
  const required = new Set<string>();
  for (const instruction of transaction.instructions) {
    for (const account of instruction.keys) {
      if (account.isSigner) required.add(account.pubkey.toBase58());
    }
  }
  required.delete(walletAddress);
  if (!required.size) return [];

  const signerByAddress = new Map(
    additionalSigners.map((signer) => [signer.publicKey.toBase58(), signer]),
  );
  const matching: Keypair[] = [];
  for (const address of required) {
    const signer = signerByAddress.get(address);
    if (!signer) {
      throw new MeteoraExecutionFailure(
        'MISSING_REQUIRED_SIGNER',
        `The transaction plan is missing required signer ${address}.`,
      );
    }
    matching.push(signer);
  }
  return matching;
}

function checkWalletScope(
  expectedAddress: string,
  getWalletSnapshot: (() => MeteoraExecutionWallet<Transaction>) | undefined,
): void {
  if (!getWalletSnapshot) return;
  const current = getWalletSnapshot();
  if (!current.connected || !current.address || current.address !== expectedAddress) {
    throw new MeteoraExecutionFailure(
      'WALLET_CHANGED',
      'The connected wallet changed during execution. The transaction was not sent.',
    );
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  let cancel: (() => void) | undefined;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        cancel = () => reject(new MeteoraExecutionFailure(
          'CONFIRMATION_UNKNOWN', 'Confirmation stopped. Check the saved signature before retrying.', true,
        ));
        if (signal?.aborted) return cancel();
        signal?.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(() => {
          reject(new MeteoraExecutionFailure(
            'CONFIRMATION_UNKNOWN',
            'Confirmation timed out. Check the transaction before retrying.',
            true,
          ));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
    if (timer) clearTimeout(timer);
  }
}

function confirmedStatus(status: SignatureStatus, commitment: Commitment): boolean {
  if (status.confirmationStatus === 'finalized') return true;
  if (commitment === 'finalized' || commitment === 'max' || commitment === 'root') return false;
  return status.confirmationStatus === 'confirmed'
    || (status.confirmationStatus === 'processed' && (commitment === 'processed' || commitment === 'recent'));
}

async function inspectSignature(
  connection: MeteoraExecutionConnection,
  signature: string,
  commitment: Commitment,
): Promise<'confirmed' | 'failed' | 'missing' | 'unknown'> {
  try {
    const statuses = await connection.getSignatureStatuses(
      [signature],
      { searchTransactionHistory: true },
    );
    const status = statuses.value[0];
    if (status === null) return 'missing';
    if (status?.err != null && confirmedStatus(status, commitment)) return 'failed';
    if (status && status.err === null && confirmedStatus(status, commitment)) return 'confirmed';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

// Poll only the signature already saved by execute. Never rebuild or resend
// when the RPC is slow, a blockhash expires, or the app resumes late.
async function pollConfirmation(
  connection: MeteoraExecutionConnection,
  step: MeteoraPendingStep,
  commitment: Commitment,
  timeoutMs: number,
  intervalMs: number | undefined,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let pastLastBlock = false;
  let retry = 0;
  while (!signal?.aborted && Date.now() < deadline) {
    const state = await withTimeout(
      inspectSignature(connection, step.signature, commitment),
      Math.max(1, deadline - Date.now()), signal,
    );
    if (state === 'confirmed') return;
    if (state === 'failed') {
      throw new MeteoraExecutionFailure('ONCHAIN_FAILED', 'The submitted transaction failed on-chain.');
    }
    if (state === 'missing' && connection.getBlockHeight) {
      // Check history once more after crossing the height boundary. A
      // transaction can land between the first status and height reads.
      if (pastLastBlock) break;
      const height = await withTimeout(
        connection.getBlockHeight(commitment).catch(() => null),
        Math.max(1, deadline - Date.now()), signal,
      );
      if (height !== null && height > step.lastValidBlockHeight) {
        pastLastBlock = true;
        continue;
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const delay = intervalMs ?? confirmationPollDelay(retry++);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, Math.min(delay, remaining));
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      }
      signal?.addEventListener('abort', done, { once: true });
      if (signal?.aborted) done();
    });
  }
  throw new MeteoraExecutionFailure(
    'CONFIRMATION_UNKNOWN',
    'Confirmation is unknown. Check the saved signature before taking another action.',
    true,
  );
}

function terminalStatusFor(
  failureStage: MeteoraExecutionStage,
  confirmedSteps: number,
): MeteoraExecutionStage {
  return confirmedSteps > 0 ? 'partially_complete' : failureStage;
}

function pendingStatusFor(stage: MeteoraExecutionStage): MeteoraPendingStatus {
  if (stage === 'confirmation_unknown') return 'confirmation_unknown';
  if (stage === 'partially_complete') return 'partially_complete';
  if (stage === 'onchain_failed') return 'onchain_failed';
  if (stage === 'confirmed_syncing') return 'confirmed_syncing';
  if (stage === 'confirming') return 'confirming';
  return 'submitted';
}

async function persistBestEffort(
  store: MeteoraPendingStore,
  pending: MeteoraPendingExecution,
): Promise<boolean> {
  try {
    await store.save(pending);
    return true;
  } catch (error) {
    // Never turn a known submitted signature into a retryable send failure.
    console.error('[meteora][execution][pending-save-failed]', {
      intentId: pending.intentId,
      signatures: pending.steps.map((step) => step.signature),
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

function reconcileContext(pending: MeteoraPendingExecution): MeteoraReconcileContext {
  return {
    intentId: pending.intentId,
    network: pending.network,
    walletAddress: pending.walletAddress,
    poolAddress: pending.poolAddress,
    action: pending.action,
    resourceAddress: pending.resourceAddress,
    signatures: pending.steps.map((step) => step.signature),
  };
}

export function getMeteoraWalletReadiness(
  wallet: MeteoraExecutionWallet<Transaction>,
): MeteoraWalletReadiness {
  if (wallet.isPreparing) {
    return {
      status: 'wallet_preparing',
      canExecute: false,
      walletAddress: wallet.address,
      message: 'Wallet session is still preparing.',
      requirement: 'wait',
    };
  }
  if (!wallet.connected || !wallet.address) {
    return {
      status: 'disconnected',
      canExecute: false,
      walletAddress: null,
      message: 'Connect a Solana wallet to continue.',
      requirement: 'connect_wallet',
    };
  }
  if (typeof wallet.signAndSendTransaction !== 'function') {
    return {
      status: 'wallet_unsupported',
      canExecute: false,
      walletAddress: wallet.address,
      message: 'Meteora execution requires a Solana wallet that can sign and send transactions.',
      requirement: 'sign_and_send_transaction',
    };
  }
  return {
    status: 'ready',
    canExecute: true,
    walletAddress: wallet.address,
    message: 'Wallet is ready for Meteora execution.',
    requirement: null,
  };
}

export function createMeteoraExecutionController(
  dependencies: MeteoraExecutionDependencies,
): NativeMeteoraExecutionController {
  const pendingStore = dependencies.pendingStore ?? createMeteoraPendingStore(
    dependencies.pendingStorage ?? createNativeMeteoraPendingStorage(),
  );
  const commitment = dependencies.commitment ?? 'confirmed';
  const confirmationTimeoutMs = dependencies.confirmationTimeoutMs
    ?? DEFAULT_CONFIRMATION_TIMEOUT_MS;
  const reconcileTimeoutMs = Math.min(confirmationTimeoutMs, RECONCILE_TIMEOUT_MS);
  const maxTransactions = dependencies.maxTransactions ?? DEFAULT_MAX_TRANSACTIONS;
  const explorerBaseUrl = dependencies.explorerBaseUrl ?? 'https://explorer.solana.com';
  const now = dependencies.now ?? Date.now;
  let activeIntent: string | null = null;

  async function execute(request: NativeMeteoraExecutionRequest): Promise<MeteoraExecutionResult> {
    let walletPublicKey: PublicKey;
    let bundle: MeteoraTransactionBundleLike<Transaction, Keypair> | null = null;
    let pending: MeteoraPendingExecution | null = null;
    let expiresAt: number | null = null;
    let scope: string | null = null;
    const signatures: string[] = [];
    const explorerUrls: string[] = [];
    let confirmedSteps = 0;

    emitProgress(request, 'validation', 0, 0, signatures, explorerUrls, 'Validating execution.');

    try {
      walletPublicKey = validateRequest(request);
      expiresAt = parseExpiry(request.expiresAt);
      assertNotExpired(expiresAt, now());
      const requestedScope = walletScope(request.network, walletPublicKey.toBase58());

      if (activeIntent !== null || activeWalletScopes.has(requestedScope)) {
        throw new MeteoraExecutionFailure(
          'DUPLICATE_ACTIVE_INTENT',
          'Another Meteora execution is already active for this wallet.',
          true,
        );
      }
      // Reserve synchronously before the first await so two controllers cannot
      // both pass the duplicate check for the same wallet.
      scope = requestedScope;
      activeIntent = request.intentId;
      activeWalletScopes.set(scope, request.intentId);

      const receipts = await pendingStore.list(walletPublicKey.toBase58(), request.network);
      if (receipts.some(record => !isPositionSyncOnly(record) || record.intentId === request.intentId)) {
        throw new MeteoraExecutionFailure(
          'DUPLICATE_ACTIVE_INTENT',
          'A submitted Meteora transaction still needs confirmation or recovery.',
          true,
        );
      }

      emitProgress(request, 'building', 0, 0, signatures, explorerUrls, 'Building transaction plan.');
      try {
        bundle = await request.build();
      } catch (cause) {
        throw new MeteoraExecutionFailure(
          'BUILD_FAILED',
          cause instanceof Error ? cause.message : 'Failed to build the Meteora transaction plan.',
          true,
          cause,
        );
      }

      validateBundle(request, bundle, maxTransactions);
      if (receipts.length && (!bundle.resourceAddress || receipts.some(record => record.resourceAddress === bundle?.resourceAddress))) {
        throw new MeteoraExecutionFailure(
          'DUPLICATE_ACTIVE_INTENT',
          'This position is still updating after a confirmed transaction.',
          true,
        );
      }
      expiresAt = earliestExpiry(request.expiresAt, bundle.expiresAt);
      assertNotExpired(expiresAt, now());
      await request.validate?.(bundle);

      const totalSteps = bundle.transactions.length;
      for (let index = 0; index < totalSteps; index += 1) {
        // Preview expiry blocks the first submission. Once a multi-step plan
        // has started, continue its already-built, sequentially simulated
        // transactions so the user is not stranded after an earlier confirm.
        if (index === 0) assertNotExpired(expiresAt, now());
        checkWalletScope(walletPublicKey.toBase58(), dependencies.getWalletSnapshot);

        const transaction = bundle.transactions[index] as Transaction;
        const latest = await dependencies.connection.getLatestBlockhash(commitment);
        transaction.feePayer = walletPublicKey;
        transaction.recentBlockhash = latest.blockhash;
        transaction.lastValidBlockHeight = latest.lastValidBlockHeight;
        transaction.signatures = [];

        const requiredSigners = requiredAdditionalSigners(
          transaction,
          walletPublicKey.toBase58(),
          bundle.additionalSigners,
        );
        if (requiredSigners.length) transaction.partialSign(...requiredSigners);

        emitProgress(
          request,
          'simulating',
          index + 1,
          totalSteps,
          signatures,
          explorerUrls,
          `Simulating transaction ${index + 1} of ${totalSteps}.`,
          null,
          pending,
        );
        let simulation: SimulationResponse;
        try {
          simulation = await dependencies.connection.simulateTransaction(transaction);
        } catch (cause) {
          throw new MeteoraExecutionFailure(
            'SIMULATION_FAILED',
            'Transaction simulation could not be completed.',
            true,
            cause,
          );
        }
        if (simulation.value.err) {
          throw new MeteoraExecutionFailure(
            'SIMULATION_FAILED',
            `Transaction simulation failed: ${errorMessage(simulation.value.err)}`,
            false,
            simulation.value,
          );
        }

        if (index === 0) assertNotExpired(expiresAt, now());
        if (dependencies.connection.getBlockHeight) {
          const blockHeight = await dependencies.connection.getBlockHeight(commitment);
          if (blockHeight > latest.lastValidBlockHeight) {
            throw new MeteoraExecutionFailure(
              'BLOCKHASH_EXPIRED',
              'The transaction blockhash expired before the wallet prompt.',
              true,
            );
          }
        }
        checkWalletScope(walletPublicKey.toBase58(), dependencies.getWalletSnapshot);

        if (!pending) {
          const preparedAt = now();
          pending = {
            version: 1,
            intentId: request.intentId,
            planId: bundle.planId ?? null,
            previewId: bundle.previewId ?? null,
            walletAddress: walletPublicKey.toBase58(),
            network: request.network,
            poolAddress: request.poolAddress,
            action: request.action,
            resourceAddress: bundle.resourceAddress,
            status: 'prepared',
            totalSteps,
            steps: [],
            createdAt: preparedAt,
            updatedAt: preparedAt,
            expiresAt,
            preparedBlockhash: latest.blockhash,
            preparedLastValidBlockHeight: latest.lastValidBlockHeight,
          };
        } else {
          pending.status = 'prepared';
          pending.updatedAt = now();
          pending.preparedBlockhash = latest.blockhash;
          pending.preparedLastValidBlockHeight = latest.lastValidBlockHeight;
        }
        try {
          await pendingStore.save(pending);
        } catch (cause) {
          if (!pending.steps.length) pending = null;
          throw new MeteoraExecutionFailure(
            'PENDING_PERSIST_FAILED',
            'Recovery metadata could not be saved. The next wallet request was not opened.',
            true,
            cause,
          );
        }
        // Saving can cross an expiry or a wallet switch.
        if (index === 0) assertNotExpired(expiresAt, now());
        checkWalletScope(walletPublicKey.toBase58(), dependencies.getWalletSnapshot);

        emitProgress(
          request,
          'awaiting_wallet',
          index + 1,
          totalSteps,
          signatures,
          explorerUrls,
          `Approve transaction ${index + 1} of ${totalSteps} in your wallet.`,
          null,
          pending,
        );

        let signature: string;
        try {
          signature = normalizeSignature(
            await (request.wallet.signAndSendTransaction as NonNullable<
              NativeMeteoraExecutionRequest['wallet']['signAndSendTransaction']
            >)(transaction),
          );
        } catch (cause) {
          if (isWalletRejection(cause)) {
            throw new MeteoraExecutionFailure(
              'WALLET_REJECTED',
              'The wallet request was rejected. Your inputs are unchanged.',
              true,
              cause,
            );
          }
          throw new MeteoraExecutionFailure(
            'CONFIRMATION_UNKNOWN',
            'Wallet handoff ended without a signature. Check wallet activity before taking another action.',
            false,
            cause,
          );
        }

        const submittedAt = now();
        const url = explorerUrl(explorerBaseUrl, signature, request.network);
        signatures.push(signature);
        explorerUrls.push(url);
        const pendingStep: MeteoraPendingStep = {
          index,
          signature,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
          status: 'submitted',
          submittedAt,
          confirmedAt: null,
          explorerUrl: url,
          errorCode: null,
        };
        pending.steps.push(pendingStep);
        pending.status = 'submitted';
        pending.updatedAt = submittedAt;
        await persistBestEffort(pendingStore, pending);
        emitProgress(
          request,
          'submitted',
          index + 1,
          totalSteps,
          signatures,
          explorerUrls,
          `Transaction ${index + 1} of ${totalSteps} submitted.`,
          null,
          pending,
        );

        // Polling adds no durable information to the saved submission.
        pending.status = 'confirming';
        emitProgress(
          request,
          'confirming',
          index + 1,
          totalSteps,
          signatures,
          explorerUrls,
          `Confirming transaction ${index + 1} of ${totalSteps}.`,
          null,
          pending,
        );

        await pollConfirmation(
          dependencies.connection, pendingStep, commitment, confirmationTimeoutMs,
          dependencies.confirmationPollIntervalMs,
          dependencies.confirmationSignal,
        );

        pendingStep.status = 'confirmed';
        pendingStep.confirmedAt = now();
        pendingStep.errorCode = null;
        confirmedSteps += 1;
        pending.updatedAt = now();
        if (index < totalSteps - 1) await persistBestEffort(pendingStore, pending);
      }

      if (!pending || !bundle) {
        throw new MeteoraExecutionFailure(
          'INVALID_TRANSACTION_PLAN',
          'The transaction plan did not submit any transactions.',
        );
      }

      return await finishConfirmed(pending, request, false, record => {
        if (scope) activeWalletScopes.delete(scope);
        scope = recoveryScope(record);
        activeWalletScopes.set(scope, request.intentId);
        activeIntent = null;
      });
    } catch (cause) {
      const executionError = toExecutionError(cause);
      let failureStage: MeteoraExecutionStage;
      if (executionError.code === 'WALLET_REJECTED') failureStage = 'wallet_rejected';
      else if (executionError.code === 'PREVIEW_EXPIRED' || executionError.code === 'BLOCKHASH_EXPIRED') {
        failureStage = 'expired_before_submit';
      } else if (executionError.code === 'SIMULATION_FAILED') failureStage = 'simulation_failed';
      else if (executionError.code === 'ONCHAIN_FAILED') failureStage = 'onchain_failed';
      else if (executionError.code === 'CONFIRMATION_UNKNOWN') failureStage = 'confirmation_unknown';
      else failureStage = 'failed';

      const status = terminalStatusFor(failureStage, confirmedSteps);
      if (pending) {
        if (!pending.steps.length && ['WALLET_REJECTED', 'WALLET_CHANGED', 'PREVIEW_EXPIRED'].includes(executionError.code)) {
          await pendingStore.remove(pending);
          pending = null;
        } else {
          pending.status = pending.steps.length === 0
            ? 'confirmation_unknown'
            : pendingStatusFor(status);
          pending.updatedAt = now();
          const lastStep = pending.steps[pending.steps.length - 1];
          if (lastStep && lastStep.status === 'submitted') {
            if (executionError.code === 'ONCHAIN_FAILED') lastStep.status = 'onchain_failed';
            if (executionError.code === 'CONFIRMATION_UNKNOWN') lastStep.status = 'confirmation_unknown';
            lastStep.errorCode = executionError.code;
          }
          await persistBestEffort(pendingStore, pending);
        }
      }
      emitProgress(
        request,
        status,
        pending?.steps.length ?? 0,
        bundle?.transactions.length ?? 0,
        signatures,
        explorerUrls,
        executionError.message,
        executionError,
        pending,
      );
      return result(
        request.intentId,
        status,
        signatures,
        explorerUrls,
        bundle?.resourceAddress ?? null,
        pending,
        executionError,
      );
    } finally {
      if (scope && activeWalletScopes.get(scope) === request.intentId) {
        activeWalletScopes.delete(scope);
      }
      if (scope && activeIntent === request.intentId) activeIntent = null;
      // Ephemeral signers remain reachable only through the local bundle and
      // are released here. They are never serialized or persisted.
      bundle = null;
    }
  }

  async function recover(
    pending: MeteoraPendingExecution,
    options: Parameters<NativeMeteoraExecutionController['recover']>[1] = {},
  ): Promise<MeteoraExecutionResult> {
    let scope = recoveryScope(pending);
    // A second screen must never overwrite a newer handoff or submitted signature.
    if (activeWalletScopes.has(scope)) {
      return result(pending.intentId, 'confirmation_unknown', [], [], pending.resourceAddress, pending, {
        code: 'DUPLICATE_ACTIVE_INTENT', message: 'Another screen is checking this wallet.', retryable: true,
      });
    }
    activeWalletScopes.set(scope, pending.intentId);
    try {
      const current = await pendingStore.get(pending);
      if (!current || recoveryScope(current) !== scope) {
        throw new Error('Pending transaction changed. Recheck wallet activity.');
      }
      return await recoverSaved(current, options, record => {
        activeWalletScopes.delete(scope);
        scope = recoveryScope(record);
        activeWalletScopes.set(scope, record.intentId);
      });
    } finally {
      activeWalletScopes.delete(scope);
    }
  }

  async function recoverSaved(
    pending: MeteoraPendingExecution,
    options: NonNullable<Parameters<NativeMeteoraExecutionController['recover']>[1]>,
    narrow: (record: MeteoraPendingExecution) => void,
  ): Promise<MeteoraExecutionResult> {
    const request = {
      intentId: pending.intentId,
      onProgress: options?.onProgress,
    };
    const signatures = pending.steps.map((step) => step.signature);
    const urls = pending.steps.map((step) => step.explorerUrl);

    if (
      (options?.walletAddress && options.walletAddress !== pending.walletAddress)
      || (options?.network && options.network !== pending.network)
    ) {
      const executionError: MeteoraExecutionError = {
        code: 'WALLET_CHANGED',
        message: 'Pending execution belongs to a different wallet or network.',
        retryable: false,
      };
      emitProgress(
        request,
        'failed',
        pending.steps.length,
        pending.totalSteps,
        signatures,
        urls,
        executionError.message,
        executionError,
        pending,
      );
      return result(
        pending.intentId,
        'failed',
        signatures,
        urls,
        pending.resourceAddress,
        pending,
        executionError,
      );
    }

    emitProgress(
      request,
      'confirming',
      pending.steps.length,
      pending.totalSteps,
      signatures,
      urls,
      'Rechecking submitted Meteora transaction signatures.',
      null,
      pending,
    );

    if (pending.steps.length === 0) {
      // Only a single-step create can be proven absent by looking up its
      // generated address. A generic visibility check cannot prove absence.
      let visible = false;
      let expiredAbsent = false;
      const creates = ['create_position', 'zap_in', 'place_limit_order'].includes(pending.action);
      if (pending.totalSteps === 1 && pending.resourceAddress) {
        try {
          if (pending.action === 'create_position' && options.inspectCreate) {
            const outcome = await withTimeout(options.inspectCreate(pending), confirmationTimeoutMs);
            visible = outcome === 'visible';
            expiredAbsent = outcome === 'expired_absent' && pending.preparedLastValidBlockHeight !== null;
          } else if ((creates || pending.action === 'close_position') && options.reconcile) {
            visible = (await withTimeout(Promise.resolve(options.reconcile(reconcileContext(pending))), confirmationTimeoutMs)) === true;
          }
        } catch {
          // An unavailable RPC never authorizes another attempt.
        }
      }
      if (visible) {
        await pendingStore.remove(pending);
        emitProgress(
          request,
          'complete',
          0,
          pending.totalSteps,
          signatures,
          urls,
          'Meteora resource found on-chain. Recovery complete.',
        );
        return result(
          pending.intentId,
          'complete',
          signatures,
          urls,
          pending.resourceAddress,
          null,
          null,
        );
      }
      if (expiredAbsent) {
        await pendingStore.remove(pending);
        const error: MeteoraExecutionError = {
          code: 'BLOCKHASH_EXPIRED',
          message: 'The handoff expired. No position or transaction history was found for the generated address.',
          retryable: true,
        };
        emitProgress(request, 'expired_before_submit', 0, pending.totalSteps, signatures, urls, error.message, error, null);
        return result(pending.intentId, 'expired_before_submit', signatures, urls, pending.resourceAddress, null, error);
      }
      pending.status = 'confirmation_unknown';
      pending.updatedAt = now();
      await persistBestEffort(pendingStore, pending);
      const executionError: MeteoraExecutionError = {
        code: 'CONFIRMATION_UNKNOWN',
        message: 'Wallet handoff began without a saved signature. Check wallet activity before taking any further action.',
        retryable: true,
      };
      emitProgress(
        request,
        'confirmation_unknown',
        0,
        pending.totalSteps,
        signatures,
        urls,
        executionError.message,
        executionError,
        pending,
      );
      return result(
        pending.intentId,
        'confirmation_unknown',
        signatures,
        urls,
        pending.resourceAddress,
        pending,
        executionError,
      );
    }

    const previouslyConfirmed = isPositionSyncOnly(pending);
    let confirmed = 0;
    for (const step of pending.steps) {
      const inspected = await withTimeout(
        inspectSignature(dependencies.connection, step.signature, commitment), confirmationTimeoutMs,
      ).catch(() => 'unknown');
      if (inspected === 'failed') {
        step.status = 'onchain_failed';
        step.errorCode = 'ONCHAIN_FAILED';
        pending.status = confirmed > 0 ? 'partially_complete' : 'onchain_failed';
        pending.updatedAt = now();
        await persistBestEffort(pendingStore, pending);
        const executionError: MeteoraExecutionError = {
          code: 'ONCHAIN_FAILED',
          message: 'A submitted Meteora transaction failed on-chain.',
          retryable: false,
        };
        const status = confirmed > 0 ? 'partially_complete' : 'onchain_failed';
        emitProgress(
          request,
          status,
          confirmed,
          pending.totalSteps,
          signatures,
          urls,
          executionError.message,
          executionError,
          pending,
        );
        return result(
          pending.intentId,
          status,
          signatures,
          urls,
          pending.resourceAddress,
          pending,
          executionError,
        );
      }
      if (previouslyConfirmed && inspected !== 'confirmed') {
        // A transient RPC failure cannot erase a recorded confirmation or
        // turn an indexing delay back into an unresolved wallet handoff.
        return result(pending.intentId, 'confirmed_syncing', signatures, urls, pending.resourceAddress, pending, {
          code: 'SYNC_PENDING', message: 'Checking the confirmed position update.', retryable: true,
        });
      }
      if (inspected !== 'confirmed') {
        step.status = 'confirmation_unknown';
        step.errorCode = 'CONFIRMATION_UNKNOWN';
        pending.status = confirmed > 0 ? 'partially_complete' : 'confirmation_unknown';
        pending.updatedAt = now();
        await persistBestEffort(pendingStore, pending);
        const executionError: MeteoraExecutionError = {
          code: 'CONFIRMATION_UNKNOWN',
          message: 'Confirmation remains unknown. The transaction was not resent.',
          retryable: true,
        };
        const status = confirmed > 0 ? 'partially_complete' : 'confirmation_unknown';
        emitProgress(
          request,
          status,
          confirmed,
          pending.totalSteps,
          signatures,
          urls,
          executionError.message,
          executionError,
          pending,
        );
        return result(
          pending.intentId,
          status,
          signatures,
          urls,
          pending.resourceAddress,
          pending,
          executionError,
        );
      }
      step.status = 'confirmed';
      step.confirmedAt ??= now();
      step.errorCode = null;
      confirmed += 1;
    }

    if (confirmed < pending.totalSteps) {
      pending.status = 'partially_complete';
      pending.updatedAt = now();
      await persistBestEffort(pendingStore, pending);
      const executionError: MeteoraExecutionError = {
        code: 'CONFIRMATION_UNKNOWN',
        message: 'Only some steps have saved signatures. Check wallet activity for the remaining steps. Nothing was resent.',
        retryable: true,
      };
      emitProgress(
        request,
        'partially_complete',
        confirmed,
        pending.totalSteps,
        signatures,
        urls,
        executionError.message,
        executionError,
        pending,
      );
      return result(
        pending.intentId,
        'partially_complete',
        signatures,
        urls,
        pending.resourceAddress,
        pending,
        executionError,
      );
    }

    return finishConfirmed(pending, options, previouslyConfirmed, narrow);
  }

  // Normal execution and recovery share the same durable transition. Never
  // classify an already confirmed handoff as a failed send on a cleanup error.
  async function finishConfirmed(
    pending: MeteoraPendingExecution,
    options: Pick<NativeMeteoraExecutionRequest, 'onProgress' | 'reconcile'>,
    persisted: boolean,
    narrow: (record: MeteoraPendingExecution) => void,
  ): Promise<MeteoraExecutionResult> {
    if (!persisted) {
      pending.status = 'confirmed_syncing';
      pending.updatedAt = now();
      persisted = await persistBestEffort(pendingStore, pending);
      if (persisted && isPositionSyncOnly(pending)) narrow(pending);
    }
    const { intentId, totalSteps, resourceAddress } = pending;
    const request = { intentId, onProgress: options.onProgress };
    const context = reconcileContext(pending);
    const { signatures } = context;
    const urls = pending.steps.map(step => step.explorerUrl);
    emitProgress(request, 'confirmed_syncing', totalSteps, totalSteps, signatures, urls,
      'Confirmed on-chain — syncing position or order.', null, pending);

    try {
      const visible = !options.reconcile ||
        await withTimeout(Promise.resolve(options.reconcile(context)), reconcileTimeoutMs) !== false;
      if (!visible) {
        if (!persisted) await persistBestEffort(pendingStore, pending);
        return result(intentId, 'confirmed_syncing', signatures, urls, resourceAddress, pending, {
          code: 'SYNC_PENDING', message: 'Confirmed on-chain. The position or order is still syncing.', retryable: true,
        });
      }
      await pendingStore.remove(pending);
    } catch (cause) {
      if (!persisted) await persistBestEffort(pendingStore, pending);
      return result(intentId, 'confirmed_syncing', signatures, urls, resourceAddress, pending, {
        code: 'SYNC_FAILED', message: 'Confirmed on-chain. Checking the latest position details.', retryable: true, cause,
      });
    }
    emitProgress(request, 'complete', totalSteps, totalSteps, signatures, urls, 'Meteora execution complete.');
    return result(intentId, 'complete', signatures, urls, resourceAddress, null, null);
  }

  // A position can change again after every step finalized (e.g. closed
  // elsewhere). That makes current account visibility an unreliable receipt.
  // Unknown handoffs still require expiry as well as explicit wallet review.
  async function canReviewHandoff(pending: MeteoraPendingExecution): Promise<boolean> {
    const { connection } = dependencies;
    if (pending.status === 'confirmed_syncing') {
      if (!pending.totalSteps || pending.steps.length !== pending.totalSteps ||
          new Set(pending.steps.map(step => step.signature)).size !== pending.totalSteps ||
          pending.steps.some(step => !step.signature || step.status !== 'confirmed')) return false;
    } else {
      if (pending.status !== 'confirmation_unknown' && pending.status !== 'partially_complete') return false;
      const height = pending.preparedLastValidBlockHeight;
      if (!connection.getBlockHeight || height == null || !Number.isSafeInteger(height) || height <= 0) return false;
      const lastValid = Math.max(height, ...pending.steps.map(step => step.lastValidBlockHeight));
      const finalized = await withTimeout(connection.getBlockHeight('finalized'), reconcileTimeoutMs);
      if (!Number.isSafeInteger(finalized) || finalized <= lastValid) return false;
    }
    // Never release a still-pending signature or infer failure from an RPC error.
    const results = await withTimeout(Promise.all(pending.steps.map(step =>
      inspectSignature(connection, step.signature, 'finalized'))), reconcileTimeoutMs);
    return results.every((state, i) =>
      (state === 'confirmed' && pending.steps[i].status === 'confirmed') ||
      (state === 'failed' && pending.steps[i].status === 'onchain_failed') ||
      (state === 'missing' && pending.steps[i].status === 'confirmation_unknown'));
  }

  async function releaseReviewedHandoff(pending: MeteoraPendingExecution, isCurrentWallet: () => boolean) {
    const scope = recoveryScope(pending);
    if (activeWalletScopes.has(scope) || !isCurrentWallet()) return false;
    activeWalletScopes.set(scope, pending.intentId);
    try {
      const current = await pendingStore.get(pending);
      if (!current || JSON.stringify(current) !== JSON.stringify(pending) ||
          !await canReviewHandoff(current) || !isCurrentWallet()) return false;
      // Deliberately no receipt, success notification, continuation or replay.
      await pendingStore.remove(current);
      return true;
    } finally {
      activeWalletScopes.delete(scope);
    }
  }

  return {
    execute,
    recover,
    canReviewHandoff,
    releaseReviewedHandoff,
    activeIntentId() {
      return activeIntent;
    },
  };
}
