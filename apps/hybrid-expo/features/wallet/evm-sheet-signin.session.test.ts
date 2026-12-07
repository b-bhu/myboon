/**
 * evm-sheet-signin.session — the signed-out Polymarket connection sheet (#1079).
 *
 * With no Privy session, the sheet every Polymarket gate opens for 'evm'
 * offers the Sign-In With Solana row next to email. Picking the wallet runs
 * the real `useWalletSetup.handleExternalWallet` (#948 SIWS round trip) and
 * then provisions that account's embedded EVM wallet silently — the
 * signed-in half of the #1073/#1074 path — closing the sheet so the gate's
 * resume effects keep the user in the flow they started. The real hook runs
 * under the vm-context fixture loader (`both-wallets.session.test.ts`
 * pattern): connect.flow real, Privy/EVM/activation faked, react-native's
 * Alert shimmed to a recorder, so CI stays renderer-free. Covered here too:
 * the Google row handler, the web missing-extension mapping, and the
 * unchanged signed-out entry wiring of the four gates.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import { CONNECT_COPY } from './components/connect.flow';
import { signedOutEntryOptions } from './components/connect.options';
import { planPolymarketEntry } from '../polymarket/polymarketConnect';
import { getPolymarketProfileSetupCopy } from '../polymarket/portfolio/profile-state';

const PHANTOM_ADDRESS = 'PolySignoutPhantom1111111111111111111111111';
const EVM_ADDRESS = '0xPolySignoutEvm000000000000000000000000001';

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
  handleGoogle: () => Promise<void>;
  handleExternalWallet: () => Promise<void>;
};

interface Loaded {
  useWalletSetup: WalletSetupHook;
  alerts: { title: string; body: string }[];
  vmError: new (message: string) => Error;
}

/**
 * Load the real useWalletSetup. Host-injected failures throw the sandbox's
 * own Error constructor (VmRealmError, as in siws-login.session.test.ts), so
 * `isUserCancelled`'s instanceof check behaves as it does in the app.
 */
