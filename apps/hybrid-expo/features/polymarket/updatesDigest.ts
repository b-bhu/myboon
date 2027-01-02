import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { getPolymarketInspectionHref, type PolymarketInspectionTarget as Target } from './polymarket.navigation';
import { loadAlerts, setClosingAlerts } from './watchAlerts';

export type Kind = 'order' | 'fill' | 'settlement' | 'claim' | 'move' | 'result' | 'closing' | 'alert';
export type Source = 'activity' | 'watching' | 'alerts';
export type Filter = 'All' | 'Activity' | 'Watching';
export type Prefs = { results: boolean; closing: boolean; moves: boolean; threshold: 3 | 5 | 10 | 20 };
export type Fact = {
  id: string; kind: Kind; at: number; title: string; target: Target; verified: boolean;
  orderId?: string; receiptId?: string; settlementId?: string; claimId?: string; pnl?: string; size?: string;
  savedTarget?: Target; savedAt?: number; savePrice?: number; price?: number;
  settledAt?: number | null;
  collectionId?: string;
  zeroPayout?: boolean;
  orderStatus?: string;
  disputedCollection?: string;
  pendingCollection?: string;
  pendingClaimId?: string;
  pendingAward?: boolean;
  failedCollection?: string;
  failedClaimId?: string;
  terminalOrder?: boolean;
};
export type Row = {
  key: string; kind: Kind; at: number; title: string; target: Target; unread: boolean;
  orderId?: string; orderStatus?: string; receiptIds: string[]; fillIds: string[]; claimId?: string; pnl?: string;
  disputedCollections?: string[];
  savePrice?: number; baseline?: number; price?: number; earlier: boolean;
};
export type Link = {
  href: ReturnType<typeof getPolymarketInspectionHref>; orderId?: string; receiptId?: string; claimId?: string;
};
type Missing = { key: string; title: string; target: Target; receiptId?: string };
export type Model = {
  phase: 'signedOut' | 'loading' | 'empty' | 'ready' | 'failed' | 'stale'; rows: Row[];
  unread: number; sinceVisit: number; filter: Filter; prefs: Prefs; failedSources: Source[];
  select(f: Filter): void; markRead(): void; visit(): void; configure(p: Partial<Prefs>): void;
  open(key: string, receiptId?: string): void; retry(scope?: 'sources' | 'destination'): void; back(): boolean; manageAlerts(): void;
  missing: Missing | null;
};
export type Ports = {
  now(): number;
  store: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
  read(owner: string, source: Source, signal: AbortSignal): Promise<Fact[] | { facts: Fact[]; stale: boolean; closing?: boolean }>;
  accountScope?: string;
  restoreDisputes?(entries: readonly Row[]): void;
  openReceipt?(fact: Fact, key: string, signal: AbortSignal, invokingReceipt?: string): Promise<boolean>;
  listen(owner: string, notify: (event: unknown) => void, invalidate?: (source: Source) => void,
    reconcile?: () => Promise<void>): () => void;
  resolve(target: Target, signal: AbortSignal): Promise<Target | null>;
  navigate(link: Link): void; focus(key: string, receiptId?: string): void; manageAlerts(): void;
};

const sources: Source[] = ['activity', 'watching', 'alerts'];
const defaults: Prefs = { results: true, closing: true, moves: true, threshold: 5 };
const earlierAfter = 7 * 86400000;
const identity = (t: Target) => JSON.stringify([t.rootEventId, t.eventId, t.marketId, t.conditionId.toLowerCase(), t.assetId, t.side, t.version, t.roundSlug]);
export const sameUpdateTarget = (a: Target, b: Target) => identity(a) === identity(b);
const probability = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
const financial = (kind: Kind) => kind === 'order' || kind === 'fill' || kind === 'settlement' || kind === 'claim';
const matches = (row: Row, filter: Filter) => filter === 'All' || (filter === 'Activity') === financial(row.kind);
const priority = (row: Row) => financial(row.kind) ? 0 : row.kind === 'alert' ? 1 : 2;

type Entry = Row & { evidence: Fact[]; changed: number; latest: number };
type Saved = { entries: Entry[]; prefs: Prefs; visit: number; revision: number };
const empty = (): Saved => ({ entries: [], prefs: { ...defaults }, visit: 0, revision: 0 });

