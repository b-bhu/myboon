import { useRef, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Platform, AccessibilityInfo, findNodeHandle, type View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused, useNavigation } from '@react-navigation/native';

export function focusOrigin(view: View | null) {
  if (!view) return;
  if (Platform.OS === 'web') return view.focus();
  const node = findNodeHandle(view);
  if (node) AccessibilityInfo.setAccessibilityFocus(node);
}

export function useProfileLauncher() {
  const ref = useRef<View>(null),
    opened = useRef(false),
    router = useRouter(),
    focused = useIsFocused();
  useEffect(() => {
    if (!focused || !opened.current) return;
    opened.current = false;
    const frame = requestAnimationFrame(() => focusOrigin(ref.current));
    return () => cancelAnimationFrame(frame);
  }, [focused]);
  return {
    ref,
    open: (source?: { route: string | null; id: string }) => {
      if (opened.current) return;
      opened.current = true;
      router.push({
        pathname: '/markets/phoenix/profile',
        params: source?.route ? { source: source.route, marketId: source.id } : {},
      });
    },
  };
}

type Origin = 'positions' | 'orders' | 'asset';
type Visit = { identity: string; origin: Origin | 'liquidity'; offset: number };

// Wallet stays mounted beneath Profile and LP management. Keep the visit’s visual
// state while blurred. A new handoff, another tab or identity invalidates it.
export function useWalletProfileLauncher({
  identity,
  active,
  selected,
  blocked,
  handoff = false,
  hidden,
  offset,
  scrollTo,
}: {
  identity: string;
  active: boolean;
  selected: boolean;
  blocked: boolean;
  handoff?: boolean;
  hidden: boolean;
  offset: () => number;
  scrollTo: (offset: number) => void;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const heading = useRef<View>(null);
  const positions = useRef<View>(null);
  const orders = useRef<View>(null);
  const asset = useRef<View>(null);
  const [visit, setVisit] = useState<Visit | null>(null);
  const pending = useRef<Visit | null>(null);
  const blurred = useRef(false);
  const anchor = useRef<Visit | null>(null);
  const release = useCallback(() => {
    anchor.current = null;
  }, []);
  // A successful push takes ownership immediately, before navigation blurs Home.
  const isOpening = () => pending.current !== null && !blurred.current;
  const openingOnHome = () => isOpening() && navigation.isFocused();
  const valid = selected && !blocked && (!handoff || (active && isOpening()));
  const preserve = valid && visit?.identity === identity;

  useLayoutEffect(() => {
    if (!preserve) {
      pending.current = null;
      blurred.current = false;
      if (!valid || visit || !active || anchor.current?.identity !== identity) release();
      if (visit) setVisit(null);
      return;
    }
    if (!active) {
      blurred.current = true;
      return;
    }
    if (!blurred.current) return;
    anchor.current = visit;
    const frame = requestAnimationFrame(() => {
      if (anchor.current === visit) {
        scrollTo(visit.offset);
        const origin = { positions, orders, asset, liquidity: heading }[visit.origin];
        focusOrigin(origin.current ?? heading.current);
      }
      setVisit((current) => current === visit ? null : current);
    });
    return () => cancelAnimationFrame(frame);
  }, [preserve, valid, visit, active, identity, release, scrollTo]);

  // Invalidate previously rendered handlers even if the same account returns.
  const current = useRef<((origin: Origin) => void) | null>(null);
  function launch(origin: Visit['origin'], push: () => void) {
    if (!active || !selected || pending.current) return;
    const next = { identity, origin, offset: offset() };
    pending.current = next;
    try {
      push();
    } catch {
      // Expo Router can reject synchronously before it queues navigation.
      if (pending.current === next) pending.current = null;
      return;
    }
    release();
    setVisit(next);
  }

  function open(origin: Origin, market?: { route: string; id: string }) {
    if (current.current !== open || (hidden && origin !== 'asset')) return;
    launch(origin, () => {
      if (market) {
        router.push({
          pathname: '/markets/phoenix/[symbol]',
          params: { symbol: market.route, marketId: market.id },
        });
      } else {
        router.push({
          pathname: '/markets/phoenix/profile',
          params: origin === 'orders' ? { tab: 'orders' } : {},
        });
      }
    });
  }
  useLayoutEffect(() => {
    current.current = valid && active ? open : null;
    return () => {
      current.current = null;
    };
  });
  return {
    heading,
    positions,
    orders,
    asset,
    open,
    // The asset tray validates the exact position before handing off its push.
    openLiquidity: (push: () => void) => launch('liquidity', push),
    // Expo push returns void even for an ignored route. Only an explicit Back
    // or refresh on the still-focused Home screen can abandon a pending visit.
    // Never expire a slow push, clear a newer visit, or interrupt a return.
    abandonOpening: () => {
      if (current.current !== open || !openingOnHome()) return false;
      if (visit && pending.current === visit) setVisit(null);
      return true;
    },
    preserve,
    isOpening,
    openingOnHome,
    abandoned: !!visit && !preserve,
    release,
    // Late holdings/summary reads can change the scrollable height on return.
    restore: () => {
      if (current.current === open && anchor.current?.identity === identity) scrollTo(anchor.current.offset);
    },
  };
}
export type WalletProfileLauncher = ReturnType<typeof useWalletProfileLauncher>;
