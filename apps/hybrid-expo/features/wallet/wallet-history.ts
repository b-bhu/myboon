import type { WalletEvent, WalletActivityEvent } from '@myboon/shared/wallet-summary';

export function walletWindow(days: number, now = Date.now()) {
  const end = Math.floor(now / 3600000) * 3600000;
  return { from: new Date(end - days * 86400000).toISOString(), to: new Date(end).toISOString() };
}
export function quantity(raw: string, decimals: number, signed = false) {
  if (!/^-?\d+$/.test(raw) || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) return '—';
  const value = raw.replace('-', '').padStart(decimals + 1, '0');
  const tail = decimals ? value.slice(-decimals).replace(/0+$/, '') : '';
  return (
    (raw.startsWith('-') ? '−' : signed ? '+' : '') +
    (decimals ? value.slice(0, -decimals) : value) +
    (tail ? '.' + tail : '')
  );
}
export function mergeHistory(before: WalletEvent[], page: WalletEvent[]) {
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
export function assetName(key: string) {
  if (key === 'solana:native:So11111111111111111111111111111111111111112') return 'SOL';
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
export function matchingFee(event: WalletActivityEvent, events: WalletActivityEvent[]) {
  if (!event.tx || event.kind === 'fee' || event.status !== 'confirmed') return undefined;
  return events.find(
    (fee) => fee.status === 'confirmed' && fee.kind === 'fee' && fee.tx === event.tx && fee.id !== event.id,
  );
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
  for (const e of mergeHistory([], events) as WalletActivityEvent[]) {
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
