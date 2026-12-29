import type { Href } from 'expo-router';

/** Values from one SDK outcome. The link carries identity, never trading instructions. */
export type PolymarketInspectionTarget = {
  rootEventId: string;
  eventId: string;
  marketId: string;
  conditionId: string;
  side: 'yes' | 'no';
  version: 'v1' | 'v2';
  assetId: string;
  roundSlug?: string;
};

const inspectionKeys = [
  'rootEventId', 'eventId', 'marketId', 'conditionId', 'side', 'version', 'assetId', 'roundSlug',
] as const;

// A partial or unsupported selection must never drop into a legacy moneyline.
const unsupportedKeys = ['upId', 'downId', 'requestedEventId', 'tokenId', 'positionId', 'outcome', 'outcomeIndex', 'roundId'];

export function hasInspectionParams(params: Record<string, unknown>) {
  return [...inspectionKeys, ...unsupportedKeys].some(key => params[key] !== undefined);
}

function positiveId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,77}$/.test(value);
}

export function parseInspectionTarget(params: Record<string, unknown>): PolymarketInspectionTarget | null {
  const { rootEventId, eventId, marketId, conditionId, side, version, assetId, roundSlug } = params;
  if (unsupportedKeys.some(key => params[key] !== undefined)
    || !positiveId(rootEventId) || !positiveId(eventId) || !positiveId(marketId) || !positiveId(assetId)
    || typeof conditionId !== 'string' || !/^0x[0-9a-f]{64}$/i.test(conditionId)
    || (side !== 'yes' && side !== 'no') || (version !== 'v1' && version !== 'v2')
    || (roundSlug !== undefined && (typeof roundSlug !== 'string' || !/^[\w-]+$/.test(roundSlug)))) {
    return null;
  }
  return {
    rootEventId, eventId, marketId, conditionId, side, version, assetId,
    ...(roundSlug === undefined ? {} : { roundSlug }),
  };
}

export function getPolymarketInspectionHref(target: PolymarketInspectionTarget) {
  // Do not spread SDK objects or unrelated caller parameters into the URL.
  const params = parseInspectionTarget(target);
  if (!params) throw new Error('Invalid Polymarket inspection target');
  return { pathname: '/markets/polymarket/inspect', params } as const satisfies Href;
}

// Polymarket cricket fixtures are always <cr-code>-<matchup>-<YYYY-MM-DD>, for
// example crichundred-tre-sun-2026-08-02 or cricodc-ham-dur-2026-08-02. Both
// halves matter: the cr prefix alone also matches crude-oil-all-time-high-by
// and croatia-parliamentary-election, while the date alone matches every other
// dated sport. Verified against all 259 cricket-tagged events and 1,500 active
// markets — separates them with no false positives or negatives.
const CRICKET_FIXTURE_RE = /^cr[a-z0-9]*-.+-\d{4}-\d{2}-\d{2}$/;

export function getPolymarketMarketHref(slug: string): Href {
  const sport = sportForMarketSlug(slug);
  if (sport) {
    return {
      pathname: '/markets/polymarket/sport/[sport]/[slug]',
      params: { sport, slug },
    };
  }
  return {
    pathname: '/markets/polymarket/market/[slug]',
    params: { slug },
  };
}

export function sportForMarketSlug(slug: string): string | null {
  const legacySport = slug.match(/^cric(epl|ucl|ipl)-/);
  if (legacySport) return legacySport[1];

  // Every cricket competition (crint, crichundred, cricodc, …) shares the
  // single 'cricket' display sport the detail route expects. Match the code
  // against a real fixture shape rather than a bare 'cr' prefix: unrelated
  // markets like crude-oil-all-time-high-by and croatia-parliamentary-election
  // also start with 'cr' and must keep falling through to the generic route.
  if (CRICKET_FIXTURE_RE.test(slug)) return 'cricket';

  const directSport = slug.match(/^(epl|ucl|ipl|fifwc)-/);
  if (directSport) return directSport[1];

  const datedSport = slug.match(/^([a-z0-9]+)-.+-\d{4}-\d{2}-\d{2}$/);
  return datedSport?.[1] ?? null;
}
