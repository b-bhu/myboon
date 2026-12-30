import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { Signer } from '@/features/chain/chain.contract';
import * as contract from '@/features/chain/chain.contract';
import * as resolution from '@/features/chain/chain.resolution';
import * as signers from '@/features/chain/chain.signers';
import type { PolymarketWallet } from './usePolymarketWallet';
import * as legacy from '@/features/polymarket/legacyDispatch';
import { createOperationGuard } from '@/features/polymarket/operationGuard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const A = '0x' + 'Aa'.repeat(20);
const B = '0x' + 'Bb'.repeat(20);
const deposit = '0x' + 'd'.repeat(40);
const auth = new Error('Could not authorize the builder-authenticated request');
const transient = new Error('Network request failed');
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

const code = new Map<string, string>();
function harness(env: Record<string, string> = {}) {
  const saved = new Map<string, string>();
  const credentials = new Map<string, string>();
  const writes: string[] = [];
  const closed: number[] = [];
  const approvals: number[] = [];
  const revoked: number[] = [];
  const created: Signer[] = [];
  const states: PolymarketWallet[] = [];
  const published: number[] = [];
  const events: unknown[] = [];
  const calls: number[] = [];
  let now = 0;
  const timers = new Map<number, { due: number; run: () => void }>();
  let timerId = 0;
  const changes = new Set<(next: string) => void>();
  const appState = {
    currentState: 'active',
    addEventListener(_: string, fn: (next: string) => void) {
      changes.add(fn);
      return { remove: () => changes.delete(fn) };
    },
  };
  const config = {
    owner: 'alice' as string | null,
    address: A as string | null,
    hydrated: true,
    activated: true,
    replaceSolana: false,
    replaceEvm: false,
    requestVersion: 0,
    read: async () => {},
    secureWrite: async () => {},
    save: async () => {},
    create: async (_id: number) => {},
    approve: async () => {},
    revoke: async () => {},
    shutdown: async () => {},
    walletType: 3,
    signerOverride: '',
  };
  const save = (address: string) => {
    saved.set('polymarket_polygon_address:' + address, address);
    saved.set('polymarket_deposit_wallet_address:' + address, 'old-wallet');
    saved.set('polymarket_wallet_mode:' + address, 'deposit_wallet');
  };
  save(A);
  save(B);

  const solana = async () => 'solana';
  const request = (version: number) => async () => { calls.push(version); return 'fake-signature'; };
  const stable = request(0);
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': { AppState: appState },
    '@/hooks/useWallet': { useWallet: () => ({
      signMessage: config.replaceSolana ? () => solana() : solana,
    }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({
      isPrivyUser: !!config.owner, isReady: true, userId: config.owner,
    }) },
    '@/features/chain/usePrivyEvmWallet': { usePrivyEvmWallet: () => ({
      isProvisioned: !!config.address, address: config.address,
      request: config.replaceEvm ? request(config.requestVersion) : stable,
      provision: () => assert.fail('Automatic provisioning'),
    }) },
    '@/features/chain/activation': { useChainActivation: () => ({
      activation: { evm: config.activated }, isHydrated: config.hydrated,
      activate: () => assert.fail('Automatic activation'),
    }) },
    '@/features/chain/chain.debug': { logChainState() {}, logChainEvent: (...args: unknown[]) => events.push(args) },
    '@/features/chain/chain.contract': contract,
    '@/features/chain/chain.resolution': resolution,
    '@/features/chain/chain.signers': signers,
    '@/features/polymarket/legacyDispatch': legacy,
    '@react-native-async-storage/async-storage': {
      getItem: async (key: string) => saved.get(key) ?? null,
      getAllKeys: async () => [...saved.keys()],
      multiGet: async (keys: string[]) => {
        const values = keys.map((key) => [key, saved.get(key) ?? null]);
        await config.read();
        return values;
      },
      multiSet: async (pairs: [string, string][]) => {
        await config.save();
        pairs.forEach(([k, v]) => saved.set(k, v));
      },
      multiRemove: async (keys: string[]) => keys.forEach((k) => saved.delete(k)),
    },
    'expo-secure-store': {
      getItemAsync: async (k: string) => credentials.get(k) ?? null,
      setItemAsync: async (k: string, raw: string) => {
        await config.secureWrite();
        writes.push(JSON.parse(raw).key);
        credentials.set(k, raw);
      },
      deleteItemAsync: async (k: string) => credentials.delete(k),
    },
    './polymarket.signing': {
      createPolymarketSecureClient: async (signer: Signer, address: string) => {
        const id = created.push(signer);
        await config.create(id);
        let ended = false;
        return {
          id,
          get account() {
            if (ended) throw new Error('This client has ended authentication and can no longer be used.');
            return { signer: config.signerOverride || address, walletType: config.walletType, wallet: deposit };
          },
          credentials: { key: 'key-' + id, secret: 'fake-secret', passphrase: 'fake-passphrase' },
          closeSubscriptions: async () => { closed.push(id); },
          setupTradingApprovals: async () => { approvals.push(id); await config.approve(); },
          endAuthentication: async () => {
            revoked.push(id);
            // SDK 0.12.0 ends the lifecycle before awaiting socket shutdown, even on error.
            try { await config.revoke(); } finally { ended = true; await config.shutdown(); }
          },
        };
      },
    },
  };

  function load(name: string, file: string) {
    if (!code.has(file)) {
      code.set(file, ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      }).outputText);
    }
    const exports = {};
    runInNewContext(code.get(file)!, {
      exports, process: { env }, Date: { now: () => now },
      setTimeout(run: () => void, ms: number) { timers.set(++timerId, { due: now + ms, run }); return timerId; },
      clearTimeout(id: number) { timers.delete(id); },
      require(key: string) { assert.ok(key in modules, key); return modules[key]; },
    });
    modules[name] = exports;
    return exports;
  }

  load('@/features/chain/useChainSigner', '../features/chain/useChainSigner.ts');
  const sdk = load('@/features/polymarket/polymarket.client', '../features/polymarket/polymarket.client.ts') as typeof import('@/features/polymarket/polymarket.client');
  sdk.subscribePolymarketClient((next) => { if (next) published.push((next.client as unknown as {id: number}).id); });
  load('./polymarketRestore', './polymarketRestore.ts');
  const wallet = load('wallet', './usePolymarketWallet.ts') as typeof import('./usePolymarketWallet');
  let tree: ReactTestRenderer;
  function Probe() {
    states.push(wallet.usePolymarketWallet());
    return null;
  }
  const element = () => React.createElement(wallet.PolymarketWalletProvider, null, React.createElement(Probe));
  return {
    config, created, calls, states, published, events, approvals, closed, revoked, writes, timers,
    saved, credentials, appState, sdk,
    get current() { return states.at(-1)!; },
    async mount() { await act(async () => { tree = create(element()); }); },
    async render() { await act(async () => tree.update(element())); },
    async unmount() { await act(async () => tree.unmount()); },
    async foreground(state: string) {
      await act(async () => {
        appState.currentState = state;
        changes.forEach((fn) => fn(state));
      });
    },
    async tick(ms: number) {
      now += ms;
      await act(async () => {
        for (const [id, timer] of timers) {
          if (timer.due <= now) { timers.delete(id); timer.run(); }
        }
      });
    },
  };
}

