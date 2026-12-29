import type { Orderbook } from '../polymarket.types';
import { client } from './client';
import { fetchLivePrices, fetchOrderbooks, mapOrderbook } from './reads';

export type MarketState = {
  prices: Record<string, number | null>;
  /** Venue timestamp in milliseconds. A local receive time is not a trade. */
  priceTimes?: Record<string, number>;
  books: Record<string, Orderbook>;
  status: 'idle' | 'connecting' | 'live' | 'degraded';
  closed: string[];
  /** Counts authoritative WS snapshots, including the SDK's reconnect snapshots. */
  snapshots: number;
};

export const emptyMarketState = (): MarketState => ({
  prices: {}, books: {}, status: 'idle', closed: [], snapshots: 0,
});

function subscribe(assetIds: string[]) {
  return client.subscribe([{ topic: 'market', assetIds, customFeatureEnabled: true }]);
}
type Handle = Awaited<ReturnType<typeof subscribe>>;
type Event = Handle extends AsyncIterable<infer E> ? E : never;
type Sequence = { epoch: string; value: number };

function midpoint(bid: number, ask: number) {
  return bid > 0 && ask < 1 && bid < ask ? (bid + ask) / 2 : null;
}

function top(book: Orderbook) {
  const bid = Math.max(0, ...book.bids.map(level => level.price));
  const ask = Math.min(1, ...book.asks.map(level => level.price));
  return { spread: bid && ask < 1 && ask > bid ? Number((ask - bid).toFixed(6)) : null,
    price: book.invalid ? null : midpoint(bid, ask) };
}

/** Live changes contain the new total size at a price, not a quantity to add. */
function updateLevel(book: Orderbook, change: Extract<Event, { type: 'price_change' }>['payload']['priceChanges'][number]) {
  const side = change.side === 'BUY' ? 'bids' : 'asks';
  const price = Number(change.price);
  const size = Number(change.size);
  const levels = book[side].filter(level => level.price !== price);
  if (size > 0) levels.push({ price, size });
  // Keep the CLOB wire ordering, best price last.
  levels.sort((a, b) => side === 'bids' ? a.price - b.price : b.price - a.price);
  const updated = { ...book, [side]: levels };
  updated.spread = top(updated).spread;
  return updated;
}

const QUIET_MS = 15_000;
const STALE_MS = 25_000;

/**
 * One focused consumer. The SDK shares a socket and reconnects it transparently,
 * delivering a new book snapshot before deltas. We retry failed handles too.
 * A quiet market and a silent transport look identical, so recheck quiet assets
 * with one batched SDK read, and expire unconfirmed data independently per ID.
 */
