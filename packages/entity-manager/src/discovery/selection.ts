import type {
  DiscoveryCandidate, DiscoveryDiagnostics, DiscoveryEvidence, DiscoveryObservation, DiscoverySelection,
} from '@myboon/shared/stories';
import { JEV_MODEL, type Jev } from '../clients.js';
import { checkRenewal, compareEvents, PROMPT_VERSION } from './decisions.js';
import { compareIds, groupEvents, shortlist } from './grouping.js';
import { daysBefore, type DiscoveryRow, type DiscoverySnapshot, utc } from './snapshot.js';

type Input = DiscoverySnapshot & {
  jev: Jev;
  model?: string;
  observations?: readonly DiscoveryObservation[];
};

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const nullableBoolean = (value: unknown) => value === null || typeof value === 'boolean';
const slug = /^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$/;

function marketByItem(observations: readonly DiscoveryObservation[], cutoff: string) {
  const latest = new Map<string, DiscoveryObservation>();
  for (const value of observations) {
    const asOf = utc(value?.asOf);
    if (!asOf || asOf > cutoff || !nonempty(value.symbol) ||
        (value.price === null && value.change24hPct === null) ||
        (value.price !== null && !Number.isFinite(value.price)) ||
        (value.change24hPct !== null && !Number.isFinite(value.change24hPct))) continue;
    const { itemId, symbol, price, change24hPct } = value;
    const observation = { itemId, symbol, asOf, price, change24hPct };
    const prior = latest.get(itemId);
    if (!prior || asOf > prior.asOf || (asOf === prior.asOf && JSON.stringify(observation) < JSON.stringify(prior))) {
      latest.set(itemId, observation);
    }
  }
  return latest;
}

type Exclusion = DiscoveryDiagnostics['exclusions'][number]['reason'];

// Mirrors atlas.public_story_items plus the discovery name/slug guard. Evaluate once
// for the entire context window so excluded items cannot leak through a neighbor.
function exclude(row: DiscoveryRow, reviewed: boolean): Exclusion | undefined {
  if (!nonempty(row.main_entity_id) || typeof row.story_legacy !== 'boolean' ||
      (row.origin_signal_ids !== undefined && !Array.isArray(row.origin_signal_ids)) ||
      !nullableBoolean(row.story_override) || !nullableBoolean(row.story_automated) ||
      typeof row.story_revision !== 'string' || !/^[1-9]\d*$/.test(row.story_revision) ||
      typeof row.title !== 'string' || !(row.summary === null || typeof row.summary === 'string')) return 'invalid_row';
  if (row.entity_status !== 'active') return 'inactive_entity';
  if (!nonempty(row.entity_name) || !nonempty(row.entity_slug) || !slug.test(row.entity_slug)) return 'invalid_entity';
  if (row.merged_into_id !== null) return 'merged';
  if (row.status !== 'active') return 'inactive_item';
  if (!nonempty(row.title) && !nonempty(row.summary)) return 'missing_text';
  if (!(row.story_override ?? (row.story_legacy && !reviewed ? true : row.story_automated))) return 'hidden';
}

function publicEvidence(input: Input, cutoff: string, exclusions: DiscoveryDiagnostics['exclusions']) {
  const start = daysBefore(cutoff, 7);
  const markets = marketByItem(input.observations ?? [], cutoff);
  const counts = new Map<string, number>();
  for (const row of input.rows) {
    if (nonempty(row?.id)) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }

  const evidence: DiscoveryEvidence[] = [];
  for (const row of input.rows) {
    const itemId = nonempty(row?.id) ? row.id : null;
    const occurredAt = utc(row?.occurred_at);
    const createdAt = utc(row?.created_at);
    let reason: Exclusion | undefined;
    if (!itemId || counts.get(itemId) !== 1) reason = 'invalid_row';
    else if (!occurredAt || !createdAt) reason = 'invalid_time';
    else if (occurredAt < start || occurredAt >= cutoff) reason = 'outside_window';
    else if (createdAt >= cutoff) reason = 'late_arrival';
    else reason = exclude(row, input.reviewed);
    if (reason) {
      exclusions.push({ itemId, reason });
      continue;
    }

    const observation = markets.get(row.id);
    evidence.push({
      itemId: row.id, mainEntityId: row.main_entity_id, storyRevision: row.story_revision,
      entityName: row.entity_name, entitySlug: row.entity_slug, signalId: nonempty(row.signal_id) ? row.signal_id : null,
      originSignalIds: [...new Set((row.origin_signal_ids ?? []).filter(nonempty))].sort(compareIds),
      headline: row.title, summary: row.summary, occurredAt: occurredAt!, createdAt: createdAt!,
      market: observation ? { observation } : { missing: 'no_observation_at_cutoff' },
    });
  }
  return evidence.sort((a, b) => compareIds(a.itemId, b.itemId));
}

