import { detect, SHADOW, type Observation } from '../detection/index.js';
import { breadth, type Cohort, type Reference } from '../breadth/index.js';
import { HOUR, resolveTargets, type Target, type Window } from '../windows.js';
import type { Fixture, InstrumentSpec } from './types.js';

const basis = {
  assetClass: 'crypto', representation: 'derivative', calendar: 'continuous',
  market: 'perp', currency: 'USD',
} as const;

export type Expanded = {
  targets: Target[];
  windows: Map<string, Window[]>;
  observations: Map<string, Observation[]>;
};

function instrument(spec: InstrumentSpec) {
  return {
    assetId: spec.assetId, verified: true as const, provider: 'hyperliquid' as const,
    instrumentId: spec.id, venue: 'hyperliquid', currency: 'USD', baseUnit: spec.id,
    kind: 'crypto' as const, market: 'perp' as const, schedule: 'continuous' as const,
  };
}

function bar(target: Target, close: number, pct: number, turnover: number, historical: boolean): Window {
  return {
    id: [target.key, 1, close].join('|'), start: close - HOUR, close, duration: 1,
    session: null, index: 0, open: 100, price: 100 + pct, turnover, unit: target.instrument.baseUnit,
    retrievedAt: close + 1, historical,
    references: Array.from({ length: 12 }, (_, i) => target.instrument.instrumentId + '-' + close + '-' + i),
  };
}

export function expand(fixture: Fixture, asOf = fixture.cutoff): Expanded {
  if (fixture.eventClose > fixture.cutoff) throw Error('Event close cannot pass the evaluation cutoff');
  const registry = fixture.instruments.map(instrument);
  const { targets, rejected } = resolveTargets(
    fixture.instruments.map(spec => ({ assetId: spec.assetId, cohort: 'eval-perps' })),
    registry,
  );
  if (rejected.length || targets.length !== 10) throw Error('Fixture instruments failed verification');
  const byId = new Map(fixture.instruments.map(spec => [spec.id, spec]));
  const windows = new Map<string, Window[]>();
  const observations = new Map<string, Observation[]>();
  for (const target of targets) {
    const spec = byId.get(target.instrument.instrumentId);
    if (!spec) throw Error('Missing fixture instrument');
    const rows: Window[] = [];
    for (let i = fixture.baselineHours; i >= 1; i--)
      rows.push(bar(target, fixture.eventClose - i * HOUR, 0, 100, true));
    const atEvent = spec.role === 'gainer' || spec.role === 'outlier';
    rows.push(bar(target, fixture.eventClose, atEvent ? spec.movePct : 0, atEvent ? spec.turnover : 100, false));
    if (fixture.eventClose + HOUR <= fixture.cutoff) {
      if (spec.role === 'reversal')
        rows.push(bar(target, fixture.eventClose + HOUR, fixture.reversal.spikePct, spec.turnover, false));
      else if (spec.role === 'unmatched')
        rows.push(bar(target, fixture.eventClose + HOUR, spec.movePct, spec.turnover, false));
      else if (spec.role === 'outlier')
        rows.push(bar(target, fixture.eventClose + HOUR, spec.movePct, spec.turnover, false));
      else
        rows.push(bar(target, fixture.eventClose + HOUR, 0, 100, false));
    }
    if (fixture.eventClose + 2 * HOUR <= fixture.cutoff) {
      if (spec.role === 'reversal')
        rows.push(bar(target, fixture.eventClose + 2 * HOUR, fixture.reversal.reversePct, spec.turnover, false));
      else
        rows.push(bar(target, fixture.eventClose + 2 * HOUR, 0, 100, false));
    }
    windows.set(spec.id, rows);
    observations.set(spec.id, detect(target, rows, asOf, SHADOW));
  }
  return { targets, windows, observations };
}

export function breadthAtEvent(fixture: Fixture, expanded: Expanded) {
  const members: Reference[] = fixture.instruments.map((spec, i) => ({
    ...basis, underlyingId: spec.assetId, target: expanded.targets[i], verifiedAt: fixture.eventClose - HOUR,
  }));
  const samples = fixture.instruments.map(spec => {
    const observation = expanded.observations.get(spec.id)!.find(row => row.close === fixture.eventClose && row.duration === 1);
    if (!observation) throw Error('Missing event observation');
    return { observation, knownAt: fixture.eventClose + 1 };
  });
  const cohort: Cohort = { ...basis, id: 'eval-perps', version: 'v1', members };
  return breadth(cohort, {
    asOf: fixture.cutoff, close: fixture.eventClose, duration: 1, session: null, policy: SHADOW,
  }, samples);
}