function groupKey(f: Fact) {
  const target = identity(f.target);
  if (f.kind === 'order' || f.kind === 'fill') return JSON.stringify(['order', target, f.orderId]);
  if (f.kind === 'settlement' || f.kind === 'claim') return JSON.stringify(['award', target, f.settlementId]);
  if (f.kind === 'move') return JSON.stringify(['move', target, f.savedAt]);
  return JSON.stringify([f.kind, target, f.id]);
}

function allowed(f: Fact, source: Source, prefs: Prefs) {
  if (!f.verified || !f.id || !f.target || !Number.isFinite(f.at)) return false;
  if (financial(f.kind)) return source === 'activity' && (f.kind === 'fill' || f.kind === 'order' ? !!f.orderId : !!f.settlementId);
  if (f.kind === 'alert') return source === 'alerts';
  if (f.target.roundSlug || !f.savedTarget || !sameUpdateTarget(f.savedTarget, f.target)) return false;
  if (f.savedAt != null && f.at < f.savedAt) return false;
  if (f.kind === 'closing') return source === 'alerts' && prefs.closing;
  if (f.kind === 'result') return source === 'watching' && prefs.results;
  return source === 'watching' && f.kind === 'move' && prefs.moves && Number.isFinite(f.savedAt) &&
    probability(f.savePrice) && probability(f.price);
}

function terminalOrder(f: Fact) {
  return f.terminalOrder === true || /^(?:Cancellation completed|(?:Partial \/ )?(?:cancelled|canceled|expired|filled|rejected))$/i.test(f.orderStatus ?? '');
}

function latestOrder(evidence: Fact[]) {
  return evidence.reduce<Fact | undefined>((latest, fact) => {
    if (fact.kind !== 'order') return latest;
    if (!latest) return fact;
    if (terminalOrder(latest) !== terminalOrder(fact)) return terminalOrder(fact) ? fact : latest;
    return fact.at >= latest.at ? fact : latest;
  }, undefined);
}