function loadWalletSetup(): Loaded {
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
  const alerts: { title: string; body: string }[] = [];
  const exports: Record<string, unknown> = {};
  const requireShim = (name: string): unknown => {
    if (name === 'react') return { useCallback: (fn: unknown) => fn };
    if (name === 'expo-haptics') {
      return { notificationAsync: async () => {}, NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' } };
    }
    if (name === 'react-native') {
      return { Alert: { alert: (title: string, body?: string) => alerts.push({ title, body: body ?? '' }) } };
    }
    if (name === '@/features/wallet/components/connect.flow') return flowExports;
    if (name === '@/features/polymarket/polymarketConnect') return polyExports;
    throw new Error(`unexpected require: ${name}`);
  };
  const context: Record<string, unknown> = { exports, require: requireShim, console: sandboxConsole };
  runInNewContext('globalThis.VmRealmError = Error;', context, { filename: 'realm-bootstrap.js' });
  runInNewContext(
    transpile('./components/useWalletSetup.ts'),
    context,
    { filename: 'useWalletSetup.fixture.js' },
  );
  return {
    useWalletSetup: exports.useWalletSetup as WalletSetupHook,
    alerts,
    vmError: context.VmRealmError as unknown as new (message: string) => Error,
  };
}

function sheetDeps(overrides: {
  chain?: 'solana' | 'evm';
  evmProvisioned?: boolean;
  connectExternal?: () => Promise<string | null>;
  authenticate?: (input: { address: string }) => Promise<string>;
  loginWithGoogle?: () => Promise<void>;
} = {}) {
  const calls: string[] = [];
  const events: { type: string; message?: string; linked?: string }[] = [];
  const actionErrors: (string | null)[] = [];
  const closedRef = { closed: false };
  const deps: Record<string, unknown> = {
    chain: overrides.chain ?? ('evm' as const),
    dispatch: (event: { type: string; message?: string; linked?: string }) => {
      events.push({ ...(event as object) } as { type: string; message?: string; linked?: string });
    },
    privy: {
      loginWithGoogle: overrides.loginWithGoogle ?? (async () => { calls.push('privy.loginWithGoogle'); }),
      waitForWallet: async () => { calls.push('privy.waitForWallet'); },
    },
    evm: {
      isProvisioned: overrides.evmProvisioned ?? false,
      provision: async () => { calls.push('evm.provision'); return EVM_ADDRESS; },
    },
    siws: {
      authenticate: overrides.authenticate ?? (async ({ address }: { address: string }) => {
        calls.push(`siws.authenticate(${address})`);
        return 'login';
      }),
    },
    solana: {
      connectExternal: overrides.connectExternal ?? (async () => {
        calls.push('connectExternal');
        return PHANTOM_ADDRESS;
      }) as () => Promise<string | null>,
      connect: async () => { calls.push('solana.connect'); },
    },
    activate: async (activated: string) => { calls.push(`activate(${activated})`); },
    onClose: () => { closedRef.closed = true; },
    busy: false,
    setBusy: () => {},
    setActionError: (value: string | null) => { actionErrors.push(value); },
  };
  return { calls, events, actionErrors, closedRef, deps };
}

test('every Polymarket gate still opens an evm sheet whose signed-out entry offers the wallet row and email', () => {
  // The entry rule is shared and unchanged (#1073): no Privy session -> the
  // sheet. The gates' wiring is unchanged, so their signed-out tap still
  // opens the 'evm' sheet; what changed is that sheet's entry options.
  assert.deepEqual(planPolymarketEntry({ hasSigner: false, isPrivyUser: false }), { kind: 'open_sheet' });

  const gateSources = [
    ['market detail', '../polymarket/PolymarketMarketDetailScreen.tsx'],
    ['sport detail', '../polymarket/PolymarketSportDetailScreen.tsx'],
    ['up/down', '../../app/markets/polymarket/updown.tsx'],
    ['profile', '../portfolio/polymarket/usePolymarketAccountSetup.ts'],
  ] as const;
  for (const [name, file] of gateSources) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(text.includes('planPolymarketEntry('), `${name}: the entry rule went missing`);
    assert.ok(text.includes("connectSheet.open('evm')"), `${name}: the gate must still open the evm sheet`);
  }

  // And what that sheet offers signed out: the wallet row next to email
  // (and Google), with the un-flagged, backend-derived list untouched so a
  // signed-in evm sheet still has no wallet row.
  const entry = signedOutEntryOptions('evm');
  assert.ok(entry.includes('external_wallet'), 'the signed-out evm entry must offer the wallet row');
  assert.ok(entry.includes('email'), 'the signed-out evm entry must still offer email');
  assert.ok(entry.includes('google'));
});

test('the wallet row on the signed-out evm sheet signs in with SIWS, then provisions EVM once', async () => {
  const { useWalletSetup } = loadWalletSetup();
  const { calls, events, closedRef, deps } = sheetDeps();
  const { handleExternalWallet } = useWalletSetup(deps);

  await handleExternalWallet();

  assert.deepEqual(calls, [
    'connectExternal',
    `siws.authenticate(${PHANTOM_ADDRESS})`,
    'evm.provision',
    'activate(evm)',
  ]);
  // No email step events, and provisioning ran exactly once.
  assert.deepEqual(events, [
    { type: 'choose_external' },
    { type: 'wallet_setup_succeeded', linked: 'external' },
  ]);
  assert.equal(closedRef.closed, true);
  assert.ok(!calls.includes('privy.waitForWallet'), 'the wallet row never waits for an embedded Solana wallet');
  assert.ok(!calls.includes('solana.connect'), 'the wallet row never Privy-signs-in via connect()');
});

test('an already-provisioned EVM wallet is not provisioned a second time', async () => {
  const { useWalletSetup } = loadWalletSetup();
  const { calls, closedRef, deps } = sheetDeps({ evmProvisioned: true });
  const { handleExternalWallet } = useWalletSetup(deps);

  await handleExternalWallet();

  assert.deepEqual(calls, [
    'connectExternal',
    `siws.authenticate(${PHANTOM_ADDRESS})`,
    'activate(evm)',
  ]);
  assert.equal(closedRef.closed, true);
});

