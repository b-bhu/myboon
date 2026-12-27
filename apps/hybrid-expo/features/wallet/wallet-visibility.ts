import { useLayoutEffect, useSyncExternalStore } from 'react';

// Wallet and pushed views share this in-memory preference for the app lifetime.
const listeners = new Set<() => void>();
// Each time the eye closes, previous reveal requests expire, even if the
// intervening visible state never rendered.
let mask: symbol | null = null;
let busyPanels = 0;
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
function emit() {
  listeners.forEach((notify) => notify());
}
function toggle() {
  mask = mask === null ? Symbol() : null;
  emit();
}
export function useBalancePrivacy() {
  return [useSyncExternalStore(subscribe, () => mask) !== null, toggle] as const;
}
export function balanceRevealFor(isCurrent: () => boolean) {
  const request = mask;
  return () => {
    if (request !== null && mask === request && isCurrent()) toggle();
  };
}
export function useReportWalletBusy(busy: boolean) {
  useLayoutEffect(() => {
    if (!busy) return;
    busyPanels++;
    emit();
    return () => {
      busyPanels--;
      emit();
    };
  }, [busy]);
}
export function useWalletBusy() {
  return useSyncExternalStore(subscribe, () => busyPanels > 0);
}