for (const key of ['replaceSolana', 'replaceEvm'] as const) {
  test('authorization failure settles despite ' + key, async () => {
    const h = harness();
    const cap = deferred();
    h.config[key] = true;
    h.config.create = async (id) => {
      if (id > 3) return cap.promise; // Cap the original infinite loop.
      throw Object.assign(new Error('Network request failed fake-secret'), { cause: auth });
    };
    await h.mount();
    assert.equal(h.created.length, 1);
    assert.equal(h.current.isLoading, false);
    assert.equal(h.current.isReady, false);
    assert.equal(h.current.tradingAddress, null);
    assert.doesNotMatch(JSON.stringify(h.events), /fake-secret/);
    h.config.address = A.toLowerCase();
    await h.render();
    h.config.hydrated = false;
    await h.render();
    h.config.hydrated = true;
    await h.render();
    for (let i = 0; i < 2; i++) {
      await h.foreground('background');
      await h.foreground('active');
      await h.tick(90_000);
    }
    assert.equal(h.created.length, 1);
    assert.deepEqual(h.approvals, []);
    h.config.create = async () => {};
    await act(async () => h.current.enable());
    assert.deepEqual(h.approvals, [2]);
    assert.equal(h.current.tradingAddress, deposit);
    await h.unmount();
  });
}

