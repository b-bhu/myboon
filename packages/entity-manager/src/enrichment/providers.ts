import { hasCredential, reference, utcCutoff } from '../profile.js';
import { templates, type Sources, type Subject, type Template } from './templates.js';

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
  metrics: string[]; document?: string; labelOffsets?: Map<string,number>;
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
  // Preserve section breaks and key/value table rows through text extraction.
  .replace(/<\/?(?:section|article|table)\b[^>]*>|<(?:h[1-6]|title)\b[^>]*>/gi, '\n---\n')
  .replace(/<\/t[hd]>\s*<t[hd]\b[^>]*>/gi, ': ')
  .replace(/<\/?(?:p|div|li|tr|h[1-6]|title)\b[^>]*>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/[^\S\n]+/g, ' ').trim();
const list = (x: unknown) => Array.isArray(x) ? x : [];

function currentDate(raw: unknown, observed: Date): boolean {
  if (typeof raw !== 'string') return false;
  const date = utcCutoff(raw.length === 10 ? raw + 'T00:00:00Z' : raw);
  return !!date && date <= utcCutoff(observed)!;
}

// Check the route itself. XBRL flags and empty taxonomy or unit maps alone
// cannot establish that an issuer has a usable monetary observation.
function hasFinancialFacts(facts: unknown, observed: Date): boolean {
  return ['us-gaap', 'ifrs-full'].some(namespace =>
    Object.values(object(object(facts)[namespace])).some(concept =>
      Object.entries(object(object(concept).units)).some(([unit, values]) =>
        /^[A-Z]{3}$/.test(unit) && list(values).some(item => {
          const { val, end, filed } = object(item);
          return Number.isFinite(val) && currentDate(end, observed) && currentDate(filed, observed);
        }))));
}

// A fallback must agree with *all* applicable pins, even when a provider is
// unreachable. Do not overwrite a contradictory ID with the expected value.
function contradictsPin(fields: ObjectData, key: Template, sources: Sources): boolean {
  const provider = key === 'defi' ? sources.llama?.id : key === 'blockchain' ? sources.chain?.llamaId :
    key === 'other' ? sources.directory?.id : undefined;
  const issuer = sources.cik ?? fields.cik;
  return (issuer != null && ['cik','issuer_id'].some(k => k in fields && fields[k] !== issuer)) ||
    ('chain_id' in fields && !!sources.chain && fields.chain_id !== sources.chain.id) ||
    ('provider_ids' in fields && !!provider && fields.provider_ids !== provider &&
      !(Array.isArray(fields.provider_ids) && fields.provider_ids.length === 1 && fields.provider_ids[0] === provider));
}

