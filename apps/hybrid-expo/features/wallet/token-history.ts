import type { MarketHistory } from '@myboon/shared/market-data';

export const periods = ['1D', '1W', '1M', '3M', '1Y', 'All'] as const;
export type Period = (typeof periods)[number];
export const SOL_ADDRESS = 'So11111111111111111111111111111111111111112';
export type Sample = { time: number; value: number | null };

export function historyWindow(period: Period, now: number, page = 0) {
  const days = { '1D': 1, '1W': 7, '1M': 30, '3M': 90, '1Y': 365, All: 365 }[period];
  const interval = days <= 30 ? '1h' : '1d';
  const step = interval === '1h' ? 3600000 : 86400000;
  const count = (days * 86400000) / step;
  const end = Math.floor(now / step) * step - page * count * step;
  return { interval, step, count, end, start: end - count * step } as const;
}

// Market history excludes the lower bound. A period return needs the close
// at the start of the period as well as the closes inside it.
export function comparisonWindow(period: Period, now: number) {
  const window = historyWindow(period, now);
  return { ...window, start: window.start - window.step, count: window.count + 1 };
}

function validClose(value?: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0;
}

export function periodChange(data: Sample[] | undefined, sample: Sample | undefined) {
  const base = data?.[0]?.value;
  const target = sample?.value;
  if (!data || !validClose(base) || !validClose(target)) return null;
  // The baseline alone does not establish a flat return.
  if (!data.some((point, i) => i > 0 && validClose(point.value))) return null;
  const percent = (target / base - 1) * 100;
  return Number.isFinite(percent) ? percent : null;
}

export function tokenInstrument(address: string, native: boolean) {
  if (native && address === SOL_ADDRESS) return 'coin:solana';
  // SPL mints are base58 public keys. A native row with a mismatched address
  // is not a verified market instrument and must not borrow another series.
  return !native && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ? 'solana:token:' + address : null;
}

export function marketPath(instrument: string, window: ReturnType<typeof historyWindow>) {
  return (
    '/market/history?' +
    new URLSearchParams({
      instrument,
      interval: window.interval,
      currency: 'USD',
      from: new Date(window.start).toISOString(),
      to: new Date(window.end).toISOString(),
    })
  );
}

// Public candles are close-stamped (from,to]. Sparse series retain empty slots.
export function marketGrid(
  data: MarketHistory | null,
  instrument: string,
  window: ReturnType<typeof historyWindow>,
): Sample[] {
  const prices = new Map<number, number>();
  if (data?.instrument === instrument && data.currency === 'USD' && data.interval === window.interval) {
    for (const point of data.points)
      if (validClose(point.close)) prices.set(Date.parse(point.time), point.close);
  }
  return Array.from({ length: window.count }, (_, i) => {
    const time = window.start + (i + 1) * window.step;
    return { time, value: prices.get(time) ?? null };
  });
}
