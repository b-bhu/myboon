import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { profileApprovals } from './config.js';
import { loadEntityProfile, PROFILE_MAX_BYTES, PROFILE_QUERY_MS, type ProfileApproval } from './profile.js';
import { loadReplayInputs } from './worker.js';

const id = '01900000-0000-4000-8000-000000000001';
const other = '01900000-0000-4000-8000-000000000002';
const first = '2026-02-01T12:00:00Z';
const second = '2026-02-02T12:00:00Z';
const cutoff = '2026-02-03T12:00:00Z';
const future = '2026-02-03T12:00:00.000001Z';

const approval = (batch_id: string, approved_at = second): ProfileApproval => ({ entity_id: id, batch_id, approved_at });
const fact = (value: unknown, source = 'registry') => ({ value, sources: [source], origin: 'primary', observed_at: first });
const research = (capability: string, provider: string) => ({
  capability, provider, selector: 'issuer-100', verified: true, source_ref: provider + '-ref',
});
const batch = (batch_id: string, fields: Record<string, unknown>, recorded_at = second, descriptors: unknown[] = []) => ({
  entity_id: id, batch_id, entity_type: 'organization', proposed_subtype: 'public_company',
  source_batch: 'export-' + batch_id, recorded_at, fields, research: descriptors, review_flags: [],
});
const old = batch('old', { description: fact('Original'), industry: fact('Publishing', 'industry-ref') }, first,
  [research('filings', 'old'), research('financials', 'old')]);
const next = batch('next', { description: fact('Updated', 'new-ref') }, second, [research('filings', 'new')]);
const db = (query: unknown) => ({ query }) as pg.Pool;
const read = (rows: unknown[], approvals = [approval('old'), approval('next')], asOf = cutoff) =>
  loadEntityProfile(db(async () => ({ rows })), id, asOf, approvals);

