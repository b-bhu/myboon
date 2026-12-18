/** Snapshot from the latest render. Login may resolve before the first one arrives. */
export type SolanaSetup = {
  owner: string | null;
  eligible: boolean;
  address: string | null;
  recorded: boolean;
  status: 'disconnected' | 'connecting' | 'reconnecting' | 'connected' | 'creating'
    | 'not-created' | 'error' | 'needs-recovery';
  create?: () => Promise<unknown>;
  reconnect?: () => Promise<unknown>;
  recover?: () => Promise<void>;
};

// The sheet, app-open repair and chain hooks can all request the same wallet.
const pending = new Map<string, Promise<void>>();
const creating = new Map<string, Promise<unknown>>();
const recovering = new Map<string, Promise<void>>();
const creatingEvm = new Map<string, Promise<string>>();

// The account sheet and app-open backfill use separate hook instances. A
// timeout releases the UI, but a retry must still join the original SDK call.
export function createEvmOnce(owner: string, create: () => Promise<string>): Promise<string> {
  const active = creatingEvm.get(owner);
  if (active) return active;
  const task = create().finally(() => creatingEvm.delete(owner));
  creatingEvm.set(owner, task);
  return task;
}

export function recoverEmbedded(owner: string, recover: () => Promise<void>): Promise<void> {
  const existing = recovering.get(owner);
  if (existing) return existing;
  const task = withWalletTimeout(recover()).catch(() => { throw new Error('Wallet recovery failed'); })
    .finally(() => recovering.delete(owner));
  recovering.set(owner, task);
  return task;
}

/** Bound SDK calls so an unavailable provider cannot trap a signed-in user. */
export async function withWalletTimeout<T>(task: Promise<T>, ms = 15000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Wallet setup timed out')), Math.max(0, ms));
  });
  return Promise.race([task, limit]).finally(() => clearTimeout(timer));
}

export async function ensureSolana(read: () => SolanaSetup, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 75));
  const timeout = () => new Error('Wallet setup timed out');
  while (!read().owner) {
    if (Date.now() >= deadline) throw timeout();
    await tick();
  }
  const owner = read().owner!;
  const existing = pending.get(owner);
  if (existing) return existing;

  let expired = false;
  const current = () => {
    const state = read();
    if (expired) throw timeout();
    if (state.owner !== owner) throw new Error('Account changed');
    if (!state.eligible) throw new Error('Reconnect your external wallet.');
    return state;
  };
  const run = async () => {
    let created = false;
    let reconnected = false;
    let recovered = false;
    while (true) {
      const state = current();
      if (state.address) return;
      if (state.status === 'needs-recovery' && !recovered) {
        if (!state.recover) throw new Error('Wallet recovery required');
        recovered = true;
        await recoverEmbedded(owner, state.recover);
        // Expo recovers the keys separately from connecting the provider.
        const latest = current();
        if (!latest.address && latest.reconnect) {
          try { await latest.reconnect(); }
          catch { throw new Error('Wallet recovery failed'); }
        }
      } else if (state.status === 'not-created' && !created && !state.recorded && state.create) {
        created = true;
        // Timing out the UI doesn't cancel the SDK create. A second
        // attempt must join it until it settles, even from another sheet.
        const task = creating.get(owner) ?? state.create().finally(() => creating.delete(owner));
        creating.set(owner, task);
        await task;
      } else if (!reconnected && !recovered && !created && state.reconnect &&
          (state.status === 'error' || (state.recorded &&
            (state.status === 'disconnected' || state.status === 'not-created' || state.status === 'connected')))) {
        reconnected = true;
        try {
          await state.reconnect();
        } catch (error) {
          // Expo updates status on the next render when a provider needs recovery.
          const code = (error as { code?: string })?.code;
          if (code !== 'embedded_wallet_needs_recovery' && !(code === 'embedded_wallet_does_not_exist' && !state.recorded)) {
            throw new Error('Could not restore wallet');
          }
        }
      }
      await tick();
    }
  };
  const task = withWalletTimeout(run(), deadline - Date.now()).finally(() => {
    expired = true;
    pending.delete(owner);
  });
  pending.set(owner, task);
  return task;
}
