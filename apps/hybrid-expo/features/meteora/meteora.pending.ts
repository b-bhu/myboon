export type MeteoraExecutionNetwork = 'mainnet-beta' | 'devnet';

export type MeteoraPendingStepStatus =
  | 'submitted'
  | 'confirmed'
  | 'onchain_failed'
  | 'confirmation_unknown';

export type MeteoraPendingStatus =
  | 'prepared'
  | 'submitted'
  | 'confirming'
  | 'confirmed_syncing'
  | 'partially_complete'
  | 'confirmation_unknown'
  | 'onchain_failed';

export interface MeteoraPendingStep {
  index: number;
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number;
  status: MeteoraPendingStepStatus;
  submittedAt: number;
  confirmedAt: number | null;
  explorerUrl: string;
  errorCode: string | null;
}

/**
 * Persistable execution metadata. This deliberately contains no serialized
 * transaction, wallet signature material, generated signer secret, or token
 * amount. Save before each handoff, even if the wallet never returns a signature.
 */
export interface MeteoraPendingExecution {
  version: 1;
  intentId: string;
  planId: string | null;
  previewId: string | null;
  walletAddress: string;
  network: MeteoraExecutionNetwork;
  poolAddress: string;
  action: string;
  resourceAddress: string | null;
  status: MeteoraPendingStatus;
  totalSteps: number;
  steps: MeteoraPendingStep[];
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  preparedBlockhash: string | null;
  preparedLastValidBlockHeight: number | null;
}

export interface MeteoraPendingStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

type PendingKey = Pick<MeteoraPendingExecution, 'intentId' | 'walletAddress' | 'network'>;

export interface MeteoraPendingStore {
  get(key: PendingKey): Promise<MeteoraPendingExecution | null>;
  list(walletAddress: string, network: MeteoraExecutionNetwork): Promise<MeteoraPendingExecution[]>;
  save(pending: MeteoraPendingExecution): Promise<void>;
  remove(key: PendingKey): Promise<void>;
  findActive(
    walletAddress: string,
    network: MeteoraExecutionNetwork,
  ): Promise<MeteoraPendingExecution | null>;
}

export type MeteoraWalletReadinessStatus =
  | 'wallet_preparing'
  | 'disconnected'
  | 'wallet_unsupported'
  | 'ready';

export interface MeteoraExecutionWallet<TTransaction = unknown> {
  connected: boolean;
  address: string | null;
  source?: 'privy' | 'mwa' | 'web' | 'e2e' | 'unknown';
  isPreparing?: boolean;
  sessionKey?: string;
  signAndSendTransaction?: (
    transaction: TTransaction,
  ) => Promise<string | { signature?: string | null }>;
}

export interface MeteoraWalletReadiness {
  status: MeteoraWalletReadinessStatus;
  canExecute: boolean;
  walletAddress: string | null;
  message: string;
  requirement: 'wait' | 'connect_wallet' | 'sign_and_send_transaction' | null;
}

export type MeteoraExecutionStage =
  | 'idle'
  | 'validation'
  | 'building'
  | 'simulating'
  | 'awaiting_wallet'
  | 'submitted'
  | 'confirming'
  | 'confirmed_syncing'
  | 'complete'
  | 'wallet_rejected'
  | 'expired_before_submit'
  | 'simulation_failed'
  | 'onchain_failed'
  | 'confirmation_unknown'
  | 'partially_complete'
  | 'unsupported'
  | 'failed';

export type MeteoraExecutionErrorCode =
  | 'DUPLICATE_ACTIVE_INTENT'
  | 'EXECUTION_UNSUPPORTED'
  | 'INVALID_REQUEST'
  | 'WALLET_PREPARING'
  | 'WALLET_DISCONNECTED'
  | 'WALLET_TX_UNSUPPORTED'
  | 'WALLET_CHANGED'
  | 'WALLET_REJECTED'
  | 'PREVIEW_EXPIRED'
  | 'BUILD_FAILED'
  | 'INVALID_TRANSACTION_PLAN'
  | 'MISSING_REQUIRED_SIGNER'
  | 'PENDING_PERSIST_FAILED'
  | 'SIMULATION_FAILED'
  | 'TX_SEND_FAILED'
  | 'BLOCKHASH_EXPIRED'
  | 'ONCHAIN_FAILED'
  | 'CONFIRMATION_UNKNOWN'
  | 'SYNC_PENDING'
  | 'SYNC_FAILED';

