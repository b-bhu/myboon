import { describe, expect, it } from 'vitest';

import { askEditor, buildUserMessage, EDITOR_VERSION, parseModelReply, SYSTEM_PROMPT } from './editor.js';
import { bundle, item, passingCase, publishedLast } from './fixtures.js';

const WRITE = {
  decision: 'write', reason: 'new number', title: 'T', body: 'New facts in one body.',
  claims: [{ text: 'c', source_item_id: 'i1', source_signal_id: null }], priceWindowHours: 24, actionKinds: ['spot'],
};

describe('parseModelReply', () => {
  it('parses hold and skip', () => {
    expect(parseModelReply('{"decision":"hold","reason":"thin"}')).toEqual({ decision: 'hold', reason: 'thin' });
    expect(parseModelReply('{"decision":"SKIP","reason":"repeat"}')).toEqual({ decision: 'skip', reason: 'repeat' });
  });
  it('parses a write with optional presentation intent', () => {
    expect(parseModelReply(JSON.stringify(WRITE))).toEqual({ decision: 'write', reason: 'new number', draft: {
      title: 'T', body: 'New facts in one body.', claims: [{ text: 'c', source_item_id: 'i1', source_signal_id: null }],
      priceWindowHours: 24, priceWindowEndsAt: null, actionKinds: ['spot'],
    } });
  });
  it('drops malformed optional presentation intent while keeping the story', () => {
    expect(parseModelReply(JSON.stringify({ ...WRITE, priceWindowHours: '24', actionKinds: ['swap', 'bogus', 4] }))).toMatchObject({
      decision: 'write', draft: { body: 'New facts in one body.', priceWindowHours: null, actionKinds: ['swap'] },
    });
  });
  it.each([
    ['not json', 'no json at all'], ['unknown decision', '{"decision":"watch","reason":"x"}'], ['no reason', '{"decision":"hold"}'],
    ['write without body', JSON.stringify({ ...WRITE, body: '' })], ['write without title', JSON.stringify({ ...WRITE, title: null })],
    ['write without claims', JSON.stringify({ ...WRITE, claims: undefined })],
    ['claims not an array', JSON.stringify({ ...WRITE, claims: 'x' })], ['a claim without text', JSON.stringify({ ...WRITE, claims: [{ source_item_id: 'i' }] })],
  ])('throws on %s', (_name, raw) => expect(() => parseModelReply(raw)).toThrow());
});

describe('askEditor', () => {
  const b = passingCase().bundle;
  it('returns the decision', async () => expect(await askEditor(b, async () => '{"decision":"hold","reason":"thin"}')).toEqual({ kind: 'decision', model: { decision: 'hold', reason: 'thin' } }));
  it('keeps timeout, call failure and bad JSON as errors', async () => {
    const timeout = async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); };
    expect(await askEditor(b, timeout)).toEqual({ kind: 'error', code: 'timeout', message: 'model timed out' });
    expect(await askEditor(b, async () => { throw new Error('LLM HTTP 503: ' + 'x'.repeat(1000)); })).toMatchObject({ kind: 'error', code: 'llm_error' });
    expect(await askEditor(b, async () => 'sorry')).toMatchObject({ kind: 'error', code: 'bad_json' });
  });
  it('sends one system and one user message', async () => {
    let seen: Array<{ role: string; content: string }> = [];
    await askEditor(b, async (messages) => { seen = messages; return '{"decision":"hold","reason":"x"}'; });
    expect(seen.map((m) => m.role)).toEqual(['system', 'user']);
    expect(seen[0]!.content).toBe(SYSTEM_PROMPT);
  });
});

describe('the prompt and memory', () => {
  it('describes one body, optional intent, traceability and time checks without requiring a watch line', () => {
    expect(SYSTEM_PROMPT).toMatch(/HOLD IS THE DEFAULT/);
    expect(SYSTEM_PROMPT).toMatch(/one plain-text body/);
    expect(SYSTEM_PROMPT).toMatch(/priceWindowHours/);
    expect(SYSTEM_PROMPT).toMatch(/actionKinds/);
    expect(SYSTEM_PROMPT).toMatch(/Relative time words .* must be correct for NOW/);
    expect(SYSTEM_PROMPT).not.toMatch(/what_to_watch|three parts|how_we_got_here/);
    expect(EDITOR_VERSION).toBe('latest-updates-v4');
  });
  it('shows last publication memory as title and combined text', () => {
    const a = item({ title: 'New thing', summary: 'sum' });
    const e = item({ title: 'Earlier thing' });
    const last = publishedLast({ title: 'H', what_happened: 'Old background.', how_we_got_here: 'Earlier path.', what_to_watch: 'Fed date.' }, { id: 'u1', date: '2026-11-13T00:00:00Z' });
    const msg = buildUserMessage(bundle({ new_items: [a], prior_items: [e, a], last_update: last }));
    expect(msg).toContain('Earlier thing');
    expect(msg.match(new RegExp(`id: ${a.id}`, 'g'))).toHaveLength(1);
    expect(msg).toContain('LAST UPDATE (what we last published):\nid: u1\ndate: 2026-11-13T00:00:00Z\ntitle: H\ntext: H\n\nOld background.\n\nEarlier path.\n\nFed date.');
  });
  it('states the run clock in UTC and IST and preserves item timestamps', () => {
    const a = item({ title: 'New thing', occurred_at: '2026-11-17T03:00:00.000Z' });
    const msg = buildUserMessage(bundle({ new_items: [a], now: '2026-11-17T05:07:00.000Z' }));
    expect(msg).toContain('ist: 2026-11-17 10:37 IST (Asia/Kolkata), Tuesday');
    expect(msg).toContain('occurred_at: 2026-11-17T03:00:00.000Z');
  });
});

describe('optional notification copy', () => {
  const notification = { importance: 85, audience: 'followers', headline: WRITE.title, body: WRITE.body };
  it.each(['general', 'followers', 'none'])('keeps grounded copy for %s', audience => {
    const n = { ...notification, audience };
    expect(parseModelReply(JSON.stringify({ ...WRITE, notification: n }))).toMatchObject({ draft: { notification: n } });
  });
  it.each([{ importance: 0 }, { importance: 101 }, { importance: 9.5 }, { importance: '85' },
    { audience: 'all' }, { headline: 'Unsupported' }, { body: 'Unverified 100%' }, { body: '' }])(
    'drops invalid metadata %o without changing publication', invalid => {
      expect(parseModelReply(JSON.stringify({ ...WRITE, notification: { ...notification, ...invalid } })))
        .toEqual(parseModelReply(JSON.stringify(WRITE)));
    });
});
