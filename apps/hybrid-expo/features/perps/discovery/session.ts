import { freshness, parseDiscovery, type Snapshot } from './model';

export const savedKey = 'phoenix.discovery.saved.v1';
type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};
export function favorites(storage: Storage) {
  let writing = Promise.resolve();
  return {
    async load(): Promise<Set<string>> {
      try {
        const data: unknown = JSON.parse((await storage.getItem(savedKey)) ?? '[]');
        return new Set(Array.isArray(data) ? data.filter((x) => typeof x === 'string') : []);
      } catch {
        return new Set();
      }
    },
    save(ids: ReadonlySet<string>) {
      const data = JSON.stringify([...ids]);
      writing = writing.then(() => storage.setItem(savedKey, data)).catch(() => {});
      return writing;
    },
  };
}
export type State = { data: Snapshot | null; now: number; failed: boolean; pulling: boolean };
export function session(request: (signal: AbortSignal) => Promise<unknown>, publish: (state: State) => void) {
  let data: Snapshot | null = null,
    active = false,
    failed = false,
    pulling = false;
  let timer: ReturnType<typeof setTimeout> | undefined,
    controller: AbortController | undefined,
    due = 0;
  function update() {
    clearTimeout(timer);
    if (!active) return;
    const now = Date.now();
    publish({ data, now, failed, pulling });
    const expiries = data
      ? [
          data.catalog + 300001,
          data.catalog + 1800001,
          (data.comparison ?? 0) + 300001,
          ...data.markets.flatMap((m) => (m.stats ? [m.stats + 30001, m.stats + 120001] : [])),
        ]
      : [];
    const next = Math.min(controller ? Infinity : due, ...expiries.filter((x) => x > now));
    if (Number.isFinite(next))
      timer = setTimeout(
        () => {
          if (!controller && Date.now() >= due) void refresh();
          else update();
        },
        Math.max(1, next - now),
      );
  }
  async function refresh(pull = false) {
    if (!active) return;
    if (pull) pulling = true;
    if (controller) {
      update();
      return;
    }
    const own = new AbortController();
    controller = own;
    update();
    try {
      const result = parseDiscovery(await request(own.signal));
      if (controller !== own) return;
      if (!freshness(result, Date.now()).available) throw Error('Expired catalog');
      data = result;
      failed = false;
    } catch {
      if (controller === own) failed = true;
    } finally {
      if (controller === own) {
        controller = undefined;
        pulling = false;
        due = Date.now() + (failed ? 15000 : !freshness(data, Date.now()).comparison ? 5000 : 20000);
        update();
      }
    }
  }
  return {
    refresh,
    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      if (active) void refresh();
      else {
        clearTimeout(timer);
        controller?.abort();
        controller = undefined;
        pulling = false;
      }
    },
  };
}
