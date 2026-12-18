import type {
  MeteoraLiquidityActivity, MeteoraLiquidityEvent, MeteoraPoolTrade, MeteoraPoolTradesResponse,
} from '@myboon/shared/meteora/discovery';

export type PoolToken = { address: string; symbol: string };
export type ActivityPair = { pool: string; x: PoolToken; y: PoolToken };
export const activityTabs = ['Recent trades', 'Liquidity activity'] as const;
export type ActivityTab = typeof activityTabs[number];

function short(address: string | null) {
  return address ? address.slice(0, 4) + '…' + address.slice(-4) : '—';
}

export function elapsed(at: number, now: number) {
  if (!Number.isFinite(at)) return '—';
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  return (seconds < 60 ? seconds + 's' : seconds < 3600 ? Math.floor(seconds / 60) + 'm'
    : seconds < 86400 ? Math.floor(seconds / 3600) + 'h' : Math.floor(seconds / 86400) + 'd') + ' ago';
}

function usd(value: number | null, price = false) {
  if (value == null || !Number.isFinite(value)) return '—';
  const n = Math.abs(value);
  if (price && n > 0 && n < 1) return '$' + Number(n.toPrecision(5));
  if (n > 0 && n < 0.01) return '<$0.01';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function tokenAmount(pair: ActivityPair, mint: string, raw: string) {
  const token = [pair.x, pair.y].find(t => t.address === mint);
  const amount = Number(raw);
  if (!token?.symbol || !Number.isFinite(amount) || amount <= 0) return null;
  const value = amount < 0.000001 ? amount.toExponential(3)
    : amount.toLocaleString('en-US', { maximumSignificantDigits: 6 });
  return value + ' ' + token.symbol;
}

export function tradeRow(pair: ActivityPair, trade: MeteoraPoolTrade, now: number) {
  const paid = trade.paid && tokenAmount(pair, trade.paid.mint, trade.paid.amount);
  const received = trade.received && tokenAmount(pair, trade.received.mint, trade.received.amount);
  return {
    title: paid && received && trade.paid?.mint !== trade.received?.mint
      ? paid + ' → ' + received : 'Direction unavailable',
    detail: 'At ' + usd(trade.priceUsd, true) + ' · ' + short(trade.trader),
    age: elapsed(Date.parse(trade.at), now), value: usd(trade.valueUsd), signature: trade.txHash,
  };
}

const labels = { entered: 'Entered', exited: 'Exited', added: 'Added', reduced: 'Reduced' };

export function liquidityRow(pair: ActivityPair, event: MeteoraLiquidityEvent, now: number) {
  const deposit = event.kind === 'deposit';
  const label = event.owner && event.classification ? labels[event.classification]
    : deposit ? 'Deposit' : 'Withdrawal';
  const identity = event.owner ? short(event.owner) : event.actor ? 'Actor ' + short(event.actor) : '—';
  const amounts = [tokenAmount(pair, event.mintX, event.amountX), tokenAmount(pair, event.mintY, event.amountY)];
  const value = usd(event.valueUsd);
  return {
    title: label, identity, deposit, signature: event.signature,
    detail: amounts.filter(Boolean).join(' + ') || '—',
    age: event.at ? elapsed(Date.parse(event.at), now) : '—',
    value: value === '—' ? value : (deposit ? '+' : '−') + value,
  };
}

export function activityPath(pool: string, tab: ActivityTab) {
  return '/meteora/pools/' + encodeURIComponent(pool) +
    (tab === 'Recent trades' ? '/trades' : '/liquidity-activity') + '?limit=6';
}

export function activityFeed(pair: ActivityPair, tab: ActivityTab,
  data: MeteoraLiquidityActivity | MeteoraPoolTradesResponse | null | undefined, now: number) {
  if (!data) return null;
  if (tab === 'Recent trades') {
    if (!('status' in data) || data.status !== 'ok' || !Array.isArray(data.trades)) return null;
    return {
      stale: data.stale ? elapsed(data.fetchedAt, now) : null,
      empty: data.trades.length === 0 ? 'No recent trades' : null,
      rows: data.trades.slice(0, 6).map((trade, i) => ({ key: trade.txHash + ':' + i, ...tradeRow(pair, trade, now) })),
    };
  }
  if (!('poolAddress' in data) || data.poolAddress !== pair.pool || !Array.isArray(data.events)) return null;
  return {
    stale: data.stale ? elapsed(Date.parse(data.asOf), now) : null,
    empty: data.events.length === 0 ? (data.partial ? 'No verified events in this partial scan' : 'No recent liquidity changes') : null,
    partial: data.partial,
    rows: data.events.slice(0, 6).map(event => ({ key: event.id, ...liquidityRow(pair, event, now) })),
  };
}
