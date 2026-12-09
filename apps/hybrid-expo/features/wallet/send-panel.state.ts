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
import {
  formatAtomicAmount,
  parseUiAmountToAtomic,
  percentageOfAtomic,
  sanitizeAmountInput,
} from '../swap/swap.math';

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
  const usdc = spot.summary.tokens.find((token) => token.mint === SEND_USDC_MINT);
  if (!usdc) return '0';
  const balance = usdc.balance;
  if (balance === null || !Number.isFinite(balance) || balance < 0) return null;
  return floorTokenUnitsToAtomic(balance);
}

/** The amount-input text a chip puts in: `percent` of the balance, plain decimal. */
export function chipAmountText(balanceAtomic: string, percent: SendChipPercent): string {
  return formatAtomicAmount(
    percentageOfAtomic(balanceAtomic, percent),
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
  if (input.latestAtomic !== null && !input.staleAtomics.includes(input.latestAtomic)) return input.latestAtomic;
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

/** The rent line shown before the swipe and in the receipt. */
export function rentLineText(rentLamports: number): string {
  return `Includes ~${(rentLamports / 1e9).toFixed(3)} SOL to create their USDC account`;
}

/** Why the slider is off (issue #1120): the words on its big line. */
export type SendOffReason = 'no-wallet' | 'incomplete' | 'over-balance' | 'balance-unknown';

export interface SendOffReasonInput {
  /** The wallet has a Solana address. */
  hasWallet: boolean;
  /** A valid address is typed or pasted. */
  hasAddress: boolean;
  amountAtomic: string | null;
  balanceAtomic: string | null;
  /** The wallet summary is still being fetched. */
  loading: boolean;
}

/** The reason the slider is off. Only a wallet, an address and an amount reach the balance rules. */
export function sendOffReason(input: SendOffReasonInput): SendOffReason {
  if (!input.hasWallet) return 'no-wallet';
  if (!input.hasAddress || input.amountAtomic === null) return 'incomplete';
  if (input.balanceAtomic === null) return input.loading ? 'incomplete' : 'balance-unknown';
  return BigInt(input.amountAtomic) > BigInt(input.balanceAtomic) ? 'over-balance' : 'incomplete';
}

const SEND_OFF_REASON_COPY: Record<SendOffReason, string> = {
  'no-wallet': 'Connect a Solana wallet',
  incomplete: 'Enter an address and amount',
  'over-balance': 'Not enough USDC',
  'balance-unknown': 'Balance unavailable',
};

export interface SendSliderInput {
  stage: SendStage;
  /** Valid address and an amount within the balance. */
  ready: boolean;
  /** Why the slider is off, when not ready. Defaults to "incomplete". */
  offReason?: SendOffReason;
  /** Amount as written in copy (see `sendAmountLabel`). */
  amount: string;
  address: string;
  tookSeconds?: number;
}

export interface SendSliderCopy {
  small: string;
  strong: string;
}

export function sendSliderCopy(input: SendSliderInput): SendSliderCopy {
  const { stage, ready, offReason = 'incomplete', amount, address, tookSeconds = 1 } = input;
  if (stage === 'pending') return { small: 'Step 1 of 1', strong: 'Sending...' };
  if (stage === 'checking') return { small: 'Step 1 of 1 · checking', strong: 'Tap to check again' };
  if (stage === 'done') {
    return { small: `Done · ~$0.001 fees · took ${tookSeconds}s`, strong: `Sent · ${amount} USDC` };
  }
  if (stage === 'failed') return { small: 'Send failed · money is safe', strong: 'Slide to retry' };
  if (!ready) return { small: 'Swipe to send', strong: SEND_OFF_REASON_COPY[offReason] };
  return { small: 'Swipe to send', strong: `${amount} USDC to ${shortSendAddress(address)}` };
}
