import type { MoveRun, MovePlan, MovePlace } from '../wallet/move/move-plan';
import type { MoveQuote } from '../wallet/move/move-quote';
import type { BridgeQuote } from './polymarket.api';
import { withdrawalImpactError } from './withdraw-impact';
import type { TrackedWithdrawal } from './withdrawalTracking';
import type { createOperationGuard, DispatchContext, OperationIntent, OperationOwner } from './operationGuard';

export type Transfer = {
  attemptId: string;
  owner: OperationOwner;
  direction: 'deposit' | 'withdraw';
  phase: 'preparing' | 'sending' | 'accepted' | 'bridging' | 'credited' | 'failed';
  /** The bridge failed after the source confirmed. A refund has not been proven. */
  sourceDebitRisk?: true;
  withdrawal?: TrackedWithdrawal;
  excluded?: string[];
  truncated?: boolean;
  destination?: string;
  depositBalance?: number;
  paid?: number;
  feeEstimate: number;
  amount: number;
  expected: number;
  minimum: number;
  impact: number;
  expectedUnit: string;
};

export type MoveSession = {
  guard: ReturnType<typeof createOperationGuard>;
  owner: OperationOwner;
  current: () => boolean;
  credit: () => Promise<number | null>;
};
export type MoveReview = {
  opened?: (id: string) => void;
  expires: number;
  reviewedId: string | null;
  current: () => boolean;
  verify: () => Promise<boolean>;
  ordersCurrent?: () => boolean;
};
export type TransferAuthorization = {
  attempt: DispatchContext;
  valid: () => boolean;
};

export function transferIntent(owner: OperationOwner): OperationIntent {
  return { owner, kind: 'move', subject: 'wallet' };
}

export function predictionDirection(plan: Pick<MoveRun, 'steps'> | MovePlan) {
  if (!('steps' in plan)) return null;
  const leg = plan.steps.find(s => s.kind !== 'swap' && s.app === 'polymarket');
  return !leg || leg.kind === 'swap' ? null : leg.kind;
}

export function sameWallet(saved: OperationOwner, current?: OperationOwner) {
  return !!current && saved.wallet.toLowerCase() === current.wallet.toLowerCase() &&
    saved.signer.toLowerCase() === current.signer.toLowerCase();
}

export function reviewedQuote(prior: MoveQuote, next: MoveQuote, expires: number, now = Date.now()) {
  const previous = prior.polymarket;
  const updated = next.polymarket;
  return !!previous && !!updated && updated.amount === previous.amount && updated.received >= previous.received &&
    updated.cost <= previous.cost && updated.minimum >= previous.minimum && updated.impact <= previous.impact &&
    now < expires && next.receiveSymbol === prior.receiveSymbol &&
    Number.isFinite(next.receiveUi) && prior.receiveUi > 0 && next.receiveUi >= prior.receiveUi &&
    (['appUsd', 'networkUsd', 'swapUsd', 'totalUsd'] as const).every(k =>
      Number.isFinite(next.fees[k]) && next.fees[k] >= 0 && next.fees[k] <= prior.fees[k]);
}

export function bridgeTerms(quote: BridgeQuote, amount: number) {
  const fees = quote.estFeeBreakdown;
  const received = Number(quote.estToTokenBaseUnit) / 1e6;
  const minimum = fees.minReceived;
  const impact = fees.swapImpact;
  if (!Number.isFinite(amount) || amount <= 0 || !/^\d+$/.test(quote.estToTokenBaseUnit) ||
      !Number.isSafeInteger(Number(quote.estToTokenBaseUnit)) ||
      !(received > 0) || minimum == null || !Number.isFinite(minimum) || !(minimum > 0 && minimum <= received) ||
      impact == null || !Number.isFinite(impact) || impact < 0 ||
      ![fees.appFeeUsd, fees.fillCostUsd, fees.gasUsd].every(n => n != null && Number.isFinite(n) && n >= 0)) {
    throw Error('Bridge amounts or fees unavailable');
  }
  return { amount, received, minimum, impact, cost: fees.appFeeUsd! + fees.fillCostUsd! + fees.gasUsd! };
}

export function reviewedWithdrawal(quote: BridgeQuote, review: Transfer, amount: number) {
  const terms = bridgeTerms(quote, amount);
  return amount === review.amount && !withdrawalImpactError(terms.impact, terms.amount) && terms.received >= review.expected &&
    terms.minimum >= review.minimum && terms.impact <= review.impact && terms.cost <= review.feeEstimate;
}

// Called only after the exact transfer and its bridge completion have been
// verified. Never present a quote as an actual payment.
export function creditedAmount(transfer: Transfer, delta: number) {
  const amount = Math.round(delta * 1e6) / 1e6;
  return Number.isFinite(amount) && amount >= transfer.minimum && amount <= Math.max(transfer.expected, transfer.amount)
    ? amount : null;
}

function unit(place: MovePlace) {
  return place.kind === 'app' ? place.app === 'polymarket' ? 'pUSD' : 'USDC' : place.token.symbol;
}

// History is a receipt projection. It never contributes to balance or trading P&L.
export function transferEvidence(run: MoveRun) {
  const transfer = run.polymarket;
  if (!transfer) return null;
  return {
    id: run.id, attemptId: transfer.attemptId, createdAt: run.createdAt, direction: transfer.direction,
    phase: transfer.phase, source: run.amountUi, sourceUnit: unit(run.from),
    ...(transfer.sourceDebitRisk && { sourceDebitRisk: true as const }),
    solana: run.solanaOwner, destination: transfer.destination,
    received: transfer.paid, receivedUnit: transfer.direction === 'deposit' ? 'pUSD' : 'USDC',
    estimatedFees: transfer.feeEstimate, transactionId: transfer.withdrawal?.transactionId ?? null,
    transactionHash: transfer.withdrawal?.transactionHash ?? null,
    signature: transfer.direction === 'deposit' ? run.stepResults.at(-1) || null : null,
  };
}
export type TransferEvidence = NonNullable<ReturnType<typeof transferEvidence>>;

type Store = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
function historyKey(owner: OperationOwner, solana: string) {
  return 'myboon:polymarket:transfers:v1:' + JSON.stringify([owner.signer.toLowerCase(), owner.wallet.toLowerCase(), solana]);
}
export async function loadTransferEvidence(storage: Store, owner: OperationOwner, solana: string): Promise<TransferEvidence[]> {
  const raw = await storage.getItem(historyKey(owner, solana));
  if (!raw) return [];
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.some(row => !row?.id || !row.attemptId || row.solana !== solana)) throw Error('Invalid transfer history');
  return rows;
}
export async function saveTransferEvidence(storage: Store, run: MoveRun) {
  const row = transferEvidence(run);
  if (!row || !run.polymarket || !run.solanaOwner) return;
  const { owner } = run.polymarket;
  const prior = await loadTransferEvidence(storage, owner, run.solanaOwner);
  await storage.setItem(historyKey(owner, run.solanaOwner), JSON.stringify([row, ...prior.filter(before => before.id !== run.id)]));
}