describe('#1687 approved knowledge', () => {
  it('merges overlapping batches by field and capability with the winning citations in any input order', async () => {
    const tie = batch('z', { description: fact('Tie loser') }, second, [research('filings', 'loser')]);
    const approvals = [approval('old'), approval('z'), approval('next')];
    const result = await read([old, tie, next], approvals);
    expect(result.availability).toBe('available');
    expect(result.profile?.fields).toMatchObject({
      description: {
        value: 'Updated', sources: ['new-ref'], origin: 'primary', batch_id: 'next', source_batch: 'export-next',
        recorded_at: '2026-02-02T12:00:00.000000Z', observed_at: '2026-02-01T12:00:00.000000Z',
      },
      industry: { value: 'Publishing', sources: ['industry-ref'], batch_id: 'old', source_batch: 'export-old' },
    });
    expect(result.profile?.research).toMatchObject([
      { capability: 'filings', provider: 'new', batch_id: 'next', sources: ['new-ref'] },
      { capability: 'financials', provider: 'old', batch_id: 'old', sources: ['old-ref'] },
    ]);
    for (const rows of [[next, old, tie], [tie, next, old]]) {
      expect(await read(rows, [...approvals].reverse())).toEqual(result);
    }
  });

  it('checks the exact UUID, batch, recording, dated approval and revocation interval', async () => {
    const approvals = [approval('old', first), { ...approval('next', cutoff), revoked_at: future }];
    const rows = [
      old, next, { ...next, entity_id: other, fields: { industry: fact('wrong entity') } },
      batch('unapproved', { industry: fact('unapproved') }),
    ];
    expect((await read(rows, approvals, second)).profile?.fields.description?.value).toBe('Original');
    const active = await read(rows, approvals, '2026-02-03T14:00:00+02:00');
    expect(active.profile?.fields.description?.value).toBe('Updated');
    expect(active.profile?.fields.industry?.value).toBe('Publishing');
    expect((await read(rows, approvals, future)).profile?.fields.description?.value).toBe('Original');
    expect((await read([{ ...next, recorded_at: future }])).availability).toBe('missing');
  });

  it.each([
    { fields: null }, { fields: [] }, { research: {} }, { source_batch: ' ' },
    { review_flags: ['conflict'] }, { review_flags: null }, { entity_type: 'other' }, { recorded_at: 'yesterday' },
  ])('skips an incompatible or flagged row %#', async override => {
    const result = await read([old, { ...next, ...override }]);
    expect(result.availability).toBe('partial');
    expect(result.profile?.fields.description?.value).toBe('Original');
  });

  it('preserves earlier eligible values under empty, invalid, oversized, unsourced or future replacements', async () => {
    for (const invalid of [
      null, {}, fact('   '), fact([]), fact({ raw: 'doc' }), { value: 'new', sources: [] },
      { ...fact('new'), observed_at: future }, { ...fact('new'), observed_at: '2026-02-29' },
      { ...fact('new'), effective_date: '2026-02-04' }, { ...fact('new'), effective_at: future },
      fact('é'.repeat(PROFILE_MAX_BYTES)),
    ]) {
      const result = await read([old, batch('next', { description: invalid, headquarters: fact('City') })]);
      expect(result.availability).toBe('partial');
      expect(result.profile?.fields).toMatchObject({
        description: { value: 'Original', batch_id: 'old' }, headquarters: { value: 'City' },
      });
    }
  });

  it('only passes relevant stable facts, citations and verified descriptors, never raw data or credentials', async () => {
    const descriptor = research('filings', 'registry');
    const row = batch('next', {
      gas_asset: fact('excluded'), name: fact('excluded'), price: fact(123), market_cap: fact(999),
      raw_document: fact('excluded'), description: { ...fact('safe'), raw: 'excluded' },
      business: fact('Bearer excluded'), industry: fact('api_key = excluded'), leadership: fact('safe', 'token:excluded'),
      products: fact('safe', 'https://example.invalid/?token=excluded'), exchange: fact('safe', 'https://x:excluded@example.invalid/'),
      official_links: fact(['https://issuer.invalid/'], 'https://registry.invalid/issuer'),
    }, second, [
      { ...descriptor, value: 123, credentials: 'excluded', raw: 'excluded', url: 'https://excluded.invalid' },
      ...[ { verified: false }, { verification_status: 'pending' }, { observed_at: future }, { effective_at: future },
        { source_ref: null }, { selector: '../excluded' }, { selector: 'https://excluded.invalid' }, { selector: { id: 'excluded' } },
      ].map(extra => ({ ...descriptor, capability: 'financials', provider: 'excluded', ...extra })),
    ]);
    const { profile } = await read([old, row]);
    expect(Object.keys(profile!.fields)).toEqual(['description', 'official_links', 'industry']);
    expect(profile?.research).toMatchObject([{ provider: 'registry' }, { provider: 'old' }]);
    expect(JSON.stringify(profile)).not.toMatch(/excluded|123|999/);
  });

  it('bounds UTF-8 JSON deterministically without truncating retained values or sources', async () => {
    const high = fact('市'.repeat(900), 'preserved');
    const low = fact('é'.repeat(1000));
    const row = batch('next', { industry: low, description: high });
    const result = await read([row]);
    expect(result.availability).toBe('partial');
    expect(Buffer.byteLength(JSON.stringify(result.profile))).toBeLessThanOrEqual(PROFILE_MAX_BYTES);
    expect(result.profile?.fields.description).toMatchObject({ value: high.value, sources: high.sources });
    expect(result.profile?.fields.industry).toBeUndefined();
    expect(await read([{ ...row, fields: { description: high, industry: low } }])).toEqual(result);
    expect((await read([batch('next', { description: fact('市'.repeat(PROFILE_MAX_BYTES)) })])).profile).toBeNull();
  });

  it('drops recognizable credentials even in bare tokens, citation URLs and descriptor identifiers', async () => {
    for (const token of [
      'ghp_' + 'x'.repeat(36), 'sk-' + 'x'.repeat(32), 'sb_secret_' + 'x'.repeat(36), 'sk_live_' + 'x'.repeat(32),
      'Basic ' + Buffer.from('fixture:value').toString('base64'), 'Authorization: Basic fixture',
    ]) {
      const row = batch('next', {
        description: fact('unexpected ' + token),
        issuer_id: fact(token),
        leadership: fact('team', token),
        products: fact('product', 'https://example.invalid/' + encodeURIComponent(token)),
        business: { ...fact('business'), origin: token },
      }, second, [
        { ...research('filings', 'registry'), selector: token },
        { ...research('filings', 'registry'), source_ref: token },
      ]);
      expect((await read([row])).availability).toBe('missing');
      expect((await read([{ ...old, source_batch: token }])).availability).toBe('missing');
    }
  });

  it('keeps Basic Materials as an industry and still rejects embedded Basic credentials', async () => {
    const row = batch('next', {
      industry: fact('Basic Materials'),
      description: fact('Basic Materials, Basic ' + Buffer.from('user:value').toString('base64')),
    });
    const result = await read([old, row]);
    expect(result.profile?.fields.industry).toMatchObject({ value: 'Basic Materials', batch_id: 'next' });
    expect(result.profile?.fields.description).toMatchObject({ value: 'Original', batch_id: 'old' });
  });

  it('keeps earlier evidence when a replacement founding year is zero or after the cutoff year', async () => {
    const previous = batch('old', { founding_year: fact(2000, 'year-ref') }, first);
    for (const year of [2099, '2099', '0000', 0]) {
      const result = await read([previous, batch('next', { founding_year: fact(year) })]);
      expect(result.profile?.fields.founding_year).toMatchObject({ value: 2000, sources: ['year-ref'], batch_id: 'old' });
    }
    for (const year of [2026, '2026']) {
      const result = await read([previous, batch('next', { founding_year: fact(year) })]);
      expect(result.profile?.fields.founding_year).toMatchObject({ value: year, batch_id: 'next' });
    }
  });

  it('rejects UTC year overflow in approval dates, observations and replay cutoffs', async () => {
    const overflow = '9999-12-31T23:59:59-02:00';
    const query = vi.fn();
    expect((await loadEntityProfile(db(query), id, cutoff, [approval('next', overflow)])).availability).toBe('missing');
    expect((await read([batch('next', { industry: { ...fact('future'), observed_at: overflow } })])).availability).toBe('missing');
    await expect(loadReplayInputs(db(query), id, overflow)).rejects.toThrow('Invalid replay');
    await expect(loadReplayInputs(db(query), 'alias', cutoff)).rejects.toThrow('Invalid replay');
    expect(query).not.toHaveBeenCalled();
  });

  it('validates inputs before SQL and fails closed on absent, malformed, conflicting or wrong-entity approvals', async () => {
    const query = vi.fn();
    for (const [entity, asOf] of [[id, '2026-02-30T00:00:00Z'], [id, '2026-02-01'], ['ticker', cutoff]] as const) {
      expect(await loadEntityProfile(db(query), entity, asOf, [approval('next')])).toEqual({
        availability: 'unavailable', profile: null, reason: 'invalid_input',
      });
    }
    const item = approval('next');
    expect(profileApprovals({})).toEqual([]);
    expect(profileApprovals({ ENTITY_MANAGER_PROFILE_APPROVALS: 'bad' })).toEqual([]);
    for (const entries of [
      [], null, [null], [{ ...item, entity_id: other }], [{ ...item, approved_at: null }], [approval('next', future)],
      [{ ...item, revoked_at: 'invalid' }], [{ ...item, revoked: true }], [item, { ...item, revoked_at: cutoff }],
    ]) {
      const approvals = profileApprovals({ ENTITY_MANAGER_PROFILE_APPROVALS: JSON.stringify(entries) });
      expect((await loadEntityProfile(db(query), id, cutoff, approvals)).availability).toBe('missing');
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('sends only eligible batch IDs and a bound cutoff, and times out a stalled connection', async () => {
    vi.useFakeTimers();
    try {
      const query = vi.fn(() => new Promise(() => {}));
      const pending = loadEntityProfile(db(query), id, new Date(cutoff), [approval('old'), approval('next', future)]);
      expect(query).toHaveBeenCalledWith(expect.objectContaining({
        values: [id, '2026-02-03T12:00:00.000000Z', ['old']], query_timeout: PROFILE_QUERY_MS,
      }));
      await vi.advanceTimersByTimeAsync(PROFILE_QUERY_MS);
      expect(await pending).toEqual({ availability: 'unavailable', profile: null, reason: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});
