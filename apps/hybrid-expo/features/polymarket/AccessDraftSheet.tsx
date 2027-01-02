import { allowsEntry } from '@/lib/app-availability';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { OrderComposerSheet } from './components/OrderComposerSheet';
import { initialLimitInput } from './components/orderComposerMath';
import { accessCopy, accessState, resumeDraft, type AccessDraft, type DraftAccount } from './accessReturn';
import { readDraft, type RequestedSelection } from './accessReads';
import { beginFunding } from './fundingReturn';
import { TicketRules } from './MarketRules';
import type { ContractRules } from './catalog/marketRules';
import { normalizePolymarketError } from './polymarket.errors';
import { depthLevels, getBestAsk } from './orderbookQuote';
import { usePolymarketMarketStream } from './usePolymarketMarketStream';
import { isPolymarketTradeEvent, usePolymarketUserStream } from './usePolymarketUserStream';
import type { BuyContext } from './marketBuy';
import type { Orderbook } from './polymarket.types';
import { BuyConfirmation, operationsEnabled, SetupConfirmation } from './TradingConfirmation';
import { OrderReceiptScope } from './OrderReceiptSheet';

type Request = {
  /** Fast and sports already own a verified stream. */
  inspection?: { book: Orderbook | null };
  rules?: ContractRules;
  target: RequestedSelection;
  question: string;
  label: string;
  side: 'yes' | 'no';
  price: number | null;
  cutoff?: number | null;
  onDismiss?: () => void;
};
const Context = createContext<((request: Request) => void) | null>(null);
const KeepHost = createContext<(() => () => void) | null>(null);
export const useAccessDraft = () => useContext(Context);
type ScopeProps = { children: ReactNode; owner?: string | null };

// A route can have several outcomes but only one in-memory draft. This owner
// outlives the wallet-keyed detail during setup. Nothing is put in route params,
// persistent storage or the wallet session.
export function AccessDraftScope({ children, owner }: ScopeProps) {
  const parent = useAccessDraft();
  const params = useLocalSearchParams();
  const key = JSON.stringify([
    params.slug, params.rootEventId, params.eventId, params.marketId, params.assetId, params.side, params.roundSlug,
    params.previewEventId, params.fixtureSlug, params.questionId, params.questionSlug,
    params.conditionId, params.version, params.yesId, params.noId, params.upId, params.downId,
    params.heldAsset, params.owner, params.outcomeIndex,
  ]);
  if (parent) return children;
  return <Scope key={key} owner={owner}>{children}</Scope>;
}

function Scope({ children, owner }: ScopeProps) {
  // Sports and fast rounds stream directly into their ticket. Keep that host
  // alive during setup and let the sheet verify each account transition.
  const [held, hold] = useState<string>();
  const keep = useCallback(() => {
    hold(JSON.stringify([owner]));
    return () => hold(undefined);
  }, [owner]);
  const [request, setRequest] = useState<Request | null>(null);
  const open = useCallback((next: Request) => setRequest(current => current ?? next), []);
  const close = useCallback(() => {
    setRequest(null);
    request?.onDismiss?.();
  }, [request]);
  return (
    <OrderReceiptScope><Context.Provider value={open}>
      <KeepHost.Provider value={keep}>
        <Fragment key={held ?? JSON.stringify([owner])}>{children}</Fragment>
      </KeepHost.Provider>
      {request && <AccessDraftSheet request={request} close={close} />}
    </Context.Provider></OrderReceiptScope>
  );
}

type Read = NonNullable<Awaited<ReturnType<typeof readDraft>>>;

