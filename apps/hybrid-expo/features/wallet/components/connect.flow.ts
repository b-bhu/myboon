/**
 * connect.flow — the connection sheet's step machine.
 *
 * Kept apart from `ConnectionSheet.tsx` so login vs wallet setup, the
 * external-wallet path, and the export entry can be tested without React Native.
 *
 * The first step is one sheet: an email address (Privy email OTP) and, on
 * Solana, one external-wallet action. That action is Mobile Wallet Adapter.
 * It never marks the session as Privy and never counts as a wallet-setup
 * failure, so a cancelled external connect cannot be retried as
 * `waitForWallet()` / `create()`.
 *
 * Model: docs/mockups/wallet-connect/NOTES.md and issue #316 (folded into #590).
 */

export type LinkedKind = 'privy' | 'external';

export type WalletSetupFailure = 'timeout' | 'create' | 'recovery';

export type ConnectStep =
  | { kind: 'entry' }
  | { kind: 'otp' }
  | { kind: 'creating' }
  | { kind: 'connecting_external' }
  | { kind: 'fail_login' }
  | { kind: 'fail_setup' }
  | { kind: 'connected' }
  | { kind: 'export' }
  | { kind: 'export_opening' }
  | { kind: 'export_failed' }
  | { kind: 'confirm_disconnect' };

export interface ConnectFlowState {
  step: ConnectStep;
  history: ConnectStep[];
  /** Wallet-setup failures since the last successful setup or sign-out. */
  setupAttempts: number;
  /** Signed in, and the requested wallet is not ready. Survives closing the sheet. */
  setupOutstanding: boolean;
  setupFailure: WalletSetupFailure | null;
  linked: LinkedKind | null;
  externalError: string | null;
}

export type ConnectFlowEvent =
  | {
      type: 'open';
      linked: LinkedKind | null;
      privyAuthenticated: boolean;
      /** The requested chain already has an embedded wallet. */
      hasEmbeddedWallet: boolean;
      /**
       * The Privy session was signed in with the external wallet (SIWS, #948).
       * Such an account never receives an embedded Solana wallet, so "no
       * embedded wallet" is not an outstanding setup — the entry step is,
       * and the retry button's `waitForWallet()`/create() never runs for it.
       * Omitted (falsy) for email/Google sessions.
       */
      walletLogin?: boolean;
    }
  | { type: 'back' }
  | { type: 'code_sent' }
  | { type: 'otp_rejected' }
  | { type: 'login_failed' }
  | { type: 'login_succeeded' }
  | { type: 'retry_login' }
  | { type: 'wallet_setup_failed'; failure: WalletSetupFailure }
  | { type: 'wallet_setup_succeeded'; linked: LinkedKind }
  | { type: 'retry_wallet' }
  | { type: 'logout' }
  | { type: 'choose_external' }
  | { type: 'external_cancelled' }
  | { type: 'dismiss_external_error' }
  | { type: 'external_failed'; message: string }
  | { type: 'open_export' }
  | { type: 'export_not_now' }
  | { type: 'export_continue' }
  | { type: 'export_handed_off' }
  | { type: 'export_failed' }
  | { type: 'export_retry' }
  | { type: 'request_disconnect' }
  | { type: 'cancel_disconnect' }
  | { type: 'disconnected' };

/**
 * User-facing strings for the sheet. Tests lock these so a login failure and a
 * wallet-setup failure cannot collapse back into one "Invalid code".
 */
