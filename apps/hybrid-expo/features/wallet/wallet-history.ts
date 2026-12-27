import type {
  WalletEvent,
  WalletActivityEvent,
  WalletActivityPage,
  WalletHistorySource,
} from '@myboon/shared/wallet-summary';

export function walletWindow(days: number, now = Date.now()) {
  const end = Math.floor(now / 3600000) * 3600000;
  return { from: new Date(end - days * 86400000).toISOString(), to: new Date(end).toISOString() };
}
export function quantity(raw: string, decimals: number, signed = false) {
  if (typeof raw !== 'string' || !/^-?\d+$/.test(raw)) return '—';
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return '—';
  const value = raw.replace('-', '').padStart(decimals + 1, '0');
  const tail = decimals ? value.slice(-decimals).replace(/0+$/, '') : '';
  return (
    (raw.startsWith('-') ? '−' : signed ? '+' : '') +
    (decimals ? value.slice(0, -decimals) : value) +
    (tail ? '.' + tail : '')
  );
}
export function mergeHistory<T extends WalletEvent>(before: T[], page: T[]) {
  return [...new Map([...before, ...page].map((e) => [e.id, e])).values()].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id),
  );
}
export function monthWindows(month: Date, now = Date.now()) {
  const start = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
  const end = Math.min(new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime(), now);
  const windows = [];
  for (let to = end; to > start; ) {
    const from = Math.max(start, to - 30 * 86400000);
    windows.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    to = from;
  }
  return windows;
}
const nativeSol = 'solana:native:So11111111111111111111111111111111111111112';
export function assetName(key: string) {
  if (key === nativeSol) return 'SOL';
  if (key === 'solana:spl:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v') return 'USDC';
  return key.replace(/^solana:spl:/, '');
}
export function activityTitle(e: WalletActivityEvent) {
  return (
    e.action ??
    {
      unknown: 'Balance change',
      fee: 'Network fee',
      transfer: 'Transfer',
      swap: 'Swap',
      reward: 'Reward',
      internal: 'Internal',
    }[e.kind]
  );
}
// Keep conflicts until the source restarts. A repeated page cannot undo a disagreement.
type Fees = Map<string, WalletActivityEvent | null>;
export type ActivityPage = WalletActivityPage & {
  cursor?: string;
  earlier?: { events: WalletActivityEvent[]; fees: Fees };
  fees: Fees;
  observed: Fees;
};
export const feeUnavailable = 'Network fee unavailable';

function recordFee(fees: Fees, tx: string, event: WalletActivityEvent | null) {
  const previous = fees.get(tx);
  if (previous === undefined) fees.set(tx, event);
  else if (previous?.legs[0].deltaRaw !== event?.legs[0].deltaRaw) fees.set(tx, null);
}

export function mergeActivityPage(
  before: ActivityPage | undefined,
  page: WalletActivityPage,
  cursor?: string,
): ActivityPage {
  if (before && page.coverage === 'unavailable') {
    return { ...before, coverage: 'unavailable', gaps: [...new Set([...before.gaps, ...page.gaps])] };
  }
  // A retry replaces this cursor's rows. Keep only the prefix so retries don't retain stale details.
  const earlier = before && before.cursor !== cursor
    ? { events: before.events, fees: before.fees }
    : before?.earlier;
  const fees = new Map(earlier?.fees);
  const changes = page.events.filter((event) => {
    if (page.source !== 'spot') return event.kind !== 'fee';
    const feeId = typeof event.id === 'string' && event.id.endsWith(':fee') ? event.id.slice(0, -4) : undefined;
    if (event.kind !== 'fee' && !feeId) return true;
    const { tx, legs } = event;
    const leg = Array.isArray(legs) && legs.length === 1 ? legs[0] : undefined;
    const valid =
      event.kind === 'fee' &&
      event.status === 'confirmed' &&
      feeId === tx &&
      Array.isArray(event.sources) && event.sources.includes('Helius') &&
      leg?.assetKey === nativeSol &&
      leg.decimals === 9 &&
      typeof leg.deltaRaw === 'string' && /^-0*[1-9]\d*$/.test(leg.deltaRaw);
    if (typeof tx === 'string' && tx.trim()) recordFee(fees, tx, valid ? event : null);
    if (feeId && feeId !== tx) recordFee(fees, feeId, null);
    return false;
  });
  // Removed charges are no longer shown, but contradictions still matter until restart.
  const observed = new Map(before?.observed);
  for (const [tx, fee] of fees) recordFee(observed, tx, fee);
  for (const [tx, fee] of observed) if (!fee) fees.set(tx, null);
  return { ...page, events: mergeHistory(earlier?.events ?? [], changes), cursor, earlier, fees, observed };
}