test('ready account reuses the SDK, signs with the latest request, and restores after a real release', async () => {
  const h = harness();
  h.config.replaceEvm = true;
  h.config.replaceSolana = true;
  h.config.address = A.toLowerCase(); // Persisted keys use checksum casing.
  h.appState.currentState = 'background';
  await h.mount();
  assert.equal(h.created.length, 0);
  await h.foreground('active');
  assert.equal(h.current.isReady, true);
  assert.equal(h.saved.get('polymarket_deposit_wallet_address:' + A), deposit);
  h.config.requestVersion = 1;
  h.config.address = A;
  await h.render();
  await h.foreground('active');
  await h.created[0].signMessage('test');
  assert.deepEqual(h.calls, [1]);
  assert.deepEqual(h.published, [1]);
  assert.deepEqual(h.closed, []);
  await h.foreground('inactive');
  await h.foreground('background');
  assert.deepEqual(h.closed, [1]);
  assert.equal(h.current.client, null);
  await h.foreground('active');
  assert.deepEqual(h.published, [1, 2]);
  assert.deepEqual(h.approvals, []);
  await h.unmount();
  assert.deepEqual(h.closed, [1, 2]);
});

test('missing, disabled, mismatched, signed-out or dormant records never create a client', async () => {
  for (const state of ['missing', 'disabled', 'mismatch', 'logged out', 'dormant']) {
    const h = harness();
    if (state === 'missing') h.saved.clear();
    if (state === 'disabled') h.saved.set('polymarket_wallet_mode:' + A, 'disabled');
    if (state === 'mismatch') h.saved.set('polymarket_polygon_address:' + A, B);
    if (state === 'logged out') h.config.owner = null;
    if (state === 'dormant') h.config.activated = false;
    await h.mount();
    await h.foreground('background');
    await h.foreground('active');
    assert.equal(h.created.length, 0, state);
    assert.equal(h.current.isReady, false, state);
    assert.equal(h.current.isLoading, false, state);
    assert.equal(h.current.tradingAddress, null, state);
    await h.unmount();
  }
});

test('resume while a creation is pending joins that work and never requests approvals', async () => {
  const h = harness();
  const pending = deferred();
  h.config.create = () => pending.promise;
  await h.mount();
  await h.foreground('background');
  await h.foreground('active');
  await h.foreground('active');
  assert.equal(h.created.length, 1);
  assert.equal(h.current.isLoading, true);
  await act(async () => pending.resolve());
  assert.equal(h.current.isReady, true);
  assert.deepEqual(h.approvals, []);
  assert.deepEqual(h.writes, ['key-1']);
  assert.deepEqual(h.published, [1]);
  await h.unmount();
});

test('known network errors wait 5, 15 and 60 seconds before stopping, with manual recovery', async () => {
  const h = harness();
  h.config.create = async () => { throw transient; };
  await h.mount();
  for (const [index, delay] of [5_000, 15_000, 60_000].entries()) {
    assert.equal(h.current.isLoading, false);
    await h.tick(delay - 1);
    assert.equal(h.created.length, index + 1);
    await h.tick(1);
    assert.equal(h.created.length, index + 2);
  }
  await h.foreground('background');
  await h.foreground('active');
  await h.tick(90_000);
  assert.equal(h.created.length, 4);
  assert.equal(h.timers.size, 0);
  h.config.create = async () => {};
  await act(async () => h.current.enable());
  assert.equal(h.current.isReady, true);
  assert.deepEqual(h.approvals, [5]);
  await h.unmount();
});

test('delays survive duplicate resume, readiness churn, and background without resetting the budget', async () => {
  const h = harness();
  h.config.create = async (id) => { if (id < 3) throw transient; };
  await h.mount();
  await h.tick(2_000);
  await h.foreground('inactive');
  assert.equal(h.timers.size, 0);
  await h.foreground('active');
  await h.foreground('active');
  await h.tick(2_999);
  assert.equal(h.created.length, 1);
  await h.tick(1);
  h.config.hydrated = false;
  await h.render();
  assert.equal(h.timers.size, 0);
  await h.tick(7_000);
  h.config.hydrated = true;
  await h.render();
  await h.tick(7_999);
  assert.equal(h.created.length, 2);
  await h.tick(1);
  assert.equal(h.current.isReady, true);
  assert.deepEqual(h.approvals, []);
  await h.tick(90_000);
  assert.equal(h.created.length, 3);
  await h.unmount();
});