export const CONNECT_COPY = {
  invalidCode: 'Invalid code',
  retryWallet: 'Try wallet again',
  switchMethod: 'Use another sign-in method',
  logout: 'Log out',
  trySignInAgain: 'Try again',
  emailLabel: 'Email',
  emailPlaceholder: 'you@example.com',
  emailInvalid: 'Enter a valid email address.',
  emailDetail: 'Email',
  continue: 'Continue',
  connectExternal: 'Connect external wallet',
  approvalCancelled: 'Approval was cancelled. Try again when you’re ready.',
  externalInstall: 'Install Phantom or Solflare to sign in with a wallet.',
  externalWallet: 'External wallet',
  externalDetail: 'Solana',
  export: 'Export / recovery',
  exportWarning: 'Keep your private key to yourself.',
  continuePrivy: 'Continue with Privy',
  notNow: 'Not now',
  exportTryAgain: 'Try again',
  disconnect: 'Disconnect',
  cancel: 'Cancel',
  backToWallet: 'Back to wallet',
  copy: 'Copy',
  copied: 'Copied',
  verify: 'Verify',
  paste: 'Paste',
  resend: 'Resend code',
  signInFailedTitle: 'Sign-in failed',
  signInFailedBody: "Couldn't verify your email.",
  setupFailedTitle: 'Wallet setup failed',
  finishSetupTitle: 'Finish wallet setup',
  setupFailedLead: "You're signed in, but the wallet didn't finish connecting.",
  setupTimeoutDetail: 'The connection timed out.',
  setupRecoveryDetail: 'We couldn’t restore this wallet on this device. Try signing in again with the original account.',
  setupCreateDetail: 'Try again or use another sign-in method.',
  finishSetupBody: "You're signed in. Finish connecting the wallet.",
  exportFailed: "Couldn't open Privy. Nothing was exported.",
  creatingTitle: 'Setting up your wallet',
  creatingBody: 'Checking your account for an existing wallet.',
  approveTitle: 'Approve in your wallet',
  approveBody: 'Approve the request in your wallet.',
  openingPrivyTitle: 'Opening Privy',
  openingPrivyBody: 'Complete export or recovery there.',
  disconnectTitle: 'Disconnect this wallet?',
  disconnectBody: "You'll need to connect again to trade.",
  privyDisconnectBody:
    'This signs you out and disconnects every MyBoon wallet in this session. You can sign back in anytime.',
} as const;

/**
 * Export entry, in order. Emphasis is the bold phrase from the wallet-connect
 * notes. No simulation line and no claim about who can see the key.
 */
export const EXPORT_INSTRUCTIONS: readonly (readonly { text: string; emphasis?: boolean }[])[] = [
  [
    { text: 'Sign in to Privy with your ' },
    { text: 'MyBoon email', emphasis: true },
    { text: '.' },
  ],
  [
    { text: 'Open ' },
    { text: 'My Apps', emphasis: true },
    { text: ' → ' },
    { text: 'MyBoon', emphasis: true },
    { text: '.' },
  ],
  [
    { text: 'Choose your wallet and follow the export instructions.' },
  ],
];

const BACK_STEPS = new Set<ConnectStep['kind']>([
  'otp',
  'export',
  'export_failed',
]);

export const INITIAL_CONNECT_FLOW: ConnectFlowState = {
  step: { kind: 'entry' },
  history: [],
  setupAttempts: 0,
  setupOutstanding: false,
  setupFailure: null,
  linked: null,
  externalError: null,
};

/** Empty or malformed addresses stay on the first sheet. One message for both. */
export function emailEntryError(value: string): string | null {
  const email = value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return CONNECT_COPY.emailInvalid;
  return null;
}

export function canGoBack(state: ConnectFlowState): boolean {
  return state.history.length > 0 && BACK_STEPS.has(state.step.kind);
}

export function showsLogout(state: ConnectFlowState): boolean {
  return state.step.kind === 'fail_setup' || state.step.kind === 'connected';
}

export function connectedTitle(linked: LinkedKind): 'Wallets' | 'Wallet' {
  return linked === 'privy' ? 'Wallets' : 'Wallet';
}

/** Connected-sheet chain label. EVM, not Polygon. */
export function connectedChainLabel(chain: 'solana' | 'evm'): 'Solana' | 'EVM' {
  return chain === 'evm' ? 'EVM' : 'Solana';
}

export function sheetChrome(
  state: ConnectFlowState,
  options: { email?: string },
): { title: string; subtitle: string } {
  switch (state.step.kind) {
    case 'entry':
      return { title: 'Connect to MyBoon', subtitle: '' };
    case 'otp':
      return {
        title: 'Enter code',
        subtitle: options.email ? `Sent to ${options.email}` : 'Enter the code you were sent.',
      };
    case 'creating':
      return { title: 'Setting up wallet', subtitle: '' };
    case 'connecting_external':
      return { title: 'Waiting for wallet', subtitle: '' };
    case 'fail_login':
      return { title: CONNECT_COPY.signInFailedTitle, subtitle: '' };
    case 'fail_setup':
      return {
        title: state.setupFailure ? CONNECT_COPY.setupFailedTitle : CONNECT_COPY.finishSetupTitle,
        subtitle: '',
      };
    case 'connected':
      return { title: state.linked === 'external' ? 'Wallet' : 'Wallets', subtitle: '' };
    case 'export':
      return { title: CONNECT_COPY.export, subtitle: '' };
    case 'export_opening':
      return { title: 'Privy', subtitle: '' };
    case 'export_failed':
      return { title: CONNECT_COPY.export, subtitle: '' };
    case 'confirm_disconnect':
      return { title: 'Disconnect?', subtitle: 'You can reconnect anytime.' };
    default: {
      const _exhaustive: never = state.step;
      return _exhaustive;
    }
  }
}

