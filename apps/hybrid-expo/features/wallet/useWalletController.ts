import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BackHandler, Keyboard, Platform, type TextInput, type View } from 'react-native';
import type { Holding, WalletHoldings } from '@myboon/shared/wallet-summary';
import { useWalletProfileLauncher } from '@/features/perps/profile/launcher';
import { openAppSelect } from '@/features/home/open-app-param';
import { isPolymarketPreviewEnabled } from '@/features/polymarket/navigationSession';
import { takeFunding } from '@/features/polymarket/fundingReturn';
import type { PortfolioTabKey } from '@/features/portfolio/VenuePortfolioScreen';
import type { AssetSelection } from './components/AssetTray';
import type { SwapPrefill, WalletChartSelection } from './WalletActionPanel';
import type { MovePrefill } from './move-prefill';
import type { WalletActionMode } from './wallet-mode';
import { useReportWalletBusy } from './wallet-visibility';

type Surface =
  | { kind: 'portfolio' }
  | { kind: 'preview'; mode: WalletActionMode }
  | { kind: 'action'; mode: 'swap'; swap?: SwapPrefill }
  | { kind: 'action'; mode: 'move'; move?: MovePrefill }
  | { kind: 'action'; mode: 'send' | 'receive' }
  | { kind: 'holding'; key: string }
  | { kind: 'asset'; selection: AssetSelection }
  | { kind: 'app'; app: string; token?: { mint: string; key?: string }; polymarketTab?: 'orders' };

type Entry = 'amount' | 'recipient' | null;
type Panel = {
  busy: boolean;
  entry: Entry;
  picker: (() => void) | null;
  searching: boolean;
  chart: WalletChartSelection | null;
};
type State = Panel & {
  id: number;
  owner: string;
  surface: Surface;
  lastMode: WalletActionMode;
  deferred: boolean;
};

const portfolio = { kind: 'portfolio' } as const;
const idle: Panel = { busy: false, entry: null, picker: null, searching: false, chart: null };

function initial(owner: string, id = 0): State {
  return { owner, id, surface: portfolio, lastMode: 'swap', deferred: false, ...idle };
}

function holdingKey(item: Holding) {
  return JSON.stringify([item.assetKey, item.kind, item.mint, item.decimals]);
}

function swap(mint?: string): Surface {
  return { kind: 'action', mode: 'swap', swap: mint ? { source: 'spot', mint } : undefined };
}

type Options = {
  owner: string;
  account: string;
  deposit: string | null;
  active: boolean;
  walletSelected: boolean;
  hidden: boolean;
  offset: () => number;
  scrollTo: (offset: number) => void;
  holdings?: WalletHoldings;
  amountFieldRef: RefObject<TextInput | null>;
  prefillMint?: string;
  openApp?: string;
  onReturnToMarket?: () => boolean;
  onPrefillHandled?: () => void;
  onOpenAppHandled?: () => void;
};

