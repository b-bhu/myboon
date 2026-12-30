import { PriceProvider, type CryptoPriceEvent, type CryptoTwapPriceEvent, type SecureClient } from '@polymarket/client';
import { client } from './catalog/client';
import { fetchSpot, fixedRound, freshSpot, type FixedRound } from './catalog/fastLifecycle';
import { contractRules, lifecycle } from './catalog/marketRules';
import { fixtureLabels } from './catalog/matchBrowser';
import { assetId, type Match } from './catalog/model';
import { roundState } from './catalog/rounds';
import { watchMarket, type MarketState } from './catalog/stream';
import { parseInspectionTarget } from './polymarket.navigation';
import { fresh, sameSubject, type AlertKind, type AlertSubject, type Reading } from './watchAlerts';

export type AlertContract = {
  sides: AlertSubject[];
  aliases?: AlertSubject[];
  cutoff: number | null;
  round?: Reading['round'];
  fixed?: FixedRound;
  checked: number;
  status: 'open' | 'closed' | 'paused';
};

// No league, slug or sibling fallbacks. A bookmark can outlive its contract.
export function alertContract(subject: AlertSubject, event: Match, root: Match, checked: number): AlertContract {
  const { target, title } = subject;
  const lines = event.markets.filter(m => m.id === target.marketId);
  const m = lines[0];
  if (!m || lines.length !== 1 || event.id !== target.eventId || root.id !== target.rootEventId ||
      root.parentEventId || (event.parentEventId ?? event.id) !== root.id ||
      m.version !== target.version || (event.version && event.version !== m.version) || (root.version && root.version !== m.version) ||
      m.conditionId?.toLowerCase() !== target.conditionId.toLowerCase()) throw Error('Market changed');
  const rules = contractRules(m, event, root);
  const labels = rules.sports && !rules.fast ? fixtureLabels(m) : undefined;
  const aliases: AlertSubject[] = [];
  const sides = (['yes', 'no'] as const).map((side, i) => {
    const actual = m.outcomes[side].label?.trim();
    const label = !rules.fast ? labels?.[i] || actual : /^(up|higher)$/i.test(actual) ? 'Up'
      : /^(down|lower)$/i.test(actual) ? 'Down' : actual;
    const identity = parseInspectionTarget({ ...target, side, assetId: assetId(m, side) });
    if (!identity || !actual || !label) throw Error('Outcome unavailable');
    const displayed = { target: identity, title, label, question: rules.question };
    // Old saves can retain the venue's "Under" while the current fixture shows
    // "Under 2.5". Only those two names for this exact line and asset qualify.
    if (labels && label !== actual) {
      const raw = { ...displayed, label: actual };
      const legacy = sameSubject(raw, subject);
      aliases.push(legacy ? displayed : raw);
      if (legacy) return raw;
    }
    return displayed;
  });
  if (!sides.some(side => sameSubject(side, subject)) || sides[0].target.assetId === sides[1].target.assetId ||
      sides[0].label === sides[1].label || !!target.roundSlug !== rules.fast) throw Error('Outcome changed');
  const fixed = rules.fast ? fixedRound(event) ?? undefined : undefined;
  let round: Reading['round'];
  if (rules.fast) {
    if (!fixed || fixed.row.link.roundSlug !== target.roundSlug) throw Error('Round changed');
    const { asset } = fixed.series;
    round = { asset, start: fixed.row.start, end: fixed.row.end, seriesId: fixed.series.id, reference: fixed.target,
      source: !fixed.target ? null : fixed.comparable ? 'binance' : chainlinkFeed(asset, fixed.source) ? 'chainlink' : null };
  }
  const phase = lifecycle(rules, null, checked);
  const closed = rules.closed || rules.final || rules.gameFinished ||
    (rules.cutoff != null && rules.cutoff <= checked) || (round != null && round.end <= checked);
  const open = phase === 'Open' && (!fixed || roundState(fixed.row, checked) === 'Live');
  return { sides, aliases, cutoff: rules.cutoff, checked, round, fixed, status: closed ? 'closed' : open ? 'open' : 'paused' };
}

export async function readAlertContract(subject: AlertSubject, signal: AbortSignal) {
  const checked = Date.now();
  const event = await client.fetchEvent({ id: subject.target.eventId }, { signal });
  const root = event.parentEventId ? await client.fetchEvent({ id: event.parentEventId }, { signal }) : event;
  return alertContract(subject, event, root, checked);
}

export type Input = { subject: AlertSubject; contract: AlertContract; kind: AlertKind };
function chainlinkFeed(asset: string, source?: string | null) {
  if (!source) return null;
  const root = '^https://data\\.chain\\.link/streams/' + asset + '-usd';
  if (new RegExp(root + '-twap-60s-streams/?(?:[?#]|$)', 'i').test(source)) return 'twap';
  if (new RegExp(root + '/?(?:[?#]|$)', 'i').test(source)) return 'spot';
  return null;
}
function reading({ subject, contract, kind }: Input, time: number, value: number, since: number, now: number) {
  const { round, cutoff, checked, status } = contract;
  const { target, label, title, question } = subject;
  const sample = { label, title, question, target, round, kind, cutoff, checked, time, value };
  return status === 'open' && contract.sides.some(side => sameSubject(side, subject)) && fresh(sample, now, since)
    ? sample : null;
}