/**
 * Wallet-adapter cancellation. Message text is the only signal those libraries
 * give — there is no error code. Anything else is a real failure.
 */
export function isUserCancelled(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /plugin closed|user rejected|user denied|request rejected|cancell?ed/i.test(message);
}

/**
 * Login already succeeded. Split the timeout (waitForWallet's 15s) from a
 * create()/provision() throw so the sheet can say which one happened.
 */
export function classifyWalletSetupError(error: unknown): WalletSetupFailure {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/recover|restore|embedded_wallet_needs_recovery/i.test(message)) return 'recovery';
  if (/still preparing|timed out|timeout/i.test(message)) return 'timeout';
  return 'create';
}

export function otpFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  // Privy's own "Already logged in, use `useLinkWithEmail` ..." is never shown
  // raw; the email step handles it, and this is the plain fallback.
  if (/already logged in|uselinkwithemail/i.test(message)) return alreadySignedInMessage(null);
  if (/expired/i.test(message)) return 'Code expired';
  if (/network|offline|timeout/i.test(message)) return 'Check your connection and try the code again.';
  return CONNECT_COPY.invalidCode;
}

/**
 * The device is already signed in to Privy as someone else (or as a login with
 * no email). Say so and what to do; never offer a second sign-in that Privy
 * will refuse.
 */
export function alreadySignedInMessage(email: string | null): string {
  return email
    ? `You're already signed in as ${email}. Log out first to use a different email.`
    : "You're already signed in. Log out first to use a different email.";
}

/**
 * The external action is Mobile Wallet Adapter only. Native MWA opens the
 * system chooser; this sheet does not pick a provider, and it must not create
 * a Privy wallet to fill that in.
 */
export function externalConnectBackend(): 'external_mwa' {
  return 'external_mwa';
}

/**
 * Privy Home. Users re-authenticate there and export from Privy's page.
 * https://docs.privy.io/basics/get-started/dashboard/privy-home
 *
 * No query, hash, or user data. The app must not attach an address or token.
 */
export const PRIVY_HOME_URL = 'https://home.privy.io';

export type PrivyExportHandoff = {
  status: 'open_browser';
  url: typeof PRIVY_HOME_URL;
};

/**
 * Where to send a Privy embedded wallet for export.
 *
 * `@privy-io/expo` 0.65.1 (and 0.78.2) has no browser export method. Privy only
 * runs that in the React web SDK, inside a secure browser. `recover()` restores
 * on-device entropy and does not show the key, so it is not used. This returns
 * Privy Home and nothing else — the sheet opens that URL and never reads a key.
 */
export function beginPrivyExport(): PrivyExportHandoff {
  return { status: 'open_browser', url: PRIVY_HOME_URL };
}

/** Accept only the bare Privy Home URL. Returns that constant, never the input. */
export function assertPrivyHomeUrl(url: string): typeof PRIVY_HOME_URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Privy export URL is not Privy Home');
  }
  const barePath = parsed.pathname === '/' || parsed.pathname === '';
  if (
    parsed.protocol !== 'https:'
    || parsed.hostname !== 'home.privy.io'
    || parsed.port !== ''
    || !barePath
    || parsed.search !== ''
    || parsed.hash !== ''
    || parsed.username !== ''
    || parsed.password !== ''
  ) {
    throw new Error('Privy export URL is not Privy Home');
  }
  return PRIVY_HOME_URL;
}

/**
 * What the system browser told us. `cancel` and `dismiss` mean the in-app
 * browser closed. `opened` means Android launched it and will not call back.
 * None of these say the key was copied. `locked` and anything else mean the
 * browser never became the user's next step.
 */
export function interpretPrivyExportSession(
  result: { type?: string } | null | undefined,
): 'handed_off' | 'failed' {
  if (result?.type === 'cancel' || result?.type === 'dismiss' || result?.type === 'opened') {
    return 'handed_off';
  }
  return 'failed';
}

function remember(state: ConnectFlowState, step: ConnectStep): ConnectFlowState {
  return { ...state, history: [...state.history, state.step], step };
}

