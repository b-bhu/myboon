import { describe, expect, it } from 'vitest';
import { enrichmentOptions } from '../config.js';
import { templateFor, templates } from './templates.js';
import { chain, company, defi, directory, other } from './fixtures.v1.js';

describe('profile contracts v1', () => {
  it('selects only approved types, including an explicitly bound official directory', () => {
    expect(templateFor(company, {})).toBe('public_company');
    expect(templateFor(defi, {})).toBe('defi');
    expect(templateFor(chain, {})).toBe('blockchain');
    expect(templateFor(other, {})).toBe('other');
    expect(templateFor({ ...other, subtype: 'unknown' }, {})).toBeNull();
    expect(templateFor({ ...defi, type: 'person' }, {})).toBeNull();
    const specialized = { ...other, subtype: 'licensing_authority' };
    expect(templateFor(specialized, {})).toBeNull();
    expect(templateFor(specialized, { directory: directory(specialized) })).toBe('other');
    expect(templates.defi.metrics).toEqual(['tvl','fees','revenue','borrowing','trading_activity']);
    expect(templates.blockchain.providers).toEqual(['chain','llama_chains','directory','document']);
  });

  it('requires explicit opt-in and rejects invalid freshness settings or ticker bindings', () => {
    const env = { ENTITY_MANAGER_PROFILE_ENRICHMENT: 'true' };
    expect(enrichmentOptions({})).toBeUndefined();
    expect(enrichmentOptions({ ...env, ENTITY_MANAGER_PROFILE_FRESHNESS_DAYS: '{"defi":-1}' })).toBeUndefined();
    expect(enrichmentOptions({ ...env, ENTITY_MANAGER_PROFILE_SOURCES: '{"NW":{}}' })).toBeUndefined();
    expect(enrichmentOptions({ ...env, ENTITY_MANAGER_PROFILE_FRESHNESS_DAYS: '{"defi":3}' })?.days).toEqual({ defi: 3 });
  });
});
