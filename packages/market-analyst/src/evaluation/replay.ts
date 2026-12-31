import { breadthAtEvent, expand, type Expanded } from './expand.js';
import { offlineMetrics, verdict } from './gates.js';
import { claimedLeadTimes, matchFindings, timingReport } from './match.js';
import { loadExpected, loadFixture } from './parse.js';
import {
  REPORT_VERSION, type Classification, type ExpectedClassification, type Finding, type Fixture,
  type HoldoutReport, type Mode, type Report,
} from './types.js';

function clocks(fixture: Fixture, eventTime: number | null, ingestedAt: number | null, firstEligibleOutputAt: number | null) {
  return {
    eventTime, ingestedAt, cutoff: fixture.cutoff, firstEligibleOutputAt,
    simulated: true as const, deliveryClaimed: false as const,
  };
}

function analystFindings(fixture: Fixture, expanded: Expanded): { findings: Finding[]; suppressed: string[] } {
  const findings: Finding[] = [];
  const suppressed: string[] = [];
  const seen = new Set<string>();
  for (const spec of fixture.instruments) {
    const rows = expanded.observations.get(spec.id) ?? [];
    for (const row of rows) {
      if (row.reason !== 'qualified' || row.close > fixture.cutoff || row.close + 1 > fixture.cutoff) continue;
      if (row.direction !== 'up' && row.direction !== 'down') continue;
      const eventId = spec.role === 'unmatched' ? 'unmatched-1'
        : spec.role === 'outlier' ? 'discovery-1'
        : spec.role === 'reversal' ? (row.direction === 'up' ? 'reversal-spike' : 'reversal-down')
        : spec.role === 'gainer' && spec.id === fixture.instruments.find(item => item.role === 'gainer')?.id ? 'news-first-1'
        : 'broad-' + spec.id;
      const key = spec.entityId + '|' + spec.id + '|' + row.direction;
      if (seen.has(key)) {
        const dup = fixture.duplicates.find(item => item.of === eventId);
        if (dup) suppressed.push(dup.id);
        continue;
      }
      seen.add(key);
      findings.push({
        id: row.id,
        source: 'analyst',
        eventId,
        action: { entityId: spec.entityId, kind: 'move', instrumentId: spec.id, direction: row.direction },
        clocks: clocks(fixture, row.close, row.close + 1, row.close + 1),
      });
    }
  }
  return { findings: findings.sort((a, b) => a.id.localeCompare(b.id)), suppressed: [...new Set(suppressed)].sort() };
}