export async function selectDiscoveryCandidates(input: Input): Promise<DiscoverySelection> {
  const cutoff = utc(input?.cutoff);
  if (!cutoff) throw new Error('Invalid discovery cutoff');
  if (!Array.isArray(input.rows) || typeof input.reviewed !== 'boolean') throw new Error('Discovery snapshot unavailable');
  const diagnostics: DiscoveryDiagnostics = {
    model: input.model ?? JEV_MODEL, promptVersion: PROMPT_VERSION, calls: 0, pairs: [],
    untestedPairs: 0, missingComparisons: 0, orientationDisagreements: 0, renewals: [], exclusions: [],
  };
  const evidence = publicEvidence(input, cutoff, diagnostics.exclusions);
  const byEntity = new Map<string, DiscoveryEvidence[]>();
  for (const item of evidence) {
    const entity = byEntity.get(item.mainEntityId) ?? [];
    entity.push(item);
    byEntity.set(item.mainEntityId, entity);
  }

  const start = daysBefore(cutoff, 1);
  const candidates: DiscoveryCandidate[] = [];
  let degraded = false;
  for (const item of evidence) {
    if (item.occurredAt < start) continue;
    const context = byEntity.get(item.mainEntityId)!.filter(other => other !== item);
    const member: DiscoveryCandidate = { ...item, contextItemIds: context.map(other => other.itemId) };
    // Recaps can paraphrase an incident without sharing any of its shortlist signals.
    const older = context.filter(other => other.occurredAt < start);
    if (older.length) {
      diagnostics.calls++;
      const { decision, newFact } = await checkRenewal(input.jev, item, older);
      diagnostics.renewals.push({ itemId: item.itemId, decision, ...(newFact && { newFact: { ...newFact } }) });
      if (decision === 'renewed' && newFact) member.newFact = newFact;
      else if (decision !== 'independent') {
        const reason = decision === 'recap' ? 'recap' : 'unresolved_renewal';
        diagnostics.exclusions.push({ itemId: item.itemId, reason });
        if (reason === 'unresolved_renewal') degraded = true;
        continue;
      }
    }
    candidates.push(member);
  }

  const proposals = shortlist(candidates);
  diagnostics.untestedPairs = candidates.length * (candidates.length - 1) / 2 - proposals.length;
  for (const [a, b] of proposals) {
    diagnostics.calls += 2;
    const forward = await compareEvents(input.jev, a, b);
    const reverse = await compareEvents(input.jev, b, a);
    diagnostics.pairs.push({ itemIds: [a.itemId, b.itemId], forward, reverse });
    diagnostics.missingComparisons += Number('error' in forward) + Number('error' in reverse);
    if ('choice' in forward && 'choice' in reverse && forward.choice !== reverse.choice) {
      diagnostics.orientationDisagreements++;
    }
  }
  diagnostics.exclusions.sort((a, b) => compareIds(a.itemId ?? '', b.itemId ?? '') || compareIds(a.reason, b.reason));
  return {
    version: 1, cutoff, status: degraded || diagnostics.missingComparisons ? 'degraded' : 'ok',
    groups: groupEvents(candidates, diagnostics.pairs), evidence, diagnostics,
  };
}
