import { expect, it, vi } from 'vitest';
import { rankedConfig } from '../config.js';
import { runRankedDiscovery } from '../entry.js';
import type { Jev } from '../clients.js';
import { answer, cutoff, observations, row } from './fixtures/selection-v1.js';
import { rankDiscoveryCandidates } from './ranking.js';
import { checkEdition, fingerprint } from './refresh.js';

const settings = { STORY_RANKED_DISCOVERY: 'true' };
const snapshot = { reviewed: false, cutoff, rows: [row('p1'), row('p2')] };
const jev: Jev = async (_state, _q, choices) =>
  answer(choices.includes('left') ? 'left' : choices.includes('same') ? 'distinct' : 'independent', choices);
const options = { jev, maxAgeMinutes: 120 };

it('never opens a service session or requires a token while bounded publication is disabled', async () => {
  vi.stubEnv('STORY_RANKED_DISCOVERY', 'true');
  vi.stubEnv('STORY_LEGACY_DISCOVERY', 'false');
  vi.stubEnv('JEV_API_TOKEN', '');
  vi.stubEnv('STORY_RANKED_DATABASE_URL', '');
  try {
    await expect(runRankedDiscovery(new AbortController().signal)).resolves.toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('defaults off, honors rollback and validates the two independent intervals only for enabled workers', () => {
  expect(rankedConfig({})).toBeNull();
  expect(rankedConfig({ ...settings, STORY_LEGACY_DISCOVERY: 'true' })).toBeNull();
  expect(rankedConfig(settings)).toEqual({ refreshMinutes: 15, maxAgeMinutes: 120 });
  expect(rankedConfig({ ...settings, STORY_RANKED_REFRESH_MINUTES: '5', STORY_RANKED_MAX_AGE_MINUTES: '70' }))
    .toEqual({ refreshMinutes: 5, maxAgeMinutes: 70 });
  for (const key of ['STORY_RANKED_REFRESH_MINUTES', 'STORY_RANKED_MAX_AGE_MINUTES']) {
    for (const value of ['0', '1.5', '-1', '', 'NaN', '1e4', '10m', '2147483648']) {
      expect(() => rankedConfig({ ...settings, [key]: value })).toThrow('Invalid ranked discovery intervals');
    }
  }
});

it('fingerprints only eligible inputs and changes exactly at the candidate and evidence window edges', async () => {
  const key = fingerprint(snapshot);
  const later = { ...snapshot, cutoff: '2026-12-23T12:00:00Z', rows: [...snapshot.rows].reverse() };
  const calls = vi.fn(jev);
  expect(await checkEdition(later, key, { ...options, jev: calls })).toMatchObject({ status: 'unchanged' });
  expect(calls).not.toHaveBeenCalled();
  expect(fingerprint({ ...snapshot, rows: [...snapshot.rows, row('hidden', { story_override: false })] })).toBe(key);
  expect(fingerprint(snapshot, 'other-model')).not.toBe(key);
  const context = { ...later, cutoff: '2026-12-23T12:00:00.000001Z' };
  expect(fingerprint(context)).not.toBe(key);
  expect(fingerprint({ ...context, cutoff: '2026-12-29T12:00:00.000001Z' })).not.toBe(fingerprint(context));
  for (const patch of [{ story_override: false }, { story_revision: '2' }, { status: 'merged' },
    { signal_id: 'other' }, { origin_signal_ids: ['extra'] }, { summary: 'Consequence' }]) {
    expect(fingerprint({ ...snapshot, rows: [{ ...row('p1'), ...patch }, row('p2')] })).not.toBe(key);
  }
  expect(fingerprint({ ...snapshot, observations })).not.toBe(key);
  expect(fingerprint({ ...snapshot, reviewed: true })).not.toBe(key);
  expect(await checkEdition(snapshot, 'old policy', { ...options, jev: calls })).toEqual({ status: 'failed' });
  expect(calls).toHaveBeenCalled();
});

it('rejects incomplete, mismatched, unapproved and degraded results including a false empty', async () => {
  const previous = 'old';
  expect(await checkEdition(snapshot, previous, options)).toEqual({ status: 'failed' });
  const rank = vi.fn(rankDiscoveryCandidates);
  const degraded = { ...snapshot, rows: [row('a', { signal_id: 'same' }), row('b', { signal_id: 'same' })] };
  expect(await checkEdition(degraded, previous, { ...options, jev: async () => { throw Error(); }, rank }))
    .toEqual({ status: 'failed' });
  expect(rank).not.toHaveBeenCalled();
  for (const problem of ['empty', 'cutoff', 'partial', 'malformed', 'wrong item', 'disconnected', 'stale policy']) {
    const result = await checkEdition(snapshot, previous, { ...options, rank: async input => {
      const value = await rankDiscoveryCandidates(input);
      value.publishable = true;
      value.diagnostics.issues = [];
      if (problem === 'empty') value.ordered = [];
      if (problem === 'partial') value.ordered.pop();
      if (problem === 'cutoff') value.cutoff = '2026-12-23T01:00:00Z';
      if (problem === 'malformed') value.ordered[0].score = NaN;
      if (problem === 'wrong item') value.ordered[0].reason = 'Other news';
      if (problem === 'disconnected') value.coverage.connected = false;
      if (problem === 'stale policy') value.diagnostics.policyVersion = 'other';
      value.firstPage = value.ordered;
      return value;
    } });
    expect(result.status).toBe('failed');
  }
  expect(await checkEdition({ ...snapshot, rows: [] }, previous, { ...options, rank: async input => {
    const value = await rankDiscoveryCandidates(input);
    value.publishable = true;
    value.diagnostics.issues = [];
    return value;
  } })).toMatchObject({ status: 'published', result: { ordered: [] } });
});
