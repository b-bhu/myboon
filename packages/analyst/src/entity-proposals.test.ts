import { describe, expect, it } from 'vitest';
import type { SignalMetadata } from '@myboon/contracts';
import { parseAnalystConfig } from './config.js';
import { proposalEvidence } from './entity-proposals.js';

const report = (overrides: Partial<SignalMetadata> = {}): SignalMetadata => ({
  schema_version: 1, signal_id: 'one', source: 'tokens_xyz', source_id: 'feed-id', type: 'news', priority: 0,
  text: 'North Wing discloses a major exploit of its bridge.', link: 'https://security.northwing.example/incident/11',
  raw_ids: { outlet: 'North Wing' }, excerpt: null, occurred_at: null, raw_hash: null, numbers: {}, unusual_score: null,
  fetched_at: '2026-12-03T01:00:00Z', created_at: '2026-12-03T01:00:00Z', ...overrides,
});
const trusted = { issuerHosts: new Map([['security.northwing.example', 'north wing']]) };
const evidence = (overrides: Partial<SignalMetadata>) => proposalEvidence(report(overrides), 'North Wing', trusted);

describe('#1688 primary miss evidence', () => {
  it('leaves the V4 path alone by default and requires explicit verified hosts for issuer exceptions', () => {
    const env = { ANALYST_DATABASE_URL: 'postgres://localhost/test', OLLAMA_API_KEY: 'test', JEV_API_TOKEN: 'test' };
    for (const value of [undefined, 'false', 'TRUE', '1']) {
      expect(parseAnalystConfig({ ...env, ANALYST_ENTITY_PROPOSALS_ENABLED: value }).entityProposals).toBeUndefined();
    }
    const enabled = { ...env, ANALYST_ENTITY_PROPOSALS_ENABLED: 'true' };
    const config = parseAnalystConfig(enabled).entityProposals!;
    expect(proposalEvidence(report(), 'North Wing', config).exception_category).toBeNull();
    expect(parseAnalystConfig({ ...enabled, ANALYST_VERIFIED_ISSUER_HOSTS: '{"security.northwing.example":"North Wing"}' }).entityProposals).toEqual(trusted);
    expect(() => parseAnalystConfig({ ...enabled, ANALYST_VERIFIED_ISSUER_HOSTS: '{"*.example":"North Wing"}' })).toThrow('ANALYST_VERIFIED_ISSUER_HOSTS');
  });

  it('identifies the origin separately from the aggregator, canonical document and repost', () => {
    const first = evidence({ raw_ids: { outlet: 'Market Journal', feed_source: 'coingecko' },
      link: 'https://www.market.example/story/?utm_source=x&edition=en#top' });
    expect(first).toMatchObject({ original_source: 'marketjournal', canonical_link: 'market.example/story?edition=en' });
    expect(evidence({ type: 'post', raw_ids: { handle: '@MarketJournal' } }).original_source).toBe('marketjournal');
    expect(evidence({ raw_ids: { outlet: 'Daily', syndicated_from: 'Market Journal' } }).original_source).toBe('marketjournal');
    const unknown: SignalMetadata['raw_ids'][] = [{}, { feed_source: 'coingecko' }, { outlet: 'Unknown' }, { outlet: 'Mirror', repost_of: 'foo' }];
    for (const raw_ids of unknown) {
      expect(evidence({ raw_ids }).original_source).toBeNull();
    }
    const repost = evidence({ type: 'post', text: 'RT @MarketJournal: North Wing discloses a MAJOR exploit of its bridge! https://t.co/abc',
      raw_ids: { handle: 'Reposter' }, link: 'https://x.com/reposter/status/123' });
    expect(repost.original_source).toBe(first.original_source);
    expect(repost.document_keys.filter((key) => first.document_keys.includes(key))).toEqual([expect.stringMatching(/^content:/)]);
  });

  it('requires a direct primary disclosure of a material event', () => {
    expect(evidence({})).toMatchObject({ exception_category: 'major_exploit', primary_reference: report().link });
    expect(evidence({ link: 'https://www.sec.gov/Archives/edgar/data/12345/000012345626000012/northwing-s1.htm',
      raw_ids: { outlet: 'SEC' }, text: 'North Wing files for an IPO.' }).exception_category).toBe('confirmed_ipo');
    expect(evidence({ link: 'https://security.northwing.example/ipo', text: 'North Wing confirms IPO at $21 per share.' })
      .exception_category).toBe('confirmed_ipo');
    expect(evidence({ link: 'https://www.sec.gov/enforcement-litigation/abc',
      raw_ids: { outlet: 'SEC' }, text: 'SEC charges North Wing with fraud' }).exception_category).toBe('formal_regulatory_action');
  });

  it('only fast-tracks the exact regulatory target, including a dotted regional business', () => {
    const action = (text: string, name: string) => proposalEvidence(report({
      text, link: 'https://www.sec.gov/enforcement-litigation/abc', raw_ids: { outlet: 'SEC' },
    }), name, trusted).exception_category;
    for (const region of ['North Wing.US', 'North Wing.UK', 'North Wing-US', 'North Wing, US']) {
      const text = 'SEC charges ' + region + ' with fraud';
      expect(action(text, 'North Wing')).toBeNull();
      expect(action(text, region)).toBe('formal_regulatory_action');
    }
    expect(action('SEC charges North Wing.', 'North Wing')).toBe('formal_regulatory_action');
    expect(action('SEC charges North Wing.US.', 'North Wing')).toBeNull();
    expect(action('SEC charges North Wing.US.', 'North Wing.US')).toBe('formal_regulatory_action');
  });

  it('does not fast-track predictions, rumors, indirect mentions or unverifiable citations', () => {
    for (const overrides of [
      { text: 'North Wing confirms a major exploit at a rival' },
      { text: 'North Wing confirms a major exploit of its competitor.' },
      { text: 'North Wing confirms a major exploit of its bridge partner.' },
      { text: 'North Wing confirms IPO on hold indefinitely.', link: 'https://security.northwing.example/ipo' },
      { text: 'North Wing confirms IPO at risk of cancellation.', link: 'https://security.northwing.example/ipo' },
      { text: 'North Wing confirms IPO. Details subsequently withdrawn.', link: 'https://security.northwing.example/ipo' },
      { text: 'North Wing files for an IPO.', raw_ids: { outlet: 'Daily' }, link: 'https://www.sec.gov/Archives/edgar/data/54321/index.json' },
      { text: 'North Wing confirms IPO.', link: 'https://www.sec.gov/Archives/edgar/data/12345/000012345626000012/northwing-10k.htm' },
      { text: 'North Wing discloses a major exploit. Unconfirmed rumors.' },
      { text: 'North Wing may suffer a major exploit' },
      { text: 'North Wing confirms a minor exploit' },
      { text: 'Another firm discloses a major exploit involving North Wing' },
      { raw_ids: { outlet: 'News Desk' } },
      { link: 'https://northwing.example.invalid/incident/11' },
      { link: 'https://northwing.example/incident/11' },
      { link: 'https://northwing.example/ordinary-story' }, { link: null },
      { text: 'North Wing announces an IPO of its subsidiary', link: 'https://northwing.example/ipo' },
      { text: 'SEC charges North Wing UK with fraud', link: 'https://sec.gov/litigation/1' },
      { text: 'SEC charges North Wing with fraud', link: 'https://sec.gov.fake.example/litigation/1' },
    ]) {
      expect(evidence(overrides)).toMatchObject({ exception_category: null, primary_reference: null });
    }
  });
});
