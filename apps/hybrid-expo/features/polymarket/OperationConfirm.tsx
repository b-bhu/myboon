import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { semantic, tokens } from '@/theme';
import { isPolymarketPreviewEnabled } from './navigationSession';
import {
  createOperationGuard, latestAttempt, operationKey,
  type ClaimRecord, type DispatchContext, type OperationAttempt, type OperationIntent, type OperationOwner, type OperationResult,
} from './operationGuard';

export function operationsEnabled() {
  return isPolymarketPreviewEnabled() && process.env.EXPO_PUBLIC_POLYMARKET_OPERATIONS === '1' &&
    process.env.EXPO_PUBLIC_PREDICT_E2E !== '1';
}

export const operations = createOperationGuard(AsyncStorage, operationsEnabled);
type Leg = {
  wallet: string; conditionId: string; assetId: string; outcomeIndex: number;
  shares: string; balance: string; reserved: string; redeemable: boolean; cost?: string; outcome: string;
};
type Snapshot = {
  status: 'closed' | 'awaiting' | 'disputed' | 'resolved'; settledAt?: number;
  payouts: string[] | null; assets: string[]; holdings: Leg[]; complete: boolean; mark?: number;
};
type Cash = { wallet: string; balance: string; reserved: string; block: number };
type Receipt = {
  wallet: string; conditionId: string; transactionId: string; transactionHash: string;
  state: 'confirmed' | 'reverted'; amount: string; outcomeIndex: number; block: number; timestamp: number;
};
type Selection = {
  origin: 'wallet' | 'detail' | 'profile'; conditionId: string; assetId: string;
  refreshAccount(owner: OperationOwner): void; onDismiss(): void;
};
export type ClaimInput = Selection & {
  readHoldings(owner: OperationOwner): Promise<Snapshot>;
  readCash(owner: OperationOwner): Promise<Cash>;
  readReceipt(owner: OperationOwner, attempt: OperationAttempt): Promise<Receipt | Receipt[] | null>;
  redeem(owner: OperationOwner, conditionId: string): Promise<{
    transactionId?: string; transactionHash?: string; wait(): Promise<{ transactionHash: string }>;
  }>;
};
type NativeReview = import('./claimRecovery').ClaimReview;
export type NativeClaimInput = Selection & {
  client: object;
  readReview(signal: AbortSignal): Promise<NativeReview>;
  readAvailable?(signal: AbortSignal): Promise<string | null>;
  canSign: boolean;
  dispatch(review: NativeReview, context: DispatchContext): Promise<OperationResult>;
  verify: Parameters<typeof operations.check>[3];
};
type ReviewInput = ClaimInput | NativeClaimInput;
type ReadState = 'loading' | 'failed' | 'empty' | 'ready' | 'stale';
type Account = { available: string | null; collectible: string | null; realizedPnl: string | null };
export type Claim = {
  readState: ReadState; phase: string; canConfirm: boolean; gross: string | null;
  net: string | null; available: string | null; collectible: string | null; scope: Leg[];
  assetId: string; transactionHash?: string; settledAt?: number; retry(): void; confirm(): void;
  dismiss(): void; retryLabel: string; closeLabel: string; account: Account;
  review?: NativeReview; busy: boolean;
};
const scale = 1_000_000n;
function amount(value: string) {
  if (typeof value !== 'string' || !/^\d{1,78}(?:\.\d{1,6}0*)?$/.test(value)) throw Error('Invalid settlement amount');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.slice(0, 6).padEnd(6, '0'));
}
function display(value: bigint): string {
  if (value < 0n) return '-' + display(-value);
  const tail = String(value % scale).padStart(6, '0').replace(/0+$/, '');
  return String(value / scale) + (tail ? '.' + tail : '');
}
function totals(claim?: ClaimRecord) {
  if (!claim) return { gross: null, net: null };
  const gross = claim.legs.reduce((sum, leg) => sum + amount(leg.gross), 0n);
  const net = claim.legs.every(leg => leg.basis != null)
    ? display(claim.legs.reduce((sum, leg) => sum - amount(leg.basis!), gross)) : null;
  return { gross: display(gross), net };
}
const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const validBlock = (block: number) => Number.isSafeInteger(block) && block > 0;
const hashPattern = /^0x[\da-f]{64}$/i;
type Evidence = {
  phase: string; eligible: boolean; scope: Leg[]; cash?: Cash; award?: ClaimRecord;
  review?: NativeReview; terms?: string; checked: number;
  nativeAvailable?: string | null; creditKey?: string;
};
function available(cash: Pick<Cash, 'balance' | 'reserved'>) {
  const free = amount(cash.balance) - amount(cash.reserved);
  if (free < 0n) throw Error('Invalid cash reservation');
  return display(free);
}
async function readEvidence(owner: OperationOwner, input: ReviewInput, signal: AbortSignal): Promise<Evidence> {
  const checked = Date.now();
  if ('readReview' in input) {
    const [settlement, balance] = await Promise.allSettled([
      input.readReview(signal), Promise.resolve().then(() => input.readAvailable?.(signal)),
    ]);
    if (settlement.status === 'rejected') throw settlement.reason;
    const review = settlement.value;
    const free = balance.status === 'fulfilled' ? balance.value : null;
    if (signal.aborted || review.target.assetId !== input.assetId ||
        !sameAddress(review.target.conditionId, input.conditionId)) throw Error('Selection changed');
    return { checked, phase: review.phase ?? 'unavailable', eligible: review.eligible, award: review.award,
      terms: review.terms, review, scope: review.scope ?? [], nativeAvailable: free == null ? free : display(amount(free)) };
  }
  const [snapshot, cash] = await Promise.all([input.readHoldings(owner), input.readCash(owner)]);
  if (signal.aborted || !sameAddress(cash.wallet, owner.wallet) || !validBlock(cash.block)) throw Error('Invalid account');
  available(cash);
  const { assets, payouts, status, holdings, settledAt } = snapshot;
  const scope = holdings.map(leg => ({ ...leg })).sort((a, b) => a.outcomeIndex - b.outcomeIndex);
  const result: Evidence = { checked, phase: status, eligible: false, scope, cash: { ...cash } };
  if (!snapshot.complete || !hashPattern.test(input.conditionId) || assets.length !== 2 || assets[0] === assets[1] ||
      !assets.every(id => /^[1-9]\d{0,77}$/.test(id)) || !assets.includes(input.assetId) ||
      new Set(scope.map(leg => leg.assetId)).size !== scope.length || scope.some(leg =>
        !sameAddress(leg.wallet, owner.wallet) || !sameAddress(leg.conditionId, input.conditionId) ||
        ![0, 1].includes(leg.outcomeIndex) || assets[leg.outcomeIndex] !== leg.assetId || !leg.outcome.trim() ||
        amount(leg.shares) <= 0n || amount(leg.shares) !== amount(leg.balance))) throw Error('Unverified scope');
  const selected = scope.find(leg => leg.assetId === input.assetId);
  if (!selected) return { ...result, phase: 'empty' };
  if (status !== 'resolved') return result;
  if (!payouts || payouts.length !== 2 || !settledAt || !validBlock(settledAt)) throw Error('Missing payout');
  const ratios = payouts.map(amount);
  if (ratios[0] + ratios[1] !== scale) throw Error('Invalid payout');
  const legs = scope.map(leg => ({ assetId: leg.assetId, index: leg.outcomeIndex as 0 | 1, label: leg.outcome,
    shares: display(amount(leg.shares)), gross: display(amount(leg.shares) * ratios[leg.outcomeIndex] / scale),
    ...(leg.cost != null && { basis: display(amount(leg.cost)) }) }));
  const award = { legs, settledAt };
  const positive = legs.some(leg => leg.assetId === input.assetId && amount(leg.gross) > 0n);
  const eligible = positive && scope.every(leg => leg.redeemable === true && amount(leg.reserved) === 0n);
  const phase = !positive ? 'loss' : ratios.every(ratio => ratio > 0n) ? 'split' : 'claimable';
  return { ...result, phase, award, eligible, terms: JSON.stringify([assets, ratios.map(display), award]) };
}