// Check the entire extract before sending any of it to a model. Multi-subject
// extracts require disambiguation. A quote cannot override a conflicting section
// header or turn a future disclosure into a current fact.
function documentScope(text: string, s: Subject, id: string, sources: Sources, observed: Date, key: Template) {
  let named = false;
  let identified = false;
  let subjectSeen = false;
  let verifiedSection = false;
  let ineligible = false;
  let offset = 0;
  const labels = new Set(templates[key].fields.map(field => field.replaceAll('_',' ')));
  const labelOffsets = new Map<string,number>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const position = offset + raw.indexOf(line);
    offset += raw.length + 1;
    if (!line) continue;
    const heading = /^(.+?)\s*\((id|cik)\s*:\s*([^)]+)\)$/i.exec(line);
    const label = /^(?:(?:company|issuer|registrant|entity|legal)\s+)?(name|id|cik|subtype|type)\s*[:=]\s*(.+)$/i.exec(line);
    if (heading) {
      const identifier = heading[3].trim();
      const matches = heading[2].toLowerCase() === 'cik' ? sources.cik === identifier.padStart(10,'0') : identifier === id;
      if (!same(heading[1],s.name) || !matches) return 'conflict';
      named = identified = true;
    } else if (label) {
      const field = label[1].toLowerCase();
      const value = label[2].trim();
      if (field === 'name') {
        if (!same(value, s.name)) return 'conflict';
        named = true;
      } else if (field === 'type' || field === 'subtype') {
        if (!same(value,s[field])) return 'conflict';
      } else if (field === 'cik' || /^issuer\s+id/i.test(line)) {
        if (!sources.cik || value.padStart(10,'0') !== sources.cik) return 'conflict';
        identified = true;
      } else {
        if (value !== id) return 'conflict';
        identified = true;
      }
    } else if (same(line,s.name)) {
      named = true;
    } else if (/^(?:effective (?:from|date|on)|as of|valid from):\s*\d{4}-\d\d-\d\d$/i.test(line)) {
      // A structured, current date belongs to this record just like a field.
      if (!currentDate(line.slice(-10),observed)) ineligible = true;
    } else if (line.includes(':') && labels.has(normalized(line.slice(0,line.indexOf(':'))))) {
      // The exact quote and its offset are authorized only inside this block.
      // Never use an identical occurrence from a different subject's section.
      if (named && identified) labelOffsets.set(line,position);
    } else {
      // A heading, an unknown row or free prose ends a contiguous record.
      // Require both identifiers again before trusting another field label.
      named = false;
      identified = false;
    }
    subjectSeen ||= named || normalized(line).startsWith(normalized(s.name) + ' ');
    verifiedSection ||= named && identified;
    // Unknown date formats on an explicit effective-date label fail closed.
    for (const match of line.matchAll(/\b(?:effective[ _-]+(?:date|from|on|as of|at)|valid from|as of|published on|observed[ _-]+at|(?:effective|published)(?=\s*[:=]|\s+\d))\b(?:\s*[:=]\s*|\s+|$)([^\s,;]*)/gi)) {
      if (!currentDate(match[1].replace(/\.$/,''),observed)) ineligible = true;
    }
  }
  if (!subjectSeen) return 'conflict';
  return ineligible ? 'ineligible' : { verifiedSection, labelOffsets };
}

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
  function acceptDocument(origin: 'filing'|'document', url: string, id: string, html: string) {
    const text = plain(html).slice(0,30_000);
    const scope = documentScope(text,s,id,sources,observed,key);
    if (scope === 'conflict') return conflict(origin);
    if (scope === 'ineligible') { out.errors.push('ineligible_source_date'); return; }
    if (hasCredential(text)) throw Error('unsafe_document');
    if (origin === 'document' && !scope.verifiedSection) {
      // A server-pinned official URL also needs a stable identifier in its
      // path or an independently corroborated issuer/registry binding.
      const pinned = new URL(url).pathname.split('/').includes(id) ||
        out.records.some(record => record.selector === id && !record.document);
      if (!pinned) { out.errors.push('unverified_document'); return; }
    }
    const record = accept(origin,url,id);
    record.document = text;
    record.labelOffsets = scope.labelOffsets;
    return record;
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
      if (acceptDocument('filing',filing,cik,await get(filing,options,true))) source.metrics.push('filings');
    });
    if (Number(list(recent.isXBRL)[i]) === 1) await attempt('financials', async () => {
      const url = 'https://data.sec.gov/api/xbrl/companyfacts/CIK' + cik + '.json';
      const data = object(JSON.parse(await get(url, options, true)));
      if (String(data.cik).padStart(10, '0') !== cik || !same(data.entityName, s.name)) return conflict('financials');
      if (hasFinancialFacts(data.facts, observed)) accept('sec', url, cik).metrics.push('financials');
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
    const fields = object(row.fields);
    if (contradictsPin(row,key,sources) || contradictsPin(fields,key,sources)) return conflict('directory');
    for (const date of ['effective_at','effective_date','effective_from','observed_at']) {
      if ([row[date],fields[date]].some(v => v != null && !currentDate(v,observed))) {
        out.errors.push('ineligible_source_date');
        return;
      }
    }
    if (('name' in fields && !same(fields.name,s.name)) || ('type' in fields && fields.type !== type) ||
        ('subtype' in fields && fields.subtype !== subtype)) return conflict('directory');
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
    acceptDocument('document',url,id,await get(url,options));
  });
  return out;
}
