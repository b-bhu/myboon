import { useRouter } from 'expo-router';
import type { SecureClient } from '@polymarket/client';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, findNodeHandle, Pressable, ScrollView, StyleSheet, Text,
  useWindowDimensions, View,
} from 'react-native';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { SaveButton } from './WatchSave';
import { semantic, tokens } from '@/theme';
import { readVenueAccess } from './accessReads';
import { MarketRules, TicketRules, useRuleEvidence } from './MarketRules';
import { fastAssets } from './catalog/config';
import {
  fetchSpot, fetchSpotHistory, findLiveRound, fixedRound, phaseAt, refreshFixedRound, roundOrders, roundPositions,
  roundQuote, type FixedRound,
} from './catalog/fastLifecycle';
import { roundClock, roundState } from './catalog/rounds';
import { useSelectionHistory } from './catalog/selectionHistory';
import { CycleChart } from './components/CycleChart';
import { MultiLineChart } from './components/MultiLineChart';
import { OrderbookView } from './components/OrderbookView';
import { OrderComposerSheet } from './components/OrderComposerSheet';
import { inspectMarket, inspectRound, type RoundLink } from './inspection';
import { buildExecutableBuyQuote } from './orderbookQuote';
import type { PolymarketInspectionTarget } from './polymarket.navigation';
import { ownedPositionHref } from './position/positionLink';
import { useRoundClock, useRoundRead } from './useFixedRound';
import { usePolymarketMarketStream } from './usePolymarketMarketStream';

type Target = RoundLink | PolymarketInspectionTarget;
const preview = { blocking: true, title: 'Preview only', message: 'You can review this pick. No order will be placed.' };
const price = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const percent = (value: number) => Number((value * 100).toFixed(2));
const utc = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const windowText = (start: number, end: number) =>
  utc(start) + ' – ' + (utc(start).slice(0, 10) === utc(end).slice(0, 10) ? utc(end).slice(11) : utc(end)) + ' UTC';

function Link({ label, press }: { label: string; press: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} style={s.link} onPress={press}>
    <Text style={s.action}>{label}</Text>
  </Pressable>;
}

function Loading({ label }: { label: string }) {
  return <ActivityIndicator accessibilityLabel={label} color={tokens.colors.accent} />;
}

export function FixedRoundDetail({ target, slug }: { target: Target; slug?: string }) {
  const read = useRoundRead('link', () => 'upId' in target ? inspectRound(target) : inspectMarket(target, slug));
  const result = read.value;
  const initial = result?.fixedEvent && fixedRound(result.fixedEvent);
  if (initial) return <Round initial={initial} selected={'assetId' in target ? target.assetId : initial.row.link.upId} />;
  return <ScrollView contentContainerStyle={s.content}>
    {read.loading ? <Loading label="Checking round" />
      : result?.round ? <>
        <Text style={s.heading}>{result.eventTitle}</Text>
        <Text style={s.meta}>{windowText(result.round.start, result.round.end)}</Text>
        <Text style={s.label}>{result.outcome}</Text>
        <Text style={s.meta}>View only</Text>
      </> : <Text accessibilityRole="header" style={s.heading}>
        {read.failed ? 'Couldn’t load round' : 'Round unavailable'}
      </Text>}
    {!read.loading && <Link label="Try again" press={read.retry} />}
  </ScrollView>;
}

function Holdings({ initial, scope }: { initial: FixedRound; scope: string | null }) {
  const { client, tradingAddress } = usePolymarketWallet();
  const owner = tradingAddress?.toLowerCase();
  return owner && client && client.account.wallet.toLowerCase() === owner
    ? <RoundAccount key={owner} {...{ owner, client, initial, scope }} /> : null;
}

function RoundAccount({ owner, client, initial, scope }: {
  client: SecureClient; owner: string; initial: FixedRound; scope: string | null;
}) {
  const router = useRouter();
  const positions = useRoundRead(scope, signal => roundPositions(client, owner, initial, signal), 30_000);
  const orders = useRoundRead(scope, signal => roundOrders(client, owner, initial, signal), 30_000);
  if (!scope) return null;
  const { link } = initial.row;
  const name = (id: string) => id === link.upId ? 'Up' : 'Down';
  const loading = positions.loading || orders.loading;
  if (!loading && !positions.failed && !orders.failed && !positions.value?.length && !orders.value?.length) return null;
  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.label}>Your round</Text>
    {loading && <Loading label="Checking your positions and orders" />}
    {(positions.failed || orders.failed) && <Text style={s.meta}>Last read may be stale.</Text>}
    {positions.failed && <Link label="Retry positions" press={positions.retry} />}
    {positions.value?.map(p => <Link key={p.asset} label={name(p.asset) + '   ' + p.size + ' shares'}
      press={() => router.push(ownedPositionHref({ conditionId: link.conditionId, asset: p.asset, proxyWallet: owner }))} />)}
    {orders.failed && <Link label="Retry orders" press={orders.retry} />}
    {orders.value?.map(o => <Text key={o.id} style={s.meta}>{name(o.asset)}   {o.side}   {orders.checked ? o.status : 'Checking status'}</Text>)}
    {!!orders.value?.length && <Link label="Review orders in Profile"
      press={() => router.push({ pathname: '/', params: { openApp: 'polymarket' } })} />}
  </View>;
}

