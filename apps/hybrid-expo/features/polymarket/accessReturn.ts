import { planPolymarketEntry } from './polymarketConnect';
import type { PolymarketInspectionTarget } from './polymarket.navigation';

export type DraftAccount = {
  user: string | undefined | null;
  signer: string | null;
  wallet: string | null;
};

export type AccessDraft = {
  target: PolymarketInspectionTarget;
  action: 'buy' | 'sell';
  amount: string;
  mode: 'market' | 'limit';
  limitPriceCents: number;
  cutoff: number | null;
  account: DraftAccount;
};

export function sameTarget(a: PolymarketInspectionTarget, b: PolymarketInspectionTarget) {
  return a.rootEventId === b.rootEventId && a.eventId === b.eventId && a.marketId === b.marketId
    && a.version === b.version && a.assetId === b.assetId && a.side === b.side
    && a.conditionId === b.conditionId && a.roundSlug === b.roundSlug;
}

// A guest may nominate a wallet only by starting the sign-in path. Hydration is
// not a logout. A changed owner, EOA or deposit address ends the draft.
export function resumeDraft(
  draft: AccessDraft, current: DraftAccount, target: PolymarketInspectionTarget,
  now: number, connecting = false,
): AccessDraft | null {
  const previous = draft.account;
  if (!sameTarget(draft.target, target) || (target.roundSlug && draft.cutoff == null)
    || (draft.cutoff != null && (!Number.isFinite(draft.cutoff) || now >= draft.cutoff))) return null;
  if (current.user === undefined) return draft;
  if (previous.user && current.user !== previous.user) return null;
  if (!previous.user && current.user && !connecting && previous.user !== undefined) return null;
  if (previous.signer && previous.signer.toLowerCase() !== current.signer?.toLowerCase()) return null;
  if (previous.wallet && previous.wallet.toLowerCase() !== current.wallet?.toLowerCase()) return null;
  return { ...draft, account: current };
}

export type VenueAccess = 'open' | 'restricted' | 'close-only' | 'unknown';
export type AccessAction = AccessDraft['action'] | 'cancel' | 'claim';

// A venue mode can block a request. It never supplies authority to reduce,
// cancel or claim a position. Each operation must independently prove that.
export function allowsAction(venue: VenueAccess, action: AccessAction, authorized: boolean) {
  return authorized && (venue === 'open' || (venue === 'close-only' && action !== 'buy'));
}

export type AccessEvidence = {
  venue: VenueAccess;
  approved: boolean | null;
  availableCash: number | null;
  fresh: boolean;
};

export type AccessState = 'restoring' | 'guest' | 'provision' | 'setup' | 'checking' | 'failed' | 'reconnect'
  | 'stale' | 'restricted' | 'close-only' | 'approval' | 'fund' | 'review' | 'unavailable';

export function accessState(input: {
  account: DraftAccount;
  restoring: boolean;
  ready: boolean;
  unsupported?: boolean;
  evidence?: AccessEvidence;
  pending: boolean;
  amount: number;
}): AccessState {
  const { account, evidence, ready, pending, amount } = input;
  if (input.restoring || account.user === undefined) return 'restoring';
  if (input.unsupported) return 'unavailable';
  if (evidence?.venue === 'restricted') return 'restricted';
  if (evidence?.venue === 'close-only') return 'close-only';
  const plan = planPolymarketEntry({ hasSigner: !!account.signer, isPrivyUser: !!account.user });
  if (plan.kind === 'open_sheet') return 'guest';
  if (plan.kind === 'connect_signer') return 'provision';
  if (pending) return 'checking';
  if (!evidence || evidence.venue === 'unknown') return 'failed';
  if (!evidence.fresh) return 'stale';
  if (!ready) return 'setup';
  if (!account.wallet || evidence.approved == null) return 'failed';
  if (!evidence.approved) return 'approval';
  if (evidence.availableCash === null || !Number.isFinite(evidence.availableCash)) return 'failed';
  if (amount > evidence.availableCash || evidence.availableCash <= 0) return 'fund';
  return 'review';
}

export const accessCopy: Record<AccessState, [string, string]> = {
  guest: ['Sign in', 'Connect to review this pick. No order will be sent.'],
  restoring: ['Restoring wallet', 'Checking your existing wallet session.'],
  provision: ['Connect wallet', 'Add the EVM wallet to your signed-in account.'],
  setup: ['Enable trading', 'Review the wallet setup and approval requests to continue.'],
  reconnect: ['Reconnect', 'Your Polymarket session needs to be renewed. No order was sent.'],
  approval: ['Review approvals', 'Trading approvals are missing. Review them in your wallet.'],
  checking: ['Checking access', 'Refreshing market and account details.'],
  restricted: ['View only', 'Polymarket has restricted trading. You can keep browsing.'],
  'close-only': ['View account', 'No new buys. Eligible positions can be reduced and open orders cancelled.'],
  failed: ['Retry checks', 'Could not verify this account or market. No order was sent.'],
  stale: ['Refresh review', 'The previous checks have expired. Review updated prices and cash.'],
  unavailable: ['View only', 'This wallet or market is unavailable for this pick.'],
  fund: ['Add funds', 'Available cash is too low. Use Deposit in Profile, then return to review.'],
  review: ['Preview only', 'Review your pick. Order submission is disabled in preview.'],
};