async function reconcile(owner: OperationOwner, input: ClaimInput, row: OperationAttempt,
  current: () => boolean, save: DispatchContext['recordIds'], cash?: Cash): Promise<OperationResult> {
  const award = row.claim;
  const before = award?.evidence;
  if (!award || !before || !current() || (!row.transactionId && !row.transactionHash)) return 'pending';
  if (award.creditedAt) return 'completed';
  const response = await input.readReceipt(owner, row);
  const receipts = Array.isArray(response) ? response : response ? [response] : [];
  const receipt = receipts[0];
  if (!current() || !receipt || !sameAddress(receipt.wallet, owner.wallet) || !sameAddress(receipt.conditionId, row.subject) ||
      (row.transactionId && receipt.transactionId !== row.transactionId) || !hashPattern.test(receipt.transactionHash) ||
      (row.transactionHash && !sameAddress(receipt.transactionHash, row.transactionHash)) ||
      !validBlock(receipt.block) || receipt.block < before.block || !validBlock(receipt.timestamp) ||
      receipt.timestamp < (award.settledAt ?? 0) ||
      !award.legs.some(leg => leg.index === receipt.outcomeIndex) ||
      (before.receiptBlock != null && before.receiptBlock !== receipt.block) ||
      (before.receiptAt != null && before.receiptAt !== receipt.timestamp)) return 'pending';
  const transactionHash = row.transactionHash ?? receipt.transactionHash;
  if (receipt.state === 'reverted' && receipts.length === 1 && !award.confirmedAt && amount(receipt.amount) === 0n &&
      award.legs.some(leg => leg.assetId === before.assetId && leg.index === receipt.outcomeIndex)) {
    await save({ transactionHash });
    return 'failed';
  }
  const gross = amount(totals(award).gross!);
  if (gross <= 0n || receipts.length > award.legs.length) return 'pending';
  const covered = new Set<number>();
  for (const part of receipts) {
    const leg = award.legs.find(candidate => candidate.index === part.outcomeIndex);
    if (!leg || covered.has(part.outcomeIndex) || part.state !== 'confirmed' ||
        !sameAddress(part.wallet, owner.wallet) || !sameAddress(part.conditionId, row.subject) ||
        part.transactionId !== receipt.transactionId || !sameAddress(part.transactionHash, transactionHash) ||
        part.block !== receipt.block || part.timestamp !== receipt.timestamp || amount(part.amount) !== amount(leg.gross)) return 'pending';
    covered.add(part.outcomeIndex);
  }
  if (award.legs.some(leg => amount(leg.gross) > 0n && !covered.has(leg.index))) return 'pending';
  const confirmed = { ...award, confirmedAt: award.confirmedAt ?? receipt.timestamp,
    evidence: { ...before, receiptBlock: receipt.block, receiptAt: receipt.timestamp } };
  if (!award.confirmedAt) await save({ transactionHash, claim: confirmed });
  if (!current() || !cash || !sameAddress(cash.wallet, owner.wallet) || cash.block < receipt.block ||
      amount(cash.balance) !== amount(before.balance) + gross) return 'pending';
  await save({ claim: { ...confirmed, creditedAt: Date.now(), evidence: { ...confirmed.evidence, creditBlock: cash.block } } });
  return 'completed';
}