function Round({ initial, selected }: { initial: FixedRound; selected: string }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [panel, setPanel] = useState<'Price' | 'Odds' | 'Order book'>('Price');
  const [asset, setAsset] = useState(selected);
  const [rules, setRules] = useState(false);
  const [historyAttempt, retryHistory] = useState(0);
  const [amount, setAmount] = useState('0');
  const [bookAttempt, refreshBook] = useState(0);
  const [draft, setDraft] = useState<{ id: string; session: number; target: number | null; price: number }>();
  const trigger = useRef<View>(null);
  const { now, active, session } = useRoundClock(initial.row);
  const { start, end, link } = initial.row;
  const phase = phaseAt(initial.row, now);
  const scope = active ? session + ':' + phase : null;
  const ended = phase === 'after';
  const reference = useRoundRead(scope, signal => refreshFixedRound(initial, signal), 15_000, initial);
  const round = reference.value ?? initial;
  const evidence = useRuleEvidence(round.evidence, rules);
  const access = useRoundRead(round.restricted && phase === 'during' ? scope : null,
    () => readVenueAccess(null, null), 20_000);
  const allowedAt = (at: number) => access.value?.fresh === true && access.value.venue === 'open' &&
    access.checked != null && at >= access.checked && at - access.checked < 30_000;
  const spot = useRoundRead(phase === 'during' ? scope : null, signal => fetchSpot(initial, signal), 4_000);
  const chart = useRoundRead(phase === 'before' ? null : scope, (signal, at) => fetchSpotHistory(initial, signal, at),
    ended ? undefined : 60_000);
  const next = useRoundRead(ended ? scope : null, (signal, at) => findLiveRound(initial, signal, at), 15_000);
  const stream = usePolymarketMarketStream([link.upId, link.downId], {
    conditionId: link.conditionId, enabled: active && phase === 'during' && round.row.active, refreshKey: bookAttempt,
  });
  const side = asset === link.upId ? 'Up' : 'Down';
  const quoteFor = (id: string, at: number) => roundQuote(round, stream, id, at, reference.checked,
    spot.checked == null ? null : spot.value ?? null, allowedAt(at));
  const selectedQuote = quoteFor(asset, now);
  const quote = evidence.allow(now) ? selectedQuote : { ...selectedQuote, price: null };
  const odds = useSelectionHistory(panel === 'Odds' ? [asset] : [], '5m',
    quote.book ? stream.prices : {}, historyAttempt);
  const line = (odds.lines[0] ?? []).filter(point => point.t * 1000 >= start && point.t * 1000 < end && point.t * 1000 <= now);
  const points = chart.value ?? [];
  const current = quote.current;
  const ticks = current && current.t > (points.at(-1)?.t ?? 0) ? [...points, current] : points;
  const approved = draft && draft.session === session && draft.target === round.target && draft.id === asset &&
    quote.price != null && quote.book;
  const execution = approved && buildExecutableBuyQuote(approved, Number(amount));
  const close = () => {
    setDraft(undefined);
    requestAnimationFrame(() => {
      trigger.current?.focus();
      const tag = findNodeHandle(trigger.current);
      if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  };
  useEffect(() => {
    if (draft && !approved) close();
  }, [approved, draft]);
  const state = roundState(round.row, now);
  const stale = reference.failed || (phase === 'during' && (!quote.verified || !quote.current));
  const live = state === 'Live' && !stale && !!quote.book;
  const chartWidth = width - 2 * tokens.spacing.lg;
  const nextRound = next.checked != null && next.value && roundState(next.value, now) === 'Live' &&
    roundState(next.value, Date.now()) === 'Live' ? next.value : null;
  const inReview = evidence.status === 'Proposed' || evidence.status === 'Disputed' || evidence.status === 'Resolved';
  const heading = inReview ? evidence.status : ended ? 'Awaiting result'
    : live ? 'Live' : state === 'Live' ? 'Checking prices' : state;
  return <>
    <ScrollView contentContainerStyle={s.content}>
      <View style={s.row}>
        <Text style={[s.action, s.flex]}>{fastAssets[round.series.asset]}   {round.series.interval}</Text>
        <Text style={s.meta}>{heading}</Text>
        {round.version && <SaveButton selection={{
          title: round.question, question: round.question, label: side, category: 'Crypto', series: round.series,
          probability: quote.probability, target: {
            rootEventId: round.row.id, eventId: round.row.id, marketId: round.marketId, version: round.version,
            assetId: asset, conditionId: link.conditionId, roundSlug: link.roundSlug,
            side: (asset === link.upId) === round.upFirst ? 'yes' : 'no',
          },
        }} />}
      </View>
      <Text accessibilityRole="header" style={s.heading}>{round.question}</Text>
      <Text style={s.meta}>{windowText(start, end)}</Text>
      {!ended && (state === 'Upcoming' || state === 'Live') &&
        <Text style={s.figure}>{roundClock(round.row, now)}</Text>}
      {ended && evidence.winner && <Text style={s.action}>Polymarket result   {evidence.winner + ' won'}</Text>}
      {ended && evidence.payouts && !evidence.winner && <Text style={s.action}>Split payout</Text>}
      {ended && evidence.status === 'Resolved' && round.final != null &&
        <Text style={s.label}>Polymarket final   {price(round.final)}</Text>}
      {evidence.read === 'failed' && !rules && <Link label="Retry resolution" press={evidence.retry} />}
      {(reference.failed || (!reference.loading && !ended && (round.target == null || (phase === 'during' && !quote.verified)))) && <>
        <Text accessibilityLiveRegion="polite" style={s.meta}>
          {reference.failed ? 'Couldn’t refresh this round. Showing last known data.' :
            round.target == null ? 'Polymarket hasn’t published a target.' : 'Reference is stale.'}
        </Text>
        <Link label="Refresh round" press={reference.retry} />
      </>}
      {ended && (nextRound ? <Link label="Open live round" press={() => {
        if (roundState(nextRound, Date.now()) === 'Live') {
          router.push({ pathname: '/markets/polymarket/updown', params: nextRound.link });
        } else next.retry();
      }} /> : next.loading ? <Loading label="Checking live round" /> : <>
        <Text style={s.meta}>{next.failed ? 'Couldn’t load live round.' : 'No live round listed.'}</Text>
        <Link label="Check live round" press={next.retry} />
      </>)}
      <View style={s.row} accessibilityRole="tablist">
        {(['Price', 'Odds', 'Order book'] as const).map(name => <Pressable key={name} accessibilityRole="tab"
          accessibilityLabel={name} accessibilityState={{ selected: panel === name }}
          style={[s.tab, panel === name && s.active]} onPress={() => setPanel(name)}>
          <Text style={s.label}>{name}</Text>
        </Pressable>)}
      </View>
      <View style={s.row} accessibilityRole="tablist">
        {[link.upId, link.downId].map((id, i) => {
          const chance = quoteFor(id, now).probability;
          const label = i === 0 ? 'Up' : 'Down';
          return <Pressable key={id} accessibilityRole="tab" accessibilityLabel={'Inspect ' + label}
            accessibilityState={{ selected: id === asset }} accessibilityValue={{ text: chance == null ? 'No odds' : percent(chance) + '%' }}
            style={[s.tab, asset === id && s.selected]} onPress={() => setAsset(id)}>
            <Text style={[s.label, { color: i ? semantic.sentiment.negative : semantic.sentiment.positive }]}>{label}</Text>
            <Text style={s.meta}>{chance != null ? percent(chance) + '% chance' : 'No odds'}</Text>
          </Pressable>;
        })}
      </View>
      {panel === 'Price' ? <>
        <Text style={s.meta}>Price to beat from Polymarket</Text>
        <Text style={s.figure}>{round.target != null ? price(round.target) : 'Unavailable'}</Text>
        {phase !== 'before' && <>
          <Text style={s.meta}>Indicative Binance {round.symbol}</Text>
          {current && <Text style={s.figure}>{price(current.p)}</Text>}
          {current && <Text style={s.meta}>{new Date(current.t).toISOString().slice(11, 19)} UTC</Text>}
          {quote.difference != null && <Text style={s.action}>Difference   {price(quote.difference)}</Text>}
          {phase === 'during' && !current && (spot.loading ? <Loading label="Checking spot" /> : <>
            <Text style={s.meta}>{spot.failed ? 'Spot feed unavailable.' : 'No recent spot price.'}</Text>
            <Link label="Refresh spot" press={spot.retry} />
          </>)}
          {ticks.length > 1 && <CycleChart previous={[]} current={ticks} roundStart={start} roundEnd={end}
            width={chartWidth} targetPrice={round.comparable && !reference.failed ? round.target : null} formatPrice={price} />}
          {chart.loading ? <Loading label="Loading price history" /> : chart.failed || !ticks.length ? <>
            <Text style={s.meta}>{chart.failed ? 'Couldn’t load price history.' : 'No trades recorded for this window.'}</Text>
            <Link label="Reload price history" press={chart.retry} />
          </> : null}
        </>}
      </> : panel === 'Odds' ? <>
        <Text style={s.meta}>Polymarket share probability   {side}</Text>
        {odds.loading ? <Loading label="Checking odds history" /> : line.length ?
          <MultiLineChart key={asset} series={[{ points: line, label: side,
            color: side === 'Up' ? semantic.sentiment.positive : semantic.sentiment.negative }]} width={chartWidth} height={180} />
          : <>
            <Text style={s.meta}>{odds.failed ? 'Couldn’t load odds.' : 'No odds history for this window.'}</Text>
            <Link label="Retry odds" press={() => retryHistory(n => n + 1)} />
          </>}
      </> : <OrderbookView book={quote.book} loading={stream.status === 'connecting'} stale={stream.status === 'degraded'}
        selected={{ assetId: asset, conditionId: link.conditionId }}
        retry={phase === 'during' ? () => refreshBook(value => value + 1) : undefined} />}
      {phase === 'during' && !quote.book && <Text style={s.meta}>
        {stream.status === 'degraded' ? 'Order book is stale. Reconnecting…' : 'No verified price for this side.'}
      </Text>}
      {round.restricted && phase === 'during' && !allowedAt(now) && (access.loading ?
        <Loading label="Checking regional availability" /> : <>
          <Text style={s.meta}>{access.value?.venue === 'restricted' && !access.failed ?
            'Entry is unavailable in this region.' : 'Couldn’t verify regional availability.'}</Text>
          <Link label="Check availability" press={access.retry} />
        </>)}
      <Pressable accessibilityRole="button" accessibilityLabel="How this round settles" accessibilityState={{ expanded: rules }}
        onPress={() => setRules(value => !value)} style={[s.row, s.section]}>
        <Text style={[s.flex, s.label]}>How this round settles</Text>
        <Text style={s.action}>{rules ? 'Hide' : 'Show'}</Text>
      </Pressable>
      {rules && <MarketRules evidence={evidence} stale={reference.failed} />}
      <Holdings initial={initial} scope={scope} />
    </ScrollView>
    {phase === 'during' && <Pressable accessibilityRole="button" ref={trigger}
      accessibilityLabel={'Buy ' + side + (quote.price == null ? ' unavailable' : ' ' + percent(quote.price) + '¢')}
      accessibilityState={{ disabled: quote.price == null }} disabled={quote.price == null}
      style={[s.button, quote.price != null && { backgroundColor: side === 'Up' ? semantic.sentiment.positive : semantic.sentiment.negative }]}
      onPress={() => {
        const price = quoteFor(asset, Math.max(now, Date.now())).price;
        if (!evidence.allow(Date.now()) || price == null) return;
        setAmount('0');
        setDraft({ id: asset, session, target: round.target, price });
      }}>
      <Text style={[s.label, quote.price != null && s.dark]}>
        {quote.price == null ? 'Entry paused' : 'Buy ' + side + '   ' + percent(quote.price) + '¢'}
      </Text>
    </Pressable>}
    {!!execution && <OrderComposerSheet visible side={side === 'Up' ? 'yes' : 'no'} pickLabel={side}
      rules={<TicketRules rules={round.evidence} />}
      selectedDepth={{ assetId: asset, conditionId: link.conditionId, expectedPrice: draft?.price, book: quote.book }}
      question={round.question} currentPrice={quote.price} amount={amount} onAmountChange={setAmount}
      executableAvgPrice={execution.executable ? execution.averagePrice : null} minimumOrderSize={quote.book?.minOrderSize}
      availableCash={null} guardrail={preview} onClose={close} onConfirm={() => {}} />}
  </>;
}

const s = StyleSheet.create({
  content: { padding: tokens.spacing.lg, gap: tokens.spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.sm },
  flex: { flex: 1 },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  label: { fontSize: tokens.fontSize.md, color: semantic.text.primary, fontWeight: '700' },
  heading: { color: semantic.text.primary, fontWeight: '700', fontSize: tokens.fontSize.lg },
  figure: { color: semantic.text.primary, fontWeight: '700', fontSize: tokens.fontSize.lg, fontVariant: ['tabular-nums'] },
  action: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '600' },
  link: { minHeight: 44, justifyContent: 'center' },
  section: { minHeight: 52, paddingVertical: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
  tab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: tokens.radius.md, paddingVertical: 8 },
  active: { backgroundColor: tokens.colors.primary },
  selected: { backgroundColor: semantic.background.lift },
  button: { minHeight: 50, marginHorizontal: tokens.spacing.lg, marginBottom: 8, borderRadius: tokens.radius.md,
    justifyContent: 'center', alignItems: 'center', backgroundColor: semantic.background.lift },
  dark: { color: tokens.colors.walletCore },
});
