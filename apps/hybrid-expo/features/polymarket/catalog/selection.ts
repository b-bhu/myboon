import type { EventContext, PricePoint } from '../polymarket.types';

// The book can be browsed independently of the composer. A changed server
// ordering must not change the asset associated with an existing selection.
export function outcomeIndex(outcomes: readonly { clobTokenIds: string[] }[], assetId: string | null) {
  if (!assetId) return null;
  const index = outcomes.findIndex(o => o.clobTokenIds[0] === assetId);
  return index < 0 ? null : index;
}

export function eventSelection(
  event: EventContext | null, slug: string, tabId: string | null, pickId: string | null,
) {
  const outcomes = event?.outcomes ?? [];
  const tab = outcomes.find(o => o.id === tabId) ?? outcomes.find(o => o.slug === slug) ?? outcomes[0];
  const pick = outcomes.find(o => o.id === pickId);
  const watched = new Set<string>();
  for (const outcome of [tab, pick]) {
    if (outcome && !outcome.closed) outcome.clobTokenIds.forEach(id => watched.add(id));
  }
  return { tab, tabIndex: tab ? outcomes.indexOf(tab) : 0, pick, watched: [...watched] };
}

// Add only the latest live observation, keeping the seven-day sample density.
export function withLivePoint(history: PricePoint[], price: number | null | undefined, now: number) {
  const last = history.at(-1);
  if (!last || price == null || !Number.isFinite(price) || price < 0 || price > 1 || now < last.t) return history;
  const point = { t: now, p: price };
  return now === last.t ? [...history.slice(0, -1), point] : [...history, point];
}
