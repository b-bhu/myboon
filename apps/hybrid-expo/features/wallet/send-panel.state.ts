/**
 * Send panel state — pure helpers for the Wallet Send body (issue #822).
 *
 * The chips (25 / 50 / 75 / Max) fill the amount from the Spot USDC balance
 * the wallet summary already carries (decision, issue #822: read it through
 * `useWalletSummary`; no controller read, no new balance fetch). The balance
 * is the token's `balance` in token units, floored to the 6th decimal so a
 * chip never offers more than the wallet holds. Never the dollar value (#1120).
 *
 * No validation of the amount or address lives here (#823 owns it).
 */

import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { formatAtomicAmount, parseUiAmountToAtomic, sanitizeAmountInput } from '../swap/swap.math';

export const SEND_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SEND_USDC_DECIMALS = 6;

export const SEND_CHIPS = [
  { label: '25%', percent: 25 },
  { label: '50%', percent: 50 },
  { label: '75%', percent: 75 },
  { label: 'Max', percent: 100 },
] as const;

export type SendChipPercent = (typeof SEND_CHIPS)[number]['percent'];

/**
 * Token units (a JS number, e.g. 7.2795) to atomic units, floored: 7279500.
 * Works from the number's shortest text so float error never adds or drops a digit.
 */
function floorTokenUnitsToAtomic(units: number): string {
  const text = String(units);
  if (text.includes('e')) return BigInt(Math.floor(units * 10 ** SEND_USDC_DECIMALS)).toString();
  const [whole, fraction = ''] = text.split('.');
  const atomicFraction = `${fraction}${'0'.repeat(SEND_USDC_DECIMALS)}`.slice(0, SEND_USDC_DECIMALS);
  return (BigInt(whole) * BigInt(10 ** SEND_USDC_DECIMALS) + BigInt(atomicFraction)).toString();
}

/**
 * Spot USDC balance in atomic units (6 decimals), or null when it is unknown:
 * no summary, the Spot venue still loading, unavailable or not connected, or
 * the USDC row has no `balance`. A Spot venue that answers with no USDC row
 * holds 0. Reads `balance` only, never `valueUsd` (USDC is not always $1).
 */
export function spotUsdcAtomic(summary: WalletSummary | null): string | null {
  const spot = summary?.apps.spot;
  if (!spot || spot.status !== 'ok' || !spot.summary) return null;
  const rows = spot.summary.tokens.filter((token) => token.mint === SEND_USDC_MINT);
  if (rows.length > 1) return null;
  const usdc = rows[0];
  if (!usdc) return '0';
  const balance = usdc.balance;
  if (balance === null || !Number.isFinite(balance) || balance < 0) return null;
  return floorTokenUnitsToAtomic(balance);
}

/** The amount-input text a chip puts in: `percent` of the balance, plain decimal. */
export function chipAmountText(balanceAtomic: string, percent: number): string {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw Error('Invalid percentage');
  return formatAtomicAmount(
    ((BigInt(balanceAtomic) * BigInt(percent)) / 100n).toString(),
    SEND_USDC_DECIMALS,
    SEND_USDC_DECIMALS,
  );
}

/** The balance as shown on the amount card ("Bal 250.5"). */
export function balanceText(balanceAtomic: string): string {
  return formatAtomicAmount(balanceAtomic, SEND_USDC_DECIMALS, 2);
}

/** The server caches the wallet summary for 15 seconds, so the second refetch waits 16 (#1132). */
export const SEND_SECOND_REFETCH_MS = 16_000;

/**
 * The balance after a confirmed send (#1132): the balance before the send minus
 * the amount, never below 0. Atomic strings in, atomic string out.
 */
export function sendBalanceAfter(balanceAtomic: string, amountAtomic: string): string {
  const after = BigInt(balanceAtomic) - BigInt(amountAtomic);
  return after < BigInt(0) ? '0' : after.toString();
}

/**
 * The balance Send shows after a confirmed send (#1132).
 * - No local figure: the latest summary balance (may be null).
 * - A latest summary balance that is not one of the known-stale balances wins.
 * - Otherwise the local figure stays: the server's old cached answer, a failed
 *   refetch, or no new answer.
 * `staleAtomics` lists every balance shown before a confirmed send since the
 * address was set, so a second send does not let an older cached balance win.
 */
export function pickSendBalance(input: {
  localAtomic: string | null;
  staleAtomics: string[];
  latestAtomic: string | null;
}): string | null {
  if (input.localAtomic === null) return input.latestAtomic;
  if (input.latestAtomic !== null && !input.staleAtomics.includes(input.latestAtomic))
    return input.latestAtomic;
  return input.localAtomic;
}

/** Keep typed amount text to digits and one decimal point, at most 6 decimals. */
export function sanitizeAmountText(text: string): string {
  return sanitizeAmountInput(text, SEND_USDC_DECIMALS);
}

// Slider states and copy — issue #825 (frames "Send · empty", "Send",
// "Send · in progress", "Send · done", "Send · failed").

/** `checking` (#1122): the send's result is unknown; a tap checks the chain, never sends. */
export type SendStage = 'idle' | 'pending' | 'checking' | 'done' | 'failed';

