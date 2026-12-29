import { createHash } from 'node:crypto';
import type { DiscoveryCandidate, DiscoveryEvidence, DiscoveryGroup, DiscoveryPair } from '@myboon/shared/stories';

function words(text: string) {
  return new Set(text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)?.filter(word => !/^(the|an|a|of|in|to|on|for|and|is|at|by|as|from|with)$/.test(word)));
}

function similar(a: Set<string>, b: Set<string>) {
  const shorter = Math.min(a.size, b.size);
  if (!shorter) return false;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return common === a.size && common === b.size || (common >= 2 && common * 3 >= shorter);
}

function indexItem<T extends DiscoveryEvidence>(item: T) {
  return {
    item, headline: words(item.headline), summary: words(item.summary ?? ''),
    move: 'observation' in item.market && item.market.observation.change24hPct !== null
      ? item.market.observation.symbol : null,
  };
}

function proposed(a: ReturnType<typeof indexItem>, b: ReturnType<typeof indexItem>) {
  return (a.item.signalId && a.item.signalId === b.item.signalId) || (a.move && a.move === b.move) ||
    similar(a.headline, b.headline) || similar(a.summary, b.summary) ||
    similar(a.headline, b.summary) || similar(a.summary, b.headline);
}

export function needsRenewalCheck(item: DiscoveryEvidence, older: DiscoveryEvidence[]) {
  const current = indexItem(item);
  return older.some(prior => proposed(current, indexItem(prior)));
}

// Proposals are symmetric and global across entities. Shared sources and observations
// propose comparisons, never merges. No per-entity or per-neighbor cap.
export function shortlist(members: DiscoveryCandidate[]) {
  const indexed = [...members].sort((a, b) => compareIds(a.itemId, b.itemId)).map(indexItem);
  const pairs: [DiscoveryCandidate, DiscoveryCandidate][] = [];
  for (const [i, a] of indexed.entries()) {
    for (let j = i + 1; j < indexed.length; j++) {
      const b = indexed[j];
      if (proposed(a, b)) pairs.push([a.item, b.item]);
    }
  }
  return pairs;
}

export const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type Graph = Map<string, Map<string, number>>;

// Exact maximum clique with a size bound. Each recursion intersects the still-eligible
// vertices with the newest member's direct neighbors. Visiting IDs in ascending order
// means the first tied maximum is also the lexicographically smallest.
function bestClique(ids: string[], graph: Graph) {
  let best: string[] = [];
  let strength = 0;
  function search(group: string[], remaining: string[], minimum: number) {
    if (group.length > best.length || (group.length === best.length && minimum > strength)) {
      best = group;
      strength = minimum;
    }
    for (const [i, id] of remaining.entries()) {
      const bound = group.length + remaining.length - i;
      if (bound < best.length || (bound === best.length && minimum <= strength)) break;
      const edges = graph.get(id)!;
      if (edges.size + 1 < best.length) continue;
      const next = remaining.slice(i + 1).filter(other => edges.has(other));
      const score = group.reduce((weakest, other) => Math.min(weakest, edges.get(other)!), minimum);
      search([...group, id], next, score);
    }
  }
  search([], ids, 1);
  return best;
}

export function groupEvents(members: DiscoveryCandidate[], pairs: DiscoveryPair[]): DiscoveryGroup[] {
  const byId = new Map(members.map(item => [item.itemId, item]));
  const graph: Graph = new Map(members.map(item => [item.itemId, new Map()]));
  for (const { itemIds: [a, b], forward, reverse } of pairs) {
    if ('error' in forward || 'error' in reverse || forward.choice !== 'same' || reverse.choice !== 'same') continue;
    const strength = Math.min(forward.sameProbability, reverse.sameProbability);
    graph.get(a)!.set(b, strength);
    graph.get(b)!.set(a, strength);
  }

  const groups: DiscoveryGroup[] = [];
  function emit(ids: string[]) {
    const groupId = createHash('sha256').update(JSON.stringify(ids)).digest('hex');
    groups.push({ groupId, members: ids.map(id => byId.get(id)!) });
  }
  let remaining = [...byId.keys()].sort();
  while (remaining.length) {
    const best = bestClique(remaining, graph);
    if (best.length === 1) {
      for (const id of remaining) emit([id]);
      break;
    }
    emit(best);
    const taken = new Set(best);
    remaining = remaining.filter(id => !taken.has(id));
  }
  return groups.sort((a, b) => compareIds(a.groupId, b.groupId));
}