test('manual setup, disconnect and unmount each cancel delayed retries', async () => {
  for (const action of ['manual', 'disconnect', 'unmount']) {
    const h = harness();
    h.config.create = async () => { throw transient; };
    await h.mount();
    assert.equal(h.timers.size, 1);
    h.config.create = async () => {};
    if (action === 'manual') await act(async () => h.current.enable());
    if (action === 'disconnect') await act(async () => { await assert.rejects(h.current.disable(), /not active/); });
    if (action === 'unmount') await h.unmount();
    assert.equal(h.timers.size, 0);
    await h.tick(90_000);
    assert.equal(h.created.length, action === 'manual' ? 2 : 1);
    if (action !== 'unmount') await h.unmount();
  }
});

test('auth, cancellation and unknown errors cannot be retried via a transport wrapper or foreground', async () => {
  for (const error of [
    new Error('Something unexpected'), { retryable: true },
    { message: 'Network request failed', cause: { response: { status: 401 } } },
    new Error('Network request failed', { cause: new Error('Authentication failed') }),
    new Error('Network request failed', { cause: new Error('Invalid API key') }),
    { code: 'ECONNRESET', cause: { code: 'INVALID_CREDENTIALS' } },
    { code: 'ECONNRESET', cause: { statusCode: 403 } },
    { message: 'fetch failed', cause: { message: 'No valid authorization keys or user signing keys available' } },
    { code: 'ETIMEDOUT', cause: { code: 4001 } },
    { code: 'ECONNRESET', cause: { message: 'User cancelled' } },
  ]) {
    const h = harness();
    h.config.create = async () => { throw error; };
    await h.mount();
    await h.foreground('inactive');
    await h.foreground('active');
    await h.tick(100_000);
    assert.equal(h.created.length, 1);
    assert.equal(h.current.isLoading, false);
    assert.equal(h.timers.size, 0);
    h.config.owner = null;
    await h.render();
    h.config.create = async () => {};
    h.config.owner = 'alice';
    await h.render();
    assert.deepEqual(h.published, [2]);
    await h.unmount();
  }
});

test('obsolete storage read cannot attach after A → B → A, even for the same owner', async () => {
  const h = harness();
  const first = deferred();
  h.config.read = () => first.promise;
  await h.mount();
  h.config.read = async () => {};
  h.config.address = B;
  await h.render();
  h.config.address = A;
  await h.render();
  await act(async () => first.resolve());
  assert.deepEqual(h.published, [1, 2]);
  assert.deepEqual(h.closed, [1]);
  assert.equal(h.current.polygonAddress, A);
  assert.equal(h.current.client, h.sdk.getActivePolymarketClient(A));
  assert.equal(h.current.isReady, true);
  await h.unmount();
});

test('outdated SDK creation cannot erase its replacement or publish old credentials after A → B → A', async () => {
  const h = harness();
  const first = deferred(), last = deferred();
  h.config.create = async (id) => {
    if (id === 1) await first.promise;
    if (id === 3) await last.promise;
  };
  await h.mount();
  h.config.address = B;
  await h.render();
  assert.deepEqual(h.published, [2]);
  h.config.address = A;
  await h.render();
  await act(async () => first.resolve());
  assert.equal(h.current.isLoading, true);
  assert.equal(h.current.client, null);
  const join = h.sdk.activatePolymarketClient(h.created[2], A);
  await act(async () => last.resolve());
  assert.equal(await join, h.current.client);
  assert.deepEqual(h.published, [2, 3]);
  assert.deepEqual(h.closed, [2, 1]);
  assert.deepEqual(h.writes, ['key-2', 'key-3']);
  await assert.rejects(h.created[0].signMessage('old'), /Wallet changed/);
  await h.unmount();
});

test('same-address logout, disable and unmount invalidate an outstanding creation', async () => {
  for (const action of ['logout', 'disable', 'unmount', 'new owner']) {
    const h = harness();
    const first = deferred();
    h.config.create = async (id) => { if (id === 1) await first.promise; };
    await h.mount();
    if (action === 'logout') {
      h.config.owner = null;
      await h.render();
      h.config.owner = 'alice';
      await h.render();
    } else if (action === 'new owner') {
      h.config.owner = 'bob';
      await h.render();
    } else if (action === 'disable') {
      await act(async () => { await assert.rejects(h.current.disable(), /not active/); });
    } else {
      await h.unmount();
    }
    await act(async () => first.resolve());
    const restored = action === 'logout' || action === 'new owner';
    assert.deepEqual(h.writes, restored ? ['key-2'] : []);
    assert.deepEqual(h.published, restored ? [2] : []);
    assert.deepEqual(h.closed, [1]);
    if (action !== 'unmount') await h.unmount();
  }
});

