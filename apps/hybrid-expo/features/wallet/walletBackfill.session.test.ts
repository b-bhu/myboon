/**
 * walletBackfill.session — the #1073 app-open backfill behaviour tests.
 *
 * The planner (`walletBackfill.ts`) runs pure; the hook
 * (`useMissingWalletBackfill.ts`) runs under the vm-context fixture loader
 * (`signOut.mwa.test.ts` pattern) with the real module transpiled into a
 * sandbox, `usePrivyWallet` / `usePrivyEvmWallet` faked, so CI stays
 * renderer-free. Each sandbox realm is one app open — the hook's once-per-
 * open module state resets with it, and a second mount inside one realm is
 * the same session's second mount.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import { planWalletBackfill, solanaAccess } from './walletBackfill';

const EVM_ADDRESS = '0xBackfillEvm0000000000000000000000000001';

// --- The pure plan. ---

test('an email user with only the Solana wallet backfills exactly the EVM wallet', () => {
  assert.deepEqual(
    planWalletBackfill({
      sessionReady: true,
      authMethod: 'email',
      hasEmbeddedSolana: true,
      hasEmbeddedEvm: false,
    }),
    ['evm'],
  );
});

test('a Google user with only the EVM wallet backfills exactly the Solana wallet', () => {
  assert.deepEqual(
    planWalletBackfill({
      sessionReady: true,
      authMethod: 'google',
      hasEmbeddedSolana: false,
      hasEmbeddedEvm: true,
    }),
    ['solana'],
  );
});

test('both wallets present means nothing to provision', () => {
  assert.deepEqual(
    planWalletBackfill({
      sessionReady: true,
      authMethod: 'email',
      hasEmbeddedSolana: true,
      hasEmbeddedEvm: true,
    }),
    [],
  );
});

test('a wallet-login (SIWS) session is never backfilled — no embedded Solana wallet', () => {
  assert.deepEqual(
    planWalletBackfill({
      sessionReady: true,
      authMethod: 'wallet',
      hasEmbeddedSolana: false,
      hasEmbeddedEvm: false,
    }),
    [],
  );
});

test('an unready session does nothing, whatever the auth method', () => {
  assert.deepEqual(
    planWalletBackfill({
      sessionReady: false,
      authMethod: 'email',
      hasEmbeddedSolana: false,
      hasEmbeddedEvm: false,
    }),
    [],
  );
});

test('an email user with neither wallet backfills both', () => {
  assert.deepEqual(
    planWalletBackfill({
      sessionReady: true,
      authMethod: 'email',
      hasEmbeddedSolana: false,
      hasEmbeddedEvm: false,
    }),
    ['solana', 'evm'],
  );
});

// --- The hook, in a sandbox. ---

function transpile(file: string): string {
  return ts.transpileModule(
    readFileSync(new URL(file, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    },
  ).outputText;
}

/**
 * One call is one app open: a fresh sandbox realm (so the module-level
 * once-per-open state resets), the hook mounted once at WalletSheetProvider,
 * and the queued effect run once. `mountBackfill()` again = a second mount in
 * the same session. Calls log every embedded-wallet action the hook takes.
 */
