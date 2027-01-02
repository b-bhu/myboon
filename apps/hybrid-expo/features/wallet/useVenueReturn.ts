import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { View } from 'react-native';
import { focusOrigin } from '@/features/perps/profile/launcher';
import type { MovePrefill } from './move-prefill';
import type { useWalletController } from './useWalletController';

type Opening =
  | { kind: 'venue' }
  | { kind: 'position'; id: number }
  | { kind: 'cash'; openingId: number; deposit: string };

type Visit = {
  app: string;
  link?: RefObject<View | null>;
  pinned: boolean;
  distance?: number;
  opening: Opening;
};

// The scroll view and its content stay mounted behind the venue. Measure the
// actual button in content coordinates, independent of the drawer's height.
export function useVenueReturn({
  controller, venue, liquidityExpanded, isPending, scroll, heading, viewport, scrollTo,
}: {
  controller: ReturnType<typeof useWalletController>;
  venue: string | null;
  liquidityExpanded: boolean;
  isPending: () => boolean;
  scroll: { value: number };
  heading: { value: number };
  viewport: number;
  scrollTo: (y: number) => void;
}) {
  const content = useRef<View>(null!);
  const geometry = useRef({ header: 0, height: 0 });
  const visit = useRef<Visit | null>(null);
  const openingPosition = useRef(false);
  const remeasure = useRef<(() => void) | null>(null);

  function open(app: string, tab?: 'orders', link?: Visit['link']) {
    if (!controller.openApp(app, tab)) return;
    visit.current = null;
    if (!link && !tab) return; // Ordinary app entry, including By asset.
    rememberOrigin(app, link);
  }

  function openLiquidity(link: RefObject<View | null>, push: () => void) {
    if (!liquidityExpanded || !controller.current() || controller.routePending ||
        controller.surface.kind !== 'portfolio') return;
    controller.profile.openLiquidity(() => {
      push(); // A rejected push must not install a return target.
      openingPosition.current = true;
      rememberOrigin('meteora', link, { kind: 'position', id: controller.id });
    });
  }

  function openCashMove(move: MovePrefill, link: RefObject<View | null>) {
    if (venue !== 'polymarket') return;
    const opening = controller.openCashMove(move);
    if (opening) rememberOrigin(venue, link, { kind: 'cash', ...opening });
  }

  function rememberOrigin(app: string, link?: Visit['link'], opening: Opening = { kind: 'venue' }) {
    const offset = scroll.value;
    const pinned = offset >= heading.value - 1;
    const origin: Visit = { app, pinned, link, opening };
    visit.current = origin;
    const top = offset + (pinned ? geometry.current.header : 0);
    const button = link?.current;
    function remember(y: number, height: number) {
      if (visit.current !== origin || !origin.link) return;
      if ([y, height, top].every(Number.isFinite) && y >= 0 && height > 0) {
        origin.distance = y - top;
      } else {
        origin.link = undefined;
      }
      remeasure.current?.();
    }
    if (button?.measureLayout && content.current) {
      button.measureLayout(content.current, (_, y, _width, h) => remember(y, h), () => remember(0, 0));
    } else {
      origin.link = undefined;
    }
  }

  useLayoutEffect(() => {
    const { profile, foreground } = controller;
    // Even if the user dropped the target, cancel the launcher's raw-offset
    // restore on this pop. Only the measured card owns scrolling and focus.
    if (openingPosition.current && (!profile.preserve || (foreground && !profile.isOpening()))) {
      openingPosition.current = false;
      profile.release();
      if (!profile.preserve) visit.current = null;
    }
    const origin = visit.current;
    if (!origin) return;
    const pending = isPending();
    const returning = controller.surface.kind === 'portfolio';
    const { opening } = origin;
    if (opening.kind === 'cash') {
      // Picker, entry and protected work stay on the original Move id. Only
      // the very next transition to Portfolio is this button's dismissal.
      const inMove = controller.id === opening.openingId && controller.surface.kind === 'action' &&
        controller.surface.mode === 'move';
      const closed = returning && controller.id === opening.openingId + 1;
      if (!foreground || controller.replaced || controller.routePending || profile.isOpening() ||
          controller.cashDeposit !== opening.deposit || !(inMove || closed)) {
        visit.current = null;
        return;
      }
      if (inMove || pending) return;
    } else if (opening.kind === 'position') {
      // External position routes leave Portfolio selected while Home is blurred.
      if (!liquidityExpanded || controller.id !== opening.id || !returning ||
          (!foreground && !openingPosition.current) ||
          controller.routePending || controller.replaced || profile.abandoned) {
        visit.current = null;
        return;
      }
      if (openingPosition.current || pending) return;
    } else if (!controller.foreground || controller.replaced || controller.routePending ||
               (!returning && controller.app !== origin.app)) {
      visit.current = null;
      return;
    }
    // Latch the first settled failure before a retry can reattach the ref,
    // even if that retry finishes before the scheduled frame.
    if (venue !== origin.app || (opening.kind !== 'venue' && !origin.link?.current)) origin.link = undefined;
    if (!returning || (origin.link && pending)) return;
    let frame: number | undefined;
    let generation = 0;
    const schedule = () => {
      const request = ++generation;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const current = () => request === generation && visit.current === origin && controller.current();
        if (!current()) return;
        function finish(node: View | null) {
          if (!current()) return;
          visit.current = null;
          if (opening.kind === 'cash' && node !== origin?.link?.current) node = null;
          focusOrigin(node ?? controller.profile.heading.current);
        }
        const button = origin.link?.current;
        if (!button?.measureLayout || !content.current) return finish(null);
        const { header, height } = geometry.current;
        const distance = origin.distance;
        const measured = !!height && !!header && !!viewport;
        if (distance === undefined || !measured) {
          if (opening.kind === 'position' || (opening.kind === 'cash' && !measured)) finish(null);
          return;
        }
        button.measureLayout(content.current, (_, y, _width, h) => {
          if (!current()) return;
          if (button !== origin.link?.current) {
            if (opening.kind === 'cash') finish(null);
            return;
          }
          if (![y, h, header, height, viewport, scroll.value].every(Number.isFinite) ||
              y < 0 || h <= 0 || header >= viewport) return finish(null);
          // Leave space for the sticky controls and dock. For a tall control
          // the first line takes precedence over the bottom edge.
          const desired = distance + (origin.pinned ? header : 0);
          const visible = Math.max(header, Math.min(viewport - h, desired));
          const target = Math.max(0, Math.min(height - viewport, y - visible));
          if (Math.abs(target - scroll.value) > 0.5) {
            scrollTo(target);
            frame = requestAnimationFrame(() => finish(button));
          } else finish(button);
        }, () => finish(null));
      });
    };
    remeasure.current = schedule;
    schedule();
    return () => {
      generation++;
      if (frame !== undefined) cancelAnimationFrame(frame);
      remeasure.current = null;
    };
  });

  return {
    content, open, openLiquidity, openCashMove,
    restoringPosition: () => !!visit.current && visit.current.opening.kind !== 'venue',
    release: useCallback(() => { visit.current = null; }, []),
    layout: (key: 'header' | 'height', size: number) => {
      if (!Number.isFinite(size) || size <= 0) return;
      geometry.current[key] = size;
      remeasure.current?.();
    },
  };
}
