import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SecureClient } from '@polymarket/client';
import type { Signer } from '@/features/chain/chain.contract';
import { logChainEvent } from '@/features/chain/chain.debug';
import { legacyAllowed } from '@/features/polymarket/legacyDispatch';
import {
  activatePolymarketClient,
  disablePolymarketClient,
  getActivePolymarketClient,
  releasePolymarketClient,
  updatePolymarketStorage,
  waitForPolymarketStorage,
} from '@/features/polymarket/polymarket.client';

const ADDR = 'polymarket_polygon_address:';
const WALLET = 'polymarket_deposit_wallet_address:';
const MODE = 'polymarket_wallet_mode:';
const CHANGED = 'Wallet changed. Please try again.';
const RETRIES = [5_000, 15_000, 60_000];

function keys(address: string) {
  return [ADDR + address, WALLET + address, MODE + address];
}

// Previous releases used the exact case returned by Privy. Don't let a
// checksum-only change hide an enabled record or resurrect one after disable.
async function savedAddresses(address: string) {
  const suffix = ADDR + address.toLowerCase();
  return (await AsyncStorage.getAllKeys())
    .filter((key) => key.toLowerCase() === suffix)
    .map((key) => key.slice(ADDR.length));
}

async function enabledRecord(address: string) {
  await waitForPolymarketStorage(address);
  async function read(key: string) {
    const entries = await AsyncStorage.multiGet(keys(key));
    const [owner, wallet, mode] = entries.map((entry) => entry[1]);
    if (entries.every(([, value]) => value === null)) return undefined;
    return owner?.toLowerCase() === address.toLowerCase() && wallet?.trim() && mode === 'deposit_wallet'
      ? key : null;
  }
  const exact = await read(address);
  if (exact !== undefined) return exact;
  const [legacy] = await savedAddresses(address);
  return legacy ? read(legacy) : null;
}

// Inspect the complete cause chain before retrying a transport wrapper.
// A signing rejection inside a network error is still a signing rejection.
function transient(error: unknown) {
  const seen = new Set<unknown>();
  const queue = [error];
  let network = false;
  while (queue.length) {
    const value = queue.pop();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    const entry: Record<string, unknown> = typeof value === 'object' ? value as Record<string, unknown> : { message: value };
    const text = [entry.name, entry.message, entry.code, entry.status, entry.statusCode]
      .filter((field) => typeof field === 'string' || typeof field === 'number').join(' ');
    if (/\b(401|403|4001)\b|auth|api.?key|credential|forbidden|signing keys?|cancel|aborted|rejected|denied/i.test(text)) return false;
    if (/\b(ECONNRESET|ETIMEDOUT|ENETUNREACH)\b|network request failed|failed to fetch|fetch failed|connection (reset|timed? ?out)/i.test(text)) network = true;
    queue.push(entry.cause, entry.error, entry.response);
  }
  return network;
}

export interface RestoreView {
  session: PolymarketSession;
  client: SecureClient | null;
  loading: boolean;
}

/** One instance for one authenticated owner and normalized Polygon account. */
export class PolymarketSession {
  private signer: Signer | null = null;
  private foreground = false;
  private client: SecureClient | null = null;
  private operation: 'restore' | 'enable' | 'disable' | null = null;
  private generation = 0;
  private disposed = false;
  private stopped = false;
  private retries = 0;
  private retryAt = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly sdkSigner: Signer;
  readonly address: string;

  constructor(readonly owner: string, signer: Signer, private report: (state: RestoreView) => void) {
    this.address = signer.descriptor.address;
    // The SDK retains a signer even after React replaces Privy's request.
    // Never forward a stale client's calls to another account or session.
    const current = () => {
      if (!this.signer || this.disposed) throw new Error(CHANGED);
      return this.signer;
    };
    this.sdkSigner = {
      descriptor: signer.descriptor,
      getAddress: async () => current().getAddress(),
      signMessage: async (message) => current().signMessage(message),
      signTypedData: async (...args) => current().signTypedData(...args),
      signTransaction: async (tx) => current().signTransaction(tx),
      sendTransaction: async (tx) => current().sendTransaction(tx),
    };
  }

  matches(owner: string | null | undefined, address?: string) {
    return !this.disposed && this.owner === owner && this.address.toLowerCase() === address?.toLowerCase();
  }

  update(signer: Signer | null, foreground: boolean) {
    const eligible = this.eligible;
    this.signer = signer;
    this.foreground = foreground;
    if (eligible === this.eligible) return;
    if (!this.eligible) {
      this.cancelTimer();
      // A client may already be active while approvals or storage are
      // pending. Release that client, but keep an unfulfilled creation joinable.
      if (getActivePolymarketClient(this.address)) this.release();
      this.publish();
    } else if (this.operation) {
      this.publish();
    } else {
      this.resume();
    }
  }

