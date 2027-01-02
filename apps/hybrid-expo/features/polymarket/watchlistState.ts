import { contractRules, lifecycle, settlement, type readResolution } from './catalog/marketRules';
import { placeholder, resolveSelection, type EventFamily } from './catalog/model';
import { publicMarketStatus } from './catalog/matchBrowser';
import { fastPairs, roundState, type FastSeries, type RoundWindow } from './catalog/rounds';
import { parseInspectionTarget, type PolymarketInspectionTarget } from './polymarket.navigation';

export type SaveSelection = {
  target: PolymarketInspectionTarget;
  title: string;
  question: string;
  category: string;
  label: string;
  probability: number | null;
  series?: FastSeries;
};

type Fixed = Pick<SaveSelection, 'target' | 'title' | 'question' | 'category' | 'label'> & {
  kind: 'event' | 'outcome'; at: number; baseline: number | null;
};
type Rolling = { kind: 'rolling'; title: string; category: 'Crypto'; series: FastSeries; at: number };
export type WatchSave = Fixed | Rolling;

export function watchKey(item: WatchSave) {
  if (item.kind === 'rolling') return 'rolling:' + item.series.asset + ':' + item.series.interval;
  return item.kind === 'event' ? 'event:' + item.target.rootEventId : 'outcome:' + item.target.marketId;
}

function chance(raw: unknown) {
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return null;
  const p = Number(raw);
  return p >= 0 && p <= 1 ? p : null;
}

export function saveOptions(selection: SaveSelection, at: number): WatchSave[] {
  const { target, title, question, category, label, probability, series } = selection;
  const identity = parseInspectionTarget(target);
  if (!identity) return [];
  const line: Fixed = { kind: 'outcome', at, title, question, category, label,
    target: identity, baseline: chance(probability) };
  return [
    { ...line, kind: 'event', label: 'Whole event', baseline: null },
    line,
    ...(series && identity.roundSlug ? [{ kind: 'rolling' as const, category: 'Crypto' as const,
      at, title: series.asset + ' Up or Down   ' + series.interval, series }] : []),
  ];
}

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

function walletKey(wallet: string) {
  if (!wallet.trim()) throw Error('Missing wallet');
  return 'myboon:polymarket:watchlist:v1:' + wallet.trim().toLowerCase();
}

function decode(item: WatchSave): WatchSave {
  const { kind, title, category, at } = item;
  if (!Number.isSafeInteger(at) || at < 0 || typeof title !== 'string' || typeof category !== 'string') {
    throw Error('Invalid bookmark');
  }
  if (kind === 'rolling') {
    const { series } = item;
    const pair = fastPairs.find(p => p.asset === series.asset && p.interval === series.interval && p.slug === series.slug);
    if (!pair || !Number.isSafeInteger(series.id) || series.id <= 0) throw Error('Invalid series');
    return { kind, at, title, category: 'Crypto', series: { ...pair, id: series.id } };
  }
  const { label, question, baseline } = item;
  const target = parseInspectionTarget(item.target);
  if ((kind !== 'event' && kind !== 'outcome') || !target || typeof label !== 'string' ||
      typeof question !== 'string' || (baseline !== null && chance(baseline) !== baseline)) {
    throw Error('Invalid selection');
  }
  return { kind, target, title, category, label, question, at, baseline: kind === 'event' ? null : baseline };
}

async function readWatchlist(store: Storage, key: string): Promise<WatchSave[]> {
  const raw = await store.getItem(key);
  if (raw == null) return [];
  const items = JSON.parse(raw);
  if (!Array.isArray(items)) throw Error('Invalid watchlist');
  return items.map(decode);
}

// Serialize read-modify-write across mounted routes. No snapshots of private
// data are cached globally and a failure never advances the visible list.
const writes = new Map<string, Promise<void>>();
export async function loadWatchlist(store: Storage, wallet: string) {
  const key = walletKey(wallet);
  await writes.get(key);
  return readWatchlist(store, key);
}

export function changeWatchlist(store: Storage, wallet: string, item: WatchSave, action: 'save' | 'remove' | 'undo') {
  const key = walletKey(wallet);
  const task = (writes.get(key) ?? Promise.resolve()).then(async () => {
    const current = await readWatchlist(store, key);
    const old = current.find(row => watchKey(row) === watchKey(item));
    // An Undo from a previous visit cannot overwrite a newer selection.
    if ((action === 'undo' && old) || (action === 'remove' &&
        (!old || old.at !== item.at || (item.kind === 'outcome' &&
          (old.kind !== 'outcome' || item.target.assetId !== old.target.assetId))))) return current;
    const next = current.filter(row => watchKey(row) !== watchKey(item));
    if (action !== 'remove') next.unshift(decode(item));
    await store.setItem(key, JSON.stringify(next));
    return next;
  });
  const tail = task.then(() => {}, () => {});
  writes.set(key, tail);
  void tail.then(() => { if (writes.get(key) === tail) writes.delete(key); });
  return task;
}

export type WatchRow = {
  save: WatchSave;
  status: string;
  final: boolean;
  chance: number | null;
  delta: number | null;
  closes: number | null;
  stale: boolean;
  round?: RoundWindow;
};
export const sorts = ['Recently saved', 'Biggest move', 'Closing soon'] as const;
export type Sort = typeof sorts[number];

function blank(save: WatchSave): WatchRow {
  return { save, status: 'Unavailable', stale: false, final: false, chance: null, delta: null, closes: null };
}

