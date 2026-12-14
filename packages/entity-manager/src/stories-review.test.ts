import { it, expect, vi } from 'vitest';
import type pg from 'pg';
import { parseStoryCommand } from './stories-cli.js';
import { reviewStories, overrideStory, type Candidate, type Repository } from './stories-review.js';

type FixtureRow = Candidate & { due: boolean };
const candidate = (id: string, patch: Partial<FixtureRow> = {}): FixtureRow => ({
  id, story_revision: '9007199254740993', title: id, summary: null, main_entity_id: 'e',
  story_override: null, story_legacy: true, due: true, ...patch,
});
function fixture(rows: FixtureRow[]) {
  const saved = new Map<string, boolean>();
  const pending = vi.fn(async (ids: string[]) => rows.filter(r => ids.includes(r.id) && !saved.has(r.id)));
  const set = vi.fn(async (row: Candidate, value: boolean) => { saved.set(row.id, value); });
  const repo: Repository = {
    pending, set,
    async report(include) {
      const unresolved = rows.filter(r => !saved.has(r.id));
      return {
        digest: rows.map(r => [r.id, r.story_revision, saved.get(r.id)].join(':')).join(',') || 'empty',
        pending: unresolved.length,
        checkpoints: include ? unresolved.slice(0, 100).map(({ id, story_revision, main_entity_id, due }) =>
          ({ id, story_revision, main_entity_id, due })) : [],
        entities: [...new Set(rows.map(r => r.main_entity_id))].map(id => {
          const own = rows.filter(r => r.main_entity_id === id);
          const waiting = own.filter(r => !saved.has(r.id));
          const effective = (row: Candidate) => row.story_override ?? saved.get(row.id);
          const reviewed = own.filter(r => saved.has(r.id));
          return {
            id, pending: waiting.length, legacy: waiting.filter(r => r.story_legacy).length,
            public: reviewed.filter(effective).length, internal: reviewed.filter(r => !effective(r)).length,
            due: own.filter(r => r.due && effective(r)).length,
            discoverable: id !== 'unlisted',
          };
        }),
      };
    },
  };
  return { repo, saved, pending, set };
}
const answer = (readerValue: boolean) => JSON.stringify({ readerValue, readerReason: 'reviewed' });
const yes = async () => answer(true);

it('projects effective outcomes, keeping overrides, due dates and the three-item discovery threshold', async () => {
  const { repo, set, saved } = fixture([
    candidate('old'), candidate('cause'), candidate('hidden', { story_override: false }),
    candidate('promoted', { story_override: true }), candidate('later', { main_entity_id: 'b', due: false }),
    candidate('early', { main_entity_id: 'b' }), candidate('new', { main_entity_id: 'b', story_legacy: false }),
    ...['one', 'two', 'three'].map(id => candidate(id, { main_entity_id: 'unlisted' })),
  ]);
  saved.set('old', true);
  const log = vi.fn();
  const model = vi.fn(async (messages: { content: string }[]) => answer(!messages[1]!.content.includes('promoted')));
  const report = await reviewStories(repo, 'preview', model, log);
  expect(report).toMatchObject({ projection: true, pending: 0, public: 9, internal: 1, failed: 0 });
  expect(report.entities).toMatchObject([
    { id: 'e', public: 3, internal: 1, mosaic: true },
    { id: 'b', public: 3, mosaic: false },
    { id: 'unlisted', public: 3, mosaic: false },
  ]);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ id: 'hidden', automated: true, public: false }));
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ id: 'promoted', automated: false, public: true }));
  expect(set).not.toHaveBeenCalled();
  model.mockClear();
  const actual = await reviewStories(repo, 'report', model);
  expect(actual).toMatchObject({ projection: false, pending: 9, pendingLegacy: 8, pendingNew: 1, public: 1, internal: 0 });
  expect(model).not.toHaveBeenCalled();
  expect(actual.digest).not.toBe(report.digest);
  await reviewStories(repo, 'apply', model, log, report.digest!);
  expect(saved.get('hidden')).toBe(true);
  expect(saved.get('promoted')).toBe(false);
  expect((await reviewStories(repo, 'report', model)).entities).toEqual(report.entities);
});

