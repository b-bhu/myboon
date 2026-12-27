import { assetId, open, searchCatalog, type Market } from '@/features/polymarket/catalog/catalog';
import { client } from '@/features/polymarket/catalog/client';
import { shortcutFilters } from '@/features/polymarket/catalog/config';

const assets = shortcutFilters.assets;
const priceSlug = new RegExp('^(' + assets.join('|').toLowerCase() + ')-above-[a-z0-9-]+$');
const labelPrefix = new RegExp('^Will the price of (' + assets.join('|') + ') be above ');

function parseMarket(market: Market, now: number) {
  const { slug, question, metrics, outcomes } = market;
  if (!open(market) || !slug || !priceSlug.test(slug) || !question?.trim()) return;
  const end = Date.parse(market.state.endDate ?? '');
  const volume = Number(metrics.volumeNum ?? metrics.volume);
  const liquidity = Number(metrics.liquidityNum ?? metrics.liquidity);
  if (!(end > now && volume > 0 && liquidity > 0)) return;

  // SDK keys represent array slots. Follow the labels even if No comes first.
  const yesSide = outcomes.yes.label === 'Yes' ? 'yes' : 'no';
  const noSide = yesSide === 'yes' ? 'no' : 'yes';
  if (outcomes[yesSide].label !== 'Yes' || outcomes[noSide].label !== 'No') return;
  const yes = Number(outcomes[yesSide].price);
  const no = Number(outcomes[noSide].price);
  const yesToken = assetId(market, yesSide);
  const noToken = assetId(market, noSide);
  if (!(yes > 0 && yes < 1 && no > 0 && no < 1) || !yesToken || !noToken || yesToken === noToken) return;
  return {
    id: 'polymarket:' + slug, slug, end, yes, no, volume, yesToken, noToken,
    volume24h: Number(metrics.volume24hr ?? 0),
    label: question.replace(labelPrefix, '$1 above '),
  };
}

export type Prediction = NonNullable<ReturnType<typeof parseMarket>>;

function byInterest(a: Prediction, b: Prediction) {
  return b.volume24h - a.volume24h || b.volume - a.volume || a.slug.localeCompare(b.slug);
}

export async function loadPredictions(ids: readonly string[], signal: AbortSignal) {
  const now = Date.now();
  const results = await Promise.allSettled(assets.map(async asset => {
    // Full SDK search results already include every threshold in a daily event.
    const { events } = await searchCatalog(asset + ' above', { signal, pageSize: 10 });
    const event = events
      .filter(row => row.title?.startsWith(asset + ' above ') && !row.title.includes(' ET?')
        && Date.parse(row.schedule.endDate ?? '') >= now + shortcutFilters.minimumLeadMs)
      .sort((a, b) => Date.parse(a.schedule.endDate!) - Date.parse(b.schedule.endDate!))[0];
    return (event?.markets ?? [])
      .map(raw => parseMarket(raw, now))
      .filter((row): row is Prediction => !!row && row.slug.startsWith(asset.toLowerCase() + '-'))
      .sort(byInterest);
  }));

  const rows = new Map<string, Prediction>();
  const saved = new Set(ids.filter(id => id.startsWith('polymarket:')));
  for (const result of results) {
    if (result.status !== 'fulfilled' || !result.value.length) continue;
    // Keep a range of assets and prefer contested thresholds over near-certainties.
    const best = result.value.find(row => row.yes >= 0.1 && row.yes <= 0.9) ?? result.value[0];
    rows.set(best.id, best);
    for (const row of result.value) if (saved.has(row.id)) rows.set(row.id, row);
  }

  // An older pin can still trade after the featured event or threshold changes.
  const missing = [...saved].filter(id => !rows.has(id))
    .map(id => id.slice('polymarket:'.length)).filter(slug => priceSlug.test(slug)).slice(0, shortcutFilters.maxRestores);
  if (!signal.aborted) await Promise.allSettled(missing.map(async slug => {
    const row = parseMarket(await client.fetchMarket({ slug }, { signal }), now);
    if (row?.slug === slug) rows.set(row.id, row);
  }));

  // Use both fresh midpoints together or keep the paired event odds.
  if (!signal.aborted && rows.size) {
    const tokens = [...rows.values()].flatMap(row => [{ assetId: row.yesToken }, { assetId: row.noToken }]);
    const prices = await client.fetchMidpoints(tokens, { signal, timeout: 3000 }).catch(() => null);
    for (const row of rows.values()) {
      const yes = Number(prices?.[row.yesToken]);
      const no = Number(prices?.[row.noToken]);
      if (yes > 0 && yes < 1 && no > 0 && no < 1) {
        row.yes = yes;
        row.no = no;
      }
    }
  }

  const markets = [...rows.values()].filter(row => row.end > Date.now()).sort(byInterest);
  const error = !markets.length ? 'Polymarket questions unavailable'
    : results.some(result => result.status === 'rejected') ? 'Some questions unavailable' : undefined;
  return { markets, error };
}
