import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { decodeIndicator, type Indicator, type Kind } from './indicator-data';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { tokenRoute } from '../token-detail/state';
import { FEED_COLORS as c } from './feed.constants';
import { ActivityHeatmap } from './components/activity-heatmap';
import { HEATMAP_INTERVALS, type HeatmapInterval } from './token-heatmap.types';
import { useTokenHeatmap } from './use-token-heatmap';
import { fetchWalletActivity } from './wallet-activity.api';
import type { WalletActivityResult } from './wallet-activity.types';
import { readFeed } from './use-replay';

import { isActivityPage, visibleSample, type Data, type Item, type Liquidity } from './activity-data';

const Active = createContext(false);
const short = (id: string) => id.slice(0,4) + '…' + id.slice(-4);
const when = (s?: string | null) => s && Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleString() : '';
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
  const result = await fetchWalletActivity(signal);
  return result.status === 'unavailable' ? null : result;
}

function Remote<T>({ path, children, read }: {
  path: string;
  children: (data: T) => ReactNode;
  read: (path: string, signal: AbortSignal) => Promise<T | null>;
}) {
  const active = useContext(Active);
  const [version,set]=useState(0);
  const [state,update]=useState<{path:string;value:T|null}|null>(null);
  useEffect(()=>{
    if (!active) return;
    const controller=new AbortController();
    if (version) update(null);
    void read(path, controller.signal).catch(()=>null).then(value=>{if(!controller.signal.aborted) update({path,value});});
    return ()=>controller.abort();
  },[active,path,version,read]);
  if(!state || state.path!==path) return <Text style={s.meta}>Loading…</Text>;
  if(!state.value) return <Chip label="Unavailable · Retry" onPress={()=>set(version+1)} />;
  return <>{children(state.value)}
    {path === 'wallet' && typeof state.value === 'object' && 'status' in state.value && state.value.status !== 'ready'
      ? <Chip label="Refresh wallet activity" onPress={() => set(version + 1)} /> : null}
  </>;
}
function WalletRows({data}:{data:WalletActivityResult}) {
  return <>
    <Text style={s.meta}>{data.coverage.walletCount} sampled wallets · 30 days · {when(data.fetchedAt)}</Text>
    {data.coverage.walletCount === 0 ? <Text style={s.meta}>No sampled wallets</Text> : null}
    {data.status !== 'ready' ? <Text style={s.meta}>{data.status} sample · Coverage is incomplete</Text> : null}
    {data.provenance?.map((p,i)=><Text key={p.wallet+p.seed+p.role+i} style={s.meta}>{short(p.wallet)} · {p.role} · {data.coverage.tokens.find(t=>t.address===p.seed)?.symbol}</Text>)}
    <Text style={s.label}>Trades · {data.streams?.trades??data.status}</Text>
    {!data.activities.length && data.streams?.trades==='ready'?<Text style={s.meta}>No matching trades</Text>:null}
    {data.activities.map(a=><View key={a.id}><Text style={s.text}>{short(a.walletAddress)} · {a.action} {a.tokenSymbol} · {a.amount}</Text>
      <Text style={s.meta}>{when(a.observedAt)}</Text></View>)}
    {data.transfers?<><Text style={s.label}>Transfers · {data.streams?.transfers}</Text>
      {!data.transfers.length && data.streams?.transfers==='ready'?<Text style={s.meta}>No matching transfers</Text>:null}
      {data.transfers.map(t=><View key={t.id}><Text style={s.text}>{short(t.wallet)} · {t.direction} · {t.amount??'—'} {short(t.mint)}</Text>
        <Text style={s.meta}>{when(t.observedAt)}</Text></View>)}</>:null}
    <Text style={s.meta}>{data.attribution}</Text>
  </>;
}
function Movements({pool}:{pool:string}) {
  const [cursor, setCursor] = useState<string>();
  const path = '/market/discovery/solana/' + encodeURIComponent(pool) + '/liquidity'
    + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
  return <Remote<Liquidity> read={readActivity<Liquidity>} path={path}>{data => data.coverage === 'unsupported'
    ? <Text style={s.meta}>Liquidity events unsupported for this pool</Text>
    : <>
      <Text style={s.meta}>Liquidity events · {when(data.asOf)} · {data.coverage}</Text>
      {data.items.map(event => <Text key={event.id} style={s.meta}>
        {event.kind === 'add' ? 'Added' : 'Removed'} · {usd(event.volumeUsd)} · {when(event.observedAt)}
      </Text>)}
      {!data.items.length && <Text style={s.meta}>{data.coverage === 'partial'
        ? 'Event coverage incomplete' : 'No liquidity events on this page'}</Text>}
      <View style={s.wrap}>
        {cursor && <Chip label="First events" onPress={() => setCursor(undefined)} />}
        {data.nextCursor && data.nextCursor !== cursor && <Chip label="Next events" onPress={() => setCursor(data.nextCursor ?? undefined)} />}
      </View>
      <Text style={s.meta}>{data.attribution}</Text>
    </>}</Remote>;
}

