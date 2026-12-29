import type { SecureClient } from '@polymarket/client';
import { loadWatchlist } from './watchlistState';
import { readAlertContract, watchAlertQuotes, type Input } from './watchAlertFeeds';
import {
  closingEvent, deliverClosing, expireAlert, listenAlerts, loadAlerts, recordObservation, sameSubject, sameWindow,
  type Alert, type AlertStorage, type AlertSubject, type Reading,
} from './watchAlerts';

type Active = Input & { subject: Alert; validFrom: number };

// One owner and one foreground period. Eligibility is checked independently
// of the quote stream, so a score, trade, or unchanged price can't extend it.
export function monitorAlerts(store: AlertStorage, wallet: string, secure: SecureClient | null,
  sources = { read: readAlertContract, watch: watchAlertQuotes<Active> }) {
  const since = Date.now();
  let generation = 0;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let cancel: (() => void) | undefined;
  let inputs: Active[] = [];
  let stopped = false;
  const pending = new Map<string, { alert: Alert; sample: Reading; at: number }>();
  const current = () => !stopped;

  function finish(alert: Alert) {
    void expireAlert(store, wallet, alert.id, current).catch(() => {});
  }
  function observe(input: Active, sample: Reading | null, closed?: boolean) {
    if (stopped || !inputs.includes(input) || !Number.isFinite(input.validFrom)) return;
    const { subject: alert } = input;
    if (closed || (alert.cutoff != null && alert.cutoff <= Date.now())) return finish(alert);
    if (!sample || sample.time < input.validFrom || pending.has(alert.id) || sample.time <= alert.armedAt ||
        (alert.above ? sample.value < alert.level : sample.value > alert.level)) return;
    pending.set(alert.id, { alert, sample, at: Date.now() });
    deliver(alert.id);
  }
  function deliver(id: string) {
    const hit = pending.get(id);
    if (!hit) return;
    // Preserve the first observation across transient local write failures.
    void recordObservation(store, wallet, hit.alert, hit.sample, since, hit.at, current)
      .then(() => pending.delete(id)).catch(() => {});
  }

  function apply(next: Active[]) {
    const unchanged = next.length === inputs.length && inputs.every((row, i) => row.subject.id === next[i].subject.id);
    if (unchanged) {
      inputs.forEach((row, i) => { row.contract = next[i].contract; });
      return;
    }
    cancel?.();
    inputs = next;
    cancel = inputs.length ? sources.watch(inputs, secure, observe, since, true) : undefined;
  }

  async function sync() {
    const id = ++generation;
    request?.abort();
    request = new AbortController();
    let poll = true;
    const { signal } = request;
    const valid = () => !stopped && id === generation;
    try {
      for (const id of pending.keys()) deliver(id);
      const state = await loadAlerts(store, wallet);
      if (!valid()) return;
      poll = state.closing || state.alerts.some(a => !a.ended);
      const queue = new Map<string, { subject: AlertSubject; alert?: Alert; reminder?: AlertSubject }>();
      for (const a of state.alerts) {
        if (a.ended) continue;
        if ((a.cutoff != null && a.cutoff <= Date.now()) || (a.round && a.round.end <= Date.now())) {
          if (!pending.has(a.id)) finish(a);
        } else queue.set(a.target.marketId, { subject: a, alert: a });
      }
      if (state.closing) {
        const saves = await loadWatchlist(store, wallet).catch(() => []);
        if (!valid()) return;
        for (const save of saves) {
          if (save.kind !== 'outcome' || save.target.roundSlug) continue;
          const key = save.target.marketId;
          const row = queue.get(key) ?? { subject: save };
          queue.set(key, { ...row, reminder: save });
        }
      }
      const jobs = [...queue.values()];
      const active: Active[] = [];
      async function work() {
        while (valid() && jobs.length) {
          const { subject, alert, reminder } = jobs.shift()!;
          const contract = await sources.read(subject, signal).catch(() => null);
          if (!valid()) return;
          // A slow sibling must not prolong this market's previous permission.
          // Invalidate the subscribed input immediately, before rebuilding the batch.
          const existing = alert && inputs.find(input => input.subject.id === alert.id);
          const validFrom = existing?.validFrom === Infinity ? Date.now() : existing?.validFrom ?? Date.now();
          if (existing) existing.validFrom = Infinity;
          if (!contract || Date.now() - contract.checked > 30_000 || contract.checked > Date.now()) continue;
          if (contract.status === 'closed' && alert && !pending.has(alert.id)) finish(alert);
          if (contract.status !== 'open') continue;
          if (alert && sameWindow(alert.round, contract.round, alert.kind) && !pending.has(alert.id)) {
            if (existing) { existing.contract = contract; existing.validFrom = validFrom; }
            active.push({ subject: alert, contract, kind: alert.kind, validFrom });
          }
          if (!reminder || contract.round ||
              ![...contract.sides, ...(contract.aliases ?? [])].some(s => sameSubject(s, reminder))) continue;
          const event = closingEvent(reminder, contract.cutoff, Date.now());
          if (!event || state.events.some(e => e.id === event.id)) continue;
          const saved = await loadWatchlist(store, wallet).catch(() => []);
          if (valid() && saved.some(s => s.kind === 'outcome' && sameSubject(s, reminder))) {
            await deliverClosing(store, wallet, event, valid).catch(() => {});
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, work));
      if (valid()) apply(active.sort((a, b) => a.subject.id.localeCompare(b.subject.id)));
    } catch {
      if (valid()) apply([]);
    } finally {
      if (poll && valid()) timer = setTimeout(sync, 15_000);
    }
  }
  const unsubscribe = listenAlerts(wallet, () => { clearTimeout(timer); void sync(); });
  void sync();
  return () => {
    stopped = true;
    unsubscribe();
    request?.abort();
    clearTimeout(timer);
    cancel?.();
    inputs = [];
    pending.clear();
  };
}
