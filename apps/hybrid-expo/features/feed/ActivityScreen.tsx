import { MarketCredit } from '@/components/MarketCredit';
import { ActivityMacro } from './components/activity-macro';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import * as feedTrace from './feed-trace';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View, type AppStateStatus } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine';
import { validMint, tokenRoute } from '../token-detail/state';
import { FEED_COLORS as c } from './feed.constants';
import { WalletRows } from './components/activity-wallet';
import { formatFeedUsd } from './feed-format';
import { ActivityHeatmap } from './components/activity-heatmap';
import { HEATMAP_INTERVALS, type HeatmapInterval, type HeatmapToken } from './token-heatmap.types';
import { heatmapRows, heatmapCoverage, layoutVolumeTreemap, formatHeatmapChange } from './token-heatmap-layout';
import { useTokenHeatmap } from './use-token-heatmap';
import { fetchWalletActivity } from './wallet-activity.api';
import type { WalletActivityResult } from './wallet-activity.types';
import { readFeed } from './use-replay';

import { isActivityPage, visibleSample, type Data, type Item, type Liquidity } from './activity-data';

import { ActivityTimeline, SectorChart } from './components/activity-timeline';
import { activityStamp, clean, compactAmount, eventLiquidityPath, openedPool, sameMovementSample } from './activity-presentation';
import { ActivityEventSheet } from './components/activity-event';
import { FeedSheet } from './components/ui/FeedSheet';

const Active = createContext(false);
const noTokens: HeatmapToken[] = [];
type SectionStatus = feedTrace.ActivitySectionStatus;
const ActivityTrace = feedTrace?.ActivityTraceContext ?? createContext<((status: SectionStatus, delta: number) => void) | null>(null);

function useActivitySection(status: SectionStatus | undefined) {
  feedTrace?.useActivityTraceStatus?.(status);
}

// Hosts without navigation focus events use the mounted screen and its active tab gate.
const useScreenFocusEffect = useFocusEffect ?? function useMountedFocus(effect: () => void | (() => void)) {
  useEffect(() => effect(), [effect]);
};
const short = (id: string) => id.slice(0,4) + '…' + id.slice(-4);
const when = (s?: string | null) => s && Number.isFinite(Date.parse(s)) ? activityStamp(s) : '';
function usd(v?: number | null) {
  return v == null || !Number.isFinite(v) ? '—' : '$' + v.toLocaleString(undefined,{maximumFractionDigits:2});
}
function Chip({ label, onPress, selected = false }: { label:string; onPress:()=>void; selected?:boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected}} onPress={onPress} style={[s.chip,selected&&s.on]}>
    <Text style={[s.label,selected&&{color:c.screen}]}>{label}</Text></Pressable>;
}

function Section({ title, children, open=false }: { title:string; children:ReactNode; open?:boolean }) {
  const [show,setShow]=useState(open);
  return <View style={s.panel}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:show}} style={s.row} onPress={()=>setShow(!show)}>
      <Text style={s.title}>{title}</Text><Text style={s.label}>{show?'−':'+'}</Text>
    </Pressable>
    {show ? children:null}
  </View>;
}
async function readActivity<T extends Data | Liquidity>(path: string, signal: AbortSignal): Promise<T | null> {
  const page = await readFeed<T>(path, signal);
  return isActivityPage(page, path) ? page : null;
}

async function readWallet(_path: string, signal: AbortSignal): Promise<WalletActivityResult | null> {
  return fetchWalletActivity(signal);
}