export function useWalletController({
  owner, account, deposit, active, walletSelected, holdings, amountFieldRef, hidden, offset, scrollTo,
  prefillMint, openApp, onPrefillHandled, onOpenAppHandled, onReturnToMarket,
}: Options) {
  // A callback can run before React renders the preceding event. Publish the same
  // immutable snapshot to the next event and to React, including the lock.
  const [snapshot, render] = useState(() => initial(owner));
  const live = useRef(snapshot);
  const publish = useCallback((next: State) => {
    live.current = next;
    render(next);
  }, []);
  // A first deposit resolution completes setup. A different resolved account
  // retires this opening before the new owner can inherit a tab or old rows.
  const openedPolymarket = useRef<{ id: number; deposit?: string } | null>(null);
  const inPolymarket = snapshot.surface.kind === 'app' && snapshot.surface.app === 'polymarket';
  const preview = isPolymarketPreviewEnabled();
  const marketEntry = useRef<number | null>(null);
  const moveOrigin = useRef<{ id: number; deposit: string; direct: boolean; fromMarket: boolean; tab?: PortfolioTabKey } | null>(null);
  const selectedTab = useRef<{ id: number; tab: PortfolioTabKey } | null>(null);
  const opening = inPolymarket && openedPolymarket.current?.id === snapshot.id ? openedPolymarket.current : null;
  const depositKey = deposit?.toLowerCase();
  const replaced = snapshot.owner !== owner ||
    (moveOrigin.current?.id === snapshot.id && !!depositKey && moveOrigin.current.deposit !== depositKey) ||
    (!!opening?.deposit && !!depositKey && opening.deposit !== depositKey);
  const state = replaced ? initial(owner, snapshot.id + 1) : snapshot;
  const { surface, id, busy, lastMode } = state;
  const foreground = active && walletSelected;
  const previewing = surface.kind === 'preview';
  const origin = useRef<{ row?: RefObject<View | null>; node?: View | null }>({});
  // ActionTray reads its restore ref a frame after dismissal. Reserve just
  // that closing id for the measured return, even if it has already finished.
  const cashCloseId = useRef<number | null>(null);
  const gripRef = useRef<View>(null);
  const priorAccount = useRef(account);
  const frame = {};
  const mounted = useRef<object | null>(null);
  useLayoutEffect(() => {
    mounted.current = frame;
    openedPolymarket.current = inPolymarket && !replaced ? { id, deposit: depositKey ?? opening?.deposit } : null;
    if (replaced) publish(state);
    if (priorAccount.current !== account) origin.current = {};
    return () => { mounted.current = null; };
  });
  useReportWalletBusy(busy);

  const transition = useCallback((next: Surface, deferred = false) => {
    const previous = live.current;
    if (previous.busy) return false;
    publish({
      ...previous, ...idle, id: previous.id + 1, surface: next, deferred,
      lastMode: next.kind === 'action' ? next.mode : previous.lastMode,
    });
    return true;
  }, [publish]);

  // Reports belong to a mounted panel, not a render. The same instance must be
  // able to release its lock after blur. A reopened panel gets a different id.
  const panel = useMemo(() => {
    // A read-only Swap editor can still own its keypad after native blur.
    let dismissAmount: (() => void) | undefined;
    function report<K extends keyof Panel>(key: K, value: Panel[K]) {
      const current = live.current;
      if (previewing || current.id !== id || current.surface.kind !== 'action' || current[key] === value) return;
      publish({ ...current, [key]: value });
    }
    return {
      onBusyChange: (value: boolean) => report('busy', value),
      onEntryChange: (value: Entry) => report('entry', value),
      onAmountEntryChange: (value: boolean, dismiss?: () => void) => {
        dismissAmount = value ? dismiss : undefined;
        report('entry', value ? 'amount' : null);
      },
      dismissField: () => {
        if (dismissAmount) dismissAmount();
        else amountFieldRef.current?.blur();
      },
      onSearchChange: (value: boolean) => report('searching', value),
      onPickerDismiss: (close: Panel['picker']) => report('picker', close),
      onChartTokenChange: (token: Panel['chart']) => report('chart', token),
    };
  }, [amountFieldRef, id, previewing, publish]);

  useEffect(() => {
    if (!state.searching) return;
    const hide = Keyboard.addListener('keyboardDidHide', () => panel.onSearchChange(false));
    return () => hide.remove();
  }, [state.searching, panel]);

  const token = surface.kind === 'app' ? surface.token : undefined;
  const key = surface.kind === 'holding' ? surface.key : token?.key;
  const matches = key ? holdings?.items.filter(item => holdingKey(item) === key) : undefined;
  const match = matches?.length === 1 ? matches[0] : null;
  const holding = match && holdings?.items.filter(item => item.assetKey === match.assetKey).length === 1 ? match : null;
  const app = surface.kind === 'app' ? surface.app : null;
  const fromMarket = preview && app === 'polymarket' && marketEntry.current === id;
  const selected = openAppSelect(openApp);
  const recognized = selected?.type === 'select' ? selected.app : openApp === 'swap' || openApp === 'wallet' ? openApp : undefined;
  const handled = useRef<{ mint?: string; app?: string }>({});
  const routePending = !!((prefillMint && handled.current.mint !== prefillMint) || (recognized && handled.current.app !== recognized));

  const profile = useWalletProfileLauncher({
    identity: account, active, selected: walletSelected, hidden, offset, scrollTo,
    blocked: surface.kind !== 'portfolio',
    handoff: routePending,
  });

  function returnFromMove(opening: number) {
    const prior = moveOrigin.current;
    if (!prior || prior.id !== opening || !mounted.current || live.current.id !== opening || live.current.busy) return;
    moveOrigin.current = null;
    if (prior.direct && onReturnToMarket?.()) return;
    if (transition({ kind: 'app', app: 'polymarket' })) {
      if (prior.tab) selectedTab.current = { id: live.current.id, tab: prior.tab };
      if (prior.fromMarket) marketEntry.current = live.current.id;
    }
  }

  function predictionMove(move: MovePrefill, direct?: ReturnType<typeof takeFunding>) {
    if (!depositKey) return;
    const opening = live.current.id + 1;
    let credited = false;
    const onCredit: NonNullable<MovePrefill['onCredit']> = run => {
      if (moveOrigin.current?.id !== opening || live.current.id !== opening || !mounted.current ||
          run.polymarket?.owner.wallet.toLowerCase() !== depositKey) return;
      credited = true;
      direct?.(run);
    };
    const onComplete = () => { if (credited) returnFromMove(opening); };
    if (transition({ kind: 'action', mode: 'move', move: { ...move, onCredit, onComplete } }, !active)) {
      moveOrigin.current = { id: opening, deposit: depositKey, direct: !!direct, fromMarket: !!direct || fromMarket,
        tab: selectedTab.current?.id === id ? selectedTab.current.tab : undefined };
    }
  }

  useLayoutEffect(() => {
    const mint = handled.current.mint !== prefillMint ? prefillMint : undefined;
    const destination = handled.current.app !== recognized ? recognized : undefined;
    handled.current = { mint: prefillMint, app: recognized };
    const accountChanged = priorAccount.current !== account;
    priorAccount.current = account;
    if (destination || mint) {
      const next = destination === 'wallet' ? portfolio
        : destination && destination !== 'swap' ? { kind: 'app' as const, app: destination }
        : swap(mint);
      const funding = preview && destination === 'polymarket' && depositKey && !profile.isOpening() && !live.current.busy
        ? takeFunding(depositKey) : undefined;
      if (funding) {
        predictionMove({ to: 'polymarket' }, funding);
      } else if (!profile.isOpening() && transition(next, !active)) {
        origin.current = {};
        if (preview && destination === 'polymarket') marketEntry.current = live.current.id;
      }
      if (mint) onPrefillHandled?.();
      if (destination) onOpenAppHandled?.();
      return;
    }
    const current = live.current;
    if (current.id !== id || current.busy) return;
    // Detail pushes temporarily blur Home. Unmount the reader while covered
    // but retain this Wallet opening and its tab until Back or owner change.
    if (preview && app === 'polymarket' && !active && walletSelected) return;
    if ((!active || (previewing && !foreground)) && !current.deferred && surface.kind !== 'portfolio') {
      origin.current = {};
      transition(portfolio);
    } else if (surface.kind === 'holding' && (!holding || accountChanged)) {
      transition(portfolio);
    } else if (surface.kind === 'asset' && accountChanged) {
      transition(portfolio);
    } else if (app && token && (accountChanged || (token.key && !holding))) {
      transition({ kind: 'app', app });
    } else if (app && token && !token.key && holdings) {
      const rows = holdings.items.filter(item => item.mint === token.mint);
      if (rows.length === 1) transition({ kind: 'app', app, token: { ...token, key: holdingKey(rows[0]) } });
      else if (!rows.length || new Set(rows.map(holdingKey)).size !== rows.length) transition({ kind: 'app', app });
    } else if (active && current.deferred) {
      publish({ ...current, deferred: false });
    }
  });

  // Launches, unlike reports, must also come from the current visible frame.
  function currentFrame() {
    return foreground && mounted.current === frame;
  }
  function current() {
    return currentFrame() && live.current.id === id && !profile.isOpening();
  }
  function open(next: Surface) {
    return current() && transition(next);
  }
  function launchApp(app: string, tab?: 'orders') {
    if (surface.kind !== 'portfolio' || routePending || (tab && (app !== 'polymarket' || hidden))) return false;
    return open({ kind: 'app', app, polymarketTab: tab });
  }
  function selectMode(mode: WalletActionMode) {
    if (open(surface.kind === 'action' && surface.mode === mode ? portfolio : { kind: 'action', mode })) {
      Keyboard.dismiss();
    }
  }
  function openHolding(item: Holding) {
    const key = holdingKey(item);
    if (app === 'spot') open({ kind: 'app', app, token: { mint: item.mint, key } });
    else open({ kind: 'holding', key });
  }
  function openSpotMint(mint: string) {
    if (app !== 'spot') return;
    const rows = holdings?.items.filter(item => item.mint === mint);
    if (rows?.length === 1) openHolding(rows[0]);
    else open({ kind: 'app', app, token: { mint } });
  }
  function openMove(move: MovePrefill) {
    if (app === 'polymarket' && preview && depositKey && current()) {
      predictionMove(move);
      return;
    }
    open({ kind: 'action', mode: 'move', move });
  }
  function openCashMove(move: MovePrefill) {
    if (surface.kind !== 'portfolio' || routePending || hidden || !depositKey ||
        !open({ kind: 'action', mode: 'move', move })) return;
    origin.current = {};
    const openingId = live.current.id;
    cashCloseId.current = openingId + 1;
    return { openingId, deposit: depositKey };
  }
  function moveHolding({ assetKey, kind, mint, quantityRaw, decimals }: Holding) {
    openMove({ fromWalletToken: { source: 'solana', assetKey, kind, mint, quantityRaw, decimals } });
  }
  function beginPreview() {
    if (surface.kind !== 'portfolio' || !open({ kind: 'preview', mode: lastMode })) return;
    const preview = live.current.id;
    return (commit: boolean) => {
      const current = live.current;
      if (current.id !== preview || current.surface.kind !== 'preview') return false;
      if (!commit) return transition(portfolio);
      // Keep the preview's mounted form and reads. Its reporters become
      // eligible only when the drag commits.
      publish({ ...current, surface: { kind: 'action', mode: lastMode } });
      return true;
    };
  }

  function dismissEntry() {
    if (!current()) return;
    const { picker, busy } = live.current;
    if (picker) picker();
    else if (!busy) {
      panel.dismissField();
      panel.onEntryChange(null);
    }
  }
  function pop() {
    if (moveOrigin.current?.id === id && current()) return returnFromMove(id);
    if (fromMarket && current() && !live.current.busy && onReturnToMarket?.()) return;
    if (token && app) open({ kind: 'app', app });
    else open(portfolio);
  }
  function dismiss(assetClose?: () => void, back = false) {
    if (!currentFrame()) return false;
    const atPortfolio = live.current.surface.kind === 'portfolio';
    // A replacement has been accepted but its handlers have not committed.
    // LP management clears its asset first. Only a pending push on focused
    // Home still owns Back after that close. Don't cancel it mid-handoff.
    if (live.current.id !== id) return back && (!atPortfolio || profile.openingOnHome());
    if (atPortfolio) return back && profile.abandonOpening();
    const { picker, entry, busy } = live.current;
    if (Keyboard.isVisible() && (back || picker)) Keyboard.dismiss();
    else if (picker || (back && entry)) dismissEntry();
    else if (!busy) {
      if (assetClose) assetClose();
      else pop();
    }
    return true;
  }

  return {
    ...state, app, token, panel, profile, gripRef, current, currentFrame, routePending, replaced, foreground, previewing,
    mode: surface.kind === 'action' || surface.kind === 'preview' ? surface.mode : null,
    selectedHolding: surface.kind === 'holding' ? holding : null,
    spotAssetKey: token ? holding?.assetKey : null,
    asset: surface.kind === 'asset' ? surface.selection : null,
    swapPrefill: surface.kind === 'action' && surface.mode === 'swap' ? surface.swap ?? null : null,
    movePrefill: surface.kind === 'action' && surface.mode === 'move' ? surface.move : undefined,
    selectMode, beginPreview, openMove, moveHolding, openHolding, openSpotMint, dismissEntry, dismiss, pop,
    openApp: launchApp,
    openCashMove, cashDeposit: hidden ? undefined : depositKey,
    // Re-revealing a masked body must not replay this opening's link.
    fromMarket,
    onPolymarketTab: (tab: PortfolioTabKey) => {
      if (preview && app === 'polymarket' && current()) selectedTab.current = { id, tab };
    },
    polymarketTab: preview && !hidden && selectedTab.current?.id === id ? selectedTab.current.tab
      : surface.kind === 'app' && (!opening || (preview && !hidden)) ? surface.polymarketTab : undefined,
    openSwap: (mint: string) => open(swap(mint)),
    selectAsset: (selection: AssetSelection | null) => open(selection ? { kind: 'asset', selection } : portfolio),
    rememberTarget: (node: View | null) => {
      if (current() && !live.current.busy) origin.current = { node };
    },
    rememberRow: (row: RefObject<View | null>) => {
      if (current() && !live.current.busy) origin.current = { row };
    },
    restoreTarget: useCallback((heading: RefObject<View | null>) => {
      if (!foreground || live.current.id !== id || !mounted.current || live.current.surface.kind === 'app' ||
          cashCloseId.current === id) return null;
      const { row, node } = origin.current;
      return row ? row.current ?? heading.current : node ?? gripRef.current;
    }, [id, foreground]),
  };
}

export function useWalletBack(enabled: boolean, back: () => boolean) {
  const handler = useRef(back);
  useLayoutEffect(() => { handler.current = back; }, [back]);
  useLayoutEffect(() => {
    if (Platform.OS !== 'android' || !enabled) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => handler.current());
    return () => subscription.remove();
  }, [enabled]);
}