export interface MeteoraExecutionError {
  code: MeteoraExecutionErrorCode;
  message: string;
  retryable: boolean;
  cause?: unknown;
}

export interface MeteoraExecutionProgress {
  intentId: string;
  stage: MeteoraExecutionStage;
  currentStep: number;
  totalSteps: number;
  signatures: string[];
  explorerUrls: string[];
  message: string;
  error: MeteoraExecutionError | null;
  pending: MeteoraPendingExecution | null;
}

export interface MeteoraTransactionBundleLike<TTransaction = unknown, TSigner = unknown> {
  action: string;
  poolAddress: string;
  resourceAddress: string | null;
  transactions: TTransaction[];
  additionalSigners: TSigner[];
  planId?: string;
  previewId?: string;
  createdAt?: string;
  expiresAt?: string;
  steps?: readonly unknown[];
}

export interface MeteoraReconcileContext {
  intentId: string;
  network: MeteoraExecutionNetwork;
  walletAddress: string;
  poolAddress: string;
  action: string;
  resourceAddress: string | null;
  signatures: string[];
}

export interface MeteoraExecutionRequest<TTransaction = unknown, TSigner = unknown> {
  intentId: string;
  network: MeteoraExecutionNetwork;
  poolAddress: string;
  action: string;
  expiresAt?: string | number | Date | null;
  wallet: MeteoraExecutionWallet<TTransaction>;
  build: () => Promise<MeteoraTransactionBundleLike<TTransaction, TSigner>>;
  validate?: (
    bundle: MeteoraTransactionBundleLike<TTransaction, TSigner>,
  ) => void | Promise<void>;
  reconcile?: (context: MeteoraReconcileContext) => boolean | void | Promise<boolean | void>;
  onProgress?: (progress: MeteoraExecutionProgress) => void;
}

export interface MeteoraExecutionResult {
  intentId: string;
  status: MeteoraExecutionStage;
  signatures: string[];
  explorerUrls: string[];
  resourceAddress: string | null;
  pending: MeteoraPendingExecution | null;
  error: MeteoraExecutionError | null;
}

export interface MeteoraExecutionController<TTransaction = unknown, TSigner = unknown> {
  execute(request: MeteoraExecutionRequest<TTransaction, TSigner>): Promise<MeteoraExecutionResult>;
  recover(
    pending: MeteoraPendingExecution,
    options?: {
      inspectCreate?: (pending: MeteoraPendingExecution) => Promise<'visible' | 'expired_absent' | 'unknown'>;
      walletAddress?: string;
      network?: MeteoraExecutionNetwork;
      reconcile?: (context: MeteoraReconcileContext) => boolean | void | Promise<boolean | void>;
      onProgress?: (progress: MeteoraExecutionProgress) => void;
    },
  ): Promise<MeteoraExecutionResult>;
  activeIntentId(): string | null;
}

const INDEX_KEY = '@myboon/meteora/pending/v1/index';
const ITEM_PREFIX = '@myboon/meteora/pending/v1/item/';
const ACTIVE_PENDING_STATUSES = new Set<MeteoraPendingStatus>([
  'prepared',
  'submitted',
  'confirming',
  'confirmed_syncing',
  'partially_complete',
  'confirmation_unknown',
]);

