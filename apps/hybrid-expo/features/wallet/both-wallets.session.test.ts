/**
 * both-wallets.session — an email or Google sign-in ends with BOTH embedded
 * wallets (#1073).
 *
 * The real `useWalletSetup` (`runWalletSetup`, the sheet's post-login step)
 * runs under the vm-context fixture loader (`signOut.mwa.test.ts` pattern)
 * with Privy / EVM / activation faked, so CI stays renderer-free. The SIWS
 * external path is locked by `siws-login.session.test.ts` and must stay
 * untouched by this rule.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const PHANTOM_ADDRESS = 'BothWalletsPhantom1111111111111111111111111111';
const EVM_ADDRESS = '0xBothWalletsEvm0000000000000000000000000001';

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

type WalletSetupHook = (deps: Record<string, unknown>) => {
  runWalletSetup: () => Promise<void>;
  handleExternalWallet: () => Promise<void>;
};

/**
 * Load the real useWalletSetup: react's useCallback shimmed, expo-haptics
 * stubbed, connect.flow real. #1079 adds react-native's Alert (failed
 * provision, recorder kept for that path's own file) and the provision-error
 * copy module to the shim.
 */
function loadWalletSetup(): WalletSetupHook {
  const sandboxConsole = { warn: () => {}, error: (...args: unknown[]) => console.error(...args) };
  const flowExports: Record<string, unknown> = {};
  runInNewContext(
    transpile('./components/connect.flow.ts'),
    { exports: flowExports, console: sandboxConsole },
    { filename: 'connect.flow.fixture.js' },
  );
  const polyExports: Record<string, unknown> = {};
  runInNewContext(
    transpile('../polymarket/polymarketConnect.ts'),
    { exports: polyExports, console: sandboxConsole },
    { filename: 'polymarketConnect.fixture.js' },
  );
  const exports: Record<string, unknown> = {};
  const requireShim = (name: string): unknown => {
    if (name === 'react') return { useCallback: (fn: unknown) => fn };
    if (name === 'expo-haptics') {
      return { notificationAsync: async () => {}, NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' } };
    }
    if (name === 'react-native') {
      return { Alert: { alert: () => {} } };
    }
    if (name === '@/features/wallet/components/connect.flow') return flowExports;
    if (name === '@/features/polymarket/polymarketConnect') return polyExports;
    throw new Error(`unexpected require: ${name}`);
  };
  const context: Record<string, unknown> = { exports, require: requireShim, console: sandboxConsole };
  runInNewContext(
    transpile('./components/useWalletSetup.ts'),
    context,
    { filename: 'useWalletSetup.fixture.js' },
  );
  return exports.useWalletSetup as WalletSetupHook;
}

function sheetSigninDeps(chain: 'solana' | 'evm') {
  const calls: string[] = [];
  const events: unknown[] = [];
  const deps = {
    chain,
    dispatch: (event: unknown) => { events.push(event); },
    privy: {
      waitForWallet: async () => { calls.push('privy.waitForWallet'); },
    },
    evm: {
      isProvisioned: false,
      provision: async () => { calls.push('evm.provision'); return EVM_ADDRESS; },
    },
    siws: {
      authenticate: async ({ address }: { address: string }) => { calls.push(`siws.authenticate(${address})`); return 'login'; },
    },
    solana: {
      connectExternal: async () => { calls.push('connectExternal'); return PHANTOM_ADDRESS; },
      connect: async () => { calls.push('solana.connect'); },
    },
    activate: async (activated: string) => { calls.push(`activate(${activated})`); },
    onClose: () => {},
    busy: false,
    setBusy: () => {},
    setActionError: () => {},
  };
  return { calls, events, deps };
}

/**
 * Objects returned by vm-realm code carry the sandbox's Object.prototype,
 * which deepStrictEqual refuses as a different prototype. Recorded events go
 * through this host-side snapshot, as in siws-login.session.test.ts.
 */
function hostSnapshot<T>(value: T): T {
  return { ...(value as object) } as T;
}

test('an email sign-in on the EVM sheet ends with both embedded wallets', async () => {
  const useWalletSetup = loadWalletSetup();
  const { calls, events, deps } = sheetSigninDeps('evm');
  const { runWalletSetup } = useWalletSetup(deps);

  await runWalletSetup();

  assert.deepEqual(calls, ['evm.provision', 'privy.waitForWallet', 'activate(evm)']);
  assert.deepEqual(hostSnapshot(events[events.length - 1]), { type: 'wallet_setup_succeeded', linked: 'privy' });
});

test('an email sign-in on the Solana sheet also provisions the embedded EVM wallet', async () => {
  const useWalletSetup = loadWalletSetup();
  const { calls, events, deps } = sheetSigninDeps('solana');
  const { runWalletSetup } = useWalletSetup(deps);

  await runWalletSetup();

  assert.deepEqual(calls, ['privy.waitForWallet', 'evm.provision', 'activate(solana)']);
  assert.deepEqual(hostSnapshot(events[events.length - 1]), { type: 'wallet_setup_succeeded', linked: 'privy' });
});

test('both-wallet provisioning never runs on the SIWS external path', async () => {
  const useWalletSetup = loadWalletSetup();
  const { calls, deps } = sheetSigninDeps('solana');
  const { handleExternalWallet } = useWalletSetup(deps);

  await handleExternalWallet();

  assert.deepEqual(calls, [
    'connectExternal',
    `siws.authenticate(${PHANTOM_ADDRESS})`,
    'activate(solana)',
  ]);
  assert.ok(!calls.includes('privy.waitForWallet'));
  assert.ok(!calls.includes('evm.provision'));
});

test('createOnLogin stays off for both chains on phone and web', () => {
  for (const provider of ['../../providers/PrivyProvider.tsx', '../../providers/PrivyProvider.web.tsx']) {
    const source = readFileSync(new URL(provider, import.meta.url), 'utf8');
    const settings = [...source.matchAll(/createOnLogin:\s*'([^']+)'/g)].map((match) => match[1]);
    assert.equal(settings.length, 2, `${provider}: expected one createOnLogin setting per chain`);
    assert.deepEqual(
      settings,
      ['off', 'off'],
      `${provider}: createOnLogin must stay 'off' — wallets are provisioned explicitly`,
    );
  }
});

for (const chain of ['solana', 'evm'] as const) {
  test(chain + ' activates even if the other chain never resolves', async () => {
    const { deps, calls } = sheetSigninDeps(chain);
    if (chain === 'solana') deps.evm.provision = () => new Promise(() => {});
    else deps.privy.waitForWallet = () => new Promise(() => {});
    await loadWalletSetup()(deps).runWalletSetup();
    assert.deepEqual(calls, [chain === 'solana' ? 'privy.waitForWallet' : 'evm.provision', 'activate(' + chain + ')']);
  });
  test(chain + ' does not activate when its own setup fails', async () => {
    const { deps, calls } = sheetSigninDeps(chain);
    const fail = async () => { throw new Error('setup failed'); };
    if (chain === 'solana') deps.privy.waitForWallet = fail;
    else deps.evm.provision = fail;
    await assert.rejects(loadWalletSetup()(deps).runWalletSetup(), /setup failed/);
    assert.deepEqual(calls, []);
  });
}