function IndicatorSection({ kind }: { kind: Kind }) {
  const title = kind === 'sentiment' ? 'Sentiment' : 'US ETF net flows';
  const [attempt, refresh] = useState(0);
  const [result, set] = useState<Indicator | 'disabled' | 'retrying' | null>();
  useEffect(() => {
    const controller = new AbortController();
    void fetchWithTimeout(resolveApiBaseUrl() + '/market/indicators/' + kind, { signal: controller.signal })
      .then(async response => {
        const raw = await response.json();
        if (controller.signal.aborted) return;
        if (response.status === 503 && raw?.retryable === false) set('disabled');
        else set(response.ok ? decodeIndicator(kind, raw) : null);
      }).catch(() => { if (!controller.signal.aborted) set(null); });
    return () => controller.abort();
  }, [kind, attempt]);
  if (result === 'disabled') return null;
  if (result === undefined) return attempt === 0 ? null : <View style={s.panel}>
    <Text style={s.meta}>Loading {title}…</Text>
  </View>;
  const retry = <Chip label="Retry" onPress={() => {
    set(result ? 'retrying' : undefined);
    refresh(n => n + 1);
  }} />;
  if (result === null) return <View style={s.panel}>
    <Text style={s.meta}>Couldn’t load {title}.</Text>{retry}
  </View>;
  return <Section title={title}>
    {result === 'retrying' ? <Text style={s.meta}>Loading…</Text> : <IndicatorRows result={result} retry={retry} />}
  </Section>;
}

function IndicatorRows({ result, retry }: { result: Indicator; retry: ReactNode }) {
  return <>
    <Text style={s.meta}>{result.provider} · {result.scope} · As of {when(result.asOf)}</Text>
    {result.stale && <><Text style={s.label}>Stale observations</Text>{retry}</>}
    {!result.items.length && <Text style={s.meta}>No observations reported</Text>}
    {result.kind === 'sentiment' ? result.items.map((row, i) => (
      <View key={row.observedAt + i}>
        <Text style={s.text}>{row.value} · {row.scale}</Text>
        <Text style={s.meta}>{when(row.observedAt)}{row.priorChange == null ? '' : ' · Change ' + (row.priorChange > 0 ? '+' : '') + row.priorChange}</Text>
      </View>
    )) : result.items.map(row => (
      <View key={row.assetId + row.tradingDate}>
        <Text style={s.text}>{row.assetId} · {row.tradingDate} US</Text>
        <Text style={s.meta}>{row.status === 'closed' ? 'Market closed' : row.status === 'missing'
          ? 'Report missing' : row.netFlow?.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) + ' · ' + row.status + ' · Revision ' + row.revision}</Text>
      </View>
    ))}
    <Text style={s.meta}>{result.attribution} · Updated {when(result.updatedAt)}</Text>
  </>;
}

