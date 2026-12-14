import type { CalendarHistoryMarket, CalendarHistoryRelease } from '@myboon/shared/calendar';
import { historyMoveCell } from './feed-calendar';

type Reaction = NonNullable<CalendarHistoryRelease['reactions']>[number];
type Move = ReturnType<typeof historyMoveCell> & { name: string; kind: Reaction['kind'] };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Date.parse alone accepts date-only values, local times and some impossible dates.
function instant(value: unknown): number {
  if (typeof value !== 'string'
    || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  const date = value.slice(0, 10);
  const midnight = Date.parse(date);
  return Number.isFinite(midnight) && new Date(midnight).toISOString().startsWith(date) ? Date.parse(value) : NaN;
}

function marketName(market: CalendarHistoryMarket) {
  if (market.symbol === 'BTC') return 'BTC';
  return [market.displayName, market.displaySymbol]
    .find(label => typeof label === 'string' && label.trim() && !label.includes(':'))?.trim();
}

export function reactionWindow(release: CalendarHistoryRelease, markets: CalendarHistoryMarket[], nowMs: number) {
  const start = instant(release.startsAt);
  const { reactions } = release;
  if (!Number.isFinite(start) || !Number.isFinite(nowMs) || start + DAY > nowMs || !Array.isArray(reactions)) return null;

  // Match calendar/history: wait a full day after the print, but use UTC candle boundaries.
  const from = Math.floor(start / HOUR) * HOUR;
  const to = from + DAY;
  const valid = reactions.filter(row => row?.currency === 'USD'
    && Number.isFinite(row.changePct) && row.changePct >= -100
    && typeof row.attribution === 'string' && row.attribution.trim()
    && instant(row.from) === from && instant(row.to) === to);

  const moves: Move[] = [];
  const credits = new Set<string>();
  function add(kind: Reaction['kind'], instrument: string, name: string) {
    const matches = valid.filter(row => row.kind === kind && row.instrument === instrument);
    const first = matches[0];
    // Conflicting duplicates cannot be resolved by array order.
    if (first && matches.every(row => row.changePct === first.changePct && row.attribution === first.attribution)) {
      credits.add(first.attribution);
      moves.push({ name, kind, ...historyMoveCell(first.changePct) });
    } else if (kind === 'perpetual') {
      // Linked perps have known slots. Spot coverage is optional and never implied.
      moves.push({ name, kind, ...historyMoveCell(null) });
    }
  }

  if (markets.some(market => market.symbol === 'BTC')) add('spot', 'Bitcoin', 'BTC');
  const seen = new Set<string>();
  for (const market of markets) {
    const name = marketName(market);
    if (!name || !market.symbol.trim() || seen.has(market.symbol)) continue;
    seen.add(market.symbol);
    add('perpetual', market.symbol, name);
  }
  return credits.size ? { from, to, moves, credits: [...credits] } : null;
}
