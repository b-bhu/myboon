/** Synthetic provider contract v1. Each pin is provisioned independently of the signal.
 * The mapped locator is a key/path in the pinned response, not a model-supplied link.
 * SEC submissions → cik / sicDescription / addresses.business / tickers / exchanges;
 * filing → annual primaryDocument; XBRL companyfacts → financials, no values.
 * DeFiLlama protocol → id / chains / symbol / description / url and supported TVL.
 * Chain registry → chainId / nativeCurrency.symbol / infoURL; Llama chain → name.
 * Official directory → fields.* and explicitly verified capabilities for its own id.
 * Official document → exact text offsets, ID and Name headers.
 */
import type { Sources, Subject } from './templates.js';

export const company: Subject = {
  entity_id: '01900000-0000-4000-8000-000000000001', type: 'organization', subtype: 'public_company', name: 'North Wing',
};
export const defi: Subject = { ...company, type: 'protocol', subtype: 'defi', name: 'Wing Swap' };
export const chain: Subject = { ...defi, subtype: 'blockchain', name: 'Wind Chain' };
export const other: Subject = { ...company, subtype: 'regulator', name: 'Wind Office' };
export const directory = (s: Subject) => ({ type: s.type, subtype: s.subtype, url: 'https://official.example/entry/31', id: '31' });
export const document = { url: 'https://official.example/docs/31', id: '31' };
export const sources: Sources = { directory: directory(company) };
export const purpose = 'Designs and manufactures commercial wind turbines.';
export const response = (s: Subject, fields: Record<string,unknown>) => ({
  ...s, id: '31', fields, capabilities: [
    { metric: 'financials', selector: '31', provider: 'directory', verified: true, live: 271828 },
    { metric: 'filings', selector: '32', provider: 'directory', verified: true },
  ],
});
export const fake = (value: unknown) => async () => new Response(JSON.stringify(value));
