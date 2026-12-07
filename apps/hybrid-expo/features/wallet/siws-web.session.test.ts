/**
 * siws-web.session — the #1073 web SIWS behaviour tests.
 *
 * The web hook (`hooks/usePrivySiws.web.ts`) runs under the vm-context
 * fixture loader (`signOut.mwa.test.ts` pattern): the real module is
 * transpiled into a sandbox, `@privy-io/react-auth`'s SIWS hooks and the
 * wallet-adapter `useWallet` are faked, and `siwsAuthentication` runs for
 * real, so CI stays renderer-free. Same style as `siws-login.session.test.ts`.
 *
 * Privy SIWS in a real browser is untested here; CI is the gate.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import bs58 from 'bs58';
import { encodeSiwsSignature } from '../../hooks/siwsAuthentication';

const PHANTOM_ADDRESS = 'SiwsWebPhantom11111111111111111111111111111';
const SIGNATURE_BYTES = new Uint8Array(64).fill(9);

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

interface WebSiwsFakes {
  generateCalls: string[];
  loginCalls: { message: string; signature: string }[];
  linkCalls: { message: string; signature: string }[];
  signedByExtension: Uint8Array[];
  embeddedCalls: string[];
}

/**
 * One sandbox realm per scenario. The privy fake also carries a
 * `waitForWallet` recorder and the adapter fake an embedded-signer recorder;
 * anything they record means the forbidden embedded path ran.
 */
function makeWebSiws(input: { authenticated: boolean }): {
  fakes: WebSiwsFakes;
  authenticate: (input: { address: string }) => Promise<'login' | 'link'>;
} {
  const fakes: WebSiwsFakes = {
    generateCalls: [],
    loginCalls: [],
    linkCalls: [],
    signedByExtension: [],
    embeddedCalls: [],
  };
  const generate = async ({ address }: { address: string }): Promise<string> => {
    fakes.generateCalls.push(address);
    return `siws login for ${address}`;
  };
  const loginSiws = {
    generateSiwsMessage: generate,
    loginWithSiws: async (args: { message: string; signature: string }) => { fakes.loginCalls.push(args); },
  };
  const linkSiws = {
    generateSiwsMessage: generate,
    linkWithSiws: async (args: { message: string; signature: string }) => { fakes.linkCalls.push(args); },
  };
  const extensionSign = async (message: Uint8Array): Promise<Uint8Array> => {
    fakes.signedByExtension.push(new Uint8Array(message));
    return SIGNATURE_BYTES;
  };
  const privy = {
    isPrivyUser: input.authenticated,
    waitForWallet: async () => { fakes.embeddedCalls.push('privy.waitForWallet'); },
  };
  const adapterWallet = {
    signMessage: extensionSign,
    // Present but forbidden: the embedded wallet's signer must never sign.
    embeddedSignMessage: async (): Promise<Uint8Array> => {
      fakes.embeddedCalls.push('embedded.signMessage');
      return SIGNATURE_BYTES;
    },
  };

  const sandboxConsole = { warn: () => {}, error: (...args: unknown[]) => console.error(...args) };
  const siwsExports: Record<string, unknown> = {};
  runInNewContext(
    transpile('../../hooks/siwsAuthentication.ts'),
    {
      exports: siwsExports,
      console: sandboxConsole,
      // runSiwsAuthentication signs Buffer bytes; the realm needs it injected.
      Buffer,
      require: (name: string) => {
        if (name === 'bs58') return bs58;
        throw new Error(`unexpected require: ${name}`);
      },
    },
    { filename: 'siwsAuthentication.fixture.js' },
  );
  const exports: Record<string, unknown> = {};
  const requireShim = (name: string): unknown => {
    if (name === 'react') return { useCallback: (fn: unknown) => fn };
    if (name === '@privy-io/react-auth') {
      return { useLoginWithSiws: () => loginSiws, useLinkWithSiws: () => linkSiws };
    }
    if (name === '@solana/wallet-adapter-react') {
      return { useWallet: () => adapterWallet };
    }
    if (name === '@/hooks/usePrivyWallet') return { usePrivyWallet: () => privy };
    if (name === '@/hooks/siwsAuthentication') return siwsExports;
    throw new Error(`unexpected require: ${name}`);
  };
  runInNewContext(
    transpile('../../hooks/usePrivySiws.web.ts'),
    { exports, require: requireShim, console: sandboxConsole },
    { filename: 'usePrivySiws.web.fixture.js' },
  );
  const usePrivySiws = exports.usePrivySiws as () => {
    authenticate: (input: { address: string }) => Promise<'login' | 'link'>;
  };
  return {
    fakes,
    authenticate: (input) => usePrivySiws().authenticate(input),
  };
}

function assertNeverTouchesTheEmbeddedSolanaPath(fakes: WebSiwsFakes): void {
  assert.deepEqual(fakes.embeddedCalls, []);
}

test('the web hook exports a real authenticate, not the old null stub', () => {
  const { authenticate } = makeWebSiws({ authenticated: false });
  assert.equal(typeof authenticate, 'function');
});

test('a signed-out browser-wallet connect signs in — one Privy login session', async () => {
  const { fakes, authenticate } = makeWebSiws({ authenticated: false });
  const mode = await authenticate({ address: PHANTOM_ADDRESS });

  assert.equal(mode, 'login');
  assert.equal(fakes.loginCalls.length, 1);
  assert.equal(fakes.linkCalls.length, 0);
  // One account keyed to the extension address: Privy generated for it first.
  assert.deepEqual(fakes.generateCalls, [PHANTOM_ADDRESS]);
  assert.equal(fakes.loginCalls[0].message, `siws login for ${PHANTOM_ADDRESS}`);
  assert.deepEqual(bs58.decode(fakes.loginCalls[0].signature), SIGNATURE_BYTES);
});

test('an already-authenticated email user links, never a second login', async () => {
  const { fakes, authenticate } = makeWebSiws({ authenticated: true });
  const mode = await authenticate({ address: PHANTOM_ADDRESS });

  assert.equal(mode, 'link');
  assert.equal(fakes.linkCalls.length, 1);
  assert.equal(fakes.loginCalls.length, 0);
  assert.equal(fakes.linkCalls[0].signature, encodeSiwsSignature(SIGNATURE_BYTES));
});

test('the extension wallet-adapter signMessage signed, not the embedded signer', async () => {
  const { fakes, authenticate } = makeWebSiws({ authenticated: false });
  await authenticate({ address: PHANTOM_ADDRESS });

  assert.equal(fakes.signedByExtension.length, 1);
  assert.equal(Buffer.from(fakes.signedByExtension[0]).toString('utf8'), `siws login for ${PHANTOM_ADDRESS}`);
  assertNeverTouchesTheEmbeddedSolanaPath(fakes);
});

test('the web SIWS path runs the shared contract and never touches the embedded Solana path', async () => {
  const { fakes, authenticate } = makeWebSiws({ authenticated: true });
  // The refusal message is runSiwsAuthentication's own — the shared module is
  // wired into the sandbox hook.
  await assert.rejects(
    authenticate({ address: '' }),
    { message: 'Sign-In With Solana needs the connected wallet address.' },
  );
  assert.deepEqual(fakes.generateCalls, []);
  assertNeverTouchesTheEmbeddedSolanaPath(fakes);
});
