import { createHash } from 'node:crypto';
import { parseAnalystHandoff, type AnalystHandoff } from '@myboon/contracts';
import type { Jev, Llm } from '../clients.js';
import { decide, MAX_RECENT_ITEMS, type RecentItem } from '../decide.js';
import { hasCredential, isEntityId, utcCutoff } from '../profile.js';
import type { loadReplayInputs } from '../worker.js';

export type Association = { decisionId: string; entityId: string };
export type Selection = 'all' | Association[];
type Reference = { itemId: string; entityId: string };
export type Input = Association & {
  signalId: string; source: string; sourceId: string; occurredAt: string | null; ingestedAt: string;
  approval: { mappingId: string; observationId: string; proposalId: string; reviewId: string } | null;
  revision: string; links: Reference[]; problem: string | null;
};
export type RawInput = Input & { handoff: unknown };
export type Context = NonNullable<Awaited<ReturnType<typeof loadReplayInputs>>>;
type Action = 'attach'|'duplicate'|'already_linked'|'unresolved';
type Story = { title: string; summary: string; readerValue: boolean | null; readerReason: string | null };
type Evidence = { recent: string[]; batches: string[]; revision: string };
export type Unit = Input & { action: Action; reason: string; group: string | null; story: Story | null; evidence: Evidence | null };
export type Manifest = {
  version: 'replay-v1'; snapshot: string; scope: 'all'|'selection'; legacyPolicy: string;
  units: Unit[]; totals: Record<Action,number>;
};
export type Plan = { manifest: Manifest; digest: string };

// Sort object keys, preserve semantically ordered arrays. The exact UTF-8 bytes
// hashed here are checked again by the database when a reviewer approves them.
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
}
export const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
export function validatePlan(plan: Plan) {
  if (!plan?.manifest || plan.manifest.version !== 'replay-v1' || !Array.isArray(plan.manifest.units) ||
      plan.digest !== digest(plan.manifest)) throw Error('Invalid plan digest');
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function ordered(rows: RawInput[]) {
  return [...rows].sort((a,b) => compare(a.entityId,b.entityId) ||
    compare(a.occurredAt ?? '~',b.occurredAt ?? '~') || compare(a.decisionId,b.decisionId));
}
export function checkSelection(selection: Selection) {
  if (selection === 'all') return;
  if (!Array.isArray(selection) || !selection.length ||
    selection.some(x => !x || !isEntityId(x.decisionId) || !isEntityId(x.entityId)) ||
    new Set(selection.map(x => x.decisionId.toLowerCase())).size !== selection.length) throw Error('Invalid selection');
}

function safe(text: string, max: number) {
  if (!text.trim() || text.length > max || hasCredential(text) || /\u0000/.test(text)) throw Error('Unsafe plan output');
  return text;
}
function handoffOf(row: RawInput): AnalystHandoff | null {
  try {
    const h = parseAnalystHandoff(row.handoff);
    const signal = h.signal;
    // Analyst serializes PG times to milliseconds. Compare against the
    // original, which remains the source of ordering and recorded times.
    if (h.entity || h.decision !== 'keep' || h.signal_id !== row.signalId || signal.signal_id !== row.signalId ||
        signal.source !== row.source || signal.source_id !== row.sourceId || !signal.occurred_at ||
        !row.occurredAt || !utcCutoff(signal.occurred_at) || !utcCutoff(signal.created_at) ||
        Date.parse(signal.occurred_at) !== Date.parse(row.occurredAt) ||
        Date.parse(signal.created_at) !== Date.parse(row.ingestedAt)) return null;
    return h;
  } catch { return null; }
}

type Planned = RecentItem & { occurredAt: string; ingestedAt: string };

export async function planHistory(
  rows: RawInput[], snapshot: string, scope: Manifest['scope'], policy: string,
  contexts: Map<string,Context>, deps: { llm: Llm; jev?: Jev },
): Promise<Plan> {
  const cutoff = utcCutoff(snapshot);
  if (!cutoff || new Set(rows.map(r => r.decisionId)).size !== rows.length) throw Error('Incomplete replay snapshot');
  const units: Unit[] = [];
  const totals = { attach:0, duplicate:0, already_linked:0, unresolved:0 };
  const accepted = new Map<string, Planned[]>();
  for (const row of ordered(rows)) {
    const { handoff: _private, ...input } = row;
    for (const text of [input.source,input.sourceId,input.signalId]) safe(text,1024);
    const unit: Unit = { ...input, action:'unresolved', reason:input.problem ?? 'missing_evidence', group:null, story:null, evidence:null };
    if (row.links.length) {
      unit.action = 'already_linked';
      unit.reason = row.links.some(link => link.entityId !== row.entityId) ? 'conflicting_target' : 'existing_link';
    } else if (!row.problem && row.approval) {
      const event = utcCutoff(row.occurredAt);
      const ingestion = utcCutoff(row.ingestedAt);
      const handoff = handoffOf(row);
      if (!event || !ingestion || event > cutoff || ingestion > cutoff) unit.reason = 'invalid_event_time';
      else if (!handoff) unit.reason = 'invalid_handoff';
      else {
        const context = contexts.get(row.decisionId);
        if (!context || context.entity.id !== row.entityId || context.knowledge.availability === 'unavailable') {
          throw Error('Incomplete replay evidence');
        }
        const earlier = accepted.get(row.entityId) ?? [];
        // Same-time ties are already in decision-ID order. Do not introduce an
        // older event whose source had not arrived at this historical cutoff.
        const recent = [...earlier].reverse().filter(i => i.ingestedAt <= event)
          .concat(context.items.map(i => ({...i,occurredAt:utcCutoff(i.date)!,ingestedAt:''})))
          .sort((a,b) => compare(b.occurredAt,a.occurredAt)).slice(0,MAX_RECENT_ITEMS);
        const profile = context.knowledge.profile;
        const batches = [...Object.values(profile?.fields ?? {}),...(profile?.research ?? [])].map(f => f.batch_id);
        unit.evidence = { recent:recent.map(i => i.id), batches:[...new Set(batches)].sort(), revision:digest(context) };
        const decision = await decide(context.entity,recent,handoff,deps,profile,'replay');
        unit.reason = safe(decision.reason,2000);
        if (decision.decision === 'story' && decision.readerValue === false) {
          unit.reason = 'rejected: ' + unit.reason;
        } else if (decision.decision === 'story') {
          unit.action = 'attach';
          unit.group = 'plan:' + row.decisionId;
          unit.story = { title:safe(decision.title,90), summary:safe(decision.summary,4000),
            readerValue:decision.readerValue ?? null, readerReason:decision.readerReason ? safe(decision.readerReason,500) : null };
          earlier.push({ id:unit.group, title:unit.story.title, summary:unit.story.summary,
            date:event, occurredAt:event, ingestedAt:ingestion });
          accepted.set(row.entityId,earlier);
        } else if (decision.decision === 'duplicate') {
          unit.action = 'duplicate';
          unit.group = decision.duplicate_of;
        } else unit.reason = 'park: ' + unit.reason;
      }
    }
    totals[unit.action]++;
    units.push(unit);
  }
  const manifest: Manifest = { version:'replay-v1', snapshot:cutoff, scope, legacyPolicy:policy, units, totals };
  return {manifest,digest:digest(manifest)};
}
