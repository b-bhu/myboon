import { missing, present, type GateMetrics, type Metric, type Verdict } from './types.js';

function hold(reasons: string[]): Verdict {
  return { decision: 'hold', reasons };
}

function check<T>(metric: Metric<T>, name: string, ok: (value: T) => boolean, fail: string, reasons: string[]) {
  if (metric.status === 'missing') {
    reasons.push(name + ' missing: ' + metric.reason);
    return;
  }
  if (!ok(metric.value)) reasons.push(fail);
}

export function verdict(metrics: GateMetrics): Verdict {
  const reasons: string[] = [];
  check(metrics.shadowDays, 'shadowDays', value => value >= 7, 'Fewer than seven consecutive shadow days', reasons);
  check(metrics.reviewedDecisions, 'reviewedDecisions', value => value >= 50, 'Fewer than 50 reviewed would-publish decisions', reasons);
  check(metrics.usefulness, 'usefulness', value => value >= 0.9, 'Reviewer-confirmed usefulness below 90%', reasons);
  check(metrics.duplicateRate, 'duplicateRate', value => value <= 0.02, 'Duplicate publications above 2%', reasons);
  check(metrics.incrementalFindings, 'incrementalFindings', value => value >= 1, 'No verified incremental finding', reasons);
  check(metrics.publicSideEffects, 'publicSideEffects', value => value === 0, 'Public side effects observed', reasons);
  check(metrics.budgetBreaches, 'budgetBreaches', value => value === 0, 'Provider budget breached', reasons);
  check(metrics.unseenDay, 'unseenDay', value => value === 'pass', 'Unseen frozen day did not pass', reasons);
  return reasons.length ? hold(reasons) : { decision: 'go', reasons: [] };
}

export function offlineMetrics(input: {
  duplicateRate: number;
  publicSideEffects: number;
  budgetBreaches: number;
  unseenDay: 'pass' | 'fail' | 'unavailable';
}): GateMetrics {
  return {
    shadowDays: missing('Seven consecutive shadow days have not been run'),
    reviewedDecisions: missing('Fifty human-reviewed would-publish decisions are not available'),
    usefulness: missing('Reviewer-confirmed usefulness is not available'),
    duplicateRate: present(input.duplicateRate),
    incrementalFindings: missing('Incremental findings are not human-verified'),
    publicSideEffects: present(input.publicSideEffects),
    budgetBreaches: present(input.budgetBreaches),
    unseenDay: input.unseenDay === 'unavailable'
      ? missing('Unseen frozen day evidence is unavailable')
      : present(input.unseenDay),
  };
}

export function passingMetrics(): GateMetrics {
  return {
    shadowDays: present(7),
    reviewedDecisions: present(50),
    usefulness: present(0.9),
    duplicateRate: present(0.02),
    incrementalFindings: present(1),
    publicSideEffects: present(0),
    budgetBreaches: present(0),
    unseenDay: present('pass'),
  };
}