function merge(state: Saved, source: Source, facts: Fact[]) {
  const groups = new Map(state.entries.map(entry => [entry.key, entry]));
  for (const f of [...facts].sort((a, b) => a.at - b.at)) {
    if (!allowed(f, source, state.prefs)) continue;
    const key = groupKey(f);
    let entry = groups.get(key);
    if (entry && f.kind === 'settlement' && (f.disputedCollection || f.pendingCollection || f.pendingClaimId || f.pendingAward || f.failedClaimId)) {
      const hash = f.disputedCollection ?? f.pendingCollection ?? f.failedCollection;
      const attempt = f.failedClaimId ?? f.pendingClaimId ?? f.claimId;
      if (f.disputedCollection) entry.disputedCollections = [...new Set([...(entry.disputedCollections ?? []), f.disputedCollection])];
      entry.evidence = entry.evidence.filter(e => e.kind !== 'claim' ||
        ((!f.pendingAward || !e.receiptId?.startsWith('activity:')) &&
          (!hash || (e.collectionId !== hash && e.claimId?.toLowerCase() !== hash)) && (!attempt || e.claimId !== attempt)));
      const { evidence } = entry;
      entry.receiptIds = entry.receiptIds.filter(id => evidence.some(e => e.receiptId === id));
      entry.claimId = entry.evidence.filter(e => e.kind === 'claim').at(-1)?.claimId;
    }
    if (entry && f.kind === 'settlement' && f.collectionId && entry.disputedCollections) {
      entry.disputedCollections = entry.disputedCollections.filter(id => id !== f.collectionId);
    }
    if (f.kind === 'claim' && f.collectionId && entry?.disputedCollections?.includes(f.collectionId)) continue;
    if (entry && f.kind === 'settlement' && f.zeroPayout) {
      // Remove payment links persisted by older projections of losing legs.
      entry.evidence = entry.evidence.filter(e => e.kind !== 'claim');
      const { evidence } = entry;
      entry.receiptIds = entry.receiptIds.filter(id => evidence.some(e => e.receiptId === id));
      entry.claimId = undefined;
    }
    const prior = entry?.evidence.find(e => e.id === f.id && e.kind === f.kind && e.receiptId === f.receiptId &&
      (f.kind === 'settlement' || e.claimId === f.claimId));
    if (f.kind !== 'move' && prior && entry) {
      if (f.kind === 'order') {
        if (f.at > prior.at && (!terminalOrder(prior) || terminalOrder(f))) Object.assign(prior, f);
        entry.orderStatus = latestOrder(entry.evidence)?.orderStatus;
      }
      if (f.kind === 'claim' && f.collectionId) prior.collectionId = f.collectionId;
      if (f.kind === 'settlement') {
        if (f.zeroPayout !== undefined) prior.zeroPayout = f.zeroPayout;
        if (f.settledAt !== undefined) {
          // Older native observations used the market cutoff as the settlement date.
          // Only a verified resolution can supply or replace that date.
          if (f.settledAt != null || prior.settledAt === undefined) {
            prior.settledAt = f.settledAt;
            prior.at = f.settledAt ?? 0;
            entry.at = prior.at;
          }
        } else if (!prior.at && f.at > 0) {
          prior.at = f.at;
          entry.at = f.at;
        }
        if (f.pnl != null) {
          prior.pnl = f.pnl;
          entry.pnl = f.pnl;
        }
      }
      continue;
    }
    if (entry && f.kind === 'claim') {
      if (entry.evidence.some(e => e.kind === 'settlement' && e.zeroPayout)) continue;
      const sameCollection = entry.evidence.some(e => e.kind === 'claim' && (
        (!!f.collectionId && (e.collectionId === f.collectionId || e.claimId?.toLowerCase() === f.collectionId)) ||
        (!!f.claimId && e.claimId === f.claimId)));
      if (sameCollection) {
        // A newly available receipt for a known payment is not a new update.
        entry.evidence.push(f);
        if (f.receiptId && !entry.receiptIds.includes(f.receiptId)) entry.receiptIds.push(f.receiptId);
        if (f.receiptId?.startsWith('attempt:')) entry.claimId = f.claimId ?? entry.claimId;
        entry.pnl ??= f.pnl;
        continue;
      }
    }
    if (f.kind === 'move') {
      if (entry && f.at <= entry.latest) continue;
      if (entry && entry.price === f.price) {
        entry.latest = f.at;
        continue;
      }
      const baseline = entry?.baseline ?? f.savePrice!;
      if (!entry?.unread && Math.abs(f.price! - baseline) * 100 + 1e-9 < state.prefs.threshold) {
        if (entry) entry.latest = f.at;
        continue;
      }
    }
    if (!entry) {
      entry = { key, kind: f.kind, at: f.at, title: f.title, target: f.target, unread: true,
        orderId: f.orderId, receiptIds: [], fillIds: [], earlier: false, evidence: [],
        savePrice: f.savePrice, baseline: f.savePrice, changed: 0, latest: f.at };
      groups.set(key, entry);
      state.entries.push(entry);
    }
    if (f.disputedCollection) entry.disputedCollections = [...new Set([...(entry.disputedCollections ?? []), f.disputedCollection])];
    if (f.kind === 'order') {
      const latest = latestOrder([...entry.evidence, f]);
      entry.orderStatus = latest?.orderStatus;
      if (latest !== f) {
        entry.evidence.push(f);
        if (f.receiptId && !entry.receiptIds.includes(f.receiptId)) entry.receiptIds.push(f.receiptId);
        continue;
      }
      if (!entry.fillIds.length) entry.kind = 'order';
    } else if (f.kind === 'fill') entry.kind = 'fill';
    if (f.kind === 'move') {
      entry.evidence = [];
      entry.price = f.price;
    }
    if (f.kind === 'settlement') {
      if (f.settledAt !== undefined) {
        const verifiedDate = entry.evidence.find(e => e.kind === 'settlement' && e.settledAt != null)?.settledAt;
        entry.at = f.settledAt ?? verifiedDate ?? 0;
      } else if (entry.kind === 'claim' || !entry.at || (f.at > 0 && f.at < entry.at)) entry.at = f.at;
      entry.kind = 'settlement';
      entry.title = f.title;
      entry.pnl = f.pnl ?? entry.pnl;
    } else if (f.kind === 'claim') {
      entry.claimId = f.claimId ?? entry.claimId;
      entry.pnl ??= f.pnl;
    } else if (f.at >= entry.latest) {
      entry.at = f.at;
      entry.title = f.title;
    }
    entry.latest = Math.max(entry.latest, f.at);
    if (f.kind === 'fill' && !entry.fillIds.includes(f.id)) entry.fillIds.push(f.id);
    if (f.receiptId && !entry.receiptIds.includes(f.receiptId)) entry.receiptIds.push(f.receiptId);
    entry.evidence.push(f);
    entry.unread = true;
    entry.changed = ++state.revision;
  }
}