export function activityHistory(pages: ActivityPage[]) {
  const rows = new Map<string, { event: WalletActivityEvent; source: WalletHistorySource }>();
  const fees: Fees = new Map();
  for (const page of pages) {
    for (const event of page.events) rows.set(event.id, { event, source: page.source });
    for (const [tx, fee] of page.fees) recordFee(fees, tx, fee);
  }
  for (const fee of fees.values()) {
    if (fee) rows.set(fee.id, { event: fee, source: 'spot' });
  }
  return { rows, fees };
}

export function activityReceipt(
  history: ReturnType<typeof activityHistory>,
  id: string | null,
  windows: { source: WalletHistorySource; id: string }[],
  pages: Record<string, ActivityPage>,
) {
  const row = id ? history.rows.get(id) : undefined;
  if (!row || row.event.status !== 'confirmed') return;
  const { event, source } = row;
  const signature = source !== 'polymarket' && event.kind !== 'fee' && event.tx?.trim() ? event.tx : undefined;
  const fee = signature ? history.fees.get(signature) : undefined;
  const incomplete = windows.some((w) =>
    (w.source === source || (signature && w.source === 'spot')) && pages[w.id]?.coverage !== 'complete',
  );
  const at = Date.parse(event.at);
  const feeGap = !!signature && windows.some((w) => {
    const page = pages[w.id];
    return w.source === 'spot' && page?.gaps.includes(feeUnavailable) &&
      Date.parse(page.from) <= at && at < Date.parse(page.to);
  });
  return { event, fee, unavailable: fee === null || (!fee && feeGap), incomplete };
}
export function activityQuery(search: string) {
  return [...new Set(search.toLowerCase().trim().split(/\s+/))].sort().join(' ');
}

export function activityMonth(date: Date) {
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function activityDays(events: WalletActivityEvent[], filter: string, search: string, hidden = false) {
  const days = new Map<string, WalletActivityEvent[]>();
  const months = new Map<number, string>();
  const query = activityQuery(search);
  const words = query ? query.split(' ') : [];
  for (const e of mergeHistory([], events)) {
    const trade = e.trade || e.kind === 'swap';
    const transfer = e.kind === 'transfer';
    if (e.status !== 'confirmed' || (filter === 'Trades' && !trade) || (filter === 'Transfers' && !transfer))
      continue;

    const date = new Date(e.at);
    if (words.length) {
      const month = date.getFullYear() * 12 + date.getMonth();
      if (!months.has(month)) months.set(month, activityMonth(date));
      const fields = [
        activityTitle(e),
        e.kind,
        trade ? 'Trades' : '',
        transfer ? 'Transfers' : '',
        e.venue,
        ...e.sources,
        months.get(month),
        ...e.legs.map((l) => assetName(l.assetKey)),
      ];
      if (!hidden) fields.push(e.executionId, e.tx, ...e.legs.map((l) => quantity(l.deltaRaw, l.decimals, true)));
      const text = fields.join(' ').toLowerCase();
      if (!words.every((word) => text.includes(word))) continue;
    }
    const day = date.toDateString();
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(e);
  }
  return days;
}
