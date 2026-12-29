import { hasCredential, reference, utcCutoff } from '../profile.js';
import type { Sources, Subject, Template } from './templates.js';

type ObjectData = Record<string, unknown>;
export function object(value: unknown): ObjectData {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as ObjectData : {};
}

export function publicLink(value: unknown): value is string {
  if (!reference(value) || !value.startsWith('https://')) return false;
  const { hostname, port } = new URL(value);
  return !port && hostname.includes('.') && !/^(?:[\d.]+|\[)|\.(?:localhost|local|internal)$/i.test(hostname);
}
export const normalized = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const same = (a: unknown, b: string) => typeof a === 'string' && normalized(a) === normalized(b);
const stableId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,99}$/.test(value) && reference(value);

export type RecordSource = {
  origin: string; url: string; selector: string; fields: ObjectData; locators: Record<string, string>;
  metrics: string[]; document?: string; effective_at?: string;
};
export type Retrieval = { records: RecordSource[]; errors: string[]; conflict?: string };
export type ProviderOptions = { fetchImpl?: typeof fetch; secAgent?: string };

// Only use built-in URLs or exact URLs authorized by server configuration. Never
// follow a redirect or crawl a link found in a document, JSON response or model reply.
async function get(url: string, options: ProviderOptions, sec = false): Promise<string> {
  if (!publicLink(url)) throw Error('invalid_url');
  const res = await (options.fetchImpl ?? fetch)(url, {
    redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: sec ? { 'User-Agent': options.secAgent! } : {},
  });
  if (!res.ok || !res.body) throw Error('provider_unavailable');
  const reader = res.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 8_000_000) { await reader.cancel(); throw Error('document_too_large'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const plain = (html: string) => html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<\/(?:p|div|li|tr|h[1-6])>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/[^\S\n]+/g, ' ').trim();
const list = (x: unknown) => Array.isArray(x) ? x : [];

export async function retrieve(s: Subject, key: Template, sources: Sources, options: ProviderOptions, observed: Date): Promise<Retrieval> {
  const out: Retrieval = { records: [], errors: [] };
  const conflict = (origin: string) => { out.conflict = origin; };
  const attempt = async (origin: string, work: () => Promise<void>) => {
    if (out.conflict) return;
    try { await work(); }
    catch { out.errors.push(origin + '_unavailable'); }
  };
  function accept(origin: string, url: string, selector: string, fields: ObjectData = {}, locators: Record<string,string> = {}) {
    const source: RecordSource = { origin, url, selector, fields, locators, metrics: [] };
    out.records.push(source);
    return source;
  }
  // A name check is additional to the pinned service identifier. A ticker is never a join key.
  if (key === 'public_company' && sources.cik) await attempt('sec', async () => {
    const cik = sources.cik!;
    if (!/^\d{10}$/.test(cik) || Number(cik) < 1) return conflict('sec');
    if (!options.secAgent?.trim()) throw Error('agent_required');
    const url = 'https://data.sec.gov/submissions/CIK' + cik + '.json';
    const row = object(JSON.parse(await get(url, options, true)));
    if (String(row.cik).padStart(10, '0') !== cik || !same(row.name, s.name)) return conflict('sec');
    const address = object(object(row.addresses).business);
    const source = accept('sec', url, cik, {
      cik, issuer_id: cik, industry: row.sicDescription, ticker: row.tickers, exchange: row.exchanges,
      headquarters: address.city, official_links: row.website,
    }, { issuer_id: 'cik', industry: 'sicDescription', ticker: 'tickers', exchange: 'exchanges',
      headquarters: 'addresses.business.city', official_links: 'website' });
    const recent = object(object(row.filings).recent);
    const i = list(recent.form).findIndex(form => ['10-K', '20-F', '40-F'].includes(form));
    if (i < 0) return;
    const accession = list(recent.accessionNumber)[i];
    const file = list(recent.primaryDocument)[i];
    const filed = list(recent.filingDate)[i];
    if (filed && (!utcCutoff(filed + 'T00:00:00Z') || String(filed) > observed.toISOString().slice(0,10))) return;
    if (!/^\d{10}-\d{2}-\d{6}$/.test(accession) || !stableId(file) || !/\.html?$/i.test(file)) return;
    const filing = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accession.replaceAll('-', '') + '/' + file;
    await attempt('filing', async () => {
      const text = plain(await get(filing, options, true));
      if (!text.slice(0,12_000).split('\n').some(line => same(line,s.name) || same(line,'Name: ' + s.name))) return conflict('filing');
      source.metrics.push('filings');
      accept('filing', filing, cik).document = text.slice(0, 30_000);
    });
    if (Number(list(recent.isXBRL)[i]) === 1) await attempt('financials', async () => {
      const url = 'https://data.sec.gov/api/xbrl/companyfacts/CIK' + cik + '.json';
      const data = object(JSON.parse(await get(url, options, true)));
      if (String(data.cik).padStart(10, '0') !== cik || !same(data.entityName, s.name)) return conflict('financials');
      if (Object.keys(object(data.facts)).length) accept('sec', url, cik).metrics.push('financials');
    });
  });
  if (key === 'defi' && sources.llama) await attempt('llama', async () => {
    const { slug, id } = sources.llama!;
    if (!stableId(slug) || !stableId(id)) return conflict('llama');
    const url = 'https://api.llama.fi/protocol/' + slug;
    const row = object(JSON.parse(await get(url, options)));
    if (row.id == null || String(row.id) !== id || !same(row.name, s.name) || (row.slug && row.slug !== slug)) return conflict('llama');
    const data = accept('llama', url, slug, {
      provider_ids: id, description: row.description, token: row.symbol, networks: row.chains, official_links: row.url,
    }, { provider_ids: 'id', token: 'symbol', networks: 'chains', official_links: 'url' });
    if (list(row.tvl).some(value => Number.isFinite(object(value).totalLiquidityUSD))) data.metrics.push('tvl');
  });
  if (key === 'blockchain' && sources.chain) {
    const { id, llamaId } = sources.chain;
    if (!Number.isSafeInteger(id) || id < 1) conflict('chain');
    await attempt('chain', async () => {
      const url = 'https://chainid.network/chains.json';
      const matches = list(JSON.parse(await get(url, options))).map(object).filter(row => row.chainId === id);
      const row = matches[0];
      if (!row || matches.length !== 1 || !same(row.name, s.name)) return conflict('chain');
      accept('chain', url, String(id), {
        chain_id: id, gas_asset: object(row.nativeCurrency).symbol, official_links: row.infoURL,
      }, { chain_id: 'chainId', gas_asset: 'nativeCurrency.symbol', official_links: 'infoURL' });
    });
    if (llamaId) await attempt('llama_chains', async () => {
      const url = 'https://api.llama.fi/v2/chains';
      const matches = list(JSON.parse(await get(url, options))).map(object).filter(row => row.chainId === id);
      const row = matches[0];
      if (!row || matches.length !== 1 || !same(row.name, s.name) || !stableId(llamaId) ||
          row.name !== llamaId) return conflict('llama_chains');
      const data = accept('llama_chains', url, llamaId, { provider_ids: llamaId }, { provider_ids: 'name' });
      if (Number.isFinite(row.tvl)) data.metrics.push('liquidity');
    });
  }
  // Authorized registry/directory v1. The source itself is the citation. We never
  // trust nested citation URLs, live measurements or route names outside the template.
  if (sources.directory) await attempt('directory', async () => {
    const { url, id, type, subtype } = sources.directory!;
    if (!stableId(id) || type !== s.type || subtype !== s.subtype || !publicLink(url)) return conflict('directory');
    const row = object(JSON.parse(await get(url, options)));
    if (row.id !== id || !same(row.name, s.name) || row.type !== type || row.subtype !== subtype) return conflict('directory');
    for (const key of ['effective_at','effective_date','effective_from','observed_at']) {
      if (row[key] == null) continue;
      const value = String(row[key]);
      const date = utcCutoff(value.length === 10 ? value + 'T00:00:00Z' : value);
      if (!date || date > utcCutoff(observed)!) {
        out.errors.push('ineligible_source_date');
        return;
      }
    }
    const fields = object(row.fields);
    if (('name' in fields && !same(fields.name,s.name)) || ('type' in fields && fields.type !== type) ||
        ('subtype' in fields && fields.subtype !== subtype) ||
        ('cik' in fields && sources.cik && fields.cik !== sources.cik) ||
        ('chain_id' in fields && sources.chain && fields.chain_id !== sources.chain.id)) return conflict('directory');
    const data = accept('directory', url, id, fields);
    if (key === 'other') {
      data.fields.provider_ids = id;
      data.locators.provider_ids = 'id';
      data.metrics.push('directory_record');
    }
    for (const capability of list(row.capabilities).map(object)) {
      if (capability.verified === true && capability.selector === id && capability.provider === 'directory' &&
          typeof capability.metric === 'string') data.metrics.push(capability.metric);
    }
  });
  if (sources.document) await attempt('document', async () => {
    const { url, id } = sources.document!;
    if (!stableId(id) || !publicLink(url)) return conflict('document');
    const text = plain(await get(url, options)).slice(0, 30_000);
    // Approved official extracts carry both identity headers. The body alone,
    // a shared name, a link or a document's assertion of confidence is insufficient.
    const lines = text.split('\n').slice(0, 8).map(line => normalized(line));
    if (!lines.includes(normalized('Name: ' + s.name)) || !lines.includes(normalized('ID: ' + id)) ||
        lines.some(line => line.startsWith('name:') && line !== normalized('Name: ' + s.name)) ||
        lines.some(line => line.startsWith('id:') && line !== normalized('ID: ' + id)) ||
        lines.some(line => line.startsWith('subtype:') && line !== normalized('Subtype: ' + s.subtype))) return conflict('document');
    if (hasCredential(text)) throw Error('unsafe_document');
    accept('document', url, id).document = text;
  });
  return out;
}
