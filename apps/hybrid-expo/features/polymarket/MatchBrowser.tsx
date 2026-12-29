import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { semantic, tokens } from '@/theme';
import { readVenueAccess } from './accessReads';
import { BinaryQuestion } from './BinaryQuestion';
import { TicketRules, useRuleEvidence } from './MarketRules';
import { confirmedFinish, fixtureStart, verifiedSportsStatus } from './catalog/discoverHome';
import {
  filterFixture, matchLine, readFixture, sameContract, type FixtureData, type FixtureLine, type FixtureRequest,
} from './catalog/matchBrowser';
import { binarySelection } from './catalog/selection';
import { OrderComposerSheet } from './components/OrderComposerSheet';
import { buildExecutableBuyQuote } from './orderbookQuote';
import type { PolymarketInspectionTarget as Target } from './polymarket.navigation';
import { usePolymarketMarketStream } from './usePolymarketMarketStream';

const size = 4;
const preview = { blocking: true, title: 'Preview only', message: 'You can review this pick. No order will be placed.' };

function Action({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    accessibilityState={active === undefined ? undefined : { selected: active }} style={[s.action, active && s.active]}>
    <Text style={active === false ? s.meta : s.link}>{label}</Text>
  </Pressable>;
}

type Picked = Target & { expectedPrice: number };

function Ticket({ line, pick, close }: { line: FixtureLine; pick: Picked; close: () => void }) {
  const [amount, setAmount] = useState('0');
  const stream = usePolymarketMarketStream([pick.assetId], { conditionId: pick.conditionId });
  const { outcomes } = binarySelection(line.detail, stream, Date.now());
  const evidence = useRuleEvidence(line.detail.rules, false);
  const outcome = evidence.allow(Date.now()) ? outcomes.find(o => o.target && sameContract(o.target, pick)) : undefined;
  const waiting = (evidence.read === 'loading' || stream.status === 'connecting' || stream.status === 'idle') && !stream.closed.length;
  const ready = useRef(false);
  useEffect(() => {
    if (outcome?.price != null) ready.current = true;
    else if (!waiting || ready.current) close();
  }, [outcome?.price, waiting, close]);
  if (outcome?.price == null) {
    return <Action label="Cancel price check" onPress={close} />;
  }
  const quote = buildExecutableBuyQuote(outcome.book, Number(amount));
  return <OrderComposerSheet visible disabled question={line.detail.question} side={pick.side} pickLabel={outcome.label}
    rules={<TicketRules rules={line.detail.rules} />}
    selectedDepth={{ assetId: pick.assetId, conditionId: pick.conditionId, expectedPrice: pick.expectedPrice, book: outcome.book }}
    currentPrice={outcome.price} executableAvgPrice={quote.executable ? quote.averagePrice : null}
    minimumOrderSize={outcome.book?.minOrderSize} availableCash={null} guardrail={preview}
    amount={amount} onAmountChange={setAmount} onClose={close} onConfirm={() => {}} />;
}

export function MatchBrowser({ request }: { request: FixtureRequest }) {
  const [data, setData] = useState<FixtureData | null>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [inspection, setInspection] = useState<string>();
  const [category, setCategory] = useState<string>();
  const [group, setGroup] = useState<string>();
  const [offset, setOffset] = useState(0);
  const [listing, setListing] = useState(false);
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [pick, setPick] = useState<Picked>();
  const [checking, setChecking] = useState(false);
  const [lost, setLost] = useState(false);
  const scroll = useRef(0);
  const list = useRef<ScrollView>(null);
  const restoreScroll = useRef(false);
  const all = useRef<View>(null);
  const pending = useRef<AbortController | null>(null);
  const close = useCallback(() => {
    restoreScroll.current = true;
    setPick(undefined);
    setChecking(false);
  }, []);
  const key = JSON.stringify(request);
  const load = useCallback((verify?: Picked) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setChecking(!!verify);
    void readFixture(JSON.parse(key), controller.signal, undefined, () => readVenueAccess(null, null)).then(next => {
      if (controller.signal.aborted) return;
      setFailed(false);
      setData(next);
      const eligible = (target: Target) => {
        const line = next && matchLine(next, target);
        return line?.detail.active && !line.detail.closed && !line.detail.resolved;
      };
      if (verify) setLost(!eligible(verify));
      setPick(current => {
        const wanted = verify ?? current;
        return wanted && eligible(wanted) ? wanted : undefined;
      });
    }).catch(() => {
      if (controller.signal.aborted) return;
      setFailed(true);
      close();
    }).finally(() => {
      if (!controller.signal.aborted) setChecking(false);
    });
  }, [key, close]);
  const retry = useCallback(() => {
    setAttempt(n => n + 1);
    load();
  }, [load]);
  useFocusEffect(useCallback(() => {
    load();
    const timer = setInterval(() => load(), 45_000);
    return () => {
      clearInterval(timer);
      pending.current?.abort();
      close();
    };
  }, [load, close]));
  const results = useMemo(() => data ? filterFixture(data, query, filter) : [], [data, query, filter]);
  if (!data) return <View>
    {data === undefined && !failed ? <ActivityIndicator accessibilityLabel="Loading match" /> : <>
      <Text style={s.title}>{failed ? 'Couldn’t load every market' : 'Match unavailable'}</Text>
      <Action label="Try again" onPress={retry} />
    </>}
  </View>;
  const { lines, family, selected } = data;
  const { root } = family;
  const current = inspection ? lines.find(l => l.id === inspection) : selected;
  const winners = lines.flatMap(line => {
    const side = line.detail.outcomes[0];
    if (line.group !== 'Winner' || !side?.target || !/^yes$/i.test(line.market.outcomes[side.side].label.trim())) return [];
    return [{ ...side.target, label: line.label, live: line.detail.active && !line.detail.closed && !line.detail.resolved,
      timing: line.detail }];
  }).map((asset, i) => ({ ...asset, color: [tokens.colors.accent, tokens.colors.viridian, tokens.colors.vermillion][i] }));
  const categories = [...new Set(lines.map(l => l.category))];
  const active = category ?? current?.category;
  const groups = [...new Set(lines.filter(l => l.category === active).map(l => l.group))];
  const opened = group ?? current?.group;
  const pickLine = pick && matchLine(data, pick);
  const status = verifiedSportsStatus(root);
  const finished = confirmedFinish(root, Date.now());
  const start = fixtureStart(root);
  const dismissList = () => {
    if (checking) {
      pending.current?.abort();
      close();
    }
    setListing(false);
    setLost(false);
  };
  const inspect = (line: FixtureLine) => {
    setInspection(line.id);
    setCategory(line.category);
    setGroup(line.group);
    setOffset(0);
    dismissList();
  };
  const row = (line: FixtureLine, inList: boolean) => (
    <BinaryQuestion key={line.id + ':' + line.detail.outcomes.map(o => o.target?.assetId).join(',')} detail={line.detail}
      attempt={attempt} retry={retry} read={failed ? 'failed' : checking || pick ? 'loading' : 'ready'}
      row={{ label: line.label, selected: !inList && current === line, onInspect: () => inspect(line),
        winners: winners.length >= 2 && winners.length <= 3 ? winners : undefined,
        onPreview: (target, expectedPrice) => {
          if (!failed && !checking && !pick && matchLine(data, target) === line) load({ ...target, expectedPrice });
        }, onReconnect: retry }} />
  );
  const pageRows = (items: FixtureLine[], from: number, move: (n: number) => void, list: boolean) => {
    const at = Math.min(from, Math.max(0, Math.floor((items.length - 1) / size)) * size);
    return <>
      {items.slice(at, at + size).map(line => row(line, list))}
      {items.length > size && <View style={s.row}>
        {at > 0 && <Action label="Previous lines" onPress={() => move(at - size)} />}
        <Text style={s.meta}>{at + 1}–{Math.min(items.length, at + size)} of {items.length}</Text>
        {at + size < items.length && <Action label="More lines" onPress={() => move(at + size)} />}
      </View>}
    </>;
  };
  const reset = () => { setPage(0); scroll.current = 0; };
  return <View style={s.screen}>
    <ScrollView contentContainerStyle={s.body} importantForAccessibility={listing ? 'no-hide-descendants' : 'auto'}>
    <Text accessibilityRole="header" style={s.title}>{root.title || root.slug}</Text>
    <View style={s.row}>
      {root.sports.teams.map(team => team.name && <View key={team.id} style={s.row}>
        {!!team.logo && <Image style={s.crest} source={{ uri: team.logo }} />}
        <Text style={s.text}>{team.name}</Text>
      </View>)}
    </View>
    {!failed && (status === 'live' || finished)
      ? <Text style={s.link}>{[finished ? 'Finished' : 'Live', root.sports.score, root.sports.period].filter(Boolean).join('  ')}</Text>
      : Number.isFinite(start) && <Text style={s.meta}>{new Date(start).toLocaleString()}</Text>}
    {failed && <Text style={s.meta}>Couldn’t refresh every market. Showing the last available lines.</Text>}
    {data.access && <Text style={s.meta}>{data.access === 'restricted'
      ? 'Some markets are view only in your location.' : 'Location eligibility unavailable for restricted markets.'}</Text>}
    {!lines.length && <Text style={s.meta}>No markets for this match.</Text>}
    {(failed || !lines.length || !current || data.access === 'unknown') && <Action label="Try again" onPress={retry} />}
    {inspection && !current && <Text style={s.meta}>Selected line unavailable</Text>}
    {!!lines.length && <>
      <Pressable ref={all} accessibilityRole="button" accessibilityLabel="All markets" style={s.action}
        onPress={() => setListing(true)}><Text style={s.link}>{failed ? 'All markets' : 'All markets (' + lines.length + ')'}</Text></Pressable>
      <View style={s.row}>{categories.map(c => <Action key={c} label={c} active={c === active}
        onPress={() => { setCategory(c); setGroup(lines.find(l => l.category === c)?.group); setOffset(0); }} />)}</View>
      {groups.map(name => {
        const items = lines.filter(l => l.category === active && l.group === name);
        const selected = items.find(l => l === current);
        return <View key={name}>
          <Action label={name + ' (' + items.length + ')'} active={opened === name}
            onPress={() => { setGroup(opened === name ? '' : name); setOffset(0); }} />
          {opened === name && <>
            {selected && row(selected, false)}
            {pageRows(items.filter(l => l !== selected), offset, setOffset, false)}
          </>}
        </View>;
      })}
    </>}
    {lost && !listing && <Text accessibilityLiveRegion="polite" style={s.meta}>This selection is no longer available.</Text>}
    </ScrollView>
    <ActionTray visible={listing && !pick} title={failed ? 'Markets' : 'All markets (' + lines.length + ')'}
      restoreFocusRef={all} onDismiss={dismissList} scrollable={false}>
      {listing && !pick && <>
      {lost && <Text accessibilityLiveRegion="polite" style={s.meta}>This selection is no longer available.</Text>}
      <TextInput value={query} accessibilityLabel="Find a market in this match" style={[s.action, s.text]}
        placeholder="Team, player or line" placeholderTextColor={semantic.text.dim}
        onChangeText={text => { setQuery(text); reset(); }} />
      <View style={s.row}>{['All', ...categories].map(c => <Action key={c} label={c} active={filter === c}
        onPress={() => { setFilter(c); reset(); }} />)}</View>
      <ScrollView ref={list} keyboardShouldPersistTaps="handled" contentOffset={{ x: 0, y: scroll.current }}
        onContentSizeChange={() => {
          if (restoreScroll.current) {
            restoreScroll.current = false;
            list.current?.scrollTo({ y: scroll.current, animated: false });
          }
        }}
        scrollEventThrottle={16} onScroll={e => { scroll.current = e.nativeEvent.contentOffset.y; }}>
        {results.length ? pageRows(results, page, n => { scroll.current = 0; setPage(n); }, true)
          : <><Text style={s.meta}>No matching lines</Text>
            <Action label="Clear filters" onPress={() => { setQuery(''); setFilter('All'); reset(); }} /></>}
      </ScrollView>
      </>}
    </ActionTray>
    {checking && <ActivityIndicator accessibilityLabel="Checking selection" />}
    {pick && pickLine && <Ticket line={pickLine} pick={pick} close={close} />}
  </View>;
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: tokens.spacing.lg, gap: tokens.spacing.sm },
  title: { fontSize: tokens.fontSize.lg, fontWeight: '700', color: semantic.text.primary },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: tokens.spacing.sm },
  text: { fontSize: tokens.fontSize.md, color: semantic.text.primary },
  link: { fontSize: tokens.fontSize.md, fontWeight: '700', color: semantic.text.accentDim },
  meta: { fontSize: tokens.fontSize.md, color: semantic.text.dim },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: tokens.spacing.sm },
  active: { backgroundColor: semantic.background.lift, borderRadius: tokens.radius.md },
  crest: { width: 30, height: 30 },
});