function Remote<T>({ path, children, read }: {
  path: string;
  children: (data: T) => ReactNode;
  read: (path: string, signal: AbortSignal) => Promise<T | null>;
}) {
  const active = useContext(Active);
  const [version,set]=useState(0);
  const [state,update]=useState<{path:string;value:T|null;failed?:boolean}|null>(null);
  useEffect(()=>{
    if (!active) return;
    const controller=new AbortController();

    void read(path, controller.signal).catch(()=>null).then(value=>{if (!controller.signal.aborted) {
      update(old => !value && old?.value && old.path === path ? {...old, failed: true} : {path,value});
    }});
    return ()=>controller.abort();
  },[active,path,version,read]);
  const committed = state?.path === path ? state : null;
  const value = committed?.value;
  const entries = value && typeof value === 'object'
    ? ('categories' in value ? value.categories : 'items' in value ? value.items : undefined) : undefined;
  useActivitySection(!active ? undefined : !committed ? 'loading' : !value ? 'failed'
    : Array.isArray(entries) ? entries.length ? 'useful' : 'empty' : undefined);
  if(!state || state.path!==path) return <Text style={s.meta}>Loading…</Text>;
  if(!state.value) return <Chip label="Unavailable · Retry" onPress={()=>set(version+1)} />;
  return <>{children(state.value)}
    {state.failed ? <Chip label="Couldn’t refresh · Retry" onPress={() => set(version + 1)} />
      : path === 'wallet' && typeof state.value === 'object' && 'status' in state.value && state.value.status !== 'ready'
      ? <Chip label="Refresh wallet activity" onPress={() => set(version + 1)} /> : null}
  </>;
}
// Keep earlier pages visible while loading or retrying a continuation.
// The parent keys each list by its source so cursors never cross pools or sectors.
function usePages<T extends Data | Liquidity>(path: string, enabled?: boolean, sampleKey = path) {
  const focused = useContext(Active);
  const active = enabled ?? focused;
  const [key, setKey] = useState(sampleKey);
  const [pages, setPages] = useState<T[]>([]);
  const [error, fail] = useState(false);
  const [request, start] = useState<{ cursor?: string } | null>({});
  // The featured pool is shared between the overview and its detail. Never
  // pass a previous event's continuation to a newly selected pool.
  if (key !== sampleKey) {
    setKey(sampleKey);
    setPages([]);
    fail(false);
    start({});
  }
  useEffect(() => {
    if (!active || !request) return;
    const controller = new AbortController();
    const { cursor } = request;
    const target = cursor ? path + (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : path;
    void readActivity<T>(target, controller.signal).catch(() => null).then(page => {
      if (controller.signal.aborted) return;
      if (!page || (cursor && (page.coverage === 'unsupported' || pages.some(p => p.nextCursor === page.nextCursor)))) {
        fail(true);
      } else {
        setPages(cursor ? [...pages, page] : [page]);
      }
      start(null);
    });
    return () => controller.abort();
  }, [active, path, request, pages]);
  const last = pages.at(-1);
  useActivitySection(!active || enabled !== undefined ? undefined
    : pages.some(page => !!page.items?.length) ? 'useful' : request ? 'loading' : error ? 'failed' : 'empty');
  const cursor = last?.nextCursor ?? undefined;
  const load = (next?: string) => { fail(false); start({ cursor: next }); };
  const controls = <View style={s.wrap}>
    {request ? <Text style={s.meta}>Loading…</Text>
      : error ? <Chip label="Unavailable · Retry" onPress={() => load(cursor)} />
      : cursor ? <Chip label={path.includes('/liquidity') ? 'More events' : 'More pools'} onPress={() => load(cursor)} />
      : null}
    {!request && ((error && cursor) || (!error && pages.some(p => p.coverage === 'partial'))) &&
      <Chip label="Refresh sample" onPress={() => load()} />}
  </View>;
  return { pages, last, controls };
}

function Movements({pool, eventId}:{pool:string; eventId?:string}) {
  const path = '/market/discovery/solana/' + encodeURIComponent(pool) + '/liquidity'
    + (eventId ? '?eventId=' + encodeURIComponent(eventId) : '');
  return <MovementList {...usePages<Liquidity>(path)} />;
}

function MovementList({pages, last, controls}: ReturnType<typeof usePages<Liquidity>>) {
  if (!last) return controls;
  if (last.coverage === 'unsupported') return <Text style={s.meta}>Liquidity events unsupported for this pool</Text>;
  const items = new Map(pages.flatMap(page => page.items.map(event => [event.id, event] as const)));
  const incomplete = pages.some(page => page.coverage === 'partial');
  return <>
    <Text style={s.meta}>Sample at {when(pages[0].asOf)}</Text>
    <View style={s.wrap}>{[...items.values()].map(event => <View key={event.id} style={s.movement}>
      <Text style={[s.value, event.kind === 'add' ? s.mint : s.removal]}>
        {event.kind === 'add' ? 'Added' : 'Removed'} {event.volumeUsd == null ? 'Amount unavailable' : usd(event.volumeUsd)}
      </Text>
      <Text style={s.meta}>{when(event.observedAt)}</Text>
    </View>)}</View>
    {incomplete ? <Text style={s.meta}>Event coverage incomplete</Text>
      : !items.size && !last.nextCursor && <Text style={s.meta}>No liquidity events in this sample</Text>}
    {controls}
    <MarketCredit style={s.meta} sources={last.attribution} />
  </>;
}

function PoolList({path}:{path:string}) {
  const {pages, last, controls} = usePages<Data>(path);
  if (!last) return controls;
  const pools = new Map<string, Item>();
  for (const page of pages) for (const item of page.items ?? []) {
    if (!pools.has(item.poolId)) pools.set(item.poolId, item);
  }
  return <>
    <Text style={s.meta}>{path.includes('categoryId=') ? 'Solana pools' : marketName(last.scope ?? last.network ?? 'cross-network')} · {last.coverage} · {when(pages[0].asOf)}</Text>
    <PoolRows items={[...pools.values()]} />
    {!pools.size && <Text style={s.meta}>{last.nextCursor ? 'No matching pools on these pages' : 'No results in this sample'}</Text>}
    {controls}
    <MarketCredit style={s.meta} sources={last.attribution} />
  </>;
}

function EventExploration({event, movements, visible, onCommit}: {
  event: ActivityEvent; movements?: ReactNode; visible: boolean;
  onCommit: (event: ActivityEvent | undefined) => void;
}) {
  const [sector, select] = useState<string>();
  useLayoutEffect(() => {
    if (!visible || !feedTrace?.feedTraceEnabled?.()) return;
    onCommit(event);
    return () => onCommit(undefined);
  }, [event, visible, onCommit]);
  if (event.kind === 'sectors') {
    const options = event.sectors?.filter(row => row.categoryId);
    if (!options?.length) return null;
    return <View style={s.summary}>
      <Text style={s.value}>Explore current Solana pools</Text>
      <View style={s.wrap}>{options.map(row => <Chip key={row.categoryId} label={row.name}
        selected={sector === row.categoryId} onPress={() => select(sector === row.categoryId ? undefined : row.categoryId)} />)}</View>
      {sector && <PoolList key={sector} path={'/market/activity/sectors?categoryId=' + encodeURIComponent(sector)} />}
    </View>;
  }
  if ((event.kind !== 'discovery' && event.kind !== 'liquidity') || !validMint(event.pool) ||
    !validMint(event.quoteMint) || !event.dex) return null;
  if (!['pumpswap','meteora-damm-v2','meteora-dynamic-amm-v2'].includes(event.dex)) {
    return <Text style={s.meta}>Liquidity events unavailable for this venue</Text>;
  }
  return <Section title="Pool liquidity events">
    {movements ?? <Movements pool={event.pool} eventId={event.id} />}
  </Section>;
}

const venueNames: Record<string, string> = {
  eth: 'Ethereum',
  bsc: 'BNB Chain',
  pumpswap: 'PumpSwap',
  'pump-fun': 'Pump.fun',
  'meteora-damm-v2': 'Meteora DAMM v2',
  'meteora-dynamic-amm-v2': 'Meteora Dynamic AMM v2',
  'meteora-dlmm': 'Meteora DLMM',
  'raydium-clmm': 'Raydium CLMM',
  'raydium-cpmm': 'Raydium CPMM',
};

function marketName(slug: string) {
  return Object.hasOwn(venueNames, slug) ? venueNames[slug] : slug.split(/[-_ ]+/)
    .map(part => /^v\d+$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function Pool({item, distinguish}:{item:Item; distinguish:boolean}) {
  const [open,setOpen]=useState(false);
  const route=item.network==='solana'?tokenRoute(item.base):null;
  const quote=item.network==='solana'?tokenRoute(item.quote):null;
  const router=useRouter();
  return <View style={s.entry}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>setOpen(!open)}>
      <Text style={s.text}>{item.name}{distinguish && <Text style={s.meta}> · {short(item.pool)}</Text>}</Text>
      {item.rank && <Text style={s.meta}>Search rank #{item.rank} · {when(item.rankAt)}</Text>}
      <Text style={s.meta}>{marketName(item.network)} · {item.venue ? marketName(item.venue) : 'Venue unknown'} · {formatFeedUsd(item.volumeUsd, true)} turnover · 24h</Text>
    </Pressable>
    {open && <>
      <Text selectable style={s.meta}>Pool · {item.pool}</Text>
      <Text style={s.meta}>{usd(item.liquidityUsd)} liquidity</Text>
      {item.createdAt && <Text style={s.meta}>Pool created {when(item.createdAt)}</Text>}
      <View style={s.wrap}>
        {route && <Chip label={'Base · ' + short(item.base)} onPress={()=>router.push(route)}/>}
        {quote && <Chip label={'Quote · ' + short(item.quote)} onPress={()=>router.push(quote)}/>}
      </View>
      {item.network==='solana' ? <Movements pool={item.pool}/> : <Text style={s.meta}>Liquidity events unsupported</Text>}
    </>}
  </View>;
}
const sectorPreview = 5;

function SectorRows({ categories }: { categories: NonNullable<Data['categories']> }) {
  const [expanded, setExpanded] = useState(false);
  const [selected, choose] = useState<string>();
  const ordered = [...categories].sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1));
  const shown = expanded ? ordered : ordered.slice(0, sectorPreview);
  return <>
    <View style={s.summary}>
      <Text style={s.value}>24h turnover · All networks</Text>
      <Text style={s.meta}>Showing {shown.length} of {ordered.length} sectors on this page. Tap a sector for sampled Solana pools.</Text>
    </View>
    {shown.map(cat => {
      const open = selected === cat.id;
      return <View key={cat.id} style={s.entry}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
          style={s.row} onPress={() => choose(open ? undefined : cat.id)}>
          <Text style={[s.text, {flex: 1}]}>{cat.name}</Text>
          <Text style={s.value}>{formatFeedUsd(cat.volumeUsd, true)}</Text>
          <Text style={s.label}>{open ? '−' : '+'}</Text>
        </Pressable>
        {open && <>
          <Text style={s.meta}>24h price change · {cat.change == null ? 'Unavailable'
            : (cat.change > 0 ? '+' : '') + cat.change.toFixed(2) + '%'}</Text>
          <List path={'/market/activity/sectors?categoryId=' + encodeURIComponent(cat.id)} />
        </>}
      </View>;
    })}
    {ordered.length > sectorPreview && <Pressable accessibilityRole="button"
      accessibilityState={{ expanded }} style={s.row} onPress={() => {
        if (expanded && !ordered.slice(0, sectorPreview).some(cat => cat.id === selected)) choose(undefined);
        setExpanded(!expanded);
      }}>
      <Text style={s.label}>{expanded ? 'Show fewer sectors' : 'Show all ' + ordered.length + ' sectors on this page'}</Text>
    </Pressable>}
  </>;
}

function PoolRows({items}: {items: Item[]}) {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return <>{items.map(item => <Pool key={item.poolId} item={item} distinguish={counts.get(item.name)! > 1} />)}</>;
}

function List({path}:{path:string}){
  return path === '/market/activity/sectors' ? <CategoryList path={path} /> : <PoolList key={path} path={path} />;
}
function CategoryList({path}:{path:string}){
  const [page,setPage]=useState<string>();
  const target=page?path+(path.includes('?')?'&':'?')+'cursor='+encodeURIComponent(page):path;
  return <Remote<Data> read={readActivity<Data>} path={target}>{data=><>
    <Text style={s.meta}>Sectors · {data.coverage} · {when(data.asOf)}</Text>
    {!!data.categories?.length && <SectorRows categories={data.categories} />}
    {!data.items?.length&&!data.categories?.length?<Text style={s.meta}>No results in this sample</Text>:null}
    <View style={s.wrap}>{page?<Chip label="First page" onPress={()=>setPage(undefined)}/>:null}
      {data.nextCursor?<Chip label="Next page" onPress={()=>setPage(data.nextCursor??undefined)}/>:null}</View>
    <MarketCredit style={s.meta} sources={data.attribution} />
  </>}</Remote>;
}
type ReaderPage = { kind: 'volume' } | { kind: 'token' | 'event'; id: string };

function TokenVolume({tokens, interval, open}: {
  tokens: HeatmapToken[]; interval: HeatmapInterval; open: (mint: string) => void;
}) {
  const rows = heatmapRows(tokens);
  const { source, volumeOnly } = heatmapCoverage(tokens);
  return <>
    <Text style={s.text}>Ranked by {interval} volume in this Solana sample.</Text>
    {!volumeOnly && source !== 'mixed' && <Text style={s.meta}>
      {source === 'top pool' ? 'Percentages show price change in each token’s top pool.' : 'Percentages show token price change.'}
    </Text>}
    {rows.map(({token, mint}, index) => <Pressable key={token.address} accessibilityRole="button"
      style={s.token} onPress={() => open(token.address)}>
      <View style={[s.volumeBar, {width: `${100 * token.volumeUsd / (rows[0].token.volumeUsd || 1)}%`}]} />
      <View style={s.wrap}>
        <Text style={s.meta}>{index + 1}</Text>
        <Text style={[s.value, s.grow]}>{token.symbol}</Text>
        <Text style={s.value}>{compactAmount(token.volumeUsd)}</Text>
        {token.priceChangePct != null && <Text style={token.priceChangePct < 0 ? s.removal : s.mint}>
          {formatHeatmapChange(token.priceChangePct)}
        </Text>}
      </View>
      {(mint || token.volumeScope === 'sampled pools' || (source === 'mixed' && token.priceChangePct != null)) && <Text style={s.meta}>
        {[mint, token.volumeScope === 'sampled pools' && 'Pool sample volume', source === 'mixed' && token.priceChangePct != null &&
          (token.changeScope === 'top pool' ? 'Top-pool price change' : 'Token price change')].filter(Boolean).join(' / ')}
      </Text>}
    </Pressable>)}
  </>;
}

function TokenReading({address, tokens, interval, events, open, onEvent}: {
  address: string; tokens: HeatmapToken[]; interval: HeatmapInterval; events: ActivityEvent[];
  open: (address: string) => void; onEvent: (id: string) => void;
}) {
  const sorted = heatmapRows(tokens);
  const index = sorted.findIndex(row => row.token.address === address);
  const token = sorted[index]?.token;
  const links = events.filter(event => event.mint === address);
  return <>
    {token ? <>
      <Text accessibilityRole="header" style={s.display}>{token.name}</Text>
      <Text style={[s.display, s.mint]}>{compactAmount(token.volumeUsd)}</Text>
      <Text style={s.text}>{interval} {token.volumeScope === 'sampled pools' ? 'sampled pool' : 'token'} volume for {token.symbol},
        ranked #{index + 1} of {tokens.length} in the Solana sample.</Text>
      <View style={s.rank}>{sorted.map(row => <View key={row.token.address} style={[s.rankBar, {
        height: 54 * row.token.volumeUsd / (sorted[0].token.volumeUsd || 1),
        backgroundColor: row.token.address === address ? '#5CE3C0' : c.borderSoft,
      }]} />)}</View>
      {token.priceUsd != null && <Text style={s.text}>Price {formatFeedUsd(token.priceUsd)}</Text>}
      {token.priceChangePct != null && <Text style={s.text}>
        {token.changeScope === 'top pool' ? 'Top-pool' : 'Token'} price change over {interval} {formatHeatmapChange(token.priceChangePct)}
      </Text>}
      {token.marketCapUsd != null && <Text style={s.meta}>Market cap {compactAmount(token.marketCapUsd)}</Text>}
    </> : <Text style={s.text}>Token unavailable in this sample</Text>}
    {!!links.length && <Text style={s.title}>Pool activity</Text>}
    {links.map(event => <Pressable key={event.id} accessibilityRole="button" onPress={() => onEvent(event.id)} style={s.link}>
      <Text style={s.value}>{clean(event.headline)}</Text>
      <Text style={s.meta}>{activityStamp(event.observedAt)}</Text>
    </Pressable>)}
    {!!tokenRoute(address) && <Pressable accessibilityRole="button" onPress={() => open(address)} style={s.link}>
      <Text style={s.mint}>Token details and chart →</Text>
    </Pressable>}
    <Text selectable style={s.meta}>Token mint {address}</Text>
  </>;
}

type ActivityScreenProps = {
  active: boolean; mint?: string; eventId?: string; onOpenEvent?: (id?: string) => void;
  traceSelected?: boolean; traceForeground?: boolean;
};

export default function ActivityScreen(props: ActivityScreenProps) {
  const [sections, setSections] = useState<Record<SectionStatus, number>>({ useful: 0, empty: 0, failed: 0, loading: 0 });
  const [recordSection] = useState(() => (status: SectionStatus, delta: number) => {
    setSections(previous => ({ ...previous, [status]: previous[status] + delta }));
  });
  return <ActivityTrace.Provider value={feedTrace?.feedTraceEnabled?.() ? recordSection : null}>
    <ActivityContent {...props} sections={sections} />
  </ActivityTrace.Provider>;
}

function ActivityContent({active, mint, eventId, onOpenEvent, traceSelected = active, traceForeground = true, sections}:
  ActivityScreenProps & { sections: Record<SectionStatus, number> }) {
  const [selected, setSelected] = useState<string | undefined>(eventId);
  const id = onOpenEvent ? eventId : selected;
  const choose = onOpenEvent ?? setSelected;
  const [history, setHistory] = useState<ReaderPage[]>([]);
  const push = (page: ReaderPage) => setHistory(previous => {
    if (page.kind === 'event' && page.id === id) return [];
    const index = previous.findIndex(entry => entry.kind === page.kind &&
      (entry.kind === 'volume' || page.kind !== 'volume' && entry.id === page.id));
    return index < 0 ? [...previous, page] : previous.slice(0, index + 1);
  });
  const back = () => setHistory(previous => previous.slice(0, -1));
  const [samples, setSamples] = useState<{overview?: ActivityPage; page?: ActivityPage}>({});
  const receive = useCallback((overview?: ActivityPage, page?: ActivityPage) => setSamples({overview, page}), []);
  const observations = useMemo(() => Array.from(new Map([
    ...(samples.page?.items ?? []), ...(samples.overview?.items ?? []),
  ].map(e => [e.id, e])).values()), [samples]);
  const opening = samples.overview?.items.find(e => openedPool(e));
  const path = opening && eventLiquidityPath(opening);
  const movements = usePages<Liquidity>(path ?? '', active && !!path, path && path + samples.overview?.asOf);
  const sampleForPool = useMemo((): Liquidity | undefined => {
    const first = movements.pages[0];
    if (!first) return;
    const items = new Map(movements.pages.flatMap(page => page.items.map(m => [m.id, m] as const)));
    return { ...first, items: [...items.values()], nextCursor: movements.last?.nextCursor ?? null,
      coverage: movements.pages.some(page => page.coverage === 'partial') ? 'partial' : first.coverage };
  }, [movements.pages, movements.last]);
  const [interval,select]=useState<HeatmapInterval>('24h');
  const [opened,mark]=useState<string>();
  const router=useRouter();
  const [focus, setFocus] = useState({ foreground: false, revision: 0 });
  useScreenFocusEffect(useCallback(() => {
    const update = (status: AppStateStatus) => {
      const foreground = status === 'active';
      setFocus(previous => ({ foreground, revision: previous.revision + (foreground ? 1 : 0) }));
    };
    const subscription = AppState?.addEventListener?.('change', update);
    update(AppState ? AppState.currentState : 'active');
    return () => {
      subscription?.remove();
      setFocus(previous => ({ ...previous, foreground: false }));
    };
  }, []));
  const {data,load,error,loading}=useTokenHeatmap(interval,active,undefined,focus);
  const sample=visibleSample(data,interval,error,Date.now());
  const tokens=sample?.tokens ?? noTokens;
  const open = useCallback((address:string) => {
    const route=tokenRoute(address);
    if(route) router.push(route);
  }, [router]);
  useEffect(()=>{
    if(active && !eventId && mint && mint!==opened && tokens.some(t=>t.address===mint)){
      mark(mint);
      open(mint);
    }
  },[active,eventId,mint,opened,tokens,open]);
  const tokenDate = when(data?.fetchedAt);
  const source = data?.source === 'jupiter' ? 'Jupiter' : data?.attribution;
  const status = sample?.stale ? 'Saved sample' : data?.partial ? 'Partial sample' : 'Sample';
  const tiles = layoutVolumeTreemap(tokens.slice().sort((a,b) => b.volumeUsd - a.volumeUsd).slice(0,5), 46, 38);
  const volume = <Pressable accessibilityRole="button" style={s.volume} onPress={() => push({kind: 'volume'})}>
    {!!tiles.length && <View style={s.mini}>{tiles.map(tile =>
      <View key={tile.token.address} style={{ position: 'absolute', top: tile.y, left: tile.x, height: Math.max(0, tile.height - 2),
        width: Math.max(0, tile.width - 2), borderRadius: 3, backgroundColor: tile.x ? '#47A4BA' : '#5CE3C0' }} />)}</View>}
    <View style={s.grow}>
      <Text style={s.value}>Token volume</Text>
      <Text style={s.meta}>{tokens.length ? status + ' at ' + tokenDate : loading ? 'Loading…' : 'Sample unavailable'}</Text>
      {!!tokens.length && <MarketCredit sources={source} style={s.meta} />}
    </View>
    <Text style={s.mint}>{tokens.length ? 'All ' + tokens.length : 'View'} ›</Text>
  </Pressable>;
  const heatmap = <View style={s.page}>
    <View style={s.row}>
    <Text style={[s.title, { fontSize: 16, flexShrink: 1 }]}>Solana heatmap</Text>
    <View style={{ flexDirection: 'row' }}>{HEATMAP_INTERVALS.map(i =>
        <Pressable key={i} accessibilityRole="button" accessibilityState={{ selected: i === interval }}
          style={[s.period, i === interval && { backgroundColor: c.cardActive }]} onPress={() => select(i)}>
          <Text style={{ fontSize: 12, color: i === interval ? c.text : c.textDim }}>{i}</Text>
        </Pressable>)}</View>
    </View>
    {tokens.length?<><ActivityHeatmap key={interval} tokens={tokens} interval={interval} stale={!!sample?.stale} open={open}/>
      {tokens.some(t=>t.volumeScope==='sampled pools')?<Text style={s.meta}>Sampled pool volume used where token totals are missing</Text>:null}
    </>:loading?<View accessible accessibilityState={{busy:true}} accessibilityLabel="Loading heatmap" style={{height:260,borderRadius:8,backgroundColor:c.card}}/>:<Text style={s.meta}>{sample && data?.status==='ready'?'No volume in this interval':'Sample unavailable'}</Text>}
    {error||(!tokens.length&&!loading)||sample?.stale||data?.partial?<Chip label="Refresh sample" onPress={()=>void load()}/>:null}
  </View>;
  const attention = (open = false) => <Section title="Search interest vs turnover" open={open}>
    <Text style={s.meta}>Search rank is a snapshot. Turnover counts trades over the last 24 hours.</Text>
    <List path="/market/activity/attention"/>
  </Section>;
  const pools = <>
    <Section title="Trending pools"><List path="/market/discovery?kind=trending"/></Section>
    <Section title="New pools"><List path="/market/discovery?kind=new"/></Section>
  </>;
  const sectors = <List path="/market/activity/sectors"/>;
  const wallet = <Remote path="wallet" read={readWallet}>{result => <WalletRows data={result}/>}</Remote>;
  const legacy = <>
    {attention(true)}{pools}
    <Section title="Sectors">{sectors}</Section>
    <Section title="Wallet activity">{wallet}</Section>
  </>;
  const reports = {
    wallets: <Section title="Sampled trades and transfers">{wallet}</Section>,
    discovery: <View style={s.page}>{attention()}{pools}</View>,
    liquidity: <Section title="Explore pool liquidity">{pools}</Section>,
    sectors: <Section title="Browse sectors">{sectors}</Section>,
  };
  const pages: ReaderPage[] = id ? [{kind: 'event', id}, ...history] : history;
  const visiblePage = pages.at(-1);
  const visibleEvent = visiblePage?.kind === 'event' ? visiblePage.id : undefined;
  const reportVisit = useMemo(() => ({}), [visibleEvent]);
  const [committedReport, setCommittedReport] = useState<object | undefined>(undefined);
  const [reportSections, setReportSections] = useState<{
    visit: object; counts: Record<SectionStatus, number>;
  }>();
  const recordReportSection = useCallback((status: SectionStatus, delta: number) => {
    setReportSections(previous => {
      if (previous?.visit !== reportVisit && delta < 0) return previous;
      const counts = previous?.visit === reportVisit ? previous.counts : { useful: 0, empty: 0, failed: 0, loading: 0 };
      return { visit: reportVisit, counts: { ...counts, [status]: Math.max(0, counts[status] + delta) } };
    });
  }, [reportVisit]);
  const reportState = reportSections?.visit === reportVisit ? reportSections.counts : undefined;
  const reportVisible = committedReport === reportVisit || !!reportState?.useful;
  const reportCommit = useCallback((event: ActivityEvent | undefined) => {
    if (event && event.id === visibleEvent && event.headline?.trim()) setCommittedReport(reportVisit);
    else setCommittedReport(previous => previous === reportVisit ? undefined : previous);
  }, [visibleEvent, reportVisit]);
  const usefulSections = visiblePage?.kind === 'event' ? Number(reportVisible)
    : visiblePage?.kind === 'token' ? Number(tokens.some(token => token.address === visiblePage.id)
      || observations.some(event => event.mint === visiblePage.id && !!event.headline?.trim()))
    : visiblePage?.kind === 'volume' ? Number(tokens.length > 0)
    : sections.useful + Number(tokens.length > 0);
  const waiting = visiblePage?.kind === 'event'
    ? !reportVisible && !reportState?.failed && !reportState?.empty
    : loading || (!visiblePage && sections.loading > 0);
  const failed = visiblePage?.kind === 'event' ? !!reportState?.failed
    : !!error || (!loading && !!data && !sample) || (!visiblePage && sections.failed > 0);
  const empty = visiblePage?.kind === 'event' ? !!reportState?.empty
    : (!visiblePage && sections.empty > 0) || (!!sample && data?.status === 'ready');
  feedTrace?.useFeedTraceVisit?.({
    route: 'activity', selected: traceSelected, foreground: traceForeground && focus.foreground,
    visitKey: visibleEvent ? reportVisit : undefined,
    loading: waiting, failed: !usefulSections && failed,
    empty: !usefulSections && !waiting && !failed && empty,
    usefulSections,
  });
  const close = () => history.length ? back() : choose(undefined);
  const eventSheet = (event: string, visible: boolean, nested: boolean) =>
    <ActivityEventSheet inline nested={nested} id={event} active={visible} expectedMint={event === eventId ? mint : undefined}
      onWithdrawn={event === eventId ? close : undefined} tokens={tokens} observations={observations}
      onExploreToken={address => push({kind: 'token', id: address})}
      sectorGraphic={(latest, prior) => <SectorChart latest={latest} prior={prior} />}
      movements={event === opening?.id ? sampleForPool : undefined}
      explore={observation => <EventExploration key={observation.id} event={observation}
        visible={visible} onCommit={reportCommit}
        movements={opening && sameMovementSample(opening, observation) ? <MovementList {...movements} /> : undefined} />}
      close={close} open={open} />;
  return <Active.Provider value={active}><View style={{ flex: 1 }}>
    <ActivityTimeline active={active} header={<ActivityMacro active={active}/>} legacy={legacy} reports={reports}
      inDetail={!!id || !!history.length} volume={volume} onSamples={receive} onOpenEvent={choose}
      featured={opening ? {event: opening, sample: sampleForPool} : undefined} />
    {!!pages.length && <FeedSheet ownsScroll visible={active} onClose={close}>
      <View style={s.stack}>{pages.map((entry, index) => {
        const visible = active && index === pages.length - 1;
        const key = entry.kind + (entry.kind === 'volume' ? '' : entry.id);
        return <ScrollView key={key} style={[s.pageLayer, !visible && s.covered]} contentContainerStyle={s.inset}
          pointerEvents={visible ? 'auto' : 'none'} accessibilityElementsHidden={!visible}
          importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} showsVerticalScrollIndicator={false}>
        {entry.kind === 'event' ? <ActivityTrace.Provider value={visible && feedTrace?.feedTraceEnabled?.() ? recordReportSection : null}>
          {eventSheet(entry.id, visible, index > 0)}
        </ActivityTrace.Provider> : <View style={s.reader}>
          <Pressable accessibilityRole="button" style={s.link} onPress={back}><Text style={s.mint}>← Back</Text></Pressable>
          {!!tokenDate && <Text style={s.meta}>{status} at {tokenDate}</Text>}
          {entry.kind === 'volume' ? <>
            <Text accessibilityRole="header" style={s.display}>Token volume</Text>
            <Section title="Solana heatmap and interval" open={!tokens.length}>{heatmap}</Section>
            {!!tokens.length && <TokenVolume tokens={tokens} interval={interval} open={address => push({kind: 'token', id: address})} />}
          </> : <TokenReading tokens={tokens} interval={interval} address={entry.id} events={observations}
            open={open} onEvent={event => push({kind: 'event', id: event})} />}
          <MarketCredit style={s.meta} sources={source} />
        </View>}
        </ScrollView>;
      })}</View>
    </FeedSheet>}
  </View></Active.Provider>;
}
const s=StyleSheet.create({
  stack: { flex:1 },
  pageLayer: { position:'absolute', top:0, bottom:0, left:0, right:0 },
  covered: { opacity:0 },
  inset: { paddingHorizontal:16, paddingBottom:24 },
  mint: { color:'#5CE3C0', fontSize:15, fontWeight:'600' },
  removal: { color:'#FF92A7', fontSize:15, fontWeight:'600' },
  movement: { flexBasis:135, flexGrow:1, gap:3 },
  reader: { gap:14, paddingBottom:24 },
  display: { fontWeight:'800', color:c.text, fontSize:28, letterSpacing:-0.8 },
  mini: { width:46, height:38 },
  volume: { minHeight:56, flexDirection:'row', gap:10, alignItems:'center' },
  token: { minHeight:44, justifyContent:'center', gap:4, padding:8 },
  volumeBar: { position:'absolute', left:0, top:0, bottom:0, backgroundColor:c.cardActive, borderRadius:8 },
  link: { minHeight:44, justifyContent:'center', gap:5 },
  rank: { height:54, flexDirection:'row', alignItems:'flex-end', gap:3 },
  rankBar: { flex:1, borderTopLeftRadius:3, borderTopRightRadius:3 },
  grow: { flex:1 },
  period:{ minWidth: 38, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  page:{gap:8},wrap:{flexDirection:'row',gap:8,flexWrap:'wrap'},
  title:{color:c.text,fontSize:18,fontWeight:'600'},panel:{backgroundColor:c.card,borderRadius:18,padding:16,gap:12},
  text:{color:c.text,fontSize:15,lineHeight:22,flexShrink:1},label:{color:c.accent,fontSize:15,fontWeight:'600'},
  meta:{color:c.textDim,fontSize:13,lineHeight:20},row:{minHeight:42,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12},
  summary:{backgroundColor:c.cardDeep,borderRadius:12,padding:12,gap:4},
  value:{color:c.text,fontSize:15,fontWeight:'600',fontVariant:['tabular-nums']},
  entry:{paddingVertical:8,borderTopColor:c.borderSoft,borderTopWidth:StyleSheet.hairlineWidth,gap:6},
  chip:{paddingHorizontal:16,minHeight:42,justifyContent:'center',borderRadius:24,borderWidth:1,borderColor:c.borderSoft},
  on:{backgroundColor:c.accent},
});
