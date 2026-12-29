import { requireOptionalNativeModule } from 'expo';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

type Preference = {
  addListener(event: 'onDataPreference', listener: (value: { reduced: boolean }) => void): { remove(): void };
};

function observe(report: (reduced: boolean) => void) {
  if (Platform.OS === 'web') {
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    const media = window.matchMedia?.('(prefers-reduced-data: reduce)');
    const update = () => report(!!(connection?.saveData || media?.matches));
    connection?.addEventListener?.('change', update);
    media?.addEventListener?.('change', update);
    update();
    return () => {
      connection?.removeEventListener?.('change', update);
      media?.removeEventListener?.('change', update);
    };
  }
  // Older binaries and Expo Go lack the optional module. Keep charts off
  // until the OS explicitly allows them, including on return from Settings.
  const native = requireOptionalNativeModule<Preference>('StoryDataPreference');
  const subscription = native?.addListener('onDataPreference', value => report(value.reduced !== false));
  return () => subscription?.remove();
}

const listeners = new Set<() => void>();
let reduced = true;
let stop: (() => void) | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    let live = true;
    const remove = observe(value => {
      if (!live || reduced === value) return;
      reduced = value;
      listeners.forEach(notify => notify());
    });
    stop = () => { live = false; remove(); };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
      reduced = true;
    }
  };
}

const inactive = () => () => {};
const read = () => reduced;
export function useStoryDataPreference(active: boolean) {
  return useSyncExternalStore(active ? subscribe : inactive, read, () => true);
}
