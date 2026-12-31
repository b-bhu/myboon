import { beforeAll, describe, expect, it } from 'vitest';
import type { Report } from './types.js';
import { claimedLeadTimes, leadTime, matchFindings } from './match.js';
import { offlineMetrics, passingMetrics, verdict } from './gates.js';
import { render, replay } from './replay.js';
import { disable, dispatch, enqueue, flags, restart, start } from './worker.js';
import type { Finding } from './types.js';

const clocks = {
  eventTime: 1, ingestedAt: 2, cutoff: 3, firstEligibleOutputAt: 4,
  simulated: true as const, deliveryClaimed: false as const,
};

function finding(partial: Partial<Finding> & Pick<Finding, 'id' | 'source' | 'eventId'>): Finding {
  return {
    action: { entityId: 'e1', kind: 'move', instrumentId: 'AST0', direction: 'up' },
    clocks,
    ...partial,
  };
}

describe('offline replay', { timeout: 30000 }, () => {
  let report: Report;
  let rendered: string;
  beforeAll(() => {
    report = replay('synthetic-v1', 'offline');
    rendered = render(report);
  });

  it('covers the required synthetic cases and holds without live evidence', () => {
    expect(report.classification.broadMove).toEqual({ peers: 10, gainers: 6, outlierId: 'AST5' });
    expect(report.classification.reversal.instrumentId).toBe('AST6');
    expect(report.classification.noNewsDiscovery.eventId).toBe('discovery-1');
    expect(report.classification.newsFirst.v4DetectedAt).toBeLessThan(report.classification.newsFirst.analystDetectedAt);
    expect(report.classification.unmatched.eventId).toBe('unmatched-1');
    expect(report.classification.postCutoffExcluded).toEqual(['filing-late']);
    expect(report.classification.suppressedDuplicates).toEqual(['dup-1']);
    expect(report.gates.verdict.decision).toBe('hold');
    expect(report.deliveryClaimed).toBe(false);
    expect(report.publicSideEffects).toBe(0);
    expect(report.holdout.status).toBe('compared');
    expect(report.gates.metrics.unseenDay.status).toBe('missing');
    expect(report.timing.every(row => row.clocks.eventTime === null || row.clocks.eventTime <= report.cutoff)).toBe(true);
  });

  it('prints identical output on a second offline run', () => {
    expect(render(replay('synthetic-v1', 'offline'))).toBe(rendered);
  });

  it('does not claim lead time for unmatched events or missing detection times', () => {
    const unmatched = report.timing.find(row => row.eventId === 'unmatched-1');
    expect(unmatched?.leadTime).toEqual({ claimed: false, eventId: 'unmatched-1', reason: 'unmatched' });
    expect(claimedLeadTimes(report.timing).every(row => report.matches.shared.some(shared => shared.eventId === row.eventId))).toBe(true);

    const shared = matchFindings(
      [finding({ id: 'v4', source: 'v4', eventId: 'shared-1', clocks: { ...clocks, firstEligibleOutputAt: null } })],
      [finding({ id: 'an', source: 'analyst', eventId: 'shared-1' })],
      [{ eventId: 'shared-1', entityId: 'e1', kind: 'move', instrumentId: 'AST0', direction: 'up' }],
    );
    expect(leadTime(shared, 'shared-1')).toEqual({ claimed: false, eventId: 'shared-1', reason: 'missing_detection_time' });
  });
});

describe('promotion gates', () => {
  it('holds when any metric is missing', () => {
    const metrics = offlineMetrics({ duplicateRate: 0, publicSideEffects: 0, budgetBreaches: 0, unseenDay: 'pass' });
    expect(verdict(metrics).decision).toBe('hold');
    expect(verdict({ ...passingMetrics(), usefulness: { status: 'missing', reason: 'absent' } }).decision).toBe('hold');
  });

  it('can go only when every gate is present and passing', () => {
    expect(verdict(passingMetrics())).toEqual({ decision: 'go', reasons: [] });
    expect(verdict({ ...passingMetrics(), duplicateRate: { status: 'present', value: 0.03 } }).decision).toBe('hold');
  });
});

describe('shadow worker', () => {
  it('stays off by default and never dispatches', () => {
    expect(flags({})).toEqual({ workerEnabled: false, publicationEnabled: false });
    expect(start({}, 10).phase).toBe('off');
    const worker = start({ MARKET_ANALYST_ENABLED: 'true' }, 10);
    expect(worker.phase).toBe('shadow');
    expect(dispatch(worker)).toEqual({ status: 'blocked', reason: 'Shadow output cannot reach production dispatch' });
  });

  it('disables publication first, keeps the checkpoint, and drops stale handoffs on restart', () => {
    let worker = start({ MARKET_ANALYST_ENABLED: 'true' }, 100);
    worker = enqueue(worker, { key: 'fresh', cutoff: 120 });
    worker = enqueue(worker, { key: 'stale', cutoff: 80 });
    const disabled = disable(worker);
    expect(disabled).toMatchObject({ phase: 'disabled', publicationEnabled: false, intake: false, checkpoint: 100, pending: [] });
    expect(disabled.phase === 'disabled' && disabled.quarantine.map(row => row.key).sort()).toEqual(['fresh', 'stale']);
    const resumed = restart(disabled, 130);
    expect(resumed.phase).toBe('shadow');
    expect(resumed.phase === 'shadow' && resumed.publicationEnabled).toBe(false);
    expect(resumed.phase === 'shadow' && resumed.pending.map(row => row.key)).toEqual(['fresh']);
    expect(dispatch(resumed).status).toBe('blocked');
  });
});
