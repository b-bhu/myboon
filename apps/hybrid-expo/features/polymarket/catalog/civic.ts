import { listCatalogEvents } from './catalog';
import { placeholder, type Match } from './model';
import { calendarGroup, type SearchGroup } from './universalSearch';

// Only match whole venue tags or an exact series slug. Candidate names,
// question text, pictures and political parties never establish a country.
const areas = {
  Americas: 'AG AR BB BS BZ BO BR CA CL CO CR CU DM DO EC SV GD GT GY HT HN JM MX NI PA PY PE PR KN LC VC SR TT US UY VE GL',
  Europe: 'AL AD AT BY BE BA BG HR CY CZ DK EE FI FR DE GR HU IS IE IT XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH UA GB VA',
  Asia: 'AF AM AZ BH BD BT BN KH CN GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE',
  Africa: 'DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW',
  Oceania: 'AU FJ KI MH FM NR NZ PW PG WS SB TO TV VU',
};
export type Region = keyof typeof areas;
export type Country = { code: string; name: string; region: Region };
const tags = new Map<string, Country>();
const codes = new Map<string, Country>();
// English ISO region names from CLDR. Hermes builds do not all ship Intl.DisplayNames.
const names: Record<string, string> = {
  AG: "Antigua & Barbuda", AR: "Argentina", BB: "Barbados", BS: "Bahamas", BZ: "Belize",
  BO: "Bolivia", BR: "Brazil", CA: "Canada", CL: "Chile", CO: "Colombia",
  CR: "Costa Rica", CU: "Cuba", DM: "Dominica", DO: "Dominican Republic", EC: "Ecuador",
  SV: "El Salvador", GD: "Grenada", GT: "Guatemala", GY: "Guyana", HT: "Haiti",
  HN: "Honduras", JM: "Jamaica", MX: "Mexico", NI: "Nicaragua", PA: "Panama",
  PY: "Paraguay", PE: "Peru", PR: "Puerto Rico", KN: "St. Kitts & Nevis", LC: "St. Lucia",
  VC: "St. Vincent & Grenadines", SR: "Suriname", TT: "Trinidad & Tobago", US: "United States", UY: "Uruguay",
  VE: "Venezuela", GL: "Greenland", AL: "Albania", AD: "Andorra", AT: "Austria",
  BY: "Belarus", BE: "Belgium", BA: "Bosnia & Herzegovina", BG: "Bulgaria", HR: "Croatia",
  CY: "Cyprus", CZ: "Czechia", DK: "Denmark", EE: "Estonia", FI: "Finland",
  FR: "France", DE: "Germany", GR: "Greece", HU: "Hungary", IS: "Iceland",
  IE: "Ireland", IT: "Italy", XK: "Kosovo", LV: "Latvia", LI: "Liechtenstein",
  LT: "Lithuania", LU: "Luxembourg", MT: "Malta", MD: "Moldova", MC: "Monaco",
  ME: "Montenegro", NL: "Netherlands", MK: "North Macedonia", NO: "Norway", PL: "Poland",
  PT: "Portugal", RO: "Romania", RU: "Russia", SM: "San Marino", RS: "Serbia",
  SK: "Slovakia", SI: "Slovenia", ES: "Spain", SE: "Sweden", CH: "Switzerland",
  UA: "Ukraine", GB: "United Kingdom", VA: "Vatican City", AF: "Afghanistan", AM: "Armenia",
  AZ: "Azerbaijan", BH: "Bahrain", BD: "Bangladesh", BT: "Bhutan", BN: "Brunei",
  KH: "Cambodia", CN: "China", GE: "Georgia", HK: "Hong Kong SAR China", IN: "India",
  ID: "Indonesia", IR: "Iran", IQ: "Iraq", IL: "Israel", JP: "Japan",
  JO: "Jordan", KZ: "Kazakhstan", KW: "Kuwait", KG: "Kyrgyzstan", LA: "Laos",
  LB: "Lebanon", MY: "Malaysia", MV: "Maldives", MN: "Mongolia", MM: "Myanmar (Burma)",
  NP: "Nepal", KP: "North Korea", OM: "Oman", PK: "Pakistan", PS: "Palestinian Territories",
  PH: "Philippines", QA: "Qatar", SA: "Saudi Arabia", SG: "Singapore", KR: "South Korea",
  LK: "Sri Lanka", SY: "Syria", TW: "Taiwan", TJ: "Tajikistan", TH: "Thailand",
  TL: "Timor-Leste", TR: "Türkiye", TM: "Turkmenistan", AE: "United Arab Emirates", UZ: "Uzbekistan",
  VN: "Vietnam", YE: "Yemen", DZ: "Algeria", AO: "Angola", BJ: "Benin",
  BW: "Botswana", BF: "Burkina Faso", BI: "Burundi", CV: "Cape Verde", CM: "Cameroon",
  CF: "Central African Republic", TD: "Chad", KM: "Comoros", CG: "Congo - Brazzaville", CD: "Congo - Kinshasa",
  CI: "Côte d’Ivoire", DJ: "Djibouti", EG: "Egypt", GQ: "Equatorial Guinea", ER: "Eritrea",
  SZ: "Eswatini", ET: "Ethiopia", GA: "Gabon", GM: "Gambia", GH: "Ghana",
  GN: "Guinea", GW: "Guinea-Bissau", KE: "Kenya", LS: "Lesotho", LR: "Liberia",
  LY: "Libya", MG: "Madagascar", MW: "Malawi", ML: "Mali", MR: "Mauritania",
  MU: "Mauritius", MA: "Morocco", MZ: "Mozambique", NA: "Namibia", NE: "Niger",
  NG: "Nigeria", RW: "Rwanda", ST: "São Tomé & Príncipe", SN: "Senegal", SC: "Seychelles",
  SL: "Sierra Leone", SO: "Somalia", ZA: "South Africa", SS: "South Sudan", SD: "Sudan",
  TZ: "Tanzania", TG: "Togo", TN: "Tunisia", UG: "Uganda", ZM: "Zambia",
  ZW: "Zimbabwe", AU: "Australia", FJ: "Fiji", KI: "Kiribati", MH: "Marshall Islands",
  FM: "Micronesia", NR: "Nauru", NZ: "New Zealand", PW: "Palau", PG: "Papua New Guinea",
  WS: "Samoa", SB: "Solomon Islands", TO: "Tonga", TV: "Tuvalu", VU: "Vanuatu",
};
const aliases: Record<string, string> = {
  US: 'United States|usa|us-politics|us-presidential-election|us-elections', GB: 'United Kingdom|uk|uk-politics',
  KR: 'South Korea', KP: 'North Korea', TR: 'Turkey|turkiye', IR: 'Iran', RU: 'Russia', CZ: 'Czechia|czech-republic',
  FR: 'France|french-election|french-elections', IN: 'India', JP: 'Japan', CN: 'China', DE: 'Germany', BR: 'Brazil',
  UA: 'Ukraine', TW: 'Taiwan', PS: 'Palestine|palestinian-territories', AE: 'United Arab Emirates|uae',
};
const slug = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
for (const [region, values] of Object.entries(areas)) {
  for (const code of values.split(' ')) {
    const labels = aliases[code]?.split('|') ?? [];
    const name = names[code] || labels[0];
    if (!name || name === code) continue;
    const country = { code, name, region: region as Region };
    codes.set(code, country);
    for (const key of [name, ...labels]) tags.set(slug(key), country);
  }
}
export const countryByCode = (code: string) => codes.get(code);
export const sourceTags = (event: Match) => new Set([...event.tags, ...event.series].flatMap(t => t.slug ? [t.slug] : []));
export function countriesFor(event: Match) {
  const members = new Set<Country>();
  for (const tag of sourceTags(event)) {
    const country = tags.get(tag);
    if (country) members.add(country);
  }
  const raw = event.display.countryName?.trim();
  if (raw) {
    const name = raw.toLowerCase();
    const country = codes.get(raw.toUpperCase()) ??
      [...codes.values()].find(c => c.name.toLowerCase() === name);
    if (country) members.add(country);
  }
  return [...members];
}

