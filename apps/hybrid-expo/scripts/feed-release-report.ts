/**
 * Offline only. Run pnpm exec tsx scripts/feed-release.ts measurements.json
 * from apps/hybrid-expo. Never include IDs, account data, URLs or payloads.
 * Capture both builds on the same device/profile and fixture. For each path,
 * alternate baseline and candidate order. Reset to the indicated cache state,
 * apply the connection profile, then record first usable content in ms and
 * dropped frames divided by rendered + dropped frames. Keep raw pairs.
 * Exercise every switch combination separately before collecting performance.
 * A passing report cannot change runtime switches or authorize deployment.
 */
export const paths = ['launch', 'append', 'refresh', 'report', 'asset', 'chart',
  'cancel', 'occurrence', 'activity', 'legacyLink', 'accountSwitch'] as const;
export const profiles = ['cold-online', 'warm-online', 'cold-offline', 'warm-offline',
  'cold-throttled', 'warm-throttled'] as const;
export const checks = ['oldClient', 'invalidCursor', 'staleFallback', 'loading', 'empty',
  'unavailable', 'retry', 'savedActivity', 'accountIsolation', 'historicalNavigation',
  'rollback', 'markerEvidence', 'cancelledAction', 'obsoleteReadsCancelled'] as const;
export const counters = ['disclosures', 'orders', 'signatures', 'duplicateNotifications',
  'lostDestinations', 'duplicateOpens', 'unresolvedDestinations', 'ineligibleSparks', 'duplicateSparks',
  'reducedDataSparks', 'obsoleteCompletions'] as const;
export const modes = ['legacy', 'clientOnly', 'rankedOnly', 'both'] as const;

type Measurement = { environment: string; fixture: string; usableMs: number; droppedFraction: number };
type Pair = { sample: number; legacy: Measurement; candidate: Measurement };
type Run = Record<typeof checks[number], boolean> & Record<typeof counters[number], number> & {
  journeys: Record<typeof paths[number], { current: boolean; older: boolean }>;
  peakSparks: number; chartRequests: number; listFailures: number; staleFallbacks: number;
};
export type Evidence = {
  revision: string; environment: string; fixture: string;
  modes: Record<typeof modes[number], Run>;
  pairs: Record<string, Pair[]>;
};

function valid(m: Measurement, input: Evidence) {
  return m && m.environment === input.environment && m.fixture === input.fixture && Number.isFinite(m.usableMs) && m.usableMs >= 0 &&
    Number.isFinite(m.droppedFraction) && m.droppedFraction >= 0 && m.droppedFraction <= 1;
}
function p95(values: number[]) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!;
}
function mean(values: number[]) {
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}
export function assess(input: Evidence) {
  const failures: string[] = [];
  const results: Record<string, { baseline: number; candidate: number }> = {};
  if (!input || typeof input.revision !== 'string' || !/^[0-9a-f]{40}$/.test(input.revision) ||
      ![input.environment, input.fixture].every(value => typeof value === 'string' && value.trim())) {
    failures.push('Missing revision, environment or fixture');
  }
  for (const mode of modes) {
    const run = input?.modes?.[mode];
    if (!run) { failures.push(mode); continue; }
    for (const path of paths) {
      const outcome = run.journeys?.[path];
      if (outcome?.current !== true || outcome?.older !== true) failures.push(mode + '.' + path);
    }
    for (const name of checks) if (run[name] !== true) failures.push(mode + '.' + name);
    for (const name of counters) if (run[name] !== 0) failures.push(mode + '.' + name);
    for (const name of ['peakSparks', 'chartRequests', 'listFailures', 'staleFallbacks'] as const) {
      if (!Number.isSafeInteger(run[name]) || run[name] < 0) failures.push(mode + '.' + name);
    }
    if (run.peakSparks > 3 || run.peakSparks > run.chartRequests) failures.push(mode + '.bounds');
  }
  for (const path of paths) for (const profile of profiles) {
    const key = path + '.' + profile;
    const rows = input?.pairs?.[key];
    if (!Array.isArray(rows) || rows.length < 30 || new Set(rows.map(row => row?.sample)).size !== rows.length ||
        !rows.every(row => row && Number.isSafeInteger(row.sample) && row.sample >= 0 &&
          valid(row.legacy, input) && valid(row.candidate, input))) {
      failures.push(key);
      continue;
    }
    for (const metric of ['usableMs', 'droppedFraction'] as const) {
      const summarize = metric === 'usableMs' ? p95 : mean;
      const baseline = summarize(rows.map(row => row.legacy[metric]));
      const candidate = summarize(rows.map(row => row.candidate[metric]));
      results[key + '.' + metric] = { baseline, candidate };
      if (candidate > baseline * 1.1) failures.push(key + '.' + metric);
    }
  }
  return { passed: failures.length === 0, failures, results };
}