function itemKey(intentId: string): string {
  return `${ITEM_PREFIX}${encodeURIComponent(intentId)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function finiteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function nullableNumber(value: unknown): value is number | null {
  return value === null || finiteInteger(value);
}

function isNetwork(value: unknown): value is MeteoraExecutionNetwork {
  return value === 'mainnet-beta' || value === 'devnet';
}

function isPendingStatus(value: unknown): value is MeteoraPendingStatus {
  return (
    value === 'prepared'
    || value === 'submitted'
    || value === 'confirming'
    || value === 'confirmed_syncing'
    || value === 'partially_complete'
    || value === 'confirmation_unknown'
    || value === 'onchain_failed'
  );
}

function isPendingStepStatus(value: unknown): value is MeteoraPendingStepStatus {
  return (
    value === 'submitted'
    || value === 'confirmed'
    || value === 'onchain_failed'
    || value === 'confirmation_unknown'
  );
}

function parsePendingStep(value: unknown): MeteoraPendingStep | null {
  if (!isRecord(value)) return null;
  if (
    !finiteInteger(value.index)
    || typeof value.signature !== 'string'
    || !value.signature
    || typeof value.blockhash !== 'string'
    || !value.blockhash
    || !finiteInteger(value.lastValidBlockHeight)
    || !isPendingStepStatus(value.status)
    || !finiteInteger(value.submittedAt)
    || !nullableNumber(value.confirmedAt)
    || typeof value.explorerUrl !== 'string'
    || !nullableString(value.errorCode)
  ) {
    return null;
  }

  return {
    index: value.index,
    signature: value.signature,
    blockhash: value.blockhash,
    lastValidBlockHeight: value.lastValidBlockHeight,
    status: value.status,
    submittedAt: value.submittedAt,
    confirmedAt: value.confirmedAt,
    explorerUrl: value.explorerUrl,
    errorCode: value.errorCode,
  };
}

export function parseMeteoraPendingExecution(value: unknown): MeteoraPendingExecution | null {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.steps)) return null;
  const steps = value.steps.map(parsePendingStep);
  if (steps.some((step) => step === null)) return null;
  if (
    typeof value.intentId !== 'string'
    || !value.intentId
    || !nullableString(value.planId)
    || !nullableString(value.previewId)
    || typeof value.walletAddress !== 'string'
    || !value.walletAddress
    || !isNetwork(value.network)
    || typeof value.poolAddress !== 'string'
    || !value.poolAddress
    || typeof value.action !== 'string'
    || !value.action
    || !nullableString(value.resourceAddress)
    || !isPendingStatus(value.status)
    || !finiteInteger(value.totalSteps)
    || value.totalSteps < 1
    || steps.length > value.totalSteps
    || steps.some((step, index) => step?.index !== index)
    || !finiteInteger(value.createdAt)
    || !finiteInteger(value.updatedAt)
    || !nullableNumber(value.expiresAt)
    || (value.preparedBlockhash !== undefined && !nullableString(value.preparedBlockhash))
    || (
      value.preparedLastValidBlockHeight !== undefined
      && !nullableNumber(value.preparedLastValidBlockHeight)
    )
  ) {
    return null;
  }

  return {
    version: 1,
    intentId: value.intentId,
    planId: value.planId,
    previewId: value.previewId,
    walletAddress: value.walletAddress,
    network: value.network,
    poolAddress: value.poolAddress,
    action: value.action,
    resourceAddress: value.resourceAddress,
    status: value.status,
    totalSteps: value.totalSteps,
    steps: steps as MeteoraPendingStep[],
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    expiresAt: value.expiresAt,
    preparedBlockhash: value.preparedBlockhash === undefined ? null : value.preparedBlockhash,
    preparedLastValidBlockHeight: value.preparedLastValidBlockHeight === undefined
      ? null
      : value.preparedLastValidBlockHeight,
  };
}

function parseIndex(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry.length > 0)) {
      return [...new Set(value)];
    }
  } catch { /* Corrupt metadata must never look like an idle wallet. */ }
  throw new Error('Cannot read the Meteora pending transaction index. Check wallet activity.');
}

export function createMemoryMeteoraPendingStorage(): MeteoraPendingStorage {
  const values = new Map<string, string>();
  return {
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async removeItem(key) {
      values.delete(key);
    },
  };
}

// Only a complete receipt tied to one resource can narrow the wallet lock.
// Prepared, unknown, partial, and unidentifiable transactions stay wallet-wide.
export function isPositionSyncOnly(entry: MeteoraPendingExecution): boolean {
  return entry.status === 'confirmed_syncing' && !!entry.resourceAddress?.trim()
    && entry.steps.length === entry.totalSteps && entry.totalSteps > 0
    && entry.steps.every(step => step.status === 'confirmed' && !!step.signature.trim())
    && new Set(entry.steps.map(step => step.signature)).size === entry.totalSteps;
}

// AsyncStorage doesn't provide a read-modify-write primitive. Serialize the
// short storage operations across controllers, never the RPCs or wallet calls.
let writes = Promise.resolve();
function serialize<T>(operation: () => Promise<T>) {
  const next = writes.then(operation);
  writes = next.then(() => {}, () => {});
  return next;
}

function scopeKey(walletAddress: string, network: MeteoraExecutionNetwork) {
  return '@myboon/meteora/pending/v2/' + network + '/' + walletAddress.trim();
}

export function createMeteoraPendingStore(
  storage: MeteoraPendingStorage = createMemoryMeteoraPendingStorage(),
): MeteoraPendingStore {
  const unreadable = () => new Error('Cannot read a pending Meteora transaction. Check wallet activity.');

  async function read(key: string): Promise<MeteoraPendingExecution[]> {
    const raw = await storage.getItem(key);
    if (raw === null) return [];
    try {
      const entries: unknown = JSON.parse(raw);
      if (!Array.isArray(entries)) throw unreadable();
      const ids = new Set<string>();
      return entries.map(value => {
        const entry = parseMeteoraPendingExecution(value);
        if (!entry || scopeKey(entry.walletAddress, entry.network) !== key || ids.has(entry.intentId)) throw unreadable();
        ids.add(entry.intentId);
        return entry;
      });
    } catch { throw unreadable(); }
  }

  async function write(key: string, entries: MeteoraPendingExecution[]) {
    if (entries.length) await storage.setItem(key, JSON.stringify(entries));
    else await storage.removeItem(key);
  }

  async function migrate() {
    const ids = parseIndex(await storage.getItem(INDEX_KEY));
    for (const id of ids) {
      const raw = await storage.getItem(itemKey(id));
      if (raw === null) continue; // A completed v1 item may have been removed before its index update.
      let entry: MeteoraPendingExecution | null;
      try { entry = parseMeteoraPendingExecution(JSON.parse(raw)); } catch { throw unreadable(); }
      // An unreadable legacy record has no trustworthy wallet scope. Fail closed.
      if (!entry || entry.intentId !== id) throw unreadable();
      if (ACTIVE_PENDING_STATUSES.has(entry.status)) {
        const key = scopeKey(entry.walletAddress, entry.network);
        const entries = await read(key);
        if (!entries.some(item => item.intentId === id)) await write(key, [...entries, entry]);
      }
      // Copy first. An interruption before or after deletion can be retried safely.
      await storage.removeItem(itemKey(id));
    }
    if (ids.length) await storage.removeItem(INDEX_KEY);
  }

  return {
    async get({ intentId, walletAddress, network }) {
      return (await this.list(walletAddress, network)).find(item => item.intentId === intentId) ?? null;
    },

    async list(walletAddress, network) {
      return serialize(async () => {
        await migrate();
        const entries = await read(scopeKey(walletAddress, network));
        return entries.sort((a, b) => Number(isPositionSyncOnly(a)) - Number(isPositionSyncOnly(b))
          || b.updatedAt - a.updatedAt);
      });
    },

    async save(pending) {
      const safe = parseMeteoraPendingExecution(pending);
      if (!safe) throw new Error('Refused to persist invalid Meteora pending metadata');
      if (!ACTIVE_PENDING_STATUSES.has(safe.status)) return this.remove(safe);
      return serialize(async () => {
        await migrate();
        const key = scopeKey(safe.walletAddress, safe.network);
        const entries = await read(key);
        await write(key, [...entries.filter(item => item.intentId !== safe.intentId), safe]);
      });
    },

    async remove({ intentId, walletAddress, network }) {
      return serialize(async () => {
        await migrate();
        const key = scopeKey(walletAddress, network);
        const entries = await read(key);
        await write(key, entries.filter(item => item.intentId !== intentId));
      });
    },

    async findActive(walletAddress, network) {
      return (await this.list(walletAddress, network))[0] ?? null;
    },
  };
}
