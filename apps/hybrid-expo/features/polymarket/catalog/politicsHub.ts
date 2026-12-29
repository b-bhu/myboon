import { agenda } from './calendar';
import { defaults } from './marketFinder';
import { client } from './client';
import type { CivicEvent } from './civic';
import type { SearchLine } from './universalSearch';

const categories = {
  Elections: ['elections', 'election', 'primaries', 'midterms', 'world-elections', 'global-elections', 'french-election',
    'french-elections', 'senate-elections', 'us-presidential-election', 'international-election-props'],
  Government: ['government', 'congress', 'senate', 'legislation', 'bill', 'executive-orders', 'veto', 'us-law',
    'supreme-court', 'cabinet-shakeup', 'parliament', 'policy', 'tariffs', 'presidency'],
  Geopolitics: ['geopolitics', 'macro-geopolitics', 'foreign-policy', 'diplomacy', 'military-action', 'world-affairs'],
  'Public opinion': ['approval-rating', 'approval-ratings', 'polls', 'polling', 'public-opinion'],
};
export const topics = ['Overview', 'Elections', 'US politics', 'Global politics', 'Government', 'Geopolitics', 'Public opinion'] as const;
export type Topic = typeof topics[number];
export function politicalScope(row: CivicEvent, topic: Topic, country?: string) {
  if (country && !row.countries.some(c => c.code === country)) return false;
  if (topic === 'Overview') return true;
  if (topic === 'US politics') return row.countries.some(c => c.code === 'US');
  if (topic === 'Global politics') return row.countries.some(c => c.code !== 'US') ||
    ['world', 'geopolitics', 'global-politics'].some(tag => row.tags.has(tag));
  return categories[topic].some(tag => row.tags.has(tag));
}

export function politicsAgenda(rows: CivicEvent[], now: number) {
  const origins = new Map(rows.flatMap(row => row.group.lines.map(line => [line.id, row] as const)));
  const blocks = agenda(rows.map(row => row.group), {
    text: '', scope: 'Politics', milestone: 'close', finder: { ...defaults(), sort: 'soon' },
  }, now);
  return blocks.map(block => {
    const row = origins.get(block.lines[0].id)!;
    return { ...row, group: { ...row.group, id: block.id, lines: block.lines } };
  });
}

type Choice = SearchLine['choices'][number];
export type Candidate = { line: SearchLine; choice: Choice };
export type Move = Candidate & { delta: number };
const day = 86_400_000;
export function movement(candidate: Candidate, now: number, samples: { timestamp: number; price: string }[]): Move | null {
  const { line, choice } = candidate;
  if (!choice.target || choice.probability == null || !['Open', 'Live'].includes(line.status)) return null;
  const nearest = samples.filter(p => p.timestamp <= now - day && p.timestamp >= now - day - 1_800_000 &&
    p.price.trim() && Number(p.price) >= 0 && Number(p.price) <= 1).sort((a, b) => b.timestamp - a.timestamp)[0];
  if (!nearest) return null;
  const delta = Number(((choice.probability - Number(nearest.price)) * 100).toFixed(2));
  return delta === 0 ? null : { line, choice, delta };
}

// One representative side for each of the most active events in scope.
// Never reverse a Yes change to estimate what happened to No.
export function candidates(rows: CivicEvent[]) {
  return rows.flatMap(({ group }) => {
    const line = group.lines.find(l => ['Open', 'Live'].includes(l.status) &&
      l.choices.some(c => c.target && c.probability != null));
    if (!line) return [];
    const choices = line.choices.filter(c => c.target && c.probability != null);
    const choice = group.lines.length > 1 ? choices.find(c => /^yes$/i.test(c.label)) ?? choices[0]
      : choices.sort((a, b) => b.probability! - a.probability!)[0];
    return [{ line, choice }];
  }).slice(0, 8);
}
export async function movesFor(input: Candidate[], now: number, signal: AbortSignal, sdk = client) {
  const end = Math.floor((now - day) / 1000);
  const result = await Promise.allSettled(input.map(async candidate => {
    const assetId = candidate.choice.target!.assetId;
    const { items } = await sdk.listPriceHistory({ assetId, start: end - 1800, end, bucketSeconds: 300 }, { signal }).firstPage();
    return movement(candidate, now, items);
  }));
  const moves = result.flatMap(row => row.status === 'fulfilled' && row.value ? [row.value] : []);
  moves.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const missing = input.filter((_, index) => result[index].status === 'rejected');
  return { moves, failed: missing.length > 0, missing };
}
