import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { View } from 'react-native';
import { focusOrigin } from '@/features/perps/profile/launcher';
import type { useWalletController } from './useWalletController';

type Visit = {
  app: string;
  link?: RefObject<View | null>;
  pinned: boolean;
  distance?: number;
};

// The scroll view and its content stay mounted behind the venue. Measure the
// actual button in content coordinates, independent of the drawer's height.
export function useVenueReturn({
  controller, venue, pending, scroll, heading, viewport, scrollTo,
}: {
  controller: ReturnType<typeof useWalletController>;
  venue: string | null;
  pending: boolean;
  scroll: { value: number };
  heading: { value: number };
  viewport: number;
  scrollTo: (y: number) => void;
}) {
  const content = useRef<View>(null!);
  const geometry = useRef({ header: 0, height: 0 });
  const visit = useRef<Visit | null>(null);
  const remeasure = useRef<(() => void) | null>(null);

  function open(app: string, tab?: 'orders', link?: Visit['link']) {
    if (!controller.openApp(app, tab)) return;
    visit.current = null;
    if (!link && !tab) return; // Ordinary app entry, including By asset.
    const offset = scroll.value;
    const pinned = offset >= heading.value - 1;
    const origin: Visit = { app, pinned, link };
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
    if (button && content.current) {
      button.measureLayout(content.current, (_, y, _width, h) => remember(y, h), () => remember(0, 0));
    } else {
      origin.link = undefined;
    }
  }

  useLayoutEffect(() => {
    const origin = visit.current;
    if (!origin) return;
    const returning = controller.surface.kind === 'portfolio';
    if (!controller.foreground || controller.replaced || controller.routePending ||
        (!returning && controller.app !== origin.app)) {
      visit.current = null;
      return;
    }
    // A disappearing link cannot become the origin again after a retry.
    if (venue !== origin.app) origin.link = undefined;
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
          focusOrigin(node ?? controller.profile.heading.current);
        }
        const button = origin.link?.current;
        if (!button || !content.current) return finish(null);
        const { header, height } = geometry.current;
        const distance = origin.distance;
        if (distance === undefined || !height || !header || !viewport) return;
        button.measureLayout(content.current, (_, y, _width, h) => {
          if (!current() || button !== origin.link?.current) return;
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
    content, open,
    release: useCallback(() => { visit.current = null; }, []),
    layout: (key: 'header' | 'height', size: number) => {
      if (!Number.isFinite(size) || size <= 0) return;
      geometry.current[key] = size;
      remeasure.current?.();
    },
  };
}