export function watchMarket(
  assetIds: readonly string[],
  onState: (state: MarketState) => void,
  { books = true, conditionId: expected, unbatched = false }: {
    books?: boolean; conditionId?: string;
    /** Threshold observers need every complete venue update before UI coalescing. */
    unbatched?: boolean;
  } = {},
) {
  const active = new Set(assetIds.filter(Boolean));
  const state = emptyMarketState();
  if (!active.size) {
    onState(state);
    return () => {};
  }
  const sequences = new Map<string, Sequence>();
  const conditions = new Map<string, string>();
  const priceTimes: Record<string, number> = {};
  // Retain venue watermarks for the life of the subscription. Untimed
  // fallbacks may replace the displayed quote but cannot reset ordering.
  const bookTime = new Map<string, number>();
  const tickTime = new Map<string, number>();
  const tickReceived = new Map<string, number>();
  const metadata = new Map<string, number>();
  const confirmed = new Map<string, number>();
  const updated = new Map<string, number>();
  const lastTrade = new Map<string, number>();
  const pending = new Set<string>();
  let stopped = false;
  let generation = 0;
  let failures = 0;
  let connectingAt = Date.now();
  let handle: Handle | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let render: ReturnType<typeof setTimeout> | undefined;

  function publish() {
    clearTimeout(render);
    render = undefined;
    if (!stopped) onState({ ...state, prices: { ...state.prices }, priceTimes: { ...priceTimes },
      books: { ...state.books }, closed: [...state.closed] });
  }
  function schedule() {
    if (unbatched) return publish();
    render ??= setTimeout(publish, 120);
  }
  function forget(id: string) {
    delete state.books[id];
    delete state.prices[id];
    delete priceTimes[id];
    metadata.delete(id);
    confirmed.delete(id);
    sequences.delete(id);
    conditions.delete(id);
    updated.delete(id);
    lastTrade.delete(id);
  }

  async function refresh() {
    const now = Date.now();
    const version = generation;
    const ids = [...active].filter(id => !pending.has(id) && (now - (confirmed.get(id) ?? 0) >= QUIET_MS ||
      (books && now - (metadata.get(id) ?? 0) >= QUIET_MS)));
    if (!ids.length) return;
    ids.forEach(id => pending.add(id));
    try {
      const depth = books ? await fetchOrderbooks(ids, expected) : {};
      const prices = books ? {} : await fetchLivePrices(ids);
      if (stopped || generation !== version) return;
      for (const id of ids) {
        if (!active.has(id)) continue;
        const book = depth[id];
        const at = book?.snapshotTime;
        if (at != null && at < (bookTime.get(id) ?? 0)) continue;
        const current = state.books[id];
        const preserveTick = (at != null && at < (tickTime.get(id) ?? 0)) ||
          (at == null && (tickReceived.get(id) ?? -1) >= now);
        if (book && preserveTick) book.tickSize = current?.tickSize;
        const newer = at != null && at > (bookTime.get(id) ?? 0);
        if (at != null && book?.tickSize && !book.invalid && !preserveTick) tickTime.set(id, at);
        // The subscription can deliver a newer book while REST is in flight.
        // WS snapshots sometimes omit the minimum, which REST can still fill.
        // A newer timed REST book replaces depth too. Never advance the
        // watermark past a level change without applying that snapshot.
        if (!newer && ((updated.get(id) ?? -1) >= now || (book && now - (confirmed.get(id) ?? 0) < QUIET_MS))) {
          if (current && book && current.conditionId === book.conditionId && !book.invalid && now >= (metadata.get(id) ?? 0)) {
            state.books[id] = {
              ...current, minOrderSize: book.minOrderSize,
              ...(book.tickSize && { tickSize: book.tickSize }),
            };
            metadata.set(id, now);
          }
          continue;
        }
        const price = book ? top(book).price : prices[id];
        if (!book && price == null) continue;
        if (book) {
          state.books[id] = book;
          metadata.set(id, now);
        }
        if (at != null) {
          bookTime.set(id, at);
          priceTimes[id] = at;
        }
        else delete priceTimes[id];
        state.prices[id] = price;
        confirmed.set(id, Date.now());
      }
      schedule();
    } catch {
      // The independent watchdog bounds retention when a snapshot fails.
    } finally {
      ids.forEach(id => pending.delete(id));
    }
  }

  function retryConnection() {
    if (stopped || retry || !active.size) return;
    generation++;
    void handle?.close().catch(() => {});
    handle = undefined;
    active.forEach(forget);
    state.status = 'degraded';
    publish();
    void refresh();
    const delay = Math.min(30_000, 1000 * 2 ** failures++);
    retry = setTimeout(() => {
      retry = undefined;
      void connect();
    }, delay);
  }

  function accept(event: Event) {
    const now = Date.now();
    if (event.type === 'market_resolved') {
      const { conditionId, assetIds: resolved, winningAssetId } = event.payload;
      if (expected && conditionId?.toLowerCase() !== expected.toLowerCase()) return;
      for (const id of active) {
        if (!expected && !resolved?.some(asset => asset === id) && winningAssetId !== id && conditions.get(id) !== conditionId) continue;
        active.delete(id);
        state.closed.push(id);
        forget(id);
      }
      if (!active.size) {
        state.status = 'idle';
        void handle?.close().catch(() => {});
      }
      publish();
      return;
    }
    if (event.type === 'book') {
      const { assetId: id, conditionId, sequence } = event.payload;
      if (!active.has(id)) return;
      if (expected && conditionId?.toLowerCase() !== expected.toLowerCase()) {
        forget(id);
        schedule();
        return;
      }
      const previous = sequences.get(id);
      const timestamp = event.payload.timestamp;
      if (timestamp != null && (bookTime.get(id) ?? 0) > timestamp) return;
      if (sequence && previous?.epoch === sequence.epoch && sequence.value < previous.value) return;
      if (sequence) sequences.set(id, sequence);
      else sequences.delete(id);
      const same = conditions.get(id) === conditionId;
      conditions.set(id, conditionId);
      if (timestamp != null) {
        priceTimes[id] = timestamp;
        bookTime.set(id, timestamp);
      }
      else delete priceTimes[id];
      const book = mapOrderbook(event.payload);
      if (books) {
        const prior = state.books[id];
        const compatible = prior?.conditionId === conditionId && (same || !previous);
        if (book.minOrderSize != null) metadata.set(id, now);
        else if (compatible && now - (metadata.get(id) ?? 0) < STALE_MS) book.minOrderSize = prior.minOrderSize;
        if (timestamp != null && timestamp < (tickTime.get(id) ?? 0)) {
          book.tickSize = compatible ? prior.tickSize : undefined;
        } else if (book.tickSize) {
          if (timestamp != null) tickTime.set(id, timestamp);
          tickReceived.set(id, now);
        } else if (compatible && prior.tickSize) book.tickSize = prior.tickSize;
        if (event.payload.timestamp != null) lastTrade.set(id, event.payload.timestamp);
        state.books[id] = book;
      }
      state.prices[id] = top(book).price;
      state.snapshots++;
      updated.set(id, now);
      confirmed.set(id, now);
      state.status = 'live';
      failures = 0;
      schedule();
      return;
    }
    if (event.type === 'last_trade_price' && books) {
      const { assetId: id, conditionId, timestamp, price } = event.payload;
      if (!state.books[id] || conditions.get(id) !== conditionId) return;
      if (timestamp != null && timestamp < (lastTrade.get(id) ?? 0)) return;
      if (timestamp != null) lastTrade.set(id, timestamp);
      state.books[id] = { ...state.books[id], lastPrice: Number(price) };
      schedule();
      return;
    }
    if (event.type === 'tick_size_change' && books) {
      const { assetId: id, conditionId, newTickSize } = event.payload;
      const tickSize = Number(newTickSize);
      const current = state.books[id];
      if (!current || current.conditionId !== conditionId || !(tickSize > 0 && tickSize < 1)) return;
      const at = event.payload.timestamp;
      if (at != null && at < (tickTime.get(id) ?? 0)) return;
      if (at != null) tickTime.set(id, at);
      tickReceived.set(id, now);
      state.books[id] = { ...current, tickSize };
      schedule();
      return;
    }
    if (event.type !== 'price_change') return;
    let changed = false;
    for (const change of event.payload.priceChanges) {
      const { assetId: id, sequence } = change;
      if (!active.has(id) || conditions.get(id) !== event.payload.conditionId) continue;
      const time = event.payload.timestamp;
      if (time != null && time < (bookTime.get(id) ?? 0)) continue;
      if (!(Number(change.price) > 0 && Number(change.price) < 1 && Number(change.size) >= 0 &&
        Number.isFinite(Number(change.size)))) {
        retryConnection();
        return;
      }
      const previous = sequences.get(id);
      if (previous && sequence) {
        if (previous.epoch === sequence.epoch && sequence.value <= previous.value) continue;
        if (previous.epoch !== sequence.epoch || sequence.value !== previous.value + 1) {
          // Never apply a partial depth update after a missed level.
          retryConnection();
          return;
        }
      }
      if (sequence) sequences.set(id, sequence);
      else sequences.delete(id);
      if (time != null) {
        priceTimes[id] = time;
        bookTime.set(id, time);
      }
      else delete priceTimes[id];
      if (books) {
        const current = state.books[id];
        if (!current) continue;
        const next = updateLevel(current, change);
        state.books[id] = next;
        state.prices[id] = top(next).price;
      } else {
        state.prices[id] = midpoint(Number(change.bestBid), Number(change.bestAsk));
      }
      confirmed.set(id, now);
      updated.set(id, now);
      state.status = 'live';
      changed = true;
    }
    // A multi-level change is one observation, never a sequence of intermediate books.
    if (changed) schedule();
  }

  async function connect() {
    if (stopped || !active.size) return;
    const version = generation;
    state.status = 'connecting';
    connectingAt = Date.now();
    publish();
    try {
      const socket = await subscribe([...active]);
      if (stopped || version !== generation) {
        await socket.close();
        return;
      }
      handle = socket;
      for await (const event of socket) {
        if (stopped || version !== generation) return;
        accept(event);
      }
    } catch {
      // Failed handshakes and terminated handles share the same recovery path.
    }
    if (version === generation) retryConnection();
  }

  const watchdog = setInterval(() => {
    const now = Date.now();
    if (state.status === 'connecting' && now - connectingAt >= STALE_MS) {
      retryConnection();
      return;
    }
    for (const [id, at] of confirmed) {
      const book = state.books[id];
      if (book?.minOrderSize != null && now - (metadata.get(id) ?? 0) >= STALE_MS) {
        state.books[id] = { ...book, minOrderSize: null };
        schedule();
      }
      if (now - at >= STALE_MS) {
        forget(id);
        state.status = 'degraded';
        schedule();
      }
    }
    void refresh();
  }, 5000);
  void refresh();
  void connect();
  return () => {
    stopped = true;
    clearInterval(watchdog);
    clearTimeout(render);
    clearTimeout(retry);
    void handle?.close().catch(() => {});
  };
}