function useClaim(owner: OperationOwner | null, input: ReviewInput | undefined,
  rows: OperationAttempt[] | undefined, journalError: boolean, retryJournal: () => void): Claim | undefined {
  const signer = owner?.signer;
  const wallet = owner?.wallet;
  const condition = input?.conditionId.toLowerCase();
  const key = JSON.stringify([signer, wallet, condition, input?.assetId, input?.origin]);
  const client = input && 'client' in input ? input.client : undefined;
  const source = useRef(input);
  useLayoutEffect(() => { source.current = input; }, [input]);
  const [state, setState] = useState<{ key: string; read: ReadState; value?: Evidence; busy?: boolean }>();
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const dismissed = useRef(false);
  const sending = useRef<object | null>(null);
  const generation = useRef(0);
  const notified = useRef<string | undefined>(undefined);
  const nativeCash = !!input && 'readReview' in input && !!input.readAvailable;
  const credits = nativeCash && rows ? rows.filter(row => row.kind === 'claim' && row.state === 'completed' &&
    row.claim?.creditedAt).map(row => [row.id, row.claim!.creditedAt]) : [];
  const creditKey = credits.length ? JSON.stringify(credits) : undefined;
  const walletCredits = useRef<string | undefined>(undefined);
  const requestedCredits = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    walletCredits.current = creditKey;
  }, [creditKey]);
  const load = useCallback(() => {
    const adapter = source.current;
    if (!adapter || !signer || !wallet || !condition || !mounted.current || dismissed.current || sending.current) return;
    const account = { signer, wallet };
    const intent = { owner: account, kind: 'claim' as const, subject: condition };
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const version = ++generation.current;
    const creditKey = walletCredits.current;
    requestedCredits.current = creditKey;
    const current = () => mounted.current && !dismissed.current && generation.current === version && !controller.signal.aborted;
    setState(old => ({ key, read: 'loading', value: old?.key === key ? old.value : undefined }));
    void (async () => {
      const [read, journal] = await Promise.allSettled([readEvidence(account, adapter, controller.signal), operations.list(account)]);
      if (!current()) return;
      const value = read.status === 'fulfilled' ? { ...read.value, creditKey } : undefined;
      if (value && journal.status === 'fulfilled') {
        setState({ key, value, read: value.phase === 'empty' ? 'empty' : value.review && !value.review.current() ? 'stale' : 'ready' });
      } else {
        setState(old => ({ key, value: old?.key === key ? old.value : undefined,
          read: old?.key === key && old.value ? 'stale' : 'failed' }));
      }
      if (journal.status !== 'fulfilled') return;
      const row = latestAttempt(journal.value, intent);
      if (!row || !['pending', 'prepared'].includes(row.state)) return;
      await operations.check(intent, row.id, current, 'verify' in adapter ? adapter.verify :
        (attempt, valid, save) => reconcile(account, adapter, attempt, valid, save, value?.cash));
    })().catch(() => {
      if (current()) setState(old => ({ key, value: old?.value, read: old?.value ? 'stale' : 'failed' }));
    });
  }, [key, signer, wallet, condition, client]);
  useLayoutEffect(() => {
    dismissed.current = false;
    sending.current = null;
    notified.current = undefined;
    requestedCredits.current = undefined;
    return () => { generation.current++; request.current?.abort(); mounted.current = false; };
  }, [key, client]);
  useFocusEffect(useCallback(() => {
    if (!source.current || dismissed.current) return;
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
      generation.current++;
      sending.current = null;
      request.current?.abort();
    };
  }, [load]));
  const value = state?.key === key ? state.value : undefined;
  const read = state?.key === key ? state.read : 'loading';
  const prior = rows?.find(row => row.kind === 'claim' && row.subject === condition);
  const active = prior?.state === 'failed' ? undefined : prior;
  const credited = active?.state === 'completed' && !!active.claim?.creditedAt;
  const creditBlock = active?.claim?.evidence?.creditBlock;
  const oldCash = nativeCash ? value?.creditKey !== creditKey :
    credited && creditBlock != null && (!value?.cash || value.cash.block < creditBlock);
  const cashExpired = !!value && (Date.now() < value.checked || Date.now() - value.checked >= 30_000);
  const effectiveRead: ReadState = (oldCash || cashExpired || (nativeCash && value?.nativeAvailable == null)) &&
    (read === 'ready' || read === 'empty') ? 'stale' : read;
  const authorizedReview = useRef<Evidence | undefined>(undefined);
  useLayoutEffect(() => {
    authorizedReview.current = effectiveRead === 'ready' && rows && !journalError && !active && value?.eligible &&
      !state?.busy && input && (!('canSign' in input) || input.canSign) ? value : undefined;
    return () => { authorizedReview.current = undefined; };
  }, [effectiveRead, rows, journalError, active, value, state?.busy, input]);
  useEffect(() => {
    // Cash belongs to the wallet. A different condition can invalidate this
    // sheet's balance without changing its own settlement or receipt.
    if (!nativeCash || !rows || journalError || !mounted.current || dismissed.current || sending.current ||
        requestedCredits.current === creditKey) return;
    load();
  }, [nativeCash, rows, journalError, creditKey, load]);
  useEffect(() => {
    if (input && owner && credited && active && mounted.current && !dismissed.current && notified.current !== active.id) {
      notified.current = active.id;
      input.refreshAccount(owner);
      if (!nativeCash && oldCash && !sending.current) load();
    }
  }, [active, credited, input, owner, oldCash, nativeCash, load]);
  useEffect(() => {
    // A durable credit does not extend the lifetime of a reservation read.
    if (!value || (read !== 'ready' && read !== 'empty')) return;
    const expires = setTimeout(() => {
      if (mounted.current && !dismissed.current) setState(old => old?.value === value && old.read === read
        ? { ...old, read: 'stale' } : old);
    }, Math.max(0, value.checked + 30_000 - Date.now()));
    return () => clearTimeout(expires);
  }, [value, read]);
  if (!owner || !input || !condition) return;
  const version = generation.current;
  const current = () => mounted.current && !dismissed.current && version === generation.current;
  const fresh = () => !!value && Date.now() >= value.checked && Date.now() - value.checked < 30_000 &&
    (!nativeCash || (value.nativeAvailable != null && value.creditKey === walletCredits.current)) &&
    (!value.review || value.review.current());
  const canConfirm = !!rows && !journalError && !active && effectiveRead === 'ready' && !!value?.eligible && fresh() &&
    !state?.busy && !dismissed.current && operationsEnabled() && (!('canSign' in input) || input.canSign);
  const confirm = () => {
    if (!canConfirm || !current() || !value || authorizedReview.current !== value || !fresh() ||
        sending.current || AppState.currentState !== 'active' || !operationsEnabled()) return;
    const submission = {};
    sending.current = submission;
    setState(old => old && { ...old, busy: true });
    const intent = { owner, kind: 'claim' as const, subject: condition, target: value.review?.target };
    const valid = () => current() && AppState.currentState === 'active' &&
      (!('canSign' in input) || (!!source.current && 'canSign' in source.current && source.current.canSign));
    void operations.start(intent, prior?.id ?? null, valid, async context => {
      if ('dispatch' in input) {
        if (!value.review || !context.current() || !fresh()) return 'failed';
        if (input.readAvailable) {
          const free = await input.readAvailable(request.current!.signal);
          if (free == null || display(amount(free)) !== value.nativeAvailable || !context.current() || !fresh()) return 'failed';
        }
        return input.dispatch(value.review, { ...context, current: () => context.current() && fresh() });
      }
      const next = await readEvidence(owner, input, request.current!.signal);
      if (!context.current() || !fresh() || !next.eligible || next.terms !== value.terms || !next.award || !next.cash ||
          !value.cash || next.cash.block < value.cash.block) return 'failed';
      const claim = { ...next.award, evidence: { assetId: input.assetId, balance: display(amount(next.cash.balance)),
        reserved: display(amount(next.cash.reserved)), block: next.cash.block } };
      await context.beforeDispatch({ claim });
      if (!context.current() || !fresh()) return 'failed';
      const handle = await input.redeem(owner, condition);
      await context.recordIds({ transactionId: handle.transactionId, transactionHash: handle.transactionHash });
      if (!context.current()) return 'pending';
      const result = await handle.wait();
      if (hashPattern.test(result.transactionHash)) await context.recordIds({ transactionHash: result.transactionHash });
      return 'pending';
    }).catch(() => undefined).finally(() => {
      if (sending.current !== submission) return;
      sending.current = null;
      if (current()) load();
    });
  };
  const dismiss = () => {
    if (!current()) return;
    dismissed.current = true;
    generation.current++;
    request.current?.abort();
    setState(undefined);
    input.onDismiss();
  };
  const retry = () => {
    if (!current() || sending.current) return;
    if (journalError) retryJournal();
    load();
  };
  const award = active?.claim ?? value?.award;
  const { gross, net } = totals(award);
  const phase = credited ? 'credited' : active?.claim?.confirmedAt ? 'confirmed' : active ? 'submitted' : value?.phase ?? read;
  const before = active?.claim?.evidence;
  const cash = value?.cash;
  const unsettled = rows?.some(row => row.kind === 'claim' && ['pending', 'accepted'].includes(row.state));
  let free: string | null = null;
  if (rows && !journalError && (effectiveRead === 'ready' || effectiveRead === 'empty')) {
    if ('readReview' in input) {
      if (!unsettled) free = value?.nativeAvailable ?? null;
    } else if (cash && before && !credited) {
      // A changed balance can combine a payout with unrelated debits.
      // Withhold availability unless the original cash is unchanged or
      // the entire possible payout can be excluded from the observation.
      if (cash.block >= before.block && gross != null) {
        const baseline = amount(before.balance);
        const observed = amount(cash.balance);
        if (observed === baseline || observed === baseline + amount(gross)) {
          const remaining = baseline - amount(cash.reserved);
          free = display(remaining > 0n ? remaining : 0n);
        }
      }
    } else if (cash && !unsettled && (!before?.receiptBlock || cash.block >= before.receiptBlock)) {
      free = available(cash);
    }
  }
  const collectible = credited ? '0' : gross;
  const account = { available: free, collectible, realizedPnl: net };
  return { readState: effectiveRead, phase, canConfirm, gross, net, available: free, collectible, account,
    scope: value?.scope ?? [], assetId: input.assetId, transactionHash: active?.transactionHash,
    settledAt: award?.settledAt ?? undefined, retry, confirm, dismiss, review: value?.review, busy: !!state?.busy,
    retryLabel: read === 'failed' ? 'Retry settlement' : 'Refresh settlement', closeLabel: 'Close settlement' };
}