it('refuses missing, raw report or outdated preview digests before inference or writing', async () => {
  const rows = [candidate('first')];
  const { repo, set } = fixture(rows);
  const model = vi.fn(yes);
  const preview = await reviewStories(repo, 'preview', yes);
  for (const digest of [undefined, (await repo.report()).digest]) {
    await expect(reviewStories(repo, 'apply', model, undefined, digest)).rejects.toThrow('Review conflict');
  }
  rows[0]!.story_revision = '9007199254740994';
  await expect(reviewStories(repo, 'apply', model, undefined, preview.digest!)).rejects.toThrow('Review conflict');
  expect(model).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it('does not authorize failed or stale previews, and reconciles concurrent additions', async () => {
  const rows = [candidate('a'), candidate('b', { story_legacy: false })];
  const { repo } = fixture(rows);
  const model = vi.fn(yes).mockResolvedValueOnce('{"readerValue":"true"}');
  const failed = await reviewStories(repo, 'preview', model);
  expect(failed).toMatchObject({ digest: null, pending: 1, pendingLegacy: 1, public: 1, failed: 1 });
  expect(failed.entities[0]).toMatchObject({ failed: 1, mosaic: false });
  model.mockImplementationOnce(async () => { rows.push(candidate('z')); return answer(true); });
  expect(await reviewStories(repo, 'preview', model)).toMatchObject({ stale: true, projection: false, digest: null, pending: 3 });
});

it('resumes only unresolved work after model and write failures, leaving new arrivals for another preview', async () => {
  const rows = [candidate('a'), candidate('b'), candidate('c')];
  const { repo, saved, set } = fixture(rows);
  const preview = await reviewStories(repo, 'preview', yes);
  set.mockRejectedValueOnce(new Error('Review conflict'));
  const model = vi.fn(yes).mockImplementationOnce(async () => { rows.push(candidate('extra')); throw new Error('offline'); });
  const failed = await reviewStories(repo, 'apply', model, undefined, preview.digest!);
  expect(failed).toMatchObject({ pending: 3, failed: 2, digest: null });
  expect([...saved.keys()]).toEqual(['c']);
  const next = await reviewStories(repo, 'preview', yes);
  model.mockClear();
  expect(await reviewStories(repo, 'apply', model, undefined, next.digest!)).toMatchObject({ pending: 0, public: 4, failed: 0 });
  expect(model).toHaveBeenCalledTimes(3);
});

it('advances one bounded batch at a time and rejects reuse of the previous approval', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => candidate(String(i)));
  const { repo, pending, set } = fixture(rows);
  const preview = await reviewStories(repo, 'preview', yes);
  expect(preview).toMatchObject({ batchSize: 100, pending: 1, public: 100 });
  const result = await reviewStories(repo, 'apply', yes, undefined, preview.digest!);
  expect(result).toMatchObject({ batchSize: 100, pending: 1, failed: 0 });
  expect(result.digest).toBe((await repo.report()).digest);
  await expect(reviewStories(repo, 'apply', yes, undefined, preview.digest!)).rejects.toThrow('Review conflict');
  const next = await reviewStories(repo, 'preview', yes);
  expect(next).toMatchObject({ batchSize: 1, pending: 0 });
  const done = await reviewStories(repo, 'apply', yes, undefined, next.digest!);
  expect(done).toMatchObject({ pending: 0, public: 101, failed: 0 });
  expect(done.digest).toBe((await reviewStories(repo, 'report', yes)).digest);
  expect(pending.mock.calls.map(([ids]) => ids.length)).toEqual([100, 100, 1, 1]);
  expect(set).toHaveBeenCalledTimes(101);
});

it('keeps pending approval usable when unrelated automated rows arrive during and after preview', async () => {
  const rows = [candidate('legacy')];
  const { repo, saved, set } = fixture(rows);
  const preview = await reviewStories(repo, 'preview', async () => {
    rows.unshift(candidate('fresh', { story_legacy: false }));
    saved.set('fresh', true);
    return answer(true);
  });
  expect(preview).toMatchObject({ stale: true, projection: false, batchChanged: false, pending: 1, public: 1 });
  expect(preview.digest).toMatch(/^[a-f0-9]{64}$/);
  rows.push(candidate('later', { story_legacy: false }));
  saved.set('later', false);
  const result = await reviewStories(repo, 'apply', yes, undefined, preview.digest!);
  expect(result).toMatchObject({ pending: 0, public: 2, internal: 1, failed: 0 });
  expect(set).toHaveBeenCalledOnce();
  expect(set.mock.calls[0]![0].id).toBe('legacy');
  expect(result.digest).toBe((await repo.report()).digest);
});

it('will not infer on a checkpoint edited between the snapshot and the text read', async () => {
  const rows = [candidate('a')];
  const { repo, pending, set } = fixture(rows);
  const preview = await reviewStories(repo, 'preview', yes);
  pending.mockResolvedValueOnce([candidate('a', { story_revision: '2' })]);
  const model = vi.fn(yes);
  const result = await reviewStories(repo, 'apply', model, undefined, preview.digest!);
  expect(result).toMatchObject({ pending: 1, failed: 1, digest: null });
  expect(model).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it('rejects ambiguous CLI arguments without falling back to an unguarded visibility change', () => {
  const digest = 'a'.repeat(64);
  expect(parseStoryCommand(['review', 'apply', '--preview-digest', digest])).toMatchObject({ mode: 'apply', digest });
  const override = ['visibility', 'id', 'internal', '--reason', 'source correction'];
  expect(parseStoryCommand([...override, '--revision', '4'])).toMatchObject({ action: 'internal', revision: '4' });
  for (const argv of [['review', 'apply'], ['review', 'preview', '--apply'], ['review', 'apply', '--preview-digest', digest, '--force'],
    [...override, '--revision'], [...override, '--revision', '-1'], [...override, '--typo', '4']]) {
    expect(() => parseStoryCommand(argv)).toThrow();
  }
});

it('rejects malformed overrides and propagates permission and stale revision failures', async () => {
  const query = vi.fn();
  const db = { query } as unknown as pg.Pool;
  await expect(overrideStory(db, 'i', 'public', '')).rejects.toThrow('Ineligible item');
  expect(query).not.toHaveBeenCalled();
  for (const message of ['Forbidden', 'Review conflict']) {
    query.mockRejectedValueOnce(new Error(message));
    await expect(overrideStory(db, 'i', 'clear', 'recheck', '1')).rejects.toThrow(message);
  }
});

it('refuses ambiguous model output and inconsistent reconciliation totals', async () => {
  const { repo, set } = fixture([candidate('one')]);
  const model = vi.fn(async () => '[' + answer(true) + ']');
  expect(await reviewStories(repo, 'preview', model)).toMatchObject({ failed: 1, pending: 1, digest: null });
  const snapshot = await repo.report(true);
  repo.report = async () => ({ ...snapshot, entities: [] });
  await expect(reviewStories(repo, 'preview', model)).rejects.toThrow('Review conflict');
  expect(model).toHaveBeenCalledOnce();
  expect(set).not.toHaveBeenCalled();
});
