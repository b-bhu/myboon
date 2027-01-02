import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, checks, counters, modes, paths, profiles, type Evidence } from '../../scripts/feed-release-report';
import { feedTabKey, isFeedV5Enabled, restoreFeedTab } from './feed-home';
import { feedEntry } from './feed-state';
import { arriveLatest, cancelLatest, claimLatest, idleLatest, parseLatestDestination, releaseLatest, resolveLatest, settleLatest } from './legacy-latest';

function passing(): Evidence {
  const input: Evidence = {
    environment: 'synthetic', fixture: 'offline', revision: 'a'.repeat(40),
    modes: {} as Evidence['modes'], pairs: {},
  };
  for (const name of modes) {
    const run = {} as Evidence['modes']['legacy'];
    run.journeys = {} as typeof run.journeys;
    for (const path of paths) run.journeys[path] = { current: true, older: true };
    for (const check of checks) run[check] = true;
    for (const counter of counters) run[counter] = 0;
    input.modes[name] = { ...run, peakSparks: 3, chartRequests: 4, listFailures: 1, staleFallbacks: 1 };
  }
  for (const path of paths) for (const profile of profiles) {
    input.pairs[path + '.' + profile] = Array.from({ length: 30 }, (_, sample) => ({
      sample, legacy: { environment: 'synthetic', fixture: 'offline', usableMs: 100, droppedFraction: 0 }, candidate: { environment: 'synthetic', fixture: 'offline', usableMs: 110, droppedFraction: 0 },
    }));
  }
  return input;
}

test('matched release report uses nearest-rank p95 per path and connection, including strict zero', () => {
  const input = passing();
  assert.equal(assess(input).passed, true);
  const rows = input.pairs['launch.cold-online']!;
  rows[0]!.candidate.usableMs = 111;
  assert.equal(assess(input).passed, true);
  rows[1]!.candidate.usableMs = 111;
  assert.deepEqual(assess(input).failures, ['launch.cold-online.usableMs']);
  rows[0]!.candidate.usableMs = 100;
  rows[0]!.candidate.droppedFraction = 1;
  assert.deepEqual(assess(input).failures, ['launch.cold-online.droppedFraction']);
});

test('missing, repeated, invalid, unsafe and incomplete measurements block promotion', () => {
  const input = passing();
  const rows = input.pairs['refresh.warm-throttled']!;
  rows[0]!.candidate.environment = 'different hardware';
  assert.equal(assess(input).passed, false);
  rows[0]!.candidate.environment = input.environment;
  rows[0]!.sample = 1;
  assert.equal(assess(input).passed, false);
  rows[0]!.sample = 0;
  rows[1]!.legacy.usableMs = NaN;
  assert.equal(assess(input).passed, false);
  rows.splice(1, 1);
  assert.equal(assess(input).passed, false);
  delete input.pairs['accountSwitch.warm-offline'];
  input.modes.rankedOnly.signatures = 1;
  input.modes.clientOnly.peakSparks = 4;
  input.modes.both.accountIsolation = false;
  input.modes.legacy.duplicateOpens = 1;
  assert.equal(assess(input).failures.length, 6);
  assert.equal(assess({} as Evidence).passed, false);
});

test('Feed rollback retains exact saved destinations across Calendar, Activity and a cancelled legacy lookup', async () => {
  const owner = 'feed.visit.v1:live:wallet:a';
  const latestId = '00000000-0000-4000-8000-000000000001';
  const itemId = '00000000-0000-4000-8000-000000000002';
  const prefs = new Map([[feedTabKey(owner, false), 'Activity'], [feedTabKey(owner, true), 'Calendar']]);
  const read = async (key: string) => prefs.get(key) ?? null;
  const request = { owner, session: 'one', latestId };
  const destination = parseLatestDestination({ status: 'mapped', storySlug: 'bitcoin', itemId });
  const resolving = resolveLatest(arriveLatest(idleLatest, { ...request, feedV5: isFeedV5Enabled('true') }));
  assert.equal(settleLatest(cancelLatest(resolving), request, destination).phase, 'cancelled');
  const holder = {};
  try {
    assert.equal(claimLatest({ owner, latestId, holder }), 'owner');
    assert.equal(claimLatest({ owner, latestId, holder: {} }), 'duplicate');
    const opened = settleLatest(resolving, request, destination);
    assert.equal(opened.phase, 'opened');
    assert.equal(opened.href, '/story/bitcoin?itemId=' + itemId);
    const off = isFeedV5Enabled('false');
    const rolledBack = arriveLatest(resolving, { ...request, feedV5: off });
    assert.equal(settleLatest(rolledBack, request, destination).phase, 'idle');
    assert.deepEqual(feedEntry(off, { updateId: latestId }), { tab: 'Latest', updateId: latestId });
    assert.equal(await restoreFeedTab(owner, off, read), 'Activity');
    assert.equal(await restoreFeedTab(owner + '2', off, read), 'Latest');
    assert.equal(await restoreFeedTab(owner, true, read), 'Calendar');
    for (const enabled of [true, false]) {
      assert.equal(feedEntry(enabled, { tab: 'Calendar', eventId: 'release-a' })?.eventId, 'release-a');
      assert.equal(feedEntry(enabled, { tab: 'Activity', activityEventId: 'move-b' })?.eventId, 'move-b');
    }
  } finally { releaseLatest(holder); }
});

test('complete timings cannot substitute for a missing or failed journey on either client', () => {
  const input = passing();
  input.modes.clientOnly.journeys.append.current = false;
  input.modes.rankedOnly.journeys.refresh.older = false;
  Reflect.deleteProperty(input.modes.both.journeys, 'asset');
  assert.deepEqual(assess(input).failures, ['clientOnly.append', 'rankedOnly.refresh', 'both.asset']);
});