  dispose() {
    this.disposed = true;
    this.signer = null;
    this.generation++;
    this.cancelTimer();
    this.release();
  }

  private get eligible() {
    return !!this.signer && this.foreground && !this.disposed;
  }

  private release() {
    this.client = null;
    void releasePolymarketClient(this.address);
  }

  private publish() {
    if (!this.disposed) this.report({
      session: this,
      client: this.eligible ? this.client : null,
      loading: this.eligible && !!this.operation,
    });
  }

  private cancelTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private resume() {
    if (!this.eligible || this.operation || this.client || this.stopped) return;
    const remaining = this.retryAt - Date.now();
    if (remaining > 0) {
      this.timer = setTimeout(() => { this.timer = undefined; this.resume(); }, remaining);
    } else {
      void this.connect('restore');
    }
  }

  private stop() {
    this.cancelTimer();
    this.stopped = true;
    this.generation++;
  }

  async enable(authenticateOnly = false) {
    if (!this.eligible) throw new Error(CHANGED);
    if (this.operation === 'disable' || this.operation === 'enable') throw new Error('Polymarket setup is busy.');
    this.stop();
    await this.connect('enable', authenticateOnly);
  }

  private async connect(mode: 'enable' | 'restore', authenticateOnly = false) {
    const manual = mode === 'enable';
    const generation = ++this.generation;
    const interrupted = new Error(CHANGED);
    const checkEligibility = () => {
      if (!this.eligible) throw interrupted;
    };
    let activated: SecureClient | undefined;
    const obsolete = () => generation !== this.generation
      || (activated !== undefined && getActivePolymarketClient(this.address) !== activated);
    const check = () => {
      if (obsolete()) throw interrupted;
      checkEligibility();
    };
    this.operation = mode;
    this.publish();
    try {
      const address = manual ? this.address : await enabledRecord(this.address);
      check();
      if (!address) {
        this.stopped = true;
        return;
      }
      const client = await activatePolymarketClient(this.sdkSigner, this.address, checkEligibility);
      activated = client;
      check();
      // Keep the session readable so Wallet can verify a previous grant.
      // A pending or unreadable approval must not trigger bulk setup again.
      if (manual && !authenticateOnly && await legacyAllowed(client, 'setup', client.account, AsyncStorage)) {
        check();
        await client.setupTradingApprovals();
      }
      check();
      await updatePolymarketStorage(this.address, async () => {
        check();
        const before = await AsyncStorage.multiGet(keys(address));
        check();
        await AsyncStorage.multiSet([
          [ADDR + address, address],
          [WALLET + address, client.account.wallet],
          [MODE + address, 'deposit_wallet'],
        ]);
        // Disconnect/logout may have arrived during the native call. Restore
        // the prior record under the same lock, before the next owner reads it.
        if (obsolete()) {
          const missing = before.filter(([, value]) => value === null).map(([key]) => key);
          const saved = before.flatMap(([key, value]): [string, string][] => value === null ? [] : [[key, value]]);
          if (missing.length) await AsyncStorage.multiRemove(missing);
          if (saved.length) await AsyncStorage.multiSet(saved);
          throw interrupted;
        }
      });
      check();
      this.client = client;
      this.stopped = false;
      this.retries = this.retryAt = 0;
    } catch (error) {
      if (generation === this.generation) {
        if (!this.client) this.release();
        if (manual) {
          this.stopped = !this.client;
        } else if (transient(error) && this.retries < RETRIES.length) {
          this.retryAt = Date.now() + RETRIES[this.retries++];
        } else if (error !== interrupted) {
          this.stopped = true;
        }
        logChainEvent('polymarket.' + mode, 'FAILED', { retry: !manual && !this.stopped });
      }
      if (manual) throw error;
    } finally {
      if (generation === this.generation) {
        this.operation = null;
        if (!this.eligible && this.client) this.release();
        this.publish();
        this.resume();
      }
    }
  }

  async disable() {
    if (this.disposed || this.operation === 'disable') throw new Error(CHANGED);
    this.stop();
    const client = this.client ?? getActivePolymarketClient(this.address);
    this.operation = 'disable';
    // The SDK invalidates the client even if revocation fails.
    this.client = null;
    this.publish();
    try {
      if (!client) {
        this.release();
        throw new Error('Polymarket is not active, so its API key could not be revoked.');
      }
      await disablePolymarketClient(this.address, client, async () => {
        const variants = await savedAddresses(this.address);
        await AsyncStorage.multiRemove([...new Set([this.address, ...variants])].flatMap(keys));
      });
    } finally {
      if (!this.disposed) {
        this.operation = null;
        this.publish();
      }
    }
  }
}