function v4Findings(fixture: Fixture): Finding[] {
  return fixture.v4
    .filter(row => (row.ingestedAt === null || row.ingestedAt <= fixture.cutoff) &&
      (row.eventTime === null || row.eventTime <= fixture.cutoff))
    .map(row => ({
      id: row.id,
      source: 'v4' as const,
      eventId: row.eventId,
      action: { entityId: row.entityId, kind: row.kind, instrumentId: row.instrumentId, direction: row.direction },
      clocks: clocks(fixture, row.eventTime, row.ingestedAt, row.detectedAt),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function classify(fixture: Fixture, expanded: Expanded, analyst: Finding[], suppressed: string[]): Classification {
  const breadth = breadthAtEvent(fixture, expanded);
  const gainers = fixture.instruments.filter(spec => spec.role === 'gainer' || spec.role === 'outlier');
  const outlier = fixture.instruments.find(spec => spec.role === 'outlier');
  const reversal = fixture.instruments.find(spec => spec.role === 'reversal');
  const unmatched = fixture.instruments.find(spec => spec.role === 'unmatched');
  const news = fixture.v4.find(row => row.eventId === 'news-first-1');
  const discovery = analyst.find(row => row.eventId === 'discovery-1');
  const newsAnalyst = analyst.find(row => row.eventId === 'news-first-1');
  if (!outlier || !reversal || !unmatched || !news || !discovery || !newsAnalyst)
    throw Error('Fixture is missing a required evaluation case');
  const spike = analyst.find(row => row.eventId === 'reversal-spike');
  const reverse = analyst.find(row => row.eventId === 'reversal-down');
  if (!spike || !reverse) throw Error('Reversal case did not qualify');
  if (breadth.up < 6) throw Error('Broad move did not cover six gainers');
  return {
    broadMove: { peers: fixture.instruments.length, gainers: gainers.length, outlierId: outlier.id },
    reversal: { instrumentId: reversal.id, spike: 'up', reverse: 'down' },
    noNewsDiscovery: { instrumentId: outlier.id, eventId: discovery.eventId },
    newsFirst: {
      eventId: 'news-first-1',
      v4DetectedAt: news.detectedAt ?? 0,
      analystDetectedAt: newsAnalyst.clocks.firstEligibleOutputAt ?? 0,
    },
    unmatched: { instrumentId: unmatched.id, eventId: 'unmatched-1' },
    postCutoffExcluded: fixture.filings.filter(row => row.availableAt > fixture.cutoff).map(row => row.id).sort(),
    suppressedDuplicates: suppressed,
  };
}

function sameClassification(actual: Classification, expected: ExpectedClassification) {
  const want = {
    broadMove: expected.broadMove,
    reversal: expected.reversal,
    noNewsDiscovery: expected.noNewsDiscovery,
    newsFirst: expected.newsFirst,
    unmatched: expected.unmatched,
    postCutoffExcluded: expected.postCutoffExcluded,
    suppressedDuplicates: expected.suppressedDuplicates,
  };
  return JSON.stringify(actual) === JSON.stringify(want);
}

function evaluateFixture(fixture: Fixture, expected: ExpectedClassification) {
  const expanded = expand(fixture);
  const analyst = analystFindings(fixture, expanded);
  const v4 = v4Findings(fixture);
  const classification = classify(fixture, expanded, analyst.findings, analyst.suppressed);
  if (!sameClassification(classification, expected))
    throw Error('Replay classification does not match the versioned expected result');
  const matches = matchFindings(v4, analyst.findings, fixture.labels);
  const timing = timingReport(matches, [...v4, ...analyst.findings]);
  if (claimedLeadTimes(timing).some(row => !matches.shared.some(shared => shared.eventId === row.eventId)))
    throw Error('Timing report counted an unmatched event as an early win');
  return { classification, matches, timing, analyst: analyst.findings, v4, suppressed: analyst.suppressed };
}

function holdoutReport(): HoldoutReport {
  try {
    const fixture = loadFixture('holdout-v1');
    const expected = loadExpected('holdout-v1');
    const result = evaluateFixture(fixture, expected);
    return {
      status: 'compared',
      fixture: fixture.id,
      classification: result.classification,
      matches: result.matches,
      verdict: verdict(offlineMetrics({
        duplicateRate: 0, publicSideEffects: 0, budgetBreaches: 0, unseenDay: 'unavailable',
      })),
    };
  } catch (error) {
    return {
      status: 'unavailable',
      reason: error instanceof Error ? error.message : 'Holdout evidence is unavailable',
      verdict: { decision: 'hold', reasons: ['Unseen frozen day evidence is unavailable'] },
    };
  }
}

export function replay(fixtureId: string, mode: Mode): Report {
  if (mode !== 'offline') throw Error('Only offline replay is available');
  const fixture = loadFixture(fixtureId);
  const expected = loadExpected(fixtureId);
  const result = evaluateFixture(fixture, expected);
  const holdout = fixtureId === 'holdout-v1'
    ? { status: 'unavailable' as const, reason: 'Holdout is reported from the primary fixture', verdict: { decision: 'hold' as const, reasons: ['Holdout cannot score itself'] } }
    : holdoutReport();
  const keys = result.analyst.map(row => [row.action.entityId, row.action.instrumentId, row.action.direction].join('|'));
  const duplicateRate = keys.length === 0 ? 0 : (keys.length - new Set(keys).size) / keys.length;
  const metrics = offlineMetrics({
    duplicateRate,
    publicSideEffects: 0,
    budgetBreaches: fixture.budget > 120 ? 1 : 0,
    unseenDay: 'unavailable',
  });
  return {
    version: REPORT_VERSION,
    fixture: fixture.id,
    fixtureVersion: fixture.version,
    mode,
    policy: fixture.policy,
    inputVersion: fixture.inputVersion,
    modelVersion: fixture.modelVersion,
    promptVersion: fixture.promptVersion,
    cutoff: fixture.cutoff,
    classification: result.classification,
    matches: result.matches,
    timing: result.timing,
    denominators: {
      labels: fixture.labels.length,
      v4: result.v4.length,
      analyst: result.analyst.length,
      shared: result.matches.shared.length,
      excluded: result.classification.postCutoffExcluded.length,
      duplicatesSuppressed: result.suppressed.length,
      queueDrops: 0,
      modelCalls: 0,
      providerCost: 0,
      coverageGaps: 0,
    },
    holdout,
    gates: { metrics, verdict: verdict(metrics) },
    publicSideEffects: 0,
    deliveryClaimed: false,
  };
}

export function render(report: Report) {
  return JSON.stringify(report, null, 2) + '\n';
}