function Pool({item}:{item:Item}) {
  const [open,setOpen]=useState(false);
  const route=item.network==='solana'?tokenRoute(item.base):null;
  const quote=item.network==='solana'?tokenRoute(item.quote):null;
  const router=useRouter();
  return <View style={s.entry}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>setOpen(!open)}>
      <Text style={s.text}>{item.name}</Text>
      {item.rank && <Text style={s.meta}>Search rank #{item.rank} · {when(item.rankAt)}</Text>}
      <Text style={s.meta}>{item.network} · {item.venue ?? 'Venue unknown'} · {usd(item.volumeUsd)} turnover · 24h</Text>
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
function List({path}:{path:string}){
  const [page,setPage]=useState<string>();
  const [category,choose]=useState<string>();
  const target=page?path+(path.includes('?')?'&':'?')+'cursor='+encodeURIComponent(page):path;
  return <Remote<Data> read={readActivity<Data>} path={target}>{data=><>
    <Text style={s.meta}>{data.scope??data.network??'Cross-network'} · {when(data.asOf)} · {data.coverage}</Text>
    {(data.items??[]).map(item=><Pool key={item.poolId} item={item}/>)}
    {data.categories?.map(cat=><View key={cat.id}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:category===cat.id}} style={s.row} onPress={()=>choose(category===cat.id?undefined:cat.id)}>
        <Text style={s.text}>{cat.name}</Text><Text style={s.meta}>{usd(cat.volumeUsd)} · 24h</Text>
      </Pressable>
      {category===cat.id && cat.change != null && <Text style={s.meta}>{cat.change.toFixed(2)}% · 24h price change</Text>}
      {category===cat.id?<List path={'/market/activity/sectors?categoryId='+encodeURIComponent(cat.id)}/>:null}
    </View>)}
    {!data.items?.length&&!data.categories?.length?<Text style={s.meta}>No results in this sample</Text>:null}
    <View style={s.wrap}>{page?<Chip label="First page" onPress={()=>setPage(undefined)}/>:null}
      {data.nextCursor?<Chip label="Next page" onPress={()=>setPage(data.nextCursor??undefined)}/>:null}</View>
    <Text style={s.meta}>{data.attribution}</Text>
  </>}</Remote>;
}
export default function ActivityScreen({active,mint}:{active:boolean;mint?:string}){
  const [interval,select]=useState<HeatmapInterval>('24h');
  const [opened,mark]=useState<string>();
  const router=useRouter();
  const {data,load,error,loading}=useTokenHeatmap(interval,active);
  useFocusedAppStateInterval(()=>{void load();},300000,{enabled:active});
  const sample=visibleSample(data,interval,error,Date.now());
  const tokens=sample?.tokens ?? [];
  function open(address:string){
    const route=tokenRoute(address);
    if(route) router.push(route);
  }
  useEffect(()=>{
    if(active && mint && mint!==opened && tokens.some(t=>t.address===mint)){
      mark(mint);
      open(mint);
    }
  },[active,mint,opened,tokens]);
  return <ScrollView contentContainerStyle={s.page}>
    <Text style={s.title}>Solana heatmap</Text>
    <View style={s.wrap}>{HEATMAP_INTERVALS.map(i=><Chip key={i} label={i} selected={i===interval} onPress={()=>select(i)}/>)}</View>
    {tokens.length?<><ActivityHeatmap key={interval} tokens={tokens} interval={interval} stale={!!sample?.stale} open={open}/>
      {tokens.some(t=>t.volumeScope==='sampled pools')?<Text style={s.meta}>Sampled pool volume used where token totals are missing</Text>:null}
      <Text style={s.meta}>{data?.attribution} · {data?.fetchedAt ? new Date(data.fetchedAt).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit'}) : ''}{data?.partial && !sample?.stale ? ' · Partial sample' : ''}</Text>
    </>:loading?<View accessible accessibilityState={{busy:true}} accessibilityLabel="Loading heatmap" style={{height:260,borderRadius:8,backgroundColor:c.card}}/>:<Text style={s.meta}>{sample && data?.status==='ready'?'No volume in this interval':'Sample unavailable'}</Text>}
    {error||(!tokens.length&&!loading)||sample?.stale||data?.partial?<Chip label="Refresh sample" onPress={()=>void load()}/>:null}
    <Active.Provider value={active}>
      <Section title="Search interest vs turnover" open>
        <Text style={s.meta}>Search rank is a snapshot. Turnover counts trades over the last 24 hours.</Text>
        <List path="/market/activity/attention"/>
      </Section>
      <Section title="Trending pools"><List path="/market/discovery?kind=trending"/></Section>
      <Section title="New pools"><List path="/market/discovery?kind=new"/></Section>
      {active && <IndicatorSection kind="sentiment" />}
      {active && <IndicatorSection kind="us-etf-flows" />}
      <Section title="Sectors">
        <Text style={s.meta}>Category totals cover all networks. Select one to see sampled Solana pools.</Text>
        <List path="/market/activity/sectors"/></Section>
      <Section title="Wallet activity"><Remote path="wallet" read={readWallet}>{data=><WalletRows data={data}/>}</Remote></Section>
    </Active.Provider>
  </ScrollView>;
}
const s=StyleSheet.create({
  page:{paddingHorizontal:16,paddingBottom:110,gap:12},wrap:{flexDirection:'row',gap:8,flexWrap:'wrap'},
  title:{color:c.text,fontSize:18,fontWeight:'600'},panel:{backgroundColor:c.card,borderRadius:18,padding:16,gap:12},
  text:{color:c.text,fontSize:15,lineHeight:22,flexShrink:1},label:{color:c.accent,fontSize:15,fontWeight:'600'},
  meta:{color:c.textDim,fontSize:13,lineHeight:20},row:{minHeight:42,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12},
  entry:{paddingVertical:8,borderTopColor:c.borderSoft,borderTopWidth:StyleSheet.hairlineWidth,gap:6},
  chip:{paddingHorizontal:16,minHeight:42,justifyContent:'center',borderRadius:24,borderWidth:1,borderColor:c.borderSoft},
  on:{backgroundColor:c.accent},
});
