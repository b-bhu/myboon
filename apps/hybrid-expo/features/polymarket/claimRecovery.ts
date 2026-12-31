import { CancelledSigningError, WalletType, type Position, type SecureClient, type TransactionHandle } from '@polymarket/client';
import { sharesAvailable } from './accountOverview';
import { evidenceDecimal, exactRedemption, type RedeemEvidence } from './activityTimeline';
import { lifecycle, settlement, type ContractRules } from './catalog/marketRules';
import { operationKey, type ClaimRecord, type DispatchContext, type OperationAttempt, type OperationOwner,
  type OperationResult } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import type { OrderSnapshot } from './orderLifecycle';
import { UNIT } from './orderUnits';
import type { PolymarketInspectionTarget } from './polymarket.navigation';
import type { PortfolioData } from './polymarket.api';

export type ClaimPick = { conditionId: string; asset: string; proxyWallet: string };

/** Never sum a potentially paid collectible with a newer cash sample. Do
 * not subtract or add a payout locally. The next clean SDK projection wins. */
export function collectionOverlap(rows: OperationAttempt[], portfolio: PortfolioData) {
  const held = [...portfolio.positions, ...portfolio.redeemablePositions, ...portfolio.settlementPositions ?? []];
  return rows.some(row => row.kind === 'claim' && !!row.claim && ['pending', 'completed'].includes(row.state) &&
    held.some(p => p.conditionId.toLowerCase() === row.subject && row.claim?.legs.some(l => l.assetId === p.asset)));
}
export type ClaimAccount = { client: SecureClient; owner: OperationOwner };
export type ClaimReview = {
  target: PolymarketInspectionTarget; question: string; status: string; award?: ClaimRecord;
  eligible: boolean; terms: string; current(): boolean;
  phase?: 'closed' | 'awaiting' | 'disputed' | 'loss' | 'split' | 'claimable' | 'empty' | 'unavailable';
  scope?: { wallet: string; conditionId: string; assetId: string; outcomeIndex: number;
    shares: string; balance: string; reserved: string; redeemable: boolean; cost?: string; outcome: string }[];
};
export type ClaimControl = {
  review(): Promise<ClaimReview>;
  availableCash?(): Promise<string | null>;
  submit(): Promise<TransactionHandle>;
  transaction(id: string): Promise<{ transactionId: string; transactionHash: string | null; state: string }>;
  receipt(hash: string): Promise<{ success: boolean; paid: bigint; block: string } | null>;
  redemptions(hash: string, condition: string): Promise<RedeemEvidence[]>;
  reflected(block: string): Promise<boolean>;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const validHash = (s?: string | null): s is string => !!s && /^0x[\da-f]{64}$/i.test(s);
function micro(value: string | null | undefined) {
  if (typeof value !== 'string' || !/^\d{1,78}(?:\.\d{1,6}0*)?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.slice(0, 6).padEnd(6, '0'));
}
const decimal = (value: bigint) => (value < 0n ? '−' : '') + evidenceDecimal(
  String((value < 0n ? -value : value) / UNIT) + '.' + String((value < 0n ? -value : value) % UNIT).padStart(6, '0'));

export function claimTotals(award: ClaimRecord) {
  const gross = award.legs.reduce((total, leg) => total + micro(leg.gross)!, 0n);
  const basis = award.legs.every(leg => micro(leg.basis) !== null)
    ? award.legs.reduce((total, leg) => total + micro(leg.basis)!, 0n) : null;
  return { gross: decimal(gross), net: basis == null ? null : decimal(gross - basis) };
}

type Input = {
  target: PolymarketInspectionTarget; rules: ContractRules; resolution: Parameters<typeof settlement>[1];
  rows: Position[]; balances: bigint[]; orders: OrderSnapshot; walletType: WalletType;
  owner: OperationOwner; negRisk: boolean; checked: number;
};

/** Both CTF and the V2 condition workflow can consume the opposite holding.
 * Neither the display mark nor the winning-position page defines this set. */
export function reviewClaim(input: Input): ClaimReview {
  const { owner, rules, target, resolution, balances, orders, rows, walletType, negRisk, checked } = input;
  const state = lifecycle(rules, resolution, Date.now());
  const { payouts, resolvedAt } = settlement(rules, resolution);
  const scope: NonNullable<ClaimReview['scope']> = [];
  const view = (status: string, award?: ClaimRecord, eligible = false,
    phase: ClaimReview['phase'] = 'unavailable'): ClaimReview => ({
    question: rules.question, status, phase, scope, award, eligible, target,
    terms: JSON.stringify([operationKey(owner), walletType, target, rules.key, rules.question, negRisk, status, award]),
    current: () => Date.now() - checked < 30_000 && Date.now() >= checked && orders.current?.() !== false,
  });
  if (!rules.condition || !same(rules.condition, target.conditionId) || rules.marketId !== target.marketId ||
      rules.ids[target.side === 'yes' ? 0 : 1] !== target.assetId || rules.ids[0] === rules.ids[1] ||
      !rules.ids.every(id => !!id && /^[1-9]\d{0,77}$/.test(id))) throw Error('Question changed');
  if (rules.uma === 'disputed' || state === 'Disputed') return view('Disputed', undefined, false, 'disputed');
  if (state === 'Proposed') return view(state, undefined, false, 'awaiting');
  if (!payouts) return view(state === 'Resolved' ? 'Payout unavailable' : state, undefined, false,
    state === 'Resolved' ? 'unavailable' : rules.closed && !resolution ? 'closed' : 'awaiting');
  if (!rules.closed || rules.active) return view('Waiting for final market status', undefined, false, 'awaiting');
  const ratios = resolution?.payouts?.map(micro);
  if (!ratios || ratios.length !== 2 || ratios[0] == null || ratios[1] == null || ratios[0] + ratios[1] !== UNIT) return view('Payout unavailable');
  if (balances.length !== 2 || balances.some(size => size < 0n) || rows.length > 2 ||
      rows.some(r => !same(r.wallet, owner.wallet) || !same(r.conditionId, target.conditionId) ||
        !rules.ids.includes(r.assetId) || r.eventId && r.eventId !== target.eventId)) throw Error('Holding changed');
  const legs: ClaimRecord['legs'] = [];
  let locked = false;
  let pending = false;
  for (const index of [0, 1] as const) {
    const assetId = rules.ids[index]!;
    const positions = rows.filter(row => row.assetId === assetId);
    const balance = balances[index];
    if (!positions.length && !balance) {
      if (!sharesAvailable(assetId, '0', orders)) locked = true;
      continue;
    }
    const row = positions[0];
    if (positions.length !== 1 || !balance || micro(row.currentSize) !== balance ||
        row.outcomeIndex !== index || row.outcome?.trim() !== rules.labels[index]?.trim() ||
        (row.oppositeAssetId && row.oppositeAssetId !== rules.ids[1 - index]) ||
        (target.version === 'v1' && row.negativeRisk !== negRisk)) throw Error('Could not verify all holdings');
    if (row.status !== 'REDEEMABLE' || row.redeemable !== true) pending = true;
    const qty = sharesAvailable(assetId, row.currentSize, orders);
    if (!qty || qty.locked > 0) locked = true;
    const basis = micro(row.entryCostUsdc);
    scope.push({ wallet: row.wallet, conditionId: row.conditionId, assetId, outcomeIndex: index,
      shares: decimal(balance), balance: decimal(balance), reserved: qty ? String(qty.locked) : '',
      redeemable: row.status === 'REDEEMABLE' && row.redeemable === true, outcome: rules.labels[index],
      ...(basis != null && { cost: decimal(basis) }) });
    legs.push({ assetId, index, label: rules.labels[index], shares: decimal(balance),
      gross: decimal(balance * ratios[index]! / UNIT), ...(basis != null && { basis: decimal(basis) }) });
  }
  const selected = legs.find(leg => leg.assetId === target.assetId);
  if (!selected) return view('No remaining shares for this outcome', undefined, false, 'empty');
  const award = { settledAt: resolvedAt, legs };
  if (ratios[selected.index] === 0n) return view('Resolved without a payout on this side', award, false, 'loss');
  if (selected.gross === '0') return view('Payout below one micro-unit', award);
  if (pending) return view('Awaiting redemption eligibility', award);
  if (locked || orders.current?.() === false) return view('Shares reserved or orders unverified', award);
  // A V2 EOA with two sides creates two separately submitted transactions.
  // The SDK only returns the last handle. A single claim cannot track both.
  if (![WalletType.EOA, WalletType.POLY_PROXY, WalletType.GNOSIS_SAFE, WalletType.DEPOSIT_WALLET].includes(walletType)) {
    return view('Unverified wallet type', award);
  }
  if (target.version === 'v2' && legs.length > 1 && walletType === WalletType.EOA) {
    return view('Multiple wallet transactions required. Collection unavailable.', award);
  }
  const split = ratios[0] > 0n && ratios[1] > 0n;
  return view(split ? 'Split payout ready to collect' : 'Ready to collect', award, true, split ? 'split' : 'claimable');
}

export function claimIntent(owner: OperationOwner, target: PolymarketInspectionTarget) {
  return { owner, kind: 'claim' as const, subject: target.conditionId.toLowerCase(), target };
}

// An SDK ID can outlive its first HTTP response. Losing both identifiers
// leaves this operation pending. Similar payouts or deposits prove nothing.
export async function recoverClaim(account: ClaimAccount, api: ClaimControl, row: OperationAttempt,
  current: () => boolean, record: DispatchContext['recordIds']): Promise<OperationResult> {
  const { owner, client } = account;
  const valid = () => current() && matchesOwner(client, owner);
  let award = row.claim;
  let hash = row.transactionHash;
  if (!valid() || row.kind !== 'claim' || row.state !== 'pending' || !award || !row.target ||
      row.subject !== row.target.conditionId.toLowerCase()) return 'pending';
  if (award.creditedAt) return 'completed';
  if (!hash && row.transactionId) {
    const tx = await api.transaction(row.transactionId);
    if (!valid() || tx.transactionId !== row.transactionId) return 'pending';
    if (!tx.transactionHash && !award.confirmedAt && ['STATE_FAILED', 'STATE_INVALID'].includes(tx.state)) return 'failed';
    if (!validHash(tx.transactionHash)) return 'pending';
    hash = tx.transactionHash;
    await record({ transactionHash: hash });
  }
  if (!validHash(hash) || !valid()) return 'pending';
  const receipt = await api.receipt(hash);
  if (!receipt || !valid()) return 'pending';
  if (!receipt.success) return award.confirmedAt ? 'pending' : 'failed';
  if (receipt.paid !== micro(claimTotals(award).gross) || receipt.paid <= 0n) return 'pending';
  const evidence = await api.redemptions(hash, row.subject);
  if (!valid() || !exactRedemption(evidence, owner, hash, row.subject, award)) return 'pending';
  if (!award.confirmedAt) {
    award = { ...award, confirmedAt: Date.now() };
    await record({ claim: award });
  }
  if (!valid() || !await api.reflected(receipt.block) || !valid()) return 'pending';
  await record({ claim: { ...award, creditedAt: Date.now() } });
  return 'completed';
}

export async function dispatchClaim(account: ClaimAccount, api: ClaimControl,
  review: ClaimReview, ctx: DispatchContext): Promise<OperationResult> {
  const { client, owner } = account;
  const valid = () => ctx.current() && matchesOwner(client, owner);
  if (!valid() || !review.current() || !review.eligible || !review.award) return 'failed';
  const fresh = await api.review();
  const ready = () => valid() && review.current() && fresh.current();
  if (!fresh.eligible || !ready() || fresh.terms !== review.terms) return 'failed';
  const claim = review.award;
  await ctx.beforeDispatch({ claim });
  if (!ready()) return 'failed';
  let handle: TransactionHandle;
  try { handle = await api.submit(); }
  catch (error) {
    if (CancelledSigningError.isError(error)) return 'failed';
    throw error;
  }
  const ids = { transactionId: handle.transactionId ?? undefined, transactionHash: handle.transactionHash ?? undefined };
  await ctx.recordIds(ids);
  if (!valid()) return 'pending';
  const outcome = await handle.wait();
  await ctx.recordIds({ transactionId: outcome.transactionId ?? undefined, transactionHash: outcome.transactionHash });
  return recoverClaim(account, api, {
    ...claimIntent(owner, review.target), state: 'pending', id: ctx.id, createdAt: Date.now(),
    ...ids, transactionHash: outcome.transactionHash, claim,
  }, valid, ctx.recordIds);
}
