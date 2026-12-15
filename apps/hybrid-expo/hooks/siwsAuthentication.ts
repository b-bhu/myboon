/**
 * siwsAuthentication — Sign-In With Solana for the external wallet, as a pure
 * module. new (#948).
 *
 * The external wallet (Phantom or Seeker via Mobile Wallet Adapter) becomes the
 * main Privy account through SIWS (Decision D57). A fresh wallet user gets one
 * Privy account keyed to the wallet address; an existing email/Google user gets
 * the wallet linked onto their current account instead. Neither path creates an
 * embedded Solana wallet — the external wallet stays the main Solana account.
 *
 * Kept free of React and of both SDK packages so the login-vs-link decision,
 * the message signing and the submission order are testable without a device.
 * `hooks/usePrivySiws.native.ts` is the wiring that feeds it.
 */

/**
 * The app's own identity for the SIWS message. Both platform ids in
 * `app.json` are `xyz.myboon.app`. Privy records these in the message; nothing
 * at runtime consults them, and the signature — not the domain vouches for the
 * address.
 */
export const SIWS_DOMAIN = 'xyz.myboon.app';
export const SIWS_URI = `https://${SIWS_DOMAIN}`;

export type SiwsMode = 'login' | 'link';

/** Privy's `useLoginWithSiws` / `useLinkWithSiws` generateMessage shape. */
export type SiwsGenerateMessage = (args: {
  wallet: { address: string };
  from: { domain: string; uri: string };
}) => Promise<{ message: string }>;

/** Privy's `login` / `link` submissions. */
export type SiwsSubmit = (args: { message: string; signature: string }) => Promise<unknown>;

export interface SiwsAuthenticationDeps {
  /** The external wallet address the SIWS message is keyed to. */
  address: string;
  /** Whether a Privy user is already authenticated. */
  authenticated: boolean;
  /** The external wallet's signer — the Mobile Wallet Adapter signer, never the embedded one. */
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  /** Privy's SIWS generateMessage (both hook variants share one shape). */
  generateMessage: SiwsGenerateMessage;
  /** Privy's `useLoginWithSiws().login` — creates or resumes an account keyed to the wallet. */
  login: SiwsSubmit;
  /** Privy's `useLinkWithSiws().link` — links the wallet onto the current session. */
  link: SiwsSubmit;
}

export interface SiwsAuthenticationResult {
  /** Which submission ran — the callers' record of what happened. */
  mode: SiwsMode;
}

/**
 * Link vs login is decided by whether a Privy user is already authenticated.
 * Signing in when a session exists would mint a second account; linking when
 * none exists would reject with "Must be logged in". The hook that calls this
 * passes one boolean, read from the session, and this rule keeps the two
 * submissions apart in one testable place.
 */
export function pickSiwsMode(privyAuthenticated: boolean): SiwsMode {
  return privyAuthenticated ? 'link' : 'login';
}

/**
 * Encode a detached 64-byte Ed25519 signature.
 * Privy's SIWS API expects standard base64 for message signatures.
 */
export function encodeSiwsSignature(signature: Uint8Array): string {
  return Buffer.from(signature).toString('base64');
}

/**
 * MWA sign_messages returns the original message followed by one Ed25519
 * signature per address. We request one address. Some adapters and the web
 * signer return a detached signature instead. Privy verifies only the latter.
 */
function detachedSignature(message: Uint8Array, signed: Uint8Array): Uint8Array {
  const signatureSize = 64;
  if (signed.length === signatureSize) return signed;
  if (
    signed.length !== message.length + signatureSize ||
    !message.every((byte, i) => signed[i] === byte)
  ) {
    throw new Error('Unexpected signed message from the Solana wallet.');
  }
  return signed.subarray(message.length);
}

/**
 * One SIWS round trip: Privy generates the message for the address, the
 * external wallet signs exactly those bytes, Privy receives the message and
 * the base64 signature. Order matters — the message exists before the wallet
 * is asked to sign, and the submission never runs without both.
 */
export async function runSiwsAuthentication(
  deps: SiwsAuthenticationDeps,
): Promise<SiwsAuthenticationResult> {
  if (!deps.address) {
    throw new Error('Sign-In With Solana needs the connected wallet address.');
  }
  const mode = pickSiwsMode(deps.authenticated);
  const { message } = await deps.generateMessage({
    wallet: { address: deps.address },
    from: { domain: SIWS_DOMAIN, uri: SIWS_URI },
  });
  const bytes = Buffer.from(message, 'utf8');
  const signed = await deps.signMessage(bytes);
  const signature = encodeSiwsSignature(detachedSignature(bytes, signed));
  const submit: SiwsSubmit = mode === 'link' ? deps.link : deps.login;
  await submit({ message, signature });
  return { mode };
}
