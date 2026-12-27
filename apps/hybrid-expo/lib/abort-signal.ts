// RN 0.81 installs abort-controller 3. Polymarket's SDK checks this method
// when reading a subscription, even if the signal hasn't been aborted.
export function installThrowIfAborted(prototype: { throwIfAborted?: () => void }): void {
  if (typeof prototype.throwIfAborted === 'function') return;

  Object.defineProperty(prototype, 'throwIfAborted', {
    configurable: true,
    writable: true,
    value(this: { aborted: boolean; reason?: unknown }) {
      if (!this.aborted) return;
      if ('reason' in this) throw this.reason;
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      throw error;
    },
  });
}