function makeBackfillSession(input: {
  authMethod: 'email' | 'google' | 'wallet' | null;
  hasEmbeddedSolana?: boolean;
  hasEmbeddedEvm?: boolean;
  provisionFails?: boolean;
  startSignedOut?: boolean;
}): { calls: string[]; mountBackfill: () => void; signIn: () => void } {
  const calls: string[] = [];
  const privy = {
    isReady: true,
    isPrivyUser: !input.startSignedOut,
    authMethod: input.authMethod,
    address: (input.hasEmbeddedSolana ?? false) ? 'BackfillSol111111111111111111111111111' : null,
    waitForWallet: async () => { calls.push('privy.waitForWallet'); },
  };
  const evm = {
    isProvisioned: input.hasEmbeddedEvm ?? false,
    provision: async () => {
      calls.push('evm.provision');
      if (input.provisionFails) throw new Error('provision failed');
      return EVM_ADDRESS;
    },
  };

  const sandboxConsole = { warn: () => {}, error: (...args: unknown[]) => console.error(...args) };
  const planExports: Record<string, unknown> = {};
  runInNewContext(
    transpile('./walletBackfill.ts'),
    { exports: planExports, console: sandboxConsole },
    { filename: 'walletBackfill.fixture.js' },
  );
  const exports: Record<string, unknown> = {};
  const effects: (() => void)[] = [];
  const requireShim = (name: string): unknown => {
    if (name === 'react') {
      return { useEffect: (fn: unknown) => { effects.push(fn as () => void); } };
    }
    if (name === '@/features/chain/usePrivyEvmWallet') return { usePrivyEvmWallet: () => evm };
    if (name === '@/hooks/usePrivyWallet') return { usePrivyWallet: () => privy };
    if (name === '@/features/wallet/walletBackfill') return planExports;
    throw new Error(`unexpected require: ${name}`);
  };
  runInNewContext(
    transpile('./useMissingWalletBackfill.ts'),
    { exports, require: requireShim, console: sandboxConsole },
    { filename: 'useMissingWalletBackfill.fixture.js' },
  );
  const useMissingWalletBackfill = exports.useMissingWalletBackfill as () => void;

  const mountBackfill = () => {
    void useMissingWalletBackfill();
    effects.splice(0).forEach((fn) => fn());
  };
  return { calls, mountBackfill, signIn: () => { privy.isPrivyUser = true; } };
}

test('an email user with only the Solana wallet gets exactly one EVM provision, silently', () => {
  const { calls, mountBackfill } = makeBackfillSession({ authMethod: 'email', hasEmbeddedSolana: true });
  mountBackfill();
  assert.deepEqual(calls, ['evm.provision']);
  assert.ok(!calls.includes('privy.waitForWallet'));
});

test('a second mount in the same app open does not provision again', () => {
  const { calls, mountBackfill } = makeBackfillSession({ authMethod: 'email', hasEmbeddedSolana: true });
  mountBackfill();
  mountBackfill();
  assert.deepEqual(calls, ['evm.provision']);
});

test('both wallets already present means zero provision calls', () => {
  const { calls, mountBackfill } = makeBackfillSession({ authMethod: 'email', hasEmbeddedSolana: true, hasEmbeddedEvm: true });
  mountBackfill();
  assert.deepEqual(calls, []);
});

test('a wallet-login user gets no backfill — never waitForWallet, never a create', () => {
  const { calls, mountBackfill } = makeBackfillSession({ authMethod: 'wallet' });
  mountBackfill();
  mountBackfill();
  assert.deepEqual(calls, []);
});

test('a failed provision stays silent and does not retry within the same app open', async () => {
  const { calls, mountBackfill } = makeBackfillSession({ authMethod: 'email', hasEmbeddedSolana: true, provisionFails: true });
  mountBackfill();
  await new Promise((resolve) => setImmediate(resolve));
  mountBackfill();
  assert.deepEqual(calls, ['evm.provision']);
});

test('a Google user is backfilled the same as an email user', () => {
  const { calls, mountBackfill } = makeBackfillSession({ authMethod: 'google', hasEmbeddedSolana: true });
  mountBackfill();
  assert.deepEqual(calls, ['evm.provision']);
});

test('Solana actions distinguish account restoration, embedded setup, SIWS reconnect and signed out', () => {
  const account = { ready: true, signedIn: true, walletLogin: false, connected: false, preparing: false };
  assert.equal(solanaAccess({ ...account, ready: false, connected: true }).kind, 'restoring');
  assert.equal(solanaAccess({ ...account, preparing: true }).kind, 'restoring');
  assert.equal(solanaAccess(account).label, 'Finish Solana setup');
  assert.equal(solanaAccess({ ...account, walletLogin: true, preparing: true }).label, 'Reconnect Solana wallet');
  assert.equal(solanaAccess({ ...account, signedIn: false }).label, 'Connect wallet');
  assert.equal(solanaAccess({ ...account, connected: true }).kind, 'connected');
});

test('a new OTP login owns its setup after a signed-out app open', () => {
  const { calls, mountBackfill, signIn } = makeBackfillSession({ authMethod: 'email', startSignedOut: true });
  mountBackfill();
  signIn();
  mountBackfill();
  assert.deepEqual(calls, []);
});
