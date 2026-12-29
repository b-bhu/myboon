import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { OrderComposerSheet } from './components/OrderComposerSheet';
import { clampLimitPrice } from './components/orderComposerMath';
import { accessCopy, accessState, resumeDraft, type AccessDraft, type DraftAccount } from './accessReturn';
import { readDraft, type RequestedSelection } from './accessReads';
import { TicketRules } from './MarketRules';
import type { ContractRules } from './catalog/marketRules';
import { normalizePolymarketError } from './polymarket.errors';
import { buildExecutableBuyQuote, depthLevels, getBestAsk } from './orderbookQuote';
import { usePolymarketMarketStream } from './usePolymarketMarketStream';

type Request = {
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
export const useAccessDraft = () => useContext(Context);

// A route can have several outcomes but only one in-memory draft. This owner
// outlives the wallet-keyed detail during setup. Nothing is put in route params,
// persistent storage or the wallet session.
export function AccessDraftScope({ children }: { children: ReactNode }) {
  const parent = useAccessDraft();
  const params = useLocalSearchParams();
  const key = JSON.stringify([
    params.slug, params.rootEventId, params.eventId, params.marketId, params.assetId, params.side, params.roundSlug,
    params.previewEventId, params.fixtureSlug, params.questionId, params.questionSlug,
    params.conditionId, params.version, params.yesId, params.noId, params.upId, params.downId,
    params.heldAsset, params.owner, params.outcomeIndex,
  ]);
  if (parent) return children;
  return <Scope key={key}>{children}</Scope>;
}

function Scope({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const open = useCallback((next: Request) => setRequest(current => current ?? next), []);
  const close = useCallback(() => {
    setRequest(null);
    request?.onDismiss?.();
  }, [request]);
  return (
    <Context.Provider value={open}>
      {children}
      {request && <AccessDraftSheet request={request} close={close} />}
    </Context.Provider>
  );
}

type Read = NonNullable<Awaited<ReturnType<typeof readDraft>>>;

export function AccessDraftSheet({ request, close }: { request: Request; close: () => void }) {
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
  const [input, setInput] = useState<Pick<AccessDraft, 'amount' | 'mode' | 'limitPriceCents'>>({
    amount: '0', mode: 'market', limitPriceCents: clampLimitPrice((request.price ?? .5) * 100),
  });
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [visible, setVisible] = useState(true);
  const lock = useRef(false);
  const connecting = useRef(false);
  const connected = useRef(false);
  const away = useRef(false);
  const latest = useRef<AccessDraft | null>(null);
  const scope = useMemo(() => ({
    user, signer, wallet, client: poly.client, restoring, revision,
  }), [user, signer, wallet, poly.client, restoring, revision]);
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
  const account = { user, signer, wallet };
  const previous = binding.current;
  const wrongOwner = user !== undefined && (
    (previous.user != null && previous.user !== user) ||
    (previous.user === null && user !== null && !connecting.current) ||
    (!!previous.signer && signer !== previous.signer && (!restoring || !!signer)) ||
    (!!previous.wallet && wallet !== previous.wallet && (!restoring || !!wallet))
  );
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
    try {
      const value = await readDraft(target, scope.client, scope.wallet);
      if (!active()) return;
      if (!value) {
        if (target.roundSlug) close();
        else setRead({ scope, generation, at: Date.now(), failure: 'unavailable' });
        return;
      }
      setRead({ scope, generation, value, at: Date.now() });
    } catch (error) {
      if (!active()) return;
      const { kind } = normalizePolymarketError(error);
      const failure = kind === 'restriction' ? 'restricted'
        : kind === 'authentication' && scope.signer ? 'reconnect' : 'failed';
      setRead({ scope, generation, at: Date.now(), failure });
    } finally {
      if (active()) setPending(false);
    }
  }, 30_000, { enabled: visible && !busy && !wrongOwner && !restoring, runImmediately: true, resetKey: scope });

  const checked = scope === read?.scope ? read : undefined;
  const result = checked?.value;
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
    conditionId: target.conditionId, enabled: visible && !wrongOwner && !restoring, refreshKey: revision,
  });
  const book = stream.books[target.assetId];
  const verifiedBook = stream.status === 'live' && !stream.closed.includes(target.assetId) && book?.assetId === target.assetId &&
    book.conditionId?.toLowerCase() === target.conditionId.toLowerCase() ? book : null;
  const quote = buildExecutableBuyQuote(verifiedBook, Number(input.amount));
  const state = checked?.failure ?? accessState({
    account, ready: !!poly.client && poly.isReady && poly.canSignLocally, restoring,
    unsupported: poly.signerStatus === 'unsupported', amount: Number(input.amount),
    evidence: result && { ...result.access, fresh: Date.now() - checked!.at < 30_000 },
    pending: pending || !checked,
  });
  const unavailable = stream.closed.includes(target.assetId);
  useEffect(() => {
    if (unavailable && target.roundSlug) close();
  }, [unavailable, target.roundSlug, close]);
  const display = unavailable ? 'unavailable' : state === 'review' && depthLevels(verifiedBook).issue ? 'stale' : state;
  const [label, message] = accessCopy[display];

  async function advance() {
    if (lock.current || current.current !== scope || !visible || wrongOwner || pending || unavailable) return;
    if (checked?.generation !== sequence.current) return;
    if (cutoff != null && cutoff <= Date.now()) return close();
    if (checked && Date.now() - checked.at >= 30_000) {
      setRevision(r => r + 1);
      return;
    }
    setNotice(undefined);
    if (display === 'guest') {
      connecting.current = true;
      connected.current = false;
      sheet.open('evm');
    } else if (display === 'fund' || display === 'close-only') {
      away.current = true;
      setVisible(false);
      setRead(undefined);
      router.push({ pathname: '/', params: { openApp: 'polymarket' } });
    } else if (display === 'failed' || display === 'stale') {
      setRevision(r => r + 1);
    } else if (display === 'setup' || display === 'approval' || display === 'provision' || display === 'reconnect') {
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
  const actionable = ['guest', 'provision', 'setup', 'approval', 'reconnect', 'fund', 'close-only', 'failed', 'stale'].includes(display);
  return (
    <>
      <OrderComposerSheet
        rules={rules && <TicketRules rules={rules} />}
        selectedDepth={{ assetId: target.assetId, conditionId: target.conditionId, book: verifiedBook, expectedPrice: request.price }}
        visible={visible && !sheet.visible}
        side={request.side} pickLabel={request.label} question={request.question}
        amount={input.amount} onAmountChange={amount => setInput(prev => ({ ...prev, amount }))}
        currentPrice={getBestAsk(verifiedBook)}
        executableAvgPrice={quote.executable ? quote.averagePrice : null}
        minimumOrderSize={verifiedBook?.minOrderSize} availableCash={result?.access.availableCash ?? null}
        access={{
          ...input, label: busy ? 'Checking wallet' : label,
          message: notice ?? message,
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