export function AccessDraftSheet({ request, close: dismiss }: { request: Request; close: () => void }) {
  const dismissRef = useRef(dismiss);
  const receiptHost = useRef<object | null>(null);
  useLayoutEffect(() => { dismissRef.current = dismiss; }, [dismiss]);
  const close = useCallback(() => { receiptHost.current = null; dismissRef.current(); }, []);
  const router = useRouter();
  const poly = usePolymarketWallet();
  const privy = usePrivyWallet();
  const sheet = useConnectionSheet('evm');
  const user = privy.isReady ? privy.userId : undefined;
  const signer = poly.signer?.descriptor.address.toLowerCase() ?? null;
  const wallet = poly.tradingAddress?.toLowerCase() ?? null;
  const binding = useRef<DraftAccount>({ user, signer, wallet });
  // The wallet store releases its secure client on background without setting
  // loading. Keep a previously bound address until restoration proves it again.
  const suspended = !!binding.current.wallet && !wallet && user === binding.current.user
    && !!signer && signer === binding.current.signer;
  const restoring = suspended || poly.isLoading || poly.signerStatus === 'preparing' || user === undefined;
  const [input, setInput] = useState<Pick<AccessDraft, 'amount' | 'mode' | 'limitPriceCents'> & { limitInput: string }>({
    amount: '0', mode: request.price == null ? 'limit' : 'market',
    limitPriceCents: Number(initialLimitInput(request.price)), limitInput: initialLimitInput(request.price),
  });
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [visible, setVisible] = useState(true);
  const lock = useRef(false);
  const connecting = useRef(false);
  const connected = useRef(false);
  const away = useRef(false);
  const funding = useRef<ReturnType<typeof beginFunding> | null>(null);
  useEffect(() => () => funding.current?.cancel(), []);
  const latest = useRef<AccessDraft | null>(null);
  const awaitingBook = !!request.inspection && !request.inspection.book;
  const scope = useMemo(() => ({
    user, signer, wallet, client: poly.client, restoring, revision, awaitingBook,
  }), [user, signer, wallet, poly.client, restoring, revision, awaitingBook]);
  const current = useRef<typeof scope | null>(null);
  const [read, setRead] = useState<{
    scope: typeof scope;
    generation: number;
    value?: Read;
    at: number;
    failure?: 'restricted' | 'failed' | 'unavailable' | 'reconnect';
  }>();
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  const { target } = request;
  const inspection = !!request.inspection;
  const originalHost = useRef(useContext(KeepHost));
  useLayoutEffect(() => inspection ? originalHost.current?.() : undefined, [inspection]);
  const discoveryOnly = !allowsEntry('polymarket');
  const released = !discoveryOnly && operationsEnabled();
  const inspectOnly = discoveryOnly || (inspection && !released);
  // Only a deliberate trip to Wallet, connection or provisioning can suspend
  // the live host. Keep edits, but never reuse the pre-blur book or approvals.
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (!visible || sheet.visible || busy) returning.current = true;
    else if (!awaitingBook) returning.current = false;
    else if (!returning.current) close();
  }, [visible, sheet.visible, busy, awaitingBook, close]);
  const ttl = target.roundSlug ? 15_000 : 30_000;
  const identity = JSON.stringify([target, request.side, request.label, request.rules?.key, inspection]);
  const original = useRef(identity);
  const account = { user, signer, wallet };
  const previous = binding.current;
  const wrongOwner = original.current !== identity || user !== undefined && (
    (previous.user != null && previous.user !== user) ||
    (previous.user === null && user !== null && !connecting.current) ||
    (!!previous.signer && signer !== previous.signer && (!restoring || !!signer)) ||
    (!!previous.wallet && wallet !== previous.wallet && (!restoring || !!wallet))
  );
  const refresh = () => setRevision(r => r + 1);
  const subscribed = visible && !wrongOwner && !restoring ? poly.client : null;
  // A new book or balance read invalidates the old review, not the receipt
  // for an already dispatched order. Closing or changing accounts ends both.
  const host = useMemo(() => ({ user, signer, wallet, subscribed, identity }),
    [user, signer, wallet, subscribed, identity]);
  useLayoutEffect(() => {
    receiptHost.current = host;
    return () => { receiptHost.current = null; };
  }, [host]);
  const activeSubscription = useRef<typeof subscribed>(null);
  useEffect(() => () => { activeSubscription.current = null; }, [subscribed]);
  usePolymarketUserStream(subscribed, event => {
    if (isPolymarketTradeEvent(event) || (event && typeof event === 'object' && 'type' in event &&
      event.type === 'order')) refresh();
  }, () => {
    // The first subscription resync is already covered by the initial read.
    if (activeSubscription.current === subscribed) refresh();
    activeSubscription.current = subscribed;
  });
  useLayoutEffect(() => {
    if (wrongOwner) {
      close();
      return;
    }
    if (!restoring) binding.current = { user, signer, wallet };
    current.current = scope;
    return () => { current.current = null; };
  }, [wrongOwner, user, signer, wallet, restoring, scope, close]);

  // Returning from Wallet or foregrounding invalidates every prior read.
  // This callback has no signing, provisioning or order capability.
  useFocusEffect(useCallback(() => {
    const handoff = funding.current;
    funding.current = null;
    if (handoff) {
      const verified = handoff.credited();
      handoff.cancel();
      if (!verified) { close(); return; }
      setRevision(r => r + 1);
    }
    setVisible(true);
    return () => {
      sequence.current++;
      if (!away.current) close();
      away.current = false;
    };
  }, [close]));
  useFocusedAppStateInterval(async isCurrent => {
    if (restoring || wrongOwner || busy || !visible) return;
    const generation = ++sequence.current;
    const active = () => generation === sequence.current && current.current === scope && isCurrent();
    setPending(true);
    const at = Date.now();
    try {
      const value = await readDraft(target, scope.client, scope.wallet);
      if (!active()) return;
      if (!value || (request.rules && (value.rules.key !== request.rules.key ||
          (request.rules.fast && request.rules.target !== value.rules.target)))) {
        if (target.roundSlug) close();
        else setRead({ scope, generation, at: Date.now(), failure: 'unavailable' });
        return;
      }
      setRead({ scope, generation, value, at });
    } catch (error) {
      if (!active()) return;
      const { kind } = normalizePolymarketError(error);
      const failure = kind === 'restriction' ? 'restricted'
        : kind === 'authentication' && scope.signer ? 'reconnect' : 'failed';
      setRead({ scope, generation, at: Date.now(), failure });
    } finally {
      if (active()) setPending(false);
    }
  }, ttl, { enabled: visible && !busy && !wrongOwner && !restoring && !awaitingBook, runImmediately: true, resetKey: scope });

  const checked = scope === read?.scope ? read : undefined;
  const result = checked?.value;
  // An interval is not a deadline. A delayed network read or suspended
  // screen must never extend the lifetime of the last successful quote.
  const [, expire] = useState(0);
  useEffect(() => {
    if (!checked?.value) return;
    const remaining = checked.at + ttl - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(() => expire(n => n + 1), remaining);
    return () => clearTimeout(timer);
  }, [checked, ttl]);
  const rules = result?.rules ?? request.rules;
  const cutoff = [result?.cutoff, request.cutoff, latest.current?.cutoff].reduce<number | null>((min, date) =>
    date == null ? min : Math.min(min ?? date, date), null);
  useEffect(() => {
    if (cutoff == null) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = cutoff - Date.now();
      if (!(remaining > 0)) close();
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    return () => clearTimeout(timer);
  }, [cutoff, close]);

  const draft = result && resumeDraft({
    ...input, action: 'buy', target: latest.current?.target ?? result.target, cutoff,
    account: latest.current?.account ?? previous,
  }, account, result.target, Date.now(), connecting.current);
  useLayoutEffect(() => {
    if (draft) latest.current = draft;
    else if (draft === null) close();
  }, [draft, close]);
  const stream = usePolymarketMarketStream([target.assetId], {
    conditionId: target.conditionId, enabled: !inspection && visible && !wrongOwner && !restoring, refreshKey: revision,
  });
  const book = stream.books[target.assetId];
  const verifiedBook = request.inspection ? request.inspection.book :
    stream.status === 'live' && !stream.closed.includes(target.assetId) && book?.assetId === target.assetId &&
    book.conditionId?.toLowerCase() === target.conditionId.toLowerCase() ? book : null;
  const state = checked?.failure ?? accessState({
    account, ready: !!poly.client && poly.isReady && poly.canSignLocally, restoring,
    unsupported: poly.signerStatus === 'unsupported', amount: Number(input.amount),
    evidence: result && { ...result.access, fresh: Date.now() - checked!.at < ttl },
    pending: pending || !checked,
  });
  const unavailable = !inspection && stream.closed.includes(target.assetId);
  useEffect(() => {
    if (unavailable && target.roundSlug) close();
  }, [unavailable, target.roundSlug, close]);
  const missingFees = state === 'review' && (result?.fees === null ||
    (input.mode === 'limit' && result?.fees != null && result.fees.maker == null));
  const display = awaitingBook ? 'checking' : unavailable ? 'unavailable' : missingFees ? 'failed' :
    state === 'review' && depthLevels(verifiedBook).issue ? 'stale' : state;
  const [label, message] = accessCopy[display];
  const retry = display === 'failed' || display === 'stale';

  async function advance() {
    if ((inspectOnly && !retry) || lock.current || current.current !== scope || !visible || wrongOwner || pending || unavailable) return;
    if (checked?.generation !== sequence.current) return;
    if (cutoff != null && cutoff <= Date.now()) return close();
    if (checked && Date.now() - checked.at >= ttl) {
      setRevision(r => r + 1);
      return;
    }
    setNotice(undefined);
    if (display === 'guest') {
      connecting.current = true;
      connected.current = false;
      sheet.open('evm');
    } else if (display === 'fund' || display === 'close-only') {
      if (display === 'fund') {
        if (!user || !signer || !wallet) return;
        funding.current = beginFunding({ user, signer, wallet });
      }
      away.current = true;
      setVisible(false);
      setRead(undefined);
      router.push({ pathname: '/', params: { openApp: 'polymarket' } });
    } else if (display === 'failed' || display === 'stale') {
      setRevision(r => r + 1);
    } else if (operationsEnabled() && (display === 'setup' || display === 'provision' || display === 'reconnect')) {
      lock.current = true;
      setBusy(true);
      try {
        if (display === 'provision') await poly.connectSigner();
        else await poly.enable();
      } catch (error) {
        if (current.current) setNotice(normalizePolymarketError(error, 'Setup was not completed. Review and try again.').message);
      } finally {
        lock.current = false;
        if (current.current) {
          setBusy(false);
          setRevision(r => r + 1);
        }
      }
    }
  }

  if (wrongOwner || draft === null || (user === undefined && !!previous.user)) return null;
  const authenticate = ['provision', 'setup', 'reconnect'].includes(display);
  const actionable = retry || (!inspectOnly && (['guest', 'fund', 'close-only'].includes(display) ||
    (authenticate && released)));
  const ready = released && signer && wallet && poly.client && !pending && !busy && visible && !restoring && !sheet.visible
    ? { owner: { signer, wallet }, client: poly.client } : null;
  const previewOnly = !released && !retry && (inspection || authenticate || display === 'approval');
  const buy: BuyContext | null = result && checked && draft ? {
    target: result.target, event: result.title, question: rules?.question ?? request.question,
    termsKey: JSON.stringify([rules ?? request.question, result.permissionScope]), reference: rules?.target ?? null,
    schedule: rules && { sports: rules.sports, start: rules.start, windowEnd: rules.windowEnd },
    accountKey: user && signer && wallet ? JSON.stringify([user, signer, wallet]) : null,
    eligible: display === 'review' && !pending && !busy && visible && !restoring && !sheet.visible,
    cash: result.access.availableCash, cutoff, checked: checked.at, fees: result.fees, exposure: result.exposure,
  } : null;
  return (
    <>
      <OrderComposerSheet
        buy={buy}
        disabled={inspectOnly}
        guardrail={inspectOnly ? { blocking: true, title: 'Preview only', message } : null}
        rules={rules && <TicketRules rules={rules} />}
        selectedDepth={{ assetId: target.assetId, conditionId: target.conditionId, book: verifiedBook, expectedPrice: request.price }}
        visible={visible && !sheet.visible}
        side={request.side} pickLabel={request.label} question={request.question}
        amount={input.amount} onAmountChange={amount => setInput(prev => ({ ...prev, amount }))}
        currentPrice={getBestAsk(verifiedBook)}
        executableAvgPrice={null}
        minimumOrderSize={verifiedBook?.minOrderSize} availableCash={result?.access.availableCash ?? null}
        access={{
          ...input, label: discoveryOnly && !retry ? 'View only' : busy ? 'Checking wallet' : previewOnly ? 'Preview only' : label,
          message: discoveryOnly && !retry ? 'New picks are unavailable in this build.' : notice ?? (missingFees ? 'Fees unavailable. Retry before reviewing this order.' :
            previewOnly ? 'Wallet setup and orders are disabled in preview.' :
            display === 'review' && released ? 'Review the terms and spend cap before confirming.' : message),
          setup: ready && display === 'approval' && result
            ? <SetupConfirmation key={result.permissionScope} {...ready} scope={result.permissionScope}
                target={result.target} refresh={refresh} /> : undefined,
          confirm: ready && buy?.eligible ? quote =>
            <BuyConfirmation {...ready} quote={quote} context={buy} amount={input.amount}
              limitInput={input.limitInput} close={close} ownsDraft={() => receiptHost.current === host} /> : undefined,
          edit: patch => setInput(prev => ({ ...prev, ...patch })),
          onPress: actionable && !busy && !pending ? advance : undefined,
        }}
        onClose={close} onConfirm={() => {}}
      />
      <ConnectionSheet
        visible={sheet.visible}
        chain={sheet.chain}
        onConnected={() => { connected.current = true; }}
        onClose={() => {
          if (!connected.current && !user) connecting.current = false;
          sheet.close();
        }}
      />
    </>
  );
}
