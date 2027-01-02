/** The catalog is optional, once per JS lifetime. No timers or React dependencies. */
let requested = false;
let started = false;
let owner: (() => void) | undefined;

export function requestCatalog() {
  requested = true;
  owner?.();
}

export function ownCatalog(start: () => void, foreground: () => boolean) {
  function flush() {
    if (owner !== flush || started || !requested || !foreground()) return;
    started = true;
    start();
  }
  owner = flush;
  flush();
  return { flush, dispose() { if (owner === flush) owner = undefined; } };
}
