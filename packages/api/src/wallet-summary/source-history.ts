import { randomUUID } from 'node:crypto';
import type { Hono, Context } from 'hono';
import type { WalletHistorySource, WalletValuePage } from '@myboon/shared/wallet-summary';
import type { PhoenixUpstream } from '../phoenix/index.js';
import type { CoingeckoClient } from '../coingecko/client.js';
import { readValues } from './value-history.js';

export type SourceOptions = {
  heliusApiKey?: string;
  heliusRpcUrl?: string;
  coingecko?: CoingeckoClient;
  sourceFetch?: typeof fetch;
  historyPhoenix?: PhoenixUpstream;
};
export type Query = {
  wallet: string;
  source: WalletHistorySource;
  from: number;
  to: number;
  interval: '1h' | '1d';
  io: SourceOptions;
  phoenix: PhoenixUpstream;
  signal: AbortSignal;
};
export const iso = (time: number) => new Date(time).toISOString();

export function heliusKey(options: SourceOptions) {
  if (options.heliusApiKey?.trim()) return options.heliusApiKey.trim();
  try {
    const url = new URL(options.heliusRpcUrl ?? '');
    if (url.origin === 'https://mainnet.helius-rpc.com' && !url.username && !url.password)
      return url.searchParams.get('api-key');
  } catch {}
  return null;
}

export async function json(q: Query, url: string) {
  const res = await (q.io.sourceFetch ?? fetch)(url, { redirect: 'error', signal: q.signal });
  if (!res.ok) throw new Error('Provider unavailable');
  return res.json();
}

export function helius(
  q: Query,
  path: 'history' | 'balance-at' | 'balances' | 'transfers',
  params: Record<string, string>,
) {
  const key = heliusKey(q.io);
  if (!key) throw new Error('Unavailable');
  return json(
    q,
    'https://api.helius.xyz/v1/wallet/' + q.wallet + '/' + path + '?' +
      new URLSearchParams({ ...params, 'api-key': key }),
  );
}

function utc(value: string) {
  return /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && iso(Date.parse(value)).slice(0, 10) === value.slice(0, 10);
}

export function mountSourceHistory(
  app: Hono,
  options: SourceOptions,
  phoenix: () => PhoenixUpstream,
  allowed: (c: Context) => boolean,
) {
  const pages = new Map<string, { key: string; expires: number; offset: string }>();
  app.get('/value-history', async c => {
    c.header('Cache-Control', 'private, no-store');
    const { solana, evm, source, interval, from, to, cursor } = c.req.query();
    const invalid = () => c.json({ error: 'Invalid wallet query', code: 'INVALID_QUERY' }, 400);
    const eth = source === 'polymarket';
    const wallet = eth ? evm : solana;
    const fields = [eth ? 'evm' : 'solana', 'source', 'interval', 'from', 'to', 'cursor'];
    if (!['spot', 'pacifica', 'phoenix', 'meteora', 'polymarket'].includes(source) || !wallet ||
      Object.entries(c.req.queries()).some(([k, v]) => !fields.includes(k) || v.length !== 1 || !v[0]) ||
      !utc(from) || !utc(to) || Date.parse(from) >= Date.parse(to)) return invalid();
    if (!(eth ? /^0x[\da-f]{40}$/i : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(wallet))
      return c.json({ error: eth ? 'Invalid evm address' : 'Invalid solana address', code: 'INVALID_ADDRESS' }, 400);
    const step = interval === '1d' ? 86400000 : 3600000;
    const start = Date.parse(from), end = Date.parse(to);
    if (!['1h', '1d'].includes(interval) || start % step || end % step)
      return invalid();
    if (!allowed(c)) return c.json({ error: 'Wallet summary rate limit exceeded', code: 'RATE_LIMITED' }, 429);
    const key = JSON.stringify([wallet, source, interval, from, to]);
    const saved = cursor ? pages.get(cursor) : null;
    if (cursor && (!saved || saved.key !== key || saved.expires <= Date.now()))
      return c.json({ error: 'Restart history', code: 'CURSOR_EXPIRED' }, 400);
    const lo = saved ? Number(saved.offset) : start;
    const hi = Math.min(end, lo + step * (interval === '1h' ? 744 : 366));
    const query: Query = {
      wallet, source: source as WalletHistorySource, from: lo, to: hi,
      interval: interval === '1d' ? '1d' : '1h', phoenix: options.historyPhoenix ?? phoenix(), io: options,
      signal: AbortSignal.timeout(14000),
    };
    const common = { source: query.source, from: iso(lo), to: iso(hi), asOf: iso(Date.now()) };
    try {
      const data = await readValues(query);
      const next = hi < end ? String(hi) : null;
      const nextCursor = next ? randomUUID() : null;
      if (next && nextCursor) {
        if (pages.size >= 2000) pages.delete(pages.keys().next().value!);
        pages.set(nextCursor, { key, offset: next, expires: Date.now() + 900000 });
      }
      const page: WalletValuePage = { ...common, ...data, nextCursor };
      return c.json(page);
    } catch {
      return c.json({ ...common, interval, points: [], nextCursor: null,
        coverage: 'unavailable', gaps: ['Source unavailable. Retry later.'] });
    }
  });
}