test('a failed provision after sign-in shows the one Polymarket Alert and closes the sheet', async () => {
  const { useWalletSetup, alerts, vmError } = loadWalletSetup();
  const { events, actionErrors, closedRef, deps } = sheetDeps();
  const failing = useWalletSetup({
    ...deps,
    evm: {
      isProvisioned: false,
      provision: async () => { throw new vmError('Privy embedded EVM wallets are unavailable.'); },
    },
  });

  await failing.handleExternalWallet();

  assert.deepEqual(alerts, [
    { title: "Couldn't create your Polymarket wallet", body: 'Try again in a moment.' },
  ]);
  // No email sheet return, no failed-setup step: only the request that opened
  // the sheet and nothing else.
  assert.deepEqual(events, [{ type: 'choose_external' }]);
  assert.deepEqual(actionErrors, [null]);
  assert.equal(closedRef.closed, true);
});

test('on web with no extension installed the sheet shows the install message and nothing throws', async () => {
  const { useWalletSetup, vmError } = loadWalletSetup();
  const { events, closedRef, deps } = sheetDeps({
    connectExternal: async () => {
      throw new vmError(CONNECT_COPY.externalInstall);
    },
  });
  const { handleExternalWallet } = useWalletSetup(deps);

  await handleExternalWallet();

  assert.deepEqual(events, [
    { type: 'choose_external' },
    { type: 'external_failed', message: CONNECT_COPY.externalInstall },
  ]);
  assert.equal(closedRef.closed, false);
  assert.equal(CONNECT_COPY.externalInstall, 'Install Phantom or Solflare to sign in with a wallet.');
  // The web hook now produces exactly that message for the missing-extension
  // case; the raw adapter error no longer exists.
  const hook = readFileSync(new URL('../../hooks/useWallet.web.ts', import.meta.url), 'utf8');
  assert.match(hook, /CONNECT_COPY\.externalInstall/);
  assert.equal(hook.includes('No Solana wallet extension found'), false);
});

test('the Google row signs in with Google, then both embedded wallets — never SIWS or the OTP path', async () => {
  const { useWalletSetup } = loadWalletSetup();
  const { calls, events, actionErrors, closedRef, deps } = sheetDeps();
  const { handleGoogle } = useWalletSetup(deps);

  await handleGoogle();

  assert.deepEqual(calls, [
    'privy.loginWithGoogle',
    'privy.waitForWallet',
    'evm.provision',
    'activate(evm)',
  ]);
  assert.deepEqual(events, [{ type: 'wallet_setup_succeeded', linked: 'privy' }]);
  assert.deepEqual(actionErrors, [null]);
  assert.ok(!calls.some((entry) => entry.startsWith('siws.authenticate')), 'the Google row never runs SIWS');
  assert.ok(!calls.includes('sendEmailOTP'), 'the Google row never goes through the email OTP path');
  assert.equal(closedRef.closed, true);
});

test('a failed Google login stays on the entry step with the plain message', async () => {
  const { useWalletSetup, vmError } = loadWalletSetup();
  const { calls, events, actionErrors, closedRef, deps } = sheetDeps({
    loginWithGoogle: async () => { throw new vmError('Google OAuth window closed'); },
  });
  const { handleGoogle } = useWalletSetup(deps);

  await handleGoogle();

  // The handler clears the slot first, then leaves the plain message there.
  assert.deepEqual(actionErrors, [null, CONNECT_COPY.googleLoginFailed]);
  assert.equal(CONNECT_COPY.googleLoginFailed, "Couldn't sign in with Google. Try again.");
  // Nothing dispatched, nothing closed — the sheet is exactly where it was.
  assert.deepEqual(events, []);
  assert.equal(closedRef.closed, false);
  assert.ok(!calls.includes('privy.waitForWallet'));
  assert.ok(!calls.includes('evm.provision'));
});

test('the signed-out profile card button copy stays Connect wallet', () => {
  assert.equal(getPolymarketProfileSetupCopy('signed_out').action, 'Connect wallet');
});
