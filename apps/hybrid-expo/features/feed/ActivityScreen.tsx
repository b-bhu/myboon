import { MarketCredit } from '@/components/MarketCredit';
import { ActivityMacro } from './components/activity-macro';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Text, View, type AppStateStatus } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { validMint, tokenRoute } from '../token-detail/state';
import { FEED_COLORS as c } from './feed.constants';
import { WalletRows } from './components/activity-wallet';
import { formatFeedUsd } from './feed-format';
import { ActivityHeatmap } from './components/activity-heatmap';
import { HEATMAP_INTERVALS, type HeatmapInterval } from './token-heatmap.types';
import { useTokenHeatmap } from './use-token-heatmap';
import { fetchWalletActivity } from './wallet-activity.api';
import type { WalletActivityResult } from './wallet-activity.types';
import { readFeed } from './use-replay';

import { isActivityPage, visibleSample, type Data, type Item, type Liquidity } from './activity-data';

import { ActivityTimeline } from './components/activity-timeline';
import { ActivityEventSheet } from './components/activity-event';

const Active = createContext(false);

// Hosts without navigation focus events use the mounted screen and its active tab gate.
const useScreenFocusEffect = useFocusEffect ?? function useMountedFocus(effect: () => void | (() => void)) {
  useEffect(() => effect(), [effect]);
};
const short = (id: string) => id.slice(0,4) + '…' + id.slice(-4);
const when = (s?: string | null) => s && Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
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
function usePages<T extends Data | Liquidity>(path: string) {
  const active = useContext(Active);
  const [pages, setPages] = useState<T[]>([]);
  const [error, fail] = useState(false);
  const [request, start] = useState<{ cursor?: string } | null>({});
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
  const {pages, last, controls} = usePages<Liquidity>(path);
  if (!last) return controls;
  if (last.coverage === 'unsupported') return <Text style={s.meta}>Liquidity events unsupported for this pool</Text>;
  const items = new Map(pages.flatMap(page => page.items.map(event => [event.id, event] as const)));
  const incomplete = pages.some(page => page.coverage === 'partial');
  return <>
    <Text style={s.meta}>Liquidity events · {when(pages[0].asOf)}</Text>
    {[...items.values()].map(event => <Text key={event.id} style={s.meta}>
      {event.kind === 'add' ? 'Added' : 'Removed'} · {usd(event.volumeUsd)} · {when(event.observedAt)}
    </Text>)}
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

function EventExploration({event}: {event: ActivityEvent}) {
  const [sector, select] = useState<string>();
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
    <Movements pool={event.pool} eventId={event.id} />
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
export default function ActivityScreen({active, mint, eventId, onOpenEvent}: {
  active: boolean; mint?: string; eventId?: string; onOpenEvent?: (id?: string) => void;
}){
  const [selected, setSelected] = useState<string | undefined>(eventId);
  const id = onOpenEvent ? eventId : selected;
  const choose = onOpenEvent ?? setSelected;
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
  const tokens=sample?.tokens ?? [];
  function open(address:string){
    const route=tokenRoute(address);
    if(route) router.push(route);
  }
  useEffect(()=>{
    if(active && !eventId && mint && mint!==opened && tokens.some(t=>t.address===mint)){
      mark(mint);
      open(mint);
    }
  },[active,eventId,mint,opened,tokens]);
  const header = <View style={s.page}>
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
      <MarketCredit style={s.meta} sources={data?.source === 'jupiter' ? 'Jupiter' : data?.attribution}
        detail={(data?.fetchedAt ? new Date(data.fetchedAt).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit'}) : '') + (data?.partial && !sample?.stale ? ' · Partial sample' : '')} />
    </>:loading?<View accessible accessibilityState={{busy:true}} accessibilityLabel="Loading heatmap" style={{height:260,borderRadius:8,backgroundColor:c.card}}/>:<Text style={s.meta}>{sample && data?.status==='ready'?'No volume in this interval':'Sample unavailable'}</Text>}
    {error||(!tokens.length&&!loading)||sample?.stale||data?.partial?<Chip label="Refresh sample" onPress={()=>void load()}/>:null}
    <ActivityMacro active={active} />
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
  return <Active.Provider value={active}><View style={{ flex: 1 }}>
    <ActivityTimeline active={active} header={header} legacy={legacy} reports={reports} onOpenEvent={choose} />
    {id && <ActivityEventSheet key={id} id={id} active={active} expectedMint={id === eventId ? mint : undefined}
      onWithdrawn={id === eventId ? choose : undefined}
      explore={event => <EventExploration key={event.id} event={event} />} close={() => choose(undefined)} open={open} />}
  </View></Active.Provider>;
}
const s=StyleSheet.create({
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