export function useOperations(owner: OperationOwner | null, input?: ReviewInput) {
  const key = owner ? operationKey(owner) : null;
  const signer = owner?.signer;
  const wallet = owner?.wallet;
  const [data, set] = useState<{ key: string; rows?: OperationAttempt[]; error?: boolean }>();
  const [reload, refresh] = useState(0);
  useFocusEffect(useCallback(() => {
    void reload;
    if (!key || !signer || !wallet) return;
    let version = 0;
    const read = () => {
      const generation = ++version;
      void operations.list({ signer, wallet }).then(rows => {
        if (generation === version) set({ key, rows });
      }).catch(() => {
        if (generation === version) set(before => ({ key, rows: before?.key === key ? before.rows : undefined, error: true }));
      });
    };
    const stop = operations.subscribe({ signer, wallet }, read);
    const app = AppState.addEventListener('change', state => { if (state === 'active') read(); });
    read();
    return () => { version++; stop(); app.remove(); };
  }, [key, signer, wallet, reload]));
  const journal = data?.key === key ? data : undefined;
  const retry = () => refresh(n => n + 1);
  const claim = useClaim(owner, input, journal?.rows, !!journal?.error, retry);
  return { ...journal, retry, claim };
}

export function ClaimConfirmation({ claim, secondaryText }: { claim: Claim; secondaryText: string }) {
  if (claim.busy) return <Text accessibilityLiveRegion="polite" style={styles.text}>Checking with Polymarket…</Text>;
  if (!claim.canConfirm) return null;
  return <HoldToConfirm walletHeight={56} walletAlternative eligible={claim.canConfirm} label="Hold to collect"
    alternativeLabel="Confirm collect" secondaryText={secondaryText} intentKey={claim.review?.terms ?? claim.assetId}
    resetKey={0} onConfirm={claim.confirm} />;
}