// Older snapshots used the original spelling of the condition hash in the key.
// Keep the first navigation target and combine any case-only duplicate groups.
function restoreGroups(state: Saved) {
  const groups = new Map<string, Entry>();
  for (const entry of state.entries) {
    const first = entry.evidence[0];
    if (!first) continue;
    const key = groupKey(first);
    const previous = groups.get(key);
    if (!previous) {
      entry.key = key;
      groups.set(key, entry);
      continue;
    }
    const newer = entry.latest > previous.latest || (entry.latest === previous.latest && entry.changed > previous.changed);
    if (entry.kind === 'move') {
      if (newer) groups.set(key, { ...entry, key, target: previous.target });
      continue;
    }
    const combined: Saved = { ...state, entries: [previous] };
    const unread = previous.unread || entry.unread;
    const changed = Math.max(previous.changed, entry.changed);
    const source = financial(entry.kind) ? 'activity' : entry.kind === 'alert' || entry.kind === 'closing' ? 'alerts' : 'watching';
    merge(combined, source, entry.evidence);
    previous.unread = unread;
    previous.changed = changed;
    previous.latest = Math.max(previous.latest, entry.latest);
    if (entry.disputedCollections?.length) {
      previous.disputedCollections = [...new Set([...(previous.disputedCollections ?? []), ...entry.disputedCollections])];
    }
  }
  state.entries = [...groups.values()];
}

async function closingLedger(store: Ports['store'], owner: string) {
  return (await loadAlerts(store, owner)).closing;
}

// A client can become ready while the previous watch-only session is still saving.
const pendingWrites = new WeakMap<Ports['store'], Map<string, Promise<void>>>();

