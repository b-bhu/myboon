import type { Holding } from '@myboon/shared/wallet-summary';
import { USDC, type assetOwnership } from '../asset-ownership';
import { polymarketCash } from '../asset-sources';
import { SPOT_DUST_USD } from '../app-view/spot-token-list';
import { SOL_ADDRESS } from '../token-history';
import type { WalletProtocolId } from '../wallet.types';

export const names = {
  spot: 'Solana',
  phoenix: 'Phoenix',
  meteora: 'Meteora',
  pacifica: 'Pacifica',
  polymarket: 'Polymarket',
};
export const colors = {
  spot: '#06D6A0',
  phoenix: '#ff995b',
  meteora: '#9d89ff',
  polymarket: '#5b9aff',
};

export function tokenName(h: Holding) {
  return h.kind === 'native'
    ? 'SOL'
    : h.mint === SOL_ADDRESS
      ? 'Wrapped SOL'
      : h.symbol || h.mint.slice(0, 6);
}

export function tokenLabel(item: Holding) {
  const name = tokenName(item);
  if (polymarketCash(item)) return name + ' · Polymarket';
  if (item.kind === 'native') return name;
  return name + ' · ' + item.mint.slice(0, 4) + '…' + item.mint.slice(-4);
}

function tokenColor(item: Holding) {
  if (item.kind === 'native') return '#a991ff';
  if (item.mint === USDC) return '#58aaff';
  if (polymarketCash(item)) return '#55d8ef';
  if (item.mint === 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN') return '#00d6ad';
  const hash = [...item.assetKey].reduce((h, c) => (31 * h + c.charCodeAt(0)) >>> 0, 0);
  return ['#f78ead', '#77d6be', '#ebaa62'][hash % 3];
}

export type AssetPage = { dust: boolean; count: number };
export const initialPage: AssetPage = { dust: false, count: 6 };
export function tokenPage(items: Holding[], { dust, count }: AssetPage) {
  const filtered: Holding[] = [];
  const small: Holding[] = [];
  for (const item of items) {
    const show = dust || item.valueUsd === null || Number(item.valueUsd) >= SPOT_DUST_USD;
    (show ? filtered : small).push(item);
  }
  filtered.sort((a, b) => Number(b.valueUsd) - Number(a.valueUsd));
  return { visible: filtered.slice(0, count), more: filtered.slice(count), small };
}

type Mark = { id: string; name: string; color: string; value: number };
export type Segment = Mark & { index: number; start: number; end: number; share: string };
export type Allocation = {
  focus: string | null;
  pinned: string | null;
  toggle: (id: string) => void;
  pressKey: (id: string) => string;
  segments: ReadonlyMap<string, Segment>;
};
const positive = (value: number | null): value is number =>
  value != null && Number.isFinite(value) && value > 0;

function project(marks: Mark[]) {
  const total = marks.reduce((sum, mark) => sum + mark.value, 0);
  const segments = new Map<string, Segment>();
  let cumulative = 0;
  for (const mark of marks) {
    const start = cumulative / total;
    cumulative += mark.value;
    const percent = (mark.value / total) * 100;
    const share = percent < 0.05 ? '<0.1%' : percent.toFixed(1) + '%';
    segments.set(mark.id, { ...mark, index: segments.size, share, start, end: cumulative / total });
  }
  return segments;
}

export function protocolSegments(rows: { id: WalletProtocolId; value: number | null }[]) {
  return project(rows.flatMap(({ id, value }) =>
    id !== 'pacifica' && positive(value) ? [{ id, name: names[id], color: colors[id], value }] : [],
  ));
}

// Splitting out cash changes what the remaining position represents, even
// when the venue and its marked total are unchanged. Don't key on display copy.
export function residualId(model: ReturnType<typeof assetOwnership> | null, id: WalletProtocolId) {
  const split = (id === 'phoenix' || id === 'polymarket') &&
    model?.assets.some((asset) => asset.sources.some((source) => source.id === id));
  return split ? id + ':positions' : id;
}

export function assetSegments(model: ReturnType<typeof assetOwnership> | null, page: AssetPage) {
  const tokens = tokenPage(model?.assets.map(({ item }) => item) ?? [], page);
  const marks: Mark[] = [];
  for (const item of tokens.visible) {
    const value = Number(item.valueUsd);
    if (positive(value)) marks.push({ id: item.assetKey, name: tokenLabel(item), color: tokenColor(item), value });
  }
  function group(id: string, name: string, color: string, items: Holding[]) {
    let value = 0;
    for (const item of items) {
      const mark = Number(item.valueUsd);
      if (positive(mark)) value += mark;
    }
    if (value) marks.push({ id, name, color, value });
  }
  group('more', 'More tokens', '#77d6be', tokens.more);
  group('small', 'Tokens under $1', '#ebaa62', tokens.small);
  for (const { id, usd, reason } of model?.residuals ?? []) {
    if (id === 'pacifica' || !positive(usd)) continue;
    const color = id === 'meteora' ? '#ff995b' : colors[id];
    marks.push({ id: residualId(model, id), name: names[id] + ' · ' + reason, value: usd, color });
  }
  return { tokens, segments: project(marks) };
}

export function valueTarget(allocation: Allocation | undefined, id: string, label?: string) {
  const segment = allocation?.segments.get(id);
  if (!segment) return;
  return {
    accessibilityLabel: [label ?? 'Explore ' + segment.name, segment.share + ' of known value'].join(', '),
    accessibilityState: { selected: allocation?.pinned === id },
    onPress: () => allocation?.toggle(id),
  };
}
