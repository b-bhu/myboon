export type Kind = 'sentiment' | 'us-etf-flows';
type Sentiment = { observedAt: string; classification?: string; value: number; scale: string; priorChange?: number };
type Flow = { assetId: string; tradingDate: string; status: 'preliminary' | 'final' | 'closed' | 'missing';
  currency: 'USD'; netFlow: number | null; revision: number };
type Envelope = { provider: string; scope: string; attribution: string; asOf: string; updatedAt: string; stale: boolean };
export type Indicator = Envelope & ({ kind: 'sentiment'; items: Sentiment[] } | { kind: 'us-etf-flows'; items: Flow[] });

const text = (s: unknown): s is string => typeof s === 'string' && !!s.trim();
const date = (s: unknown) => text(s) && Number.isFinite(Date.parse(s));

export function decodeIndicator(kind: Kind, value: unknown): Indicator | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Envelope & { items: unknown[] };
  if (!text(data.provider) || !text(data.scope) || !text(data.attribution) || !date(data.asOf)
    || !date(data.updatedAt) || typeof data.stale !== 'boolean' || !Array.isArray(data.items)) return null;
  if (kind === 'sentiment') {
    const items = data.items as Sentiment[];
    if (!items.every(item => item && date(item.observedAt) && (item.classification == null || text(item.classification)) && text(item.scale) && Number.isFinite(item.value)
      && (item.priorChange == null || Number.isFinite(item.priorChange)))) return null;
    return { ...data, kind, items };
  }
  const reports = new Map<string, Flow>();
  for (const row of data.items as Flow[]) {
    if (!row || !text(row.assetId) || !date(row.tradingDate)
      || new Date(row.tradingDate).toISOString().slice(0, 10) !== row.tradingDate
      || row.currency !== 'USD' || !Number.isSafeInteger(row.revision) || row.revision < 0
      || !['preliminary', 'final', 'missing', 'closed'].includes(row.status)
      || (row.status === 'closed' || row.status === 'missing' ? row.netFlow !== null : !Number.isFinite(row.netFlow))) return null;
    const id = row.assetId + ':' + row.tradingDate;
    const old = reports.get(id);
    if (!old || row.revision > old.revision ||
      (row.revision === old.revision && row.status === 'final' && old.status === 'preliminary')) reports.set(id, row);
  }
  return { ...data, kind, items: [...reports.values()].sort((a,b) => b.tradingDate.localeCompare(a.tradingDate)) };
}