export type CivicEvent = { event: Match; group: SearchGroup; countries: Country[]; tags: Set<string> };
export function civicEvents(events: Match[], now: number): CivicEvent[] {
  const unique = new Map(events.map(event => [event.id, event]));
  return [...unique.values()].flatMap(event => {
    const markets = event.markets.filter(m => !placeholder(m) && m.question?.trim());
    const group = calendarGroup({ ...event, markets }, 'Everywhere', new Date(now));
    if (!group?.lines.length || group.fixture) return [];
    group.lines.sort((a, b) => Number(!['Open', 'Live'].includes(a.status)) -
      Number(!['Open', 'Live'].includes(b.status)) || (b.volume ?? 0) - (a.volume ?? 0));
    return [{ event, group, countries: countriesFor(event), tags: sourceTags(event) }];
  });
}

export type CivicCursor = NonNullable<Parameters<typeof listCatalogEvents>[0]>['cursor'];
export async function civicPage(tagSlug: string, cursor: CivicCursor | undefined, signal: AbortSignal) {
  const listing = listCatalogEvents({ tagSlug, closed: ['elections', 'midterms'].includes(tagSlug) ? 'any' : false,
    pageSize: 24, order: 'volume24hr', ascending: false }, { signal });
  const page = await (cursor ? listing.from(cursor) : listing).firstPage();
  if (page.hasMore && !page.limitReached && (!page.nextCursor || page.nextCursor === cursor)) throw Error('Invalid page');
  return { items: page.items, cursor: page.hasMore && !page.limitReached ? page.nextCursor : undefined,
    limited: page.limitReached };
}