export function CheckAction({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} style={styles.action} onPress={onPress}>
    <Text style={styles.link}>{label}</Text>
  </Pressable>;
}

type Props = {
  intent: OperationIntent;
  /** Includes the full reviewed terms and expiry. Never written to storage. */
  reviewKey: string;
  eligible: boolean;
  label: string;
  secondaryText: string;
  dispatch?: Parameters<typeof operations.start>[3];
  verify: Parameters<typeof operations.check>[3];
  onResolved?: (row: OperationAttempt) => void;
  onRefused?: (row: OperationAttempt) => void;
  /** The enclosing draft can outlive this exact quote. Never an authorization callback. */
  onDetachedReceipt?: (row: OperationAttempt) => void;
};

export function OperationConfirm(props: Props) {
  const key = JSON.stringify([operationKey(props.intent.owner), props.intent.kind, props.intent.subject]);
  return <Control {...props} key={key} />;
}

function Control({ intent, reviewKey, eligible, label, secondaryText, dispatch, verify, onResolved, onRefused,
  onDetachedReceipt }: Props) {
  const { rows, error, retry } = useOperations(intent.owner);
  const row = rows && latestAttempt(rows, intent);
  const pending = row?.state === 'pending' || row?.state === 'prepared';
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(false);
  const [focused, setFocused] = useState(false);
  const [revision, reset] = useState(0);
  const lock = useRef(false);
  const live = useRef(false);
  const epoch = useRef(0);
  const valid = eligible && operationsEnabled();
  const invalidate = useCallback(() => { epoch.current++; }, []);
  useLayoutEffect(() => {
    invalidate();
    return invalidate;
  }, [reviewKey, valid, invalidate]);
  useFocusEffect(useCallback(() => {
    const focus = (state: string) => {
      live.current = state === 'active';
      setFocused(live.current);
      if (live.current) setBusy(lock.current);
      else {
        epoch.current++;
        reset(n => n + 1);
      }
    };
    focus(AppState.currentState);
    const sub = AppState.addEventListener('change', focus);
    return () => {
      sub.remove();
      live.current = false;
      epoch.current++;
      setFocused(false);
      reset(n => n + 1);
    };
  }, []));
  const run = useCallback(async (check: boolean) => {
    if (!live.current || lock.current || !rows || error) return;
    if (check ? !pending : pending || !valid || !dispatch || done) return;
    const generation = epoch.current;
    const current = () => live.current && generation === epoch.current && AppState.currentState === 'active';
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = check ? await operations.check(intent, row!.id, current, verify)
        : await operations.start(intent, row?.id ?? null, current, dispatch!);
      if (!current()) {
        // A stream invalidation can replace the control after dispatch but
        // before the ACK. Hand off only this submit's own durable receipt.
        if (!check && AppState.currentState === 'active' && operationsEnabled() &&
            ((result?.state === 'accepted' && result.orderId) || (result?.state === 'failed' && result.refusal))) {
          onDetachedReceipt?.(result);
        }
        return;
      }
      if (!result) setNotice('Another check is in progress.');
      else if (result.state === 'accepted' || result.state === 'completed') {
        setDone(true);
        setNotice(result.state === 'accepted' ? 'Order accepted. Check Profile for fills.' : 'Confirmed.');
        onResolved?.(result);
      } else if (result.state === 'failed') {
        setNotice(intent.kind === 'claim' ? 'Not collected. Review the settlement before trying again.' :
          'Not submitted. Review the current details before trying again.');
        if (result.refusal) onRefused?.(result);
      }
    } catch {
      if (current()) setNotice('Could not verify this attempt. Check its status before continuing.');
    } finally {
      lock.current = false;
      if (live.current) {
        retry();
        reset(n => n + 1);
        setBusy(false);
      }
    }
  }, [rows, row, error, pending, valid, dispatch, done, intent, verify, onResolved, onRefused, onDetachedReceipt, retry]);

  // One read on recovery or after timeout. A late ID permits a new lookup,
  // never another submission. Leave an explicit status action for ambiguity.
  const lookedUp = useRef<string | null>(null);
  useEffect(() => {
    if (!focused || !pending || error || busy || !row) return;
    const key = JSON.stringify([row.id, row.state, row.orderId, row.transactionId, row.transactionHash]);
    if (lookedUp.current === key) return;
    lookedUp.current = key;
    void run(true);
  }, [focused, pending, error, busy, row, run]);

  return <View style={styles.control}>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.text}>{notice}</Text>}
    {error ? <CheckAction label="Couldn’t read operations. Retry" onPress={retry} /> :
      !rows ? <Text style={styles.text}>Checking previous attempts…</Text> :
      busy ? <Text accessibilityLiveRegion="polite" style={styles.text}>Checking with Polymarket…</Text> :
      pending ? <>
        <Text style={styles.text}>Pending verification. No repeat submission.</Text>
        <CheckAction label="Check status" onPress={() => void run(true)} />
      </> : done || !dispatch ? null :
      <HoldToConfirm walletHeight={56} walletAlternative eligible={valid && focused} label={label}
        alternativeLabel={label.replace(/^Hold to /, 'Confirm ')} secondaryText={secondaryText}
        intentKey={JSON.stringify([reviewKey, row?.id, row?.state])} resetKey={revision}
        onConfirm={() => void run(false)} />}
  </View>;
}

const styles = StyleSheet.create({
  control: { gap: tokens.spacing.xs, flexShrink: 1 },
  text: { color: semantic.text.primary, fontSize: tokens.fontSize.sm },
  link: { color: tokens.colors.accent, fontWeight: '700', textAlign: 'center' },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: tokens.spacing.sm },
});