/** The strip line shown while a send is being checked (#1122). */
export const SEND_CHECKING_STRIP = 'Checking your send. It may still arrive.';

/** The cards, chips, Paste and the mode switch are locked while a send is pending or being checked. */
export function sendInputsLocked(stage: SendStage): boolean {
  return stage === 'pending' || stage === 'checking';
}

/** Typed amount text to atomic units, or null while it is empty, zero or malformed. */
export function sendAmountAtomic(text: string): string | null {
  try {
    return parseUiAmountToAtomic(text, SEND_USDC_DECIMALS);
  } catch {
    return null;
  }
}

/** First 4 and last 4 characters of an address: "7xKX…gAsU". */
export function shortSendAddress(address: string): string {
  return address.length > 8 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

/** The USDC amount as written in slider copy: plain decimal, no trailing zeros. */
export function sendAmountLabel(amountAtomic: string): string {
  return formatAtomicAmount(amountAtomic, SEND_USDC_DECIMALS, SEND_USDC_DECIMALS);
}

export function rentLineText(lamports: number): string {
  return (
    'Estimated rent to create their USDC account · ' + formatAtomicAmount(String(lamports), 9, 9) + ' SOL'
  );
}

/** Keep sizing exact even for tiny balances. Only the visual fill is a float. */
export function sendShare(amount: string | null, balance: string | null, sliding: number | null = null) {
  const exact = !balance || balance === '0' ? 0 : (sliding ?? (100 * Number(amount)) / Number(balance));
  const value = Math.min(100, exact);
  const rounded = Math.round(value);
  if (amount && balance && balance !== '0' && sliding === null && BigInt(amount) > BigInt(balance))
    return { value: 100, label: 'Over' };
  if (value > 0 && value < 1) return { value, label: '<1%' };
  if (
    rounded === 100 &&
    (value < 100 || (sliding === null && amount && balance && BigInt(amount) < BigInt(balance)))
  )
    return { value, label: '>99%' };
  return { value, label: (Math.abs(exact - rounded) > 0.000001 ? '≈' : '') + rounded + '%' };
}

export function sendEquivalent(summary: WalletSummary | null, amount: string | null) {
  const spot = summary?.apps.spot;
  const price =
    spot?.status === 'ok' ? spot.summary?.tokens.find((t) => t.mint === SEND_USDC_MINT)?.priceUsd : null;
  if (!price || !Number.isFinite(price) || price < 0) return '—';
  const usd = (Number(amount) / 10 ** SEND_USDC_DECIMALS) * price;
  return Number.isFinite(usd) ? '$' + usd.toFixed(2) : '—';
}

const SEND_OFF_REASON_COPY = {
  'no-wallet': 'Connect a Solana wallet',
  'no-amount': 'Enter an amount',
  'no-recipient': 'Enter a recipient',
  'over-balance': 'Insufficient USDC',
  'balance-unknown': 'Balance unavailable',
  loading: 'Loading balance…',
  signer: 'Signing unavailable',
  sizing: 'Adjusting amount…',
  paste: 'Reading clipboard…',
  invalid: 'Check recipient',
  'invalid-amount': 'Invalid amount',
};

export function sendOffReason(input: {
  hasWallet: boolean;
  hasAddress: boolean;
  amountAtomic: string | null;
  balanceAtomic: string | null;
  loading: boolean;
  canSign?: boolean;
  invalid?: boolean;
  amountError?: boolean;
  pasting?: boolean;
  sizing?: boolean;
}): keyof typeof SEND_OFF_REASON_COPY | null {
  if (!input.hasWallet) return 'no-wallet';
  if (input.sizing) return 'sizing';
  if (input.amountError) return 'invalid-amount';
  if (input.amountAtomic === null) return 'no-amount';
  if (input.loading) return 'loading';
  if (input.balanceAtomic === null) return 'balance-unknown';
  if (BigInt(input.amountAtomic) > BigInt(input.balanceAtomic)) return 'over-balance';
  if (input.pasting) return 'paste';
  if (input.invalid) return 'invalid';
  if (!input.hasAddress) return 'no-recipient';
  if (input.canSign === false) return 'signer';
  return null;
}

export interface SendSliderInput {
  stage: SendStage;
  offReason: ReturnType<typeof sendOffReason>;
  amount: string;
  address: string;
  detail: string;
  tookSeconds?: number;
}

export function sendSliderCopy({ stage, offReason, amount, address, detail, tookSeconds }: SendSliderInput) {
  if (stage === 'pending') return { small: 'Confirming on Solana', strong: 'Sending…' };
  if (stage === 'checking') return { small: 'Checking transfer', strong: 'Tap to check again' };
  if (stage === 'done') {
    return {
      small: tookSeconds ? 'Confirmed in ' + tookSeconds + 's' : 'Confirmed',
      strong: 'Sent · ' + amount + ' USDC',
    };
  }
  if (offReason) return { small: detail, strong: SEND_OFF_REASON_COPY[offReason] };
  return {
    small: amount + ' USDC to ' + shortSendAddress(address),
    strong: stage === 'failed' ? 'Hold to retry send' : 'Hold to send',
  };
}