test('disable revokes first, retaining credentials on failure and clearing every casing on success', async () => {
  const h = harness();
  h.config.address = A.toLowerCase();
  await h.mount();
  const shutdown = deferred();
  const credentials = [...h.credentials];
  h.config.revoke = async () => { throw auth; };
  h.config.shutdown = () => shutdown.promise;
  let disable!: Promise<void>;
  await act(async () => { disable = h.current.disable(); });
  await h.render(); // The SDK has ended the client but is still closing sockets.
  assert.equal(h.sdk.getActivePolymarketClient(A), null);
  assert.equal(h.current.client, null);
  assert.equal(h.current.isLoading, true);
  await act(async () => { shutdown.resolve(); await assert.rejects(disable, auth); });
  assert.equal(h.current.isReady, false);
  assert.equal(h.current.isLoading, false);
  assert.equal(h.current.tradingAddress, null);
  assert.deepEqual([...h.credentials], credentials);
  assert.equal(h.saved.get('polymarket_wallet_mode:' + A), 'deposit_wallet');
  await h.foreground('background');
  await h.foreground('active');
  await h.tick(100_000);
  assert.equal(h.created.length, 1);
  await act(async () => h.current.enable());
  assert.deepEqual(h.approvals, [2]);
  assert.equal(h.current.isReady, true);
  h.config.revoke = async () => {};
  await act(async () => h.current.disable());
  assert.deepEqual(h.revoked, [1, 2]);
  assert.equal(h.current.isReady, false);
  assert.equal(h.credentials.size, 0);
  assert.equal(h.saved.get('polymarket_wallet_mode:' + A), undefined);
  assert.equal(h.saved.get('polymarket_wallet_mode:' + B), 'deposit_wallet');
  await h.foreground('background');
  await h.foreground('active');
  assert.deepEqual(h.published, [1, 2]);
  await h.unmount();
});

test('background releases an activated client during a delayed save, even if resume wins the race', async () => {
  const h = harness();
  const save = deferred();
  h.config.save = () => save.promise;
  await h.mount();
  assert.deepEqual(h.published, [1]);
  assert.equal(h.current.isLoading, true);
  await h.foreground('background');
  assert.equal(h.sdk.getActivePolymarketClient(A), null);
  assert.deepEqual(h.closed, [1]);
  await h.foreground('active');
  assert.equal(h.current.client, null);
  await act(async () => save.resolve());
  assert.deepEqual(h.published, [1, 2]);
  assert.deepEqual(h.closed, [1]);
  assert.equal(h.current.client, h.sdk.getActivePolymarketClient(A));
  assert.equal(h.current.isReady, true);
  assert.deepEqual(h.approvals, []);
  await h.unmount();
});

test('after rollback a pending grant permits authentication and status reads without bulk setup', async () => {
  const h = harness();
  h.saved.clear();
  const journal = createOperationGuard({
    getItem: async key => h.saved.get(key) ?? null,
    setItem: async (key, value) => { h.saved.set(key, value); },
  }, () => true);
  const owner = { signer: A, wallet: deposit };
  await journal.start({ kind: 'setup', subject: 'allowance', owner }, null, () => true, async request => {
    await request.beforeDispatch();
    return 'pending';
  });
  await h.mount();
  await act(async () => h.current.enable());
  assert.equal(h.current.isReady, true);
  assert.deepEqual(h.approvals, []);
  assert.equal((await journal.list(owner))[0].state, 'pending');
  await h.unmount();
});

test('preview manual authentication and subsequent restore never grant approvals, even after release', async () => {
  const h = harness({ EXPO_PUBLIC_POLYMARKET_PREVIEW: '1', EXPO_PUBLIC_POLYMARKET_OPERATIONS: '1' });
  h.saved.clear();
  await h.mount();
  await act(async () => h.current.enable());
  assert.equal(h.current.isReady, true);
  await h.foreground('inactive');
  await h.foreground('active');
  assert.equal(h.current.isReady, true);
  assert.deepEqual(h.approvals, []);
  await h.unmount();
});

test('background during manual approvals releases subscriptions and cannot install the closed client', async () => {
  const h = harness();
  h.saved.clear();
  await h.mount();
  const approvals = deferred();
  h.config.approve = () => approvals.promise;
  let enable!: Promise<void>;
  await act(async () => { enable = h.current.enable(); });
  await h.foreground('inactive');
  assert.equal(h.sdk.getActivePolymarketClient(A), null);
  assert.deepEqual(h.closed, [1]);
  await h.foreground('active');
  await act(async () => { approvals.resolve(); await assert.rejects(enable, /Wallet changed/); });
  assert.equal(h.current.isReady, false);
  assert.equal(h.current.isLoading, false);
  assert.equal(h.saved.size, 0);
  assert.deepEqual(h.approvals, [1]);
  assert.deepEqual(h.published, [1]);
  await h.unmount();
});