export function reduceConnectFlow(state: ConnectFlowState, event: ConnectFlowEvent): ConnectFlowState {
  switch (event.type) {
    case 'open': {
      if (event.linked) {
        return {
          ...state,
          step: { kind: 'connected' },
          linked: event.linked,
          history: [],
          setupOutstanding: false,
          setupAttempts: 0,
          setupFailure: null,
          externalError: null,
        };
      }
      if (event.privyAuthenticated && !event.walletLogin && (state.setupOutstanding || !event.hasEmbeddedWallet)) {
        return {
          ...state,
          step: { kind: 'fail_setup' },
          linked: null,
          history: [],
          setupOutstanding: true,
          externalError: null,
        };
      }
      return {
        ...state,
        step: { kind: 'entry' },
        linked: null,
        history: [],
        externalError: null,
      };
    }
    case 'back': {
      if (!canGoBack(state)) return state;
      const history = state.history.slice(0, -1);
      const step = state.history[state.history.length - 1];
      return { ...state, history, step, externalError: null };
    }
    case 'code_sent':
      if (state.step.kind !== 'entry') return state;
      return { ...remember(state, { kind: 'otp' }), externalError: null };
    case 'otp_rejected':
      if (state.step.kind !== 'otp') return state;
      return state;
    case 'login_failed':
      if (state.step.kind !== 'entry') return state;
      return { ...state, step: { kind: 'fail_login' }, history: [], externalError: null };
    case 'retry_login':
      if (state.step.kind !== 'fail_login') return state;
      return { ...state, step: { kind: 'entry' }, history: [] };
    case 'login_succeeded':
      // #1115: the already-signed-in carry-on fires from 'entry' too — login
      // is done, so the sheet moves to the wallet-setup step before setup
      // runs, and a failure there lands in fail_setup like the verify path.
      if (state.step.kind !== 'otp' && state.step.kind !== 'entry') return state;
      return {
        ...state,
        step: { kind: 'creating' },
        history: [],
        setupOutstanding: true,
        setupAttempts: 0,
        setupFailure: null,
        linked: null,
        externalError: null,
      };
    case 'wallet_setup_failed':
      if (state.step.kind !== 'creating' && state.step.kind !== 'connecting_external') return state;
      return {
        ...state,
        step: { kind: 'fail_setup' },
        history: [],
        setupAttempts: state.setupAttempts + 1,
        setupOutstanding: true,
        setupFailure: event.failure,
        linked: null,
      };
    case 'wallet_setup_succeeded':
      return {
        ...state,
        step: { kind: 'connected' },
        linked: event.linked,
        history: [],
        setupAttempts: 0,
        setupOutstanding: false,
        setupFailure: null,
        externalError: null,
      };
    case 'retry_wallet':
      if (state.step.kind !== 'fail_setup') return state;
      return { ...state, step: { kind: 'creating' } };
    case 'logout':
    case 'disconnected':
      return { ...INITIAL_CONNECT_FLOW };
    case 'choose_external':
      if (state.step.kind !== 'entry') return state;
      return {
        ...state,
        step: { kind: 'connecting_external' },
        externalError: null,
      };
    case 'external_cancelled':
      if (state.step.kind !== 'connecting_external') return state;
      return { ...state, step: { kind: 'entry' }, externalError: CONNECT_COPY.approvalCancelled };
    case 'dismiss_external_error':
      return { ...state, externalError: null };
    case 'external_failed':
      if (state.step.kind !== 'connecting_external') return state;
      return { ...state, step: { kind: 'entry' }, externalError: event.message };
    case 'open_export':
      if (state.step.kind !== 'connected' || state.linked !== 'privy') return state;
      return remember(state, { kind: 'export' });
    case 'export_not_now':
      if (state.step.kind !== 'export' || state.linked !== 'privy') return state;
      return { ...state, step: { kind: 'connected' }, history: [] };
    case 'export_continue':
      if (state.step.kind !== 'export' || state.linked !== 'privy') return state;
      return { ...state, step: { kind: 'export_opening' } };
    case 'export_handed_off':
      if (state.step.kind !== 'export_opening' || state.linked !== 'privy') return state;
      return { ...state, step: { kind: 'connected' }, history: [] };
    case 'export_failed':
      if (state.step.kind !== 'export_opening' || state.linked !== 'privy') return state;
      return { ...state, step: { kind: 'export_failed' } };
    case 'export_retry':
      if (state.step.kind !== 'export_failed' || state.linked !== 'privy') return state;
      return { ...state, step: { kind: 'export' }, history: [{ kind: 'connected' }] };
    case 'request_disconnect':
      if (state.step.kind !== 'connected' || !state.linked) return state;
      return { ...state, step: { kind: 'confirm_disconnect' }, history: [] };
    case 'cancel_disconnect':
      if (state.step.kind !== 'confirm_disconnect' || !state.linked) return state;
      return { ...state, step: { kind: 'connected' }, history: [] };
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}
