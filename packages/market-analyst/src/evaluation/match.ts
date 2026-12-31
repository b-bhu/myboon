import type {
  Finding, Label, LeadTime, MatchSet, SharedMatch, TimingRow, UncertainMatch,
} from './types.js';

function sameAction(a: Finding['action'], b: Finding['action'] | Label) {
  if (a.entityId !== b.entityId || a.instrumentId !== b.instrumentId || a.direction !== b.direction)
    return false;
  if (a.kind === b.kind) return true;
  return (a.kind === 'news' && b.kind === 'move') || (a.kind === 'move' && b.kind === 'news');
}

function actionKey(action: Finding['action'] | Label) {
  return [action.entityId, action.instrumentId, action.direction ?? 'none'].join('|');
}

function overlaps(a: Finding, b: Finding) {
  const left = a.clocks.eventTime ?? a.clocks.ingestedAt;
  const right = b.clocks.eventTime ?? b.clocks.ingestedAt;
  if (left === null || right === null) return false;
  return Math.abs(left - right) <= 4 * 60 * 60 * 1000;
}

export function matchFindings(v4: Finding[], analyst: Finding[], labels: Label[]): MatchSet {
  const shared: SharedMatch[] = [];
  const v4Only: Finding[] = [];
  const analystOnly: Finding[] = [];
  const missed: Label[] = [];
  const uncertain: UncertainMatch[] = [];
  const usedV4 = new Set<string>();
  const usedAnalyst = new Set<string>();

  for (const label of labels) {
    const v4Hits = v4.filter(row => !usedV4.has(row.id) && sameAction(row.action, label));
    const analystHits = analyst.filter(row => !usedAnalyst.has(row.id) && sameAction(row.action, label));
    if (v4Hits.length > 1 || analystHits.length > 1) {
      const left = v4Hits[0] ?? analystHits[0];
      const right = v4Hits[1] ?? analystHits[1] ?? analystHits[0];
      if (left && right && left.id !== right.id)
        uncertain.push({ left, right, reason: 'Multiple candidates for one labeled event' });
      continue;
    }
    const left = v4Hits[0];
    const right = analystHits[0];
    if (left && right) {
      usedV4.add(left.id);
      usedAnalyst.add(right.id);
      shared.push({ eventId: label.eventId, v4: left, analyst: right });
    } else if (left) {
      usedV4.add(left.id);
      v4Only.push(left);
    } else if (right) {
      usedAnalyst.add(right.id);
      analystOnly.push(right);
    } else {
      missed.push(label);
    }
  }

  for (const left of v4) {
    if (usedV4.has(left.id)) continue;
    const near = analyst.find(right => !usedAnalyst.has(right.id) &&
      left.action.entityId === right.action.entityId && overlaps(left, right) &&
      actionKey(left.action) !== actionKey(right.action));
    if (near) {
      uncertain.push({ left, right: near, reason: 'Same entity near the same time with a different action' });
      usedV4.add(left.id);
      usedAnalyst.add(near.id);
      continue;
    }
    v4Only.push(left);
  }
  for (const right of analyst) {
    if (!usedAnalyst.has(right.id)) analystOnly.push(right);
  }

  const byId = (a: { id?: string; eventId?: string }, b: { id?: string; eventId?: string }) =>
    (a.eventId ?? a.id ?? '').localeCompare(b.eventId ?? b.id ?? '');
  return {
    shared: shared.sort(byId),
    v4Only: v4Only.sort(byId),
    analystOnly: analystOnly.sort(byId),
    missed: missed.sort(byId),
    uncertain: uncertain.sort((a, b) => a.left.id.localeCompare(b.left.id)),
  };
}

export function leadTime(match: MatchSet, eventId: string): LeadTime {
  const shared = match.shared.find(row => row.eventId === eventId);
  if (!shared) return { claimed: false, eventId, reason: match.analystOnly.some(row => row.eventId === eventId) ||
    match.v4Only.some(row => row.eventId === eventId) ? 'unmatched' : 'not_shared' };
  const v4At = shared.v4.clocks.firstEligibleOutputAt;
  const analystAt = shared.analyst.clocks.firstEligibleOutputAt;
  if (v4At === null || analystAt === null)
    return { claimed: false, eventId, reason: 'missing_detection_time' };
  return { claimed: true, eventId, ms: v4At - analystAt };
}

export function timingReport(match: MatchSet, findings: Finding[]): TimingRow[] {
  const rows: TimingRow[] = [];
  const seen = new Set<string>();
  for (const shared of match.shared) {
    seen.add(shared.eventId);
    rows.push({
      eventId: shared.eventId,
      observationId: shared.analyst.id,
      entityId: shared.analyst.action.entityId,
      clocks: shared.analyst.clocks,
      leadTime: leadTime(match, shared.eventId),
    });
  }
  for (const finding of findings) {
    if (seen.has(finding.eventId)) continue;
    seen.add(finding.eventId);
    rows.push({
      eventId: finding.eventId,
      observationId: finding.source === 'analyst' ? finding.id : null,
      entityId: finding.action.entityId,
      clocks: finding.clocks,
      leadTime: leadTime(match, finding.eventId),
    });
  }
  return rows.sort((a, b) => a.eventId.localeCompare(b.eventId));
}

export function claimedLeadTimes(rows: TimingRow[]) {
  return rows.filter(row => row.leadTime.claimed);
}
