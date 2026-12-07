/**
 * How Meteora sends a transaction through whatever wallet is connected (#1083).
 *
 * An external wallet (MWA) signs and sends in one call: `signAndSendTransaction`.
 * An email or Google (Privy) wallet only signs: it has `signTransaction` and no
 * send. For that wallet the transaction is signed first, then the signed bytes
 * are sent with `sendRawTransaction`, the same way Move sends for Privy
 * (`contextSignAndSend` in `features/wallet/move/move-run-store.ts`, #1061).
 *
 * PURE: no react or react-native imports.
 */

export type MeteoraSendFn = (transaction: unknown) => Promise<unknown>;

/**
 * A wallet's own signing call. Its parameter is whatever transaction type that
 * wallet takes (Privy's is generic over Transaction and VersionedTransaction;
 * the external wallet's send also takes a second argument), so its arguments
 * are typed `never` here and it is called through `MeteoraSendFn` below with
 * the one argument Meteora has always passed.
 */
type WalletFn = (...args: never[]) => Promise<unknown>;

export interface MeteoraSendWallet {
  signAndSendTransaction?: WalletFn | null;
  signTransaction?: WalletFn | null;
}

export interface MeteoraSendConnection {
  sendRawTransaction(raw: Uint8Array): Promise<string>;
}

/** The slice of the app wallet (`useWallet()`) that Meteora reads. */
export interface MeteoraAppWallet extends MeteoraSendWallet {
  connected: boolean;
  address: string | null;
  source?: string;
  isPreparing?: boolean;
}

/**
 * The wallet shape Meteora's adapters take (`MeteoraPrepareContext['wallet']`):
 * the address and state, plus both signing calls when the wallet has them.
 */
export function meteoraContextWallet(wallet: MeteoraAppWallet) {
  const signAndSend = wallet.signAndSendTransaction as MeteoraSendFn | null | undefined;
  const sign = wallet.signTransaction as MeteoraSendFn | null | undefined;
  return {
    connected: wallet.connected,
    address: wallet.address,
    source: wallet.source,
    isPreparing: wallet.isPreparing ?? false,
    signAndSendTransaction: typeof signAndSend === 'function'
      ? (transaction: unknown) => signAndSend(transaction)
      : null,
    signTransaction: typeof sign === 'function'
      ? (transaction: unknown) => sign(transaction)
      : null,
  };
}

/** True when the wallet can sign and send, by either route. */
export function walletCanSend(wallet: MeteoraSendWallet): boolean {
  return typeof wallet.signAndSendTransaction === 'function'
    || typeof wallet.signTransaction === 'function';
}

/**
 * The send Meteora acts through, or null when the wallet can do neither.
 * `signAndSendTransaction` wins when present, so external wallets are unchanged.
 */
export function sendFor(
  wallet: MeteoraSendWallet,
  connection: MeteoraSendConnection,
): MeteoraSendFn | null {
  const signAndSend = wallet.signAndSendTransaction as MeteoraSendFn | null | undefined;
  if (typeof signAndSend === 'function') return signAndSend;
  const sign = wallet.signTransaction as MeteoraSendFn | null | undefined;
  if (typeof sign !== 'function') return null;
  return async (transaction: unknown): Promise<string> => {
    const signed = (await sign(transaction)) as { serialize(): Uint8Array };
    return connection.sendRawTransaction(signed.serialize());
  };
}
