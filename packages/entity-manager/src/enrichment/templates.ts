/** #1689. Version the field lists with their provider contracts. No fallback by name or ticker. */
import type { EntityType } from '@myboon/contracts';

export type Subject = { entity_id: string; name: string; type: EntityType; subtype: string };
// This is a server-owned registry keyed by canonical UUID. None of these values
// are supplied by the signal, a search result, a fetched page or the extractor.
export type Sources = {
  cik?: string;
  llama?: { slug: string; id: string };
  chain?: { id: number; llamaId?: string };
  directory?: { url: string; id: string; type: EntityType; subtype: string };
  document?: { url: string; id: string };
};

const common = ['name', 'type', 'subtype', 'aliases', 'description', 'purpose', 'official_links'];
export const templates = {
  public_company: {
    version: 'company.1', days: 30, types: ['organization'],
    fields: [...common, 'industry', 'founding_year', 'headquarters', 'hq', 'leadership', 'business',
      'revenue_model', 'products', 'segments', 'control', 'risks', 'exchange', 'ticker', 'issuer_id', 'cik'],
    providers: ['sec', 'directory', 'filing', 'document'],
    metrics: ['filings', 'financials'],
  },
  defi: {
    version: 'defi.1', days: 7, types: ['protocol', 'asset'],
    fields: [...common, 'networks', 'token', 'products', 'mechanics', 'revenue_model', 'value_capture',
      'utility', 'control', 'dependencies', 'risks', 'provider_ids'],
    providers: ['llama', 'directory', 'document'],
    metrics: ['tvl', 'fees', 'revenue', 'borrowing', 'trading_activity'],
  },
  blockchain: {
    version: 'chain.1', days: 14, types: ['protocol', 'asset'],
    fields: [...common, 'classification', 'architecture', 'execution', 'security', 'gas_asset', 'economics',
      'control', 'dependencies', 'risks', 'chain_id', 'provider_ids', 'official_repositories'],
    providers: ['chain', 'llama_chains', 'directory', 'document'],
    metrics: ['activity', 'fees', 'liquidity', 'supply', 'development'],
  },
  other: {
    version: 'directory.1', days: 60,
    fields: [...common, 'role', 'scope', 'disambiguation', 'provider_ids'],
    providers: ['directory', 'document'],
    metrics: ['directory_record', 'official_disclosures'],
  },
};
export type Template = keyof typeof templates;

export function templateFor(s: Subject, sources: Sources): Template | null {
  if (s.subtype === 'public_company' || s.subtype === 'defi' || s.subtype === 'blockchain') {
    return templates[s.subtype].types.includes(s.type) ? s.subtype : null;
  }
  // Other subtypes must have an explicit type/subtype binding in the trusted directory.
  if (/^(unknown|other|unclassified|unspecified)$/.test(s.subtype)) return null;
  if (sources.directory) {
    return sources.directory.subtype === s.subtype && sources.directory.type === s.type ? 'other' : null;
  }
  const known: Partial<Record<EntityType, string[]>> = {
    organization: ['private_company', 'government_agency', 'foundation', 'central_bank', 'regulator'],
    person: ['executive', 'politician', 'founder'], event: ['conference'], place: ['country', 'city'],
    product: ['software'], regulation: ['law'], topic: ['industry'], asset: ['commodity', 'currency'],
  };
  return known[s.type]?.includes(s.subtype) ? 'other' : null;
}