test('invalid signer or wallet type cannot be cached or published', async () => {
  for (const invalid of ['signer', 'walletType']) {
    const h = harness();
    if (invalid === 'signer') h.config.signerOverride = B;
    else h.config.walletType = 2;
    await h.mount();
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.published, []);
    assert.deepEqual(h.closed, [1]);
    assert.equal(h.current.isLoading, false);
    await h.unmount();
  }
});

test('a client resolving while backgrounded closes without publishing, then restores on resume', async () => {
  const h = harness();
  const first = deferred();
  h.config.create = async (id) => { if (id === 1) await first.promise; };
  await h.mount();
  await h.foreground('background');
  await act(async () => first.resolve());
  assert.deepEqual(h.closed, [1]);
  assert.deepEqual(h.published, []);
  assert.deepEqual(h.writes, []);
  assert.equal(h.current.isLoading, false);
  await h.foreground('active');
  assert.deepEqual(h.published, [2]);
  await h.unmount();
});

test('a native credential write cannot leak into a replacement session', async () => {
  const h = harness();
  const first = deferred();
  h.config.secureWrite = () => first.promise;
  await h.mount();
  assert.equal(h.created.length, 1);
  h.config.owner = null;
  await h.render();
  h.config.secureWrite = async () => {};
  h.config.create = async () => { assert.equal(h.credentials.size, 0); };
  h.config.owner = 'alice';
  await h.render();
  assert.equal(h.created.length, 1);
  await act(async () => first.resolve());
  assert.deepEqual(h.closed, [1]);
  assert.deepEqual(h.published, [2]);
  assert.equal(h.current.isReady, true);
  assert.equal(JSON.parse([...h.credentials.values()][0]).key, 'key-2');
  await h.unmount();
});

test('returning to the same account during disconnect waits until revocation removes the saved record', async () => {
  const h = harness();
  const pending = deferred();
  h.config.revoke = () => pending.promise;
  await h.mount();
  let disable!: Promise<void>;
  await act(async () => { disable = h.current.disable(); });
  h.config.owner = null;
  await h.render();
  h.config.owner = 'alice';
  await h.render();
  await act(async () => { pending.resolve(); await disable; });
  assert.deepEqual(h.revoked, [1]);
  assert.deepEqual(h.published, [1]);
  assert.equal(h.credentials.size, 0);
  assert.equal(h.current.isReady, false);
  assert.equal(h.current.isLoading, false);
  await h.unmount();
});

test('explicit setup can join a pending restore, and only setup requests approvals', async () => {
  const h = harness();
  const pending = deferred();
  h.config.create = () => pending.promise;
  await h.mount();
  await act(async () => {
    const enable = h.current.enable();
    pending.resolve();
    await enable;
  });
  assert.deepEqual(h.published, [1]);
  assert.deepEqual(h.approvals, [1]);
  assert.equal(h.current.isReady, true);
  await h.unmount();
});

test('the setup callback from the first signer render works only in that session', async () => {
  const h = harness();
  h.saved.clear();
  await h.mount();
  const first = h.states[0].enable;
  await act(async () => first());
  assert.deepEqual(h.approvals, [1]);
  h.config.owner = null;
  await h.render();
  h.config.owner = 'alice';
  await h.render();
  await assert.rejects(first(), /Wallet changed/);
  assert.deepEqual(h.approvals, [1]);
  await h.unmount();
});

test('a late native enable write cannot re-enable a previously disabled replacement session', async () => {
  const h = harness();
  h.saved.clear();
  await h.mount();
  const pending = deferred();
  h.config.save = () => pending.promise;
  let enabling!: Promise<void>;
  await act(async () => { enabling = h.current.enable(); });
  assert.deepEqual(h.approvals, [1]);
  h.config.owner = null;
  await h.render();
  h.config.owner = 'alice';
  await h.render();
  await act(async () => {
    pending.resolve();
    await assert.rejects(enabling, /Wallet changed/);
  });
  assert.equal(h.saved.size, 0);
  assert.equal(h.current.isReady, false);
  assert.equal(h.current.isLoading, false);
  assert.deepEqual(h.published, [1]);
  await h.unmount();
});
