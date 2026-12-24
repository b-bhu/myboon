import { useLayoutEffect, useSyncExternalStore } from 'react';

// Wallet and pushed views share this in-memory preference for the app lifetime.
const listeners = new Set<() => void>();
let hidden = false;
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
  hidden = !hidden;
  emit();
}
export function useBalancePrivacy() {
  return [useSyncExternalStore(subscribe, () => hidden), toggle] as const;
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