async function project(save: Fixed, family: EventFamily, now: number, reads: WatchReads, signal: AbortSignal): Promise<WatchRow> {
  const { target } = save;
  const selection = resolveSelection(family, target.marketId, target.side, new Date(now));
  const events = [family.root, ...family.children];
  const event = events.find(e => e.id === target.eventId);
  const market = event?.markets.find(m => m.id === target.marketId);
  if (!event || !market || !selection || selection.rootEventId !== target.rootEventId ||
      selection.eventId !== target.eventId || selection.version !== target.version ||
      selection.conditionId.toLowerCase() !== target.conditionId.toLowerCase() ||
      selection.assetId !== target.assetId || (target.roundSlug && event.slug !== target.roundSlug)) {
    throw Error('Selection unavailable');
  }

  const whole = save.kind === 'event';
  const lines = whole ? events.flatMap(e => e.markets.filter(m => !placeholder(m)).map(m => ({ e, m })))
    : [{ e: event, m: market }];
  // Never infer a winner from 0/1 prices. Only ask for payouts for the
  // exact saved outcome. An event save needs the lifecycle of each line,
  // not a separate remote resolution request for every sibling.
  const states = lines.map(({ e, m }) => contractRules(m, e, family.root));
  const subject = states[0];
  const evidence = !whole && subject && lifecycle(subject, null, now) !== 'Open'
    ? await reads.resolution(subject, signal) : null;
  const phases = states.map((rules, index) => {
    const phase = lifecycle(rules, evidence, now);
    if (phase === 'Resolved') return phase;
    const { e, m } = lines[index];
    const venue = publicMarketStatus(family.root, e, m, now, rules.cutoff ?? NaN);
    if (venue === 'Closed' || venue === 'Resolved') return 'Awaiting result';
    if (venue === 'Unknown' || venue === 'Suspended') return venue;
    return phase;
  });
  const deadlines = states.flatMap((state, index) =>
    phases[index] === 'Open' && state.cutoff != null ? [state.cutoff] : []);
  const final = !!states.length && phases.every(status => status === 'Resolved');
  const paid = !whole && final ? settlement(subject, evidence) : null;
  const status = final ? paid?.winner ? paid.winner + ' won' : paid?.payouts ? 'Split result' : 'Resolved'
    : phases.includes('Open') ? 'Open'
    : phases.includes('Unknown') ? 'Unknown'
    : phases.includes('Suspended') ? 'Paused' : phases.includes('Upcoming') ? 'Upcoming' : 'Awaiting result';
  const p = whole || final ? null : chance(market.outcomes[target.side].price);
  return { save, status, final, stale: false, closes: deadlines.length ? Math.min(...deadlines) : null,
    chance: p, delta: p == null || save.baseline == null ? null : Number(((p - save.baseline) * 100).toFixed(2)) };
}

export type WatchReads = {
  resolution: typeof readResolution;
  family: (root: string, signal: AbortSignal) => Promise<EventFamily>;
  windows: (series: FastSeries, signal: AbortSignal, now: number) => Promise<RoundWindow[]>;
};

export function pendingRow(save: WatchSave, previous?: WatchRow): WatchRow {
  // Never present a previous side's quote, or a past round as the live one.
  return previous && save.kind !== 'rolling' && previous.save.at === save.at &&
    previous.save.kind !== 'rolling' && previous.save.target.assetId === save.target.assetId
    ? { ...previous, stale: true } : { ...blank(save), stale: true };
}

export async function watchRows(saves: WatchSave[], reads: WatchReads, signal: AbortSignal,
  now: number, previous: WatchRow[] = []) {
  const byKey = new Map(previous.map(row => [watchKey(row.save), row]));
  const families = new Map<string, Promise<EventFamily>>();
  const rows: WatchRow[] = [];
  const work = async () => {
    while (!signal.aborted && queue.length) {
      const save = queue.shift()!;
      try {
        if (save.kind === 'rolling') {
          const windows = await reads.windows(save.series, signal, now);
          const live = windows.filter(w => roundState(w, now) === 'Live');
          rows.push(live.length === 1 ? { ...blank(save), status: 'Live', closes: live[0].end, round: live[0] }
            : { ...blank(save), status: 'No live round' });
        } else {
          const id = save.target.rootEventId;
          if (!families.has(id)) families.set(id, reads.family(id, signal));
          rows.push(await project(save, await families.get(id)!, now, reads, signal));
        }
      } catch {
        rows.push(pendingRow(save, byKey.get(watchKey(save))));
      }
    }
  };
  const queue = saves.slice();
  await Promise.all(Array.from({ length: Math.min(queue.length, 3) }, work));
  return rows;
}

export function watchGroups(rows: WatchRow[], final: boolean, category: string, sort: Sort) {
  const groups = new Map<string, { id: string; title: string; lines: WatchRow[]; at: number; move: number; close: number }>();
  for (const row of rows) {
    const { save } = row;
    if (final !== row.final || (category !== 'All' && save.category !== category)) continue;
    const id = save.kind === 'rolling' ? watchKey(save) : save.target.rootEventId;
    const group = groups.get(id) ?? { id, title: save.title, lines: [] as WatchRow[], at: 0, move: -1, close: Infinity };
    group.lines.push(row);
    group.at = Math.max(group.at, save.at);
    if (!row.stale) {
      if (row.delta != null) group.move = Math.max(group.move, Math.abs(row.delta));
      if (row.closes != null) group.close = Math.min(group.close, row.closes);
    }
    groups.set(id, group);
  }
  for (const group of groups.values()) group.lines.sort((a, b) => b.save.at - a.save.at);
  return [...groups.values()].sort((a, b) =>
    (sort === 'Biggest move' ? b.move - a.move : sort === 'Closing soon' ? a.close - b.close : 0)
      || b.at - a.at || a.id.localeCompare(b.id));
}
