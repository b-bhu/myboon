import type { EventRow } from './contract';

type Fill = Extract<EventRow, { type: 'fill' }>;
export type HistoryItem = {
  row: EventRow;
  opening?: Fill;
  fee?: string;
  openingFee?: string;
  afterFees?: string;
};

// API amounts are signed USD to six decimals. Rebates are already positive.
function micros(value: string) {
  const [whole, frac = ''] = value.replace(/^-/, '').split('.');
  return BigInt(whole + frac.padEnd(6, '0')) * (value.startsWith('-') ? -1n : 1n);
}
function amount(value: bigint) {
  const digits = (value < 0n ? -value : value).toString().padStart(7, '0');
  return (value < 0n ? '-' : '') + digits.slice(0, -6) + '.' + digits.slice(-6);
}

export function historyItems(rows: EventRow[], done: boolean) {
  const fees = new Map<string, Extract<EventRow, { type: 'trading_fee' }>[]>();
  const folded = new Set<string>();
  const items = new Map<string, HistoryItem>();
  const previous = new Map<string, Fill>();
  const ties = new Set<string>();
  const key = (r: Fill) => r.symbol + ':' + r.subaccountIndex;
  const seen = new Set<string>();
  const tail = rows.at(-1)?.timestamp;
  for (const r of rows) {
    if (r.type === 'trading_fee') fees.set(r.fillId, [...(fees.get(r.fillId) ?? []), r]);
    if (r.type === 'fill') {
      const stamp = key(r) + ':' + r.timestamp;
      if (seen.has(stamp)) ties.add(stamp);
      seen.add(stamp);
    }
  }
  for (const row of rows) {
    const item: HistoryItem = { row };
    items.set(row.id, item);
    if (row.type !== 'fill') continue;
    const charges = fees.get(row.id);
    const fee = charges?.[0];
    if (
      fee &&
      charges?.length === 1 &&
      fee.symbol === row.symbol &&
      fee.timestamp === row.timestamp &&
      fee.subaccountIndex === row.subaccountIndex &&
      fee.impactUsd !== null
    ) {
      item.fee = fee.impactUsd;
      folded.add(fee.id);
    }
    // Only collapse adjacent single-fill round trips. Same-time executions
    // have no reliable order. Keep partial fills, increases and flips separate.
    const market = key(row);
    const close = previous.get(market);
    previous.set(market, row);
    if (
      row.action !== 'open' ||
      close?.action !== 'close' ||
      row.timestamp >= close.timestamp ||
      row.to !== close.from ||
      !row.to ||
      row.side === close.side ||
      row.quantity !== close.quantity ||
      ties.has(market + ':' + row.timestamp) ||
      ties.has(market + ':' + close.timestamp) ||
      (!done && row.timestamp === tail)
    )
      continue;
    const pair = items.get(close.id)!;
    if ((charges && item.fee === undefined) || (fees.has(close.id) && pair.fee === undefined)) continue;
    const values = [close.impactUsd, row.impactUsd, item.fee ?? '0', pair.fee ?? '0'];
    if (!values.every((v): v is string => v != null && /^-?\d+(?:\.\d{1,6})?$/.test(v))) continue;
    pair.opening = row;
    pair.openingFee = item.fee;
    pair.afterFees = amount(values.reduce((n, v) => n + micros(v), 0n));
    folded.add(row.id);
  }
  return [...items.values()].filter((item) => !folded.has(item.row.id));
}
