import type { DiscoveryRankedItem, DiscoveryRanking, DiscoverySelection } from '@myboon/shared/stories';
import { JEV_MODEL, type Jev } from '../clients.js';
import { compareIds } from './grouping.js';
import { citedText, prepareRanking, rankingQuestion, RANKING_PROMPT_VERSION, sources } from './ranking-evidence.js';
import { utc } from './snapshot.js';

export const REFERENCE_POLICY = { mode: 'reference', version: 'exhaustive-v1' } as const;
export const boundedPolicy = (radius: number) => ({ mode: 'bounded', radius, version: 'ring-v1-r' + radius } as const);
// First radius passing both synthetic replays. The release gate requires measured Jev evidence.
export const BOUNDED_POLICY = boundedPolicy(6);
export const BOUNDED_MAX_CALLS = 600;
export const BOUNDED_PUBLICATION_ENABLED = false;

type Policy = typeof REFERENCE_POLICY | ReturnType<typeof boundedPolicy>;
type Input = { selection: DiscoverySelection; cutoff: string; jev: Jev; policy: Policy; maxCalls: number; model?: string };
type Group = NonNullable<ReturnType<typeof prepareRanking>>[number];
type Member = Group[number];
type Diagnostics = DiscoveryRanking['diagnostics'];

function validPolicy(policy: Policy) {
  if (policy?.mode === 'reference') return policy.version === REFERENCE_POLICY.version;
  return policy?.mode === 'bounded' && Number.isSafeInteger(policy.radius) && policy.radius > 0 &&
    policy.version === boundedPolicy(policy.radius).version;
}

// Group IDs are hashes of the sorted item IDs. Pair neighbors around that stable
// ring, counting diametrically opposite groups once when the group count is even.
function* neighbors(groups: Group[], radius: number): Generator<[Group, Group]> {
  const n = groups.length;
  for (let gap = 1; gap <= Math.min(radius, n / 2); gap++) {
    const limit = gap * 2 === n ? n / 2 : n;
    for (let i = 0; i < limit; i++) yield [groups[i], groups[(i + gap) % n]];
  }
}

function* schedule(groups: Group[], policy: Policy): Generator<[Member, Member]> {
  if (policy.mode === 'reference') {
    for (const [i, group] of groups.entries()) {
      for (let j = i + 1; j < groups.length; j++) {
        for (const a of group) for (const b of groups[j]) yield [a, b];
      }
    }
    return;
  }
  for (const [a, b] of neighbors(groups, policy.radius)) {
    // Connect all m+n members with m+n-1 edges, including uneven groups.
    let i = 0, j = 0;
    yield [a[i], b[j]];
    while (i < a.length - 1 || j < b.length - 1) {
      if ((i + 1) / a.length < (j + 1) / b.length) i++;
      else j++;
      yield [a[i], b[j]];
    }
  }
}

async function vote(input: Input, cutoff: string, left: Member, right: Member, diagnostics: Diagnostics) {
  if (diagnostics.calls >= input.maxCalls) return;
  diagnostics.calls++;
  try {
    const state = { cutoff, left: left.prompt, right: right.prompt };
    const answer = await input.jev(state, rankingQuestion, ['left', 'right']);
    const p = answer?.probabilities;
    if (!p || Array.isArray(p) || Object.keys(p).length !== 2 ||
        !['left', 'right'].includes(answer.choice) || p[answer.choice] <= 0 ||
        ![p.left, p.right].every(v => Number.isFinite(v) && v >= 0 && v <= 1) || p.left + p.right <= 0) {
      diagnostics.invalidVotes++;
      return;
    }
    const total = p.left + p.right;
    return { choice: answer.choice, left: p.left / total, right: p.right / total };
  } catch {
    // createJev owns the timeout. Never log provider messages or retry outside the call cap.
    diagnostics.failedVotes++;
  }
}

type Scores = Map<Member, Map<string, number[]>>;
const mean = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length;

function winners(members: Member[], scores: Scores) {
  const items = members.map(member => {
    const { groupId, item } = member;
    const { mainEntityId, itemId, storyRevision, occurredAt } = item;
    const signalIds = sources(item);
    const opposingGroups = scores.get(member);
    const score = opposingGroups ? mean([...opposingGroups.values()].map(mean)) : 0.5;
    return {
      groupId, mainEntityId, itemId, storyRevision, occurredAt, score, ...citedText(item),
      signalIds, sourceCount: signalIds.length,
    };
  });
  items.sort((a, b) => b.score - a.score || b.sourceCount - a.sourceCount ||
    compareIds(b.occurredAt, a.occurredAt) || compareIds(a.itemId, b.itemId));

  const ordered: DiscoveryRankedItem[] = [];
  const entities = new Set<string>();
  const events = new Set<string>();
  for (const item of items) {
    if (entities.has(item.mainEntityId) || events.has(item.groupId)) continue;
    entities.add(item.mainEntityId);
    events.add(item.groupId);
    ordered.push({ ...item, rank: ordered.length + 1 });
  }
  return ordered;
}