function createDigest(owner: string | null, ports: Ports) {
  const base = 'polymarket:updates:v1:' + owner;
  const key = ports.accountScope ? base + ':watching' : base;
  const financialKey = ports.accountScope && ports.accountScope !== 'watching' ? base + ':' + ports.accountScope : undefined;
  const writers = pendingWrites.get(ports.store) ?? new Map<string, Promise<void>>();
  pendingWrites.set(ports.store, writers);
  let state = empty();
  let filter: Filter = 'All';
  let missing: Missing | null = null;
  let destination: AbortController | undefined;
  let opening: Missing | null = null;
  let generation = 0;
  let active = false;
  let hydrated = false;
  let storageFailed = false;
  let closingRevision = 0;
  let retryActivation: (() => void) | undefined;
  const requests = new Map<Source, AbortController>();
  const failures = new Set<Source>();
  const listeners = new Set<() => void>();
  let version = 0;
  const emit = () => { version++; listeners.forEach(fn => fn()); };
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  const snapshot = () => version;
  function persist(closing?: boolean) {
    if (!owner || !hydrated) return;
    const wallet = owner;
    const value = JSON.stringify(ports.accountScope ? { ...state, entries: state.entries.filter(e => !financial(e.kind)) } : state);
    const activity = financialKey && JSON.stringify({ entries: state.entries.filter(e => financial(e.kind)),
      visit: state.visit, revision: state.revision });
    const write = (writers.get(base) ?? Promise.resolve()).then(async () => {
      await ports.store.setItem(key, value);
      if (financialKey && activity) await ports.store.setItem(financialKey, activity);
      if (closing !== undefined) await setClosingAlerts(ports.store, wallet, closing);
    }).catch(() => { if (active) { storageFailed = true; emit(); } });
    writers.set(base, write);
    void write.then(() => { if (writers.get(base) === write) writers.delete(base); });
  }
  function read(source: Source): Promise<boolean> {
    if (!owner || !active) return Promise.resolve(false);
    requests.get(source)?.abort();
    const controller = new AbortController();
    requests.set(source, controller);
    failures.delete(source);
    emit();
    const current = () => active && !controller.signal.aborted && requests.get(source) === controller;
    const revision = closingRevision;
    return Promise.resolve().then(() => ports.read(owner, source, controller.signal)).then(async result => {
      if (!current()) return;
      let facts = Array.isArray(result) ? result : result.facts;
      if (source === 'alerts') {
        try {
          const closing = !Array.isArray(result) && typeof result.closing === 'boolean'
            ? result.closing : await closingLedger(ports.store, owner);
          if (!current()) return;
          if (revision === closingRevision) state.prefs.closing = closing;
        } catch {
          if (!current()) return;
          failures.add('alerts');
          facts = facts.filter(f => f.kind !== 'closing');
        }
      }
      merge(state, source, facts);
      if (!Array.isArray(result) && result.stale) failures.add(source);
      persist();
    }).catch(() => { if (current()) failures.add(source); }).then(() => {
      if (!current()) return false;
      requests.delete(source);
      const reconciled = !failures.has(source);
      emit();
      return reconciled;
    });
  }
  function start() {
    if (!owner) return;
    const wallet = owner;
    const token = ++generation;
    active = true;
    let stop: (() => void) | undefined;
    let hydrating = false;
    const current = () => active && generation === token;
    async function activate() {
      if (!current() || hydrating || stop) return;
      if (!hydrated) {
        hydrating = true;
        storageFailed = false;
        emit();
        try {
          await writers.get(base);
          if (!current()) return;
          const [stored, activity] = await Promise.all([ports.store.getItem(key),
            financialKey ? ports.store.getItem(financialKey) : null]);
          if (!current()) return;
          const parse = (raw: string | null): Saved => {
            if (!raw) return empty();
            const parsed: Saved = JSON.parse(raw);
            if (!Array.isArray(parsed.entries) || !parsed.entries.every(e => Array.isArray(e.evidence))) throw Error('Invalid updates');
            return { ...empty(), ...parsed, prefs: { ...defaults, ...parsed.prefs } };
          };
          const money = parse(activity);
          const watching = parse(stored ?? activity);
          state = watching;
          if (ports.accountScope) {
            // Preserve each partition's own visit boundary when the other was offline.
            const restore = (part: Saved, isMoney: boolean) => part.entries.filter(e => financial(e.kind) === isMoney)
              .map(e => ({ ...e, changed: e.changed > part.visit ? 1 : 0 }));
            state = { entries: [...restore(watching, false), ...restore(money, true)], prefs: watching.prefs,
              visit: 0, revision: 1 };
          }
          restoreGroups(state);
          ports.restoreDisputes?.(state.entries);
          hydrated = true;
        } catch {
          if (!current()) return;
          storageFailed = true;
          emit();
          return;
        } finally {
          hydrating = false;
        }
      }
      if (!current()) return;
      const invalidate = (source: Source) => { if (current()) read(source); };
      stop = ports.listen(wallet, () => invalidate('activity'), invalidate, async () => {
        if (!current() || !await read('activity') || !current()) throw Error('Activity reconciliation unavailable');
      });
      sources.forEach(read);
    }
    retryActivation = () => { void activate(); };
    retryActivation();
    return () => {
      retryActivation = undefined;
      active = false;
      generation++;
      stop?.();
      requests.forEach(c => c.abort());
      requests.clear();
      destination?.abort();
      destination = undefined;
      opening = null;
    };
  }
  function mark(entries: Entry[]) {
    if (!active) return;
    for (const e of entries) {
      if (!e.unread) continue;
      e.unread = false;
      if (e.kind === 'move') e.baseline = e.price;
    }
    persist();
    emit();
  }
  function open(rowKey: string, receiptId?: string) {
    const entry = state.entries.find(e => e.key === rowKey);
    if (!active || !entry || (receiptId && !entry.receiptIds.includes(receiptId))) return;
    destination?.abort();
    const controller = new AbortController();
    destination = controller;
    const context: Missing = { key: rowKey, title: entry.title, target: entry.target, ...(receiptId ? { receiptId } : {}) };
    opening = context;
    missing = null;
    mark([entry]);
    const current = () => active && destination === controller && !controller.signal.aborted;
    const unavailable = () => {
      if (!current()) return;
      missing = context;
      opening = null;
      emit();
    };
    if (financial(entry.kind) && ports.openReceipt) {
      const selected = receiptId ? entry.evidence.find(f => f.receiptId === receiptId)
        : entry.evidence.find(f => f.kind === 'claim' && f.claimId === entry.claimId)
          ?? latestOrder(entry.evidence) ?? entry.evidence.find(f => f.kind === 'settlement' && !f.failedClaimId)
          ?? entry.evidence.at(-1);
      if (!selected || !selected.verified || !sameUpdateTarget(selected.target, entry.target)) { unavailable(); return; }
      void ports.openReceipt(selected, rowKey, controller.signal, receiptId).then(opened => {
        if (!current()) return;
        if (!opened) { unavailable(); return; }
        opening = null;
        destination = undefined;
      }).catch(unavailable);
      return;
    }
    void ports.resolve(entry.target, controller.signal).then(target => {
      if (!current()) return;
      if (!target || !sameUpdateTarget(target, entry.target)) { unavailable(); return; }
      const evidence = receiptId ? entry.evidence.find(e => e.receiptId === receiptId) : undefined;
      const claimId = receiptId ? evidence?.claimId : entry.claimId;
      ports.navigate({ href: getPolymarketInspectionHref(entry.target),
        ...(entry.orderId ? { orderId: entry.orderId } : {}), ...(receiptId ? { receiptId } : {}),
        ...(claimId ? { claimId } : {}) });
      opening = null;
      destination = undefined;
    }).catch(unavailable);
  }
  function back() {
    const context = missing ?? opening;
    if (!context) return false;
    destination?.abort();
    destination = undefined;
    missing = null;
    opening = null;
    emit();
    if (context.receiptId && ports.openReceipt) ports.focus(context.key, context.receiptId);
    else ports.focus(context.key);
    return true;
  }
  function model(): Model {
    const now = ports.now();
    const entries = state.entries;
    const rows = entries.filter(e => matches(e, filter)).map(e => ({ ...e, earlier: e.at > 0 && now - e.at >= earlierAfter }))
      .sort((a, b) => Number(a.earlier) - Number(b.earlier) || priority(a) - priority(b) || b.at - a.at || a.key.localeCompare(b.key));
    const failedSources = sources.filter(s => failures.has(s));
    const failed = storageFailed || failedSources.length > 0;
    const phase: Model['phase'] = !owner ? 'signedOut' : requests.size || (!hydrated && !storageFailed) ? 'loading'
      : failed ? entries.length ? 'stale' : 'failed' : entries.length ? 'ready' : 'empty';
    return { phase, rows, filter, missing, failedSources, prefs: { ...state.prefs },
      unread: entries.filter(e => e.unread).length, sinceVisit: entries.filter(e => e.changed > state.visit).length,
      select(next) { filter = next; emit(); },
      markRead() { mark(entries.filter(e => matches(e, filter))); },
      visit() { if (active) { state.visit = state.revision; persist(); emit(); } },
      configure(patch) {
        if (!active || !hydrated) return;
        if (patch.threshold !== undefined && ![3, 5, 10, 20].includes(patch.threshold)) return;
        if (patch.closing !== undefined) closingRevision++;
        state.prefs = { ...state.prefs, ...patch };
        persist(patch.closing);
        emit();
      },
      open, back,
      retry(scope) {
        if (!active) return;
        if (scope !== 'sources' && missing) { open(missing.key, missing.receiptId); return; }
        if (scope === 'destination') return;
        if (storageFailed) {
          storageFailed = false;
          if (!hydrated) {
            retryActivation?.();
            return;
          }
          persist(state.prefs.closing);
        }
        failedSources.forEach(read);
        emit();
      },
      manageAlerts() { if (active) ports.manageAlerts(); },
    };
  }
  return { subscribe, snapshot, start, model };
}

export function useUpdatesDigest(owner: string | null, active: boolean, ports: Ports): Model {
  const wallet = owner?.toLowerCase() ?? null;
  const digest = useMemo(() => createDigest(wallet, ports), [wallet, ports]);
  useSyncExternalStore(digest.subscribe, digest.snapshot, digest.snapshot);
  useLayoutEffect(() => active ? digest.start() : undefined, [digest, active]);
  return digest.model();
}