export function probability(input: Input, stream: MarketState, since: number, now: number) {
  const { assetId: id, conditionId } = input.subject.target;
  const book = stream.books[id];
  const p = stream.prices[id];
  const time = stream.priceTimes?.[id];
  if (input.kind !== 'probability' || stream.status !== 'live' || stream.closed.includes(id) ||
      !book || book.invalid || book.stale || book.assetId !== id || book.conditionId?.toLowerCase() !== conditionId.toLowerCase() ||
      p == null || time == null) return null;
  return reading(input, time, Number((p * 100).toFixed(8)), Math.min(since, now - 15_000), now);
}

// Subscribe snapshots contain history. Only actual live updates from the
// contract's named feed qualify, including after a provider fallback.
export function chainlinkPrice(input: Input, event: CryptoPriceEvent | CryptoTwapPriceEvent, since: number, now: number) {
  const { round } = input.contract;
  const feed = round ? chainlinkFeed(round.asset, input.contract.fixed?.source) : null;
  if (input.kind !== 'price' || round?.source !== 'chainlink' || event.type !== 'update' || !feed ||
      event.payload.symbol !== round.asset.toLowerCase() + 'usd' || event.payload.source !== 'chainlink') return null;
  if (feed === 'twap') {
    if (event.topic !== 'prices.crypto.twap' || event.payload.windowSeconds !== 60) return null;
  } else if (event.topic !== 'prices.crypto' || event.payload.isCarriedForward) return null;
  return reading(input, event.payload.timestamp, Number(event.payload.value), Math.min(since, now - 15_000), now);
}

// One shared CLOB handle, one Chainlink handle and at most one public spot
// read per supported Binance pair. Input contracts can refresh in place.
export function watchAlertQuotes<T extends Input>(
  inputs: T[], secure: SecureClient | null, report: (input: T, sample: Reading | null, closed?: boolean) => void,
  since = Date.now(), unbatched = false,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const odds = inputs.filter(input => input.kind === 'probability');
  const prices = inputs.filter(input => input.kind === 'price');
  const chain = prices.filter(input => input.contract.round?.source === 'chainlink');
  const twap = chain.filter(input => chainlinkFeed(input.contract.round!.asset, input.contract.fixed?.source) === 'twap');
  const spot = chain.filter(input => chainlinkFeed(input.contract.round!.asset, input.contract.fixed?.source) === 'spot');
  const binance = prices.filter(input => input.contract.round?.source === 'binance');
  const lastPrice = new Map<T, number>();
  function publish(input: T, sample: Reading | null) {
    if (sample) {
      if (sample.time < (lastPrice.get(input) ?? 0)) return;
      lastPrice.set(input, sample.time);
    }
    report(input, sample);
  }
  let started = since;
  const ids = [...new Set(odds.map(i => i.subject.target.assetId))];
  const stop = ids.length ? watchMarket(ids, state => {
    if (signal.aborted) return;
    const now = Date.now();
    if (state.status !== 'live') started = now;
    for (const input of odds) report(input, probability(input, state, started, now),
      state.closed.includes(input.subject.target.assetId));
  }, { unbatched }) : undefined;
  const retries: ReturnType<typeof setTimeout>[] = [];
  function watchChain(group: T[], topic: 'prices.crypto' | 'prices.crypto.twap') {
    async function connect() {
      if (!secure || !group.length) return;
      const symbols = [...new Set(group.map(input => input.contract.round!.asset.toLowerCase() + 'usd'))];
      let connected = Date.now();
      try {
        const handle = await secure.subscribe([{
          topic, symbols, provider: PriceProvider.Chainlink,
          onSubscribed: () => {
            connected = Date.now();
            if (!signal.aborted) for (const input of group) report(input, null);
          },
        }]);
        const close = () => { void handle.close().catch(() => {}); };
        if (signal.aborted) return close();
        signal.addEventListener('abort', close, { once: true });
        try {
          for await (const event of handle) {
            if (signal.aborted) return;
            for (const input of group) {
              if (event.payload.symbol === input.contract.round!.asset.toLowerCase() + 'usd') {
                publish(input, chainlinkPrice(input, event, connected, Date.now()));
              }
            }
          }
        } finally {
          signal.removeEventListener('abort', close);
          if (!signal.aborted) close();
        }
      } catch { /* Leave the price unavailable until the actual source returns. */ }
      if (signal.aborted) return;
      for (const input of group) report(input, null);
      retries.push(setTimeout(connect, 10_000));
    }
    void connect();
  }
  watchChain(spot, 'prices.crypto');
  watchChain(twap, 'prices.crypto.twap');
  let poll: ReturnType<typeof setTimeout>;
  async function spots() {
    if (!binance.length) return;
    const symbols = new Set(binance.map(input => input.contract.round!.asset));
    await Promise.all([...symbols].map(async asset => {
      const group = binance.filter(input => input.contract.round!.asset === asset);
      const latest = group.reduce((a, b) => a.contract.round!.start > b.contract.round!.start ? a : b);
      const tick = await fetchSpot(latest.contract.fixed!, signal).catch(() => null);
      if (signal.aborted) return;
      const now = Date.now();
      for (const input of group) {
        const current = freshSpot(input.contract.fixed!.row, tick, now);
        publish(input, current ? reading(input, current.t, current.p, since, now) : null);
      }
    }));
    if (!signal.aborted) poll = setTimeout(spots, 4000);
  }
  void spots();
  return () => { controller.abort(); clearTimeout(poll); retries.forEach(clearTimeout); stop?.(); };
}