export async function rankDiscoveryCandidates(input: Input): Promise<DiscoveryRanking> {
  const started = performance.now();
  const { selection, policy, maxCalls, model = JEV_MODEL } = input;
  const cutoff = utc(input.cutoff);
  const diagnostics: Diagnostics = {
    mode: policy?.mode, policyVersion: policy?.version, promptVersion: RANKING_PROMPT_VERSION, model,
    maxCalls, calls: 0, failedVotes: 0, invalidVotes: 0, missingVotes: 0, orderDisagreements: 0,
    elapsedMs: 0, costUnavailable: 'Jev adapter does not report cost', issues: [],
  };
  const coverage: DiscoveryRanking['coverage'] = {
    groups: 0, members: 0, comparedMembers: 0, connected: false, plannedPairs: 0, completePairs: 0,
  };
  const issues = diagnostics.issues;
  function finish(ordered?: DiscoveryRankedItem[]): DiscoveryRanking {
    const publishable = !!ordered && policy.mode === 'bounded' && policy.version === BOUNDED_POLICY.version &&
      BOUNDED_PUBLICATION_ENABLED;
    if (ordered && !publishable) issues.push(policy.mode === 'reference' ? 'reference_only' : 'unverified_policy');
    diagnostics.elapsedMs = performance.now() - started;
    return {
      version: 1, cutoff: cutoff ?? '', status: ordered ? 'ok' : 'failed', publishable,
      ordered: ordered ?? [], firstPage: ordered?.slice(0, 30) ?? [], diagnostics, coverage,
    };
  }
  const groups = cutoff && prepareRanking(selection, cutoff);
  if (!cutoff || !groups || !validPolicy(policy) || !Number.isSafeInteger(maxCalls) || maxCalls < 0 ||
      typeof input.jev !== 'function' || typeof model !== 'string' || !model.trim()) {
    issues.push(selection?.status === 'degraded' ? 'degraded_selection' : 'invalid_input');
    return finish();
  }
  const members = groups.flat();
  coverage.groups = groups.length;
  coverage.members = members.length;
  if (groups.length < 2) {
    coverage.connected = true;
    return finish(winners(members, new Map()));
  }
  if (policy.mode === 'reference') {
    coverage.plannedPairs = groups.reduce((n, g) => n + g.length * (members.length - g.length), 0) / 2;
  } else {
    for (const [a, b] of neighbors(groups, policy.radius)) coverage.plannedPairs += a.length + b.length - 1;
  }

  const scores: Scores = new Map();
  const graph = new Map<Member, Member[]>();
  function record(member: Member, other: Member, value: number) {
    const byGroup = scores.get(member) ?? new Map<string, number[]>();
    const peers = byGroup.get(other.groupId) ?? [];
    peers.push(value);
    byGroup.set(other.groupId, peers);
    scores.set(member, byGroup);
    const edges = graph.get(member) ?? [];
    edges.push(other);
    graph.set(member, edges);
  }
  for (const [a, b] of schedule(groups, policy)) {
    if (diagnostics.calls >= maxCalls) break;
    const forward = await vote(input, cutoff, a, b, diagnostics);
    const reverse = await vote(input, cutoff, b, a, diagnostics);
    if (!forward || !reverse) continue;
    coverage.completePairs++;
    if (forward.choice === reverse.choice) diagnostics.orderDisagreements++;
    record(a, b, (forward.left + reverse.right) / 2);
    record(b, a, (forward.right + reverse.left) / 2);
  }
  diagnostics.missingVotes = 2 * coverage.plannedPairs - diagnostics.calls;
  coverage.comparedMembers = graph.size;
  const reached = new Set([members[0]]);
  for (const member of reached) for (const peer of graph.get(member) ?? []) reached.add(peer);
  coverage.connected = reached.size === members.length;
  if (diagnostics.missingVotes) issues.push('budget_exhausted');
  if (coverage.completePairs !== coverage.plannedPairs) issues.push('incomplete_schedule');
  if (graph.size !== members.length) issues.push('uncovered_member');
  if (!coverage.connected) issues.push('disconnected');
  return issues.length ? finish() : finish(winners(members, scores));
}
