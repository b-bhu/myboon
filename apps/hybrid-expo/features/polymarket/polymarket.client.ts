import * as SecureStore from 'expo-secure-store';
import type { SecureClient } from '@polymarket/client';
import type { Signer } from '@/features/chain/chain.contract';
import { createPolymarketSecureClient } from './polymarket.signing';

type ApiKeyCreds = SecureClient['credentials'];

let active: { address: string; client: SecureClient } | null = null;
// A release invalidates *this* creation, even if a later session uses the same EOA.
let pending: { address: string; promise: Promise<SecureClient> } | null = null;

// Native writes cannot be cancelled once dispatched. Keep same-address writes
// ordered across release/reconnect and wait for revocation before reading keys.
const mutations = new Map<string, Promise<void>>();
export async function waitForPolymarketStorage(address: string) {
  await mutations.get(normalizedAddress(address));
}

export async function updatePolymarketStorage(address: string, write: () => Promise<void>): Promise<void> {
  const key = normalizedAddress(address);
  const work = (mutations.get(key) ?? Promise.resolve()).then(write);
  const done = work.catch(() => {});
  mutations.set(key, done);
  try {
    await work;
  } finally {
    if (mutations.get(key) === done) mutations.delete(key);
  }
}

const listeners = new Set<(snapshot: { address: string; client: SecureClient } | null) => void>();
let lifecycleConsumers = 0;

function notifyListeners(): void {
  listeners.forEach((listener) => listener(active));
}

function normalizedAddress(address: string): string {
  return address.toLowerCase();
}

function credentialsKey(address: string): string {
  return `predict_clob_credentials_${normalizedAddress(address).replace(/^0x/u, '')}`;
}

function isCredentials(value: unknown): value is ApiKeyCreds {
  if (!value || typeof value !== 'object') return false;
  const creds = value as Record<string, unknown>;
  return typeof creds.key === 'string' && creds.key.length > 0
    && typeof creds.secret === 'string' && creds.secret.length > 0
    && typeof creds.passphrase === 'string' && creds.passphrase.length > 0;
}

async function readCredentials(address: string): Promise<ApiKeyCreds | undefined> {
  const raw = await SecureStore.getItemAsync(credentialsKey(address));
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isCredentials(parsed)) return parsed;
  } catch {
    // Ignore corrupt data. Only a current, validated client may replace it.
  }
  return undefined;
}

async function storeCredentials(address: string, credentials: ApiKeyCreds): Promise<void> {
  await SecureStore.setItemAsync(credentialsKey(address), JSON.stringify(credentials));
}

async function closeClient(client: SecureClient): Promise<void> {
  await client.closeSubscriptions().catch(() => {});
}

export function getActivePolymarketClient(address?: string | null): SecureClient | null {
  if (!active) return null;
  return !address || active.address === normalizedAddress(address) ? active.client : null;
}

export function subscribePolymarketClient(
  listener: (snapshot: { address: string; client: SecureClient } | null) => void,
): () => void {
  listeners.add(listener);
  listener(active);
  return () => listeners.delete(listener);
}

/** Release transient SDK resources when the final Polymarket lifecycle owner unmounts. */
export function retainPolymarketClientLifecycle(): () => void {
  lifecycleConsumers++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lifecycleConsumers = Math.max(0, lifecycleConsumers - 1);
    if (lifecycleConsumers === 0) void releasePolymarketClient();
  };
}

export async function activatePolymarketClient(
  signer: Signer,
  address: string,
  checkEligibility?: () => void,
): Promise<SecureClient> {
  const key = normalizedAddress(address);
  if (active?.address === key) return active.client;
  if (pending?.address === key) return pending.promise;
  if (active) void releasePolymarketClient();

  function checkCurrent() {
    if (pending?.promise !== creation) {
      throw new Error('Polymarket wallet changed while the account was connecting.');
    }
    checkEligibility?.();
  }
  const creation: Promise<SecureClient> = (async () => {
    await mutations.get(key);
    checkCurrent();
    const credentials = await readCredentials(key);
    checkCurrent();
    const client = await createPolymarketSecureClient(signer, address, credentials);
    try {
      checkCurrent();
      if (normalizedAddress(client.account.signer) !== key) {
        throw new Error('Polymarket authenticated a different signer. Reconnect and try again.');
      }
      // Stable SDK WalletType.DEPOSIT_WALLET is 3. Never accept an EOA/Safe.
      if (client.account.walletType !== 3) {
        throw new Error('Polymarket did not resolve a Deposit Wallet for this signer.');
      }
      await updatePolymarketStorage(key, async () => {
        checkCurrent();
        await storeCredentials(key, client.credentials);
        try {
          checkCurrent();
        } catch (error) {
          // An in-flight native write outlived its owner. Undo it before
          // any later session for this address reads or replaces this key.
          if (credentials) await storeCredentials(key, credentials);
          else await SecureStore.deleteItemAsync(credentialsKey(key));
          throw error;
        }
      });
      checkCurrent();
    } catch (error) {
      await closeClient(client);
      throw error;
    }
    active = { address: key, client };
    notifyListeners();
    return client;
  })();

  pending = { address: key, promise: creation };
  try {
    return await creation;
  } finally {
    if (pending?.promise === creation) pending = null;
  }
}

export async function releasePolymarketClient(address?: string | null): Promise<void> {
  const key = address ? normalizedAddress(address) : null;
  if (!key || pending?.address === key) pending = null;
  if (!active || (key && active.address !== key)) return;
  const previous = active;
  active = null;
  notifyListeners();
  await closeClient(previous.client);
}

export async function disablePolymarketClient(
  address: string,
  expectedClient?: SecureClient | null,
  forget?: () => Promise<void>,
): Promise<void> {
  const key = normalizedAddress(address);
  const client = active?.address === key ? active.client : null;
  if (!client || (expectedClient && expectedClient !== client)) {
    throw new Error('Polymarket is not active, so its API key could not be revoked. Reopen Polymarket and try again.');
  }

  await updatePolymarketStorage(key, async () => {
    // Only explicit disconnect revokes. On failure retain both the usable
    // client and its credentials. A subsequent session waits for this result.
    await client.endAuthentication();
    if (active?.client === client) {
      active = null;
      notifyListeners();
    }
    await SecureStore.deleteItemAsync(credentialsKey(address));
    await forget?.();
  });
}
