import * as traceModule from './feed-trace';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as calendar from './feed-calendar';
import * as occurrence from './calendar-occurrence';
import * as reactions from './calendar-reactions';
import * as stories from './feed-stories';
import * as feedHome from './feed-home';
import * as feedState from './feed-state';
import * as latest from './legacy-latest';
import * as widgets from './widget-state';
import type { CalendarEvent, CalendarResult, CalendarStatus } from './calendar.types';

Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
type Props=Record<string,any>;
type Macro=Extract<CalendarEvent,{type:'economic'}>;
const dec='2026-12-31',jan='2027-01-01';
const dates=[dec,jan,'2027-01-02','2027-01-03','2027-01-04','2027-01-05','2027-01-06'];
const instant=(day:string,h:number,m=0)=>`${day}T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00+05:30`;
const macro=(id:string,date=dec,h=10,patch:Partial<Macro>={}):Macro=>({
  id,title:id,date,startsAt:instant(date,h),timePrecision:'time',source:'backpack',sourceUrl:'',type:'economic',country:'US',currency:'USD',impact:'High',entitySlug:null,unit:'%',previous:2.9,estimate:3,actual:null,change:null,changePercentage:null,...patch,
});
const earning=(symbol:string):Extract<CalendarEvent,{type:'earnings'}>=>({
  id:symbol,symbol,title:'Quarterly report',type:'earnings',date:dec,startsAt:null,timePrecision:'date',source:'backpack',sourceUrl:'',epsEstimated:2,epsActual:null,revenueEstimated:4e9,revenueActual:null,providerUpdatedAt:null,
});
const target={entityId:'0f10c100-0000-7000-8000-0000000000c1',storySlug:'us-cpi',itemId:'0f10c100-0000-7000-8000-0000000000a1'};
const cpi=macro('inflation',dec,11,{title:'Inflation Rate YoY (Nov)',entitySlug:'us-cpi',seriesId:'economic',storyTarget:target});
const claims=macro('claims',dec,10,{title:'Initial jobless claims',unit:'K',estimate:185,previous:181});
const crossing=macro('crossing',dec,10,{title:'Authoritative release',startsAt:'2026-12-31T19:15:00Z'});
const spot={kind:'spot',instrument:'Bitcoin',currency:'USD',changePct:1.2,from:'2026-11-10T13:00:00Z',to:'2026-11-11T13:00:00Z',attribution:'Data by Coingecko API'};
const perp={...spot,kind:'perpetual',instrument:'BTC',changePct:-0.8,attribution:'Hyperliquid'};
const release={date:'2026-11-10',startsAt:'2026-11-10T13:30:00Z',title:'CPI',period:'Oct',unit:'%',actual:3,estimate:3,previous:2.45,moves:[{symbol:'BTC',changePct:99}],reactions:[perp,spot]};
const history={entity:{slug:'us-cpi',name:'US CPI'},markets:[{symbol:'BTC',displaySymbol:'BTC',displayName:'Bitcoin',rank:1}],releases:[release,
  {...release,date:'2026-10-10',startsAt:null,estimate:null,actual:2.8,previous:2.7,reactions:[]},
  {...release,date:'2026-09-10',startsAt:null,actual:null,estimate:2.6,previous:2.5,reactions:[]}]};
const legacyMove=/[+−-]?99(?:\.0+)?\s*%/;
const forecastClaim=/(?:match(?:ed|es)?|above|below|beat|missed|met)\s+(?:the\s+)?(?:forecast|consensus|estimate)/i;
const emptyCopy=/no events|nothing scheduled|no releases/i;
function deferred<T>(){
  let resolve!:(v:T)=>void,reject!:(e:Error)=>void;
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};
}
const native={View:'View',Text:'Text',TextInput:'TextInput',Pressable:'Pressable',ScrollView:'ScrollView',RefreshControl:'RefreshControl',
  StyleSheet:{create:Object,hairlineWidth:1,flatten:(x:any)=>x},Platform:{OS:'android',select:(x:Props)=>x.android??x.default},
  AppState:{currentState:'active',addEventListener:()=>({remove(){}})},AccessibilityInfo:{isReduceMotionEnabled:async()=>true,addEventListener:()=>({remove(){}})}};
const design={FEED_TOKENS:{colors:{},type:{},space:{},radius:{}},monoFontFamily:()=>'monospace'};
function text(n:any):string{
  if(typeof n==='string'||typeof n==='number')return String(n);
  if(Array.isArray(n))return n.map(text).join(' ');
  return n?.children?text(n.children):'';
}
const flush=async(fn:()=>unknown)=>{await act(async()=>{fn();});};
function zone(t:TestContext){
  const old=process.env.TZ;process.env.TZ='Asia/Kolkata';occurrence.takeCalendarReturn();
  t.after(()=>{occurrence.takeCalendarReturn();if(old===undefined)delete process.env.TZ;else process.env.TZ=old;});
}
type Read={from:string;to:string;signal:AbortSignal;task:ReturnType<typeof deferred<CalendarResult>>;done:boolean};
function envelope(r:Read,events:CalendarEvent[],status:CalendarStatus='ready'):CalendarResult{
  return {range:{from:r.from,to:r.to,timeZone:'UTC'},events,status,partial:status==='partial',stale:status==='stale',generatedAt:'2026-12-31T03:30:00Z',nextRefreshAt:null,
    sources:(['economic','earnings'] as const).map(type=>({type,status:status==='partial'?(type==='economic'?'ready':'unavailable'):status,fetchedAt:null,eventCount:events.filter(e=>e.type===type).length,invalidEvents:0,error:null}))};
}
async function fixture(t:TestContext,initial:Props={},throughFeed=false){
  let now=Date.parse(instant(dec,9)),focused=true;
  const Clock=new Proxy(Date,{construct:(T,args)=>Reflect.construct(T,args.length?args:[now]),get:(T,k)=>k==='now'?()=>now:Reflect.get(T,k)});
  const reads:Read[]=[],histories:{entity:string;before:string;series:string;signal:AbortSignal;task:ReturnType<typeof deferred<any>>}[]=[];
  const checks:{slug:string;entity:string;item:string;task:ReturnType<typeof deferred<any>>}[]=[],routes:unknown[]=[];
  const reconciled:CalendarResult[]=[],scrolls:{id:string;y:number}[]=[],focuses:string[]=[];
  const api={fetchCalendar:(from:string,to:string,signal:AbortSignal)=>{const task=deferred<CalendarResult>();reads.push({from,to,signal,task,done:false});return task.promise;},
    fetchCalendarHistory:(entity:string,before:string,signal:AbortSignal,series:string)=>{const task=deferred<any>();histories.push({entity,before,series,signal,task});return task.promise;}};
  let props:Props={embedded:true,feedV5:true,active:true,...initial};
  const router={push:(route:unknown)=>routes.push(route),back(){},replace(){}};
  const notifications={ReminderButton:'Reminder',reconcileReminders:(result:CalendarResult)=>{reconciled.push(result);}};
  const sectionState={FeedSectionState:(p:Props)=>React.createElement('SectionState',p,p.title,p.text)};
  const imports:Props={react:React,'./feed-trace': traceModule, '@/lib/token-catalog-schedule': { requestCatalog: () => {} },'react-native':native,'expo-router':{useRouter:()=>router,useLocalSearchParams:()=>({tab:'Calendar',day:props.day,eventId:props.eventId})},
    '@react-navigation/native':{useIsFocused:()=>focused},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0,left:0,right:0})},
    '@/hooks/useFocusedAppStateInterval':{useFocusedAppStateInterval:()=>{}},'@/components/MarketCredit':{MarketCredit:'Credit',MarketCreditGroup:'CreditGroup'},
    '@react-native-async-storage/async-storage':{getItem:async()=>null,setItem:async()=>{}},
    './calendar.api':api,'./feed-calendar':calendar,'./calendar-occurrence':occurrence,'./calendar-reactions':reactions,'./feed-design':design,'./feed-stories':stories,
    './components/feed-notifications':notifications,'./components/ui/FeedBox':{FeedBox:'FeedBox'},'./components/feed-section-state':sectionState,
    './components/ui/FeedSheet':{FeedSheet:(p:Props)=>p.visible?React.createElement('Sheet',p,p.children):null},
    './stories.api':{StoryRequestError:class extends Error{},fetchStoryItemResponse:(slug:string,entity:string,item:string)=>{const task=deferred<any>();checks.push({slug,entity,item,task});return task.promise;}},
    './feed-home':feedHome,'./feed-state':feedState,'./widget-state':widgets,'./legacy-latest':latest,'./feed.constants':{FEED_COLORS:{}},
    './use-timeline':{useReadingKey:()=>''},'./components/FeedHeader':{FeedHeader:'Header'},'./components/ui/SegmentedTabs':{SegmentedTabs:'Tabs'},
    './components/latest-list':{LatestList:'Latest'},'./ActivityScreen':'Activity','./AllStoriesScreen':{StoryMosaicList:'Stories'}};
  const root=new URL('./',import.meta.url),modules=new Map<string,Props>();
  function load(name:string,parent=root):Props{
    const path=name.startsWith('.')?new URL(name,parent):null;
    const key=path&&path.href.startsWith(root.href)?'./'+path.href.slice(root.href.length):name;
    if(Object.hasOwn(imports,key))return imports[key];
    assert.ok(path&&path.href.startsWith(root.href),'Unmapped dependency '+name);
    const file=['.ts','.tsx'].map(ext=>new URL(path.href+ext)).find(url=>existsSync(url));assert.ok(file,'Missing local module '+key);
    if(modules.has(file.href))return modules.get(file.href)!;
    const exports:Props={};modules.set(file.href,exports);
    const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
    runInNewContext(code,{exports,React,Date:Clock,Intl,AbortController,console,setTimeout,clearTimeout,queueMicrotask,require:(dep:string)=>load(dep,file)});return exports;
  }
  const Screen=load('./CalendarScreen').default;
  const Feed=throughFeed?load('./FeedScreen').FeedTabs:null;
  const render=()=>throughFeed?React.createElement(Feed,{active:props.active,feedV5:props.feedV5,bottomPadding:0}):React.createElement(Screen,props);
  let tree!:ReactTestRenderer,disposed=false;
  const dispose=async()=>{if(disposed)return;disposed=true;await flush(()=>tree?.unmount());};t.after(dispose);
  await flush(()=>{tree=create(render(),{createNodeMock:node=>{const id=(node.props as Props).testID;
    if(node.type==='ScrollView')return {scrollTo:(p:Props)=>scrolls.push({id,y:p.y})};
    if(node.type==='TextInput')return {focus:()=>focuses.push(id),blur:()=>focuses.push('blur')};return null;}});});
  const hosts=(name:string)=>tree.root.findAll(n=>String(n.type)===name);
  const all=(id:string)=>tree.root.findAll(n=>typeof n.type==='string'&&n.props.testID===id);
  const get=(id:string)=>{const nodes=all(id);assert.equal(nodes.length,1,'Expected one visible '+id);return nodes[0]!;};
  const tap=(id:string)=>flush(()=>{const n=get(id);assert.equal(typeof n.props.onPress,'function','Expected actionable '+id);n.props.onPress();});
  const settle=async(reply:(r:Read)=>CalendarResult|Error,accept:(r:Read)=>boolean=()=>true)=>{
    const pending=reads.filter(r=>!r.done&&accept(r));assert.ok(pending.length,'Expected a calendar read');
    await flush(()=>{for(const r of pending){r.done=true;const result=reply(r);if(result instanceof Error)r.task.reject(result);else r.task.resolve(result);}});
  };
  const answer=(events:CalendarEvent[],status:CalendarStatus='ready')=>settle(r=>envelope(r,events.filter(e=>e.date>=r.from&&e.date<=r.to),status));
  const sheet=()=>{const nodes=hosts('Sheet');assert.equal(nodes.length,1,'Expected the visible event sheet');return nodes[0]!;};
  const close=()=>flush(()=>sheet().props.onClose());
  const story=()=>flush(()=>{const link=sheet().findAll(n=>String(n.type)==='Pressable'&&/related story/i.test(text(n)))[0];assert.ok(link);link.props.onPress();});
  const retry=(title:RegExp)=>flush(()=>{const n=hosts('SectionState').find(n=>title.test(n.props.title));assert.ok(n);assert.equal(typeof n.props.onRetry,'function');n.props.onRetry();});
  const refresh=()=>flush(()=>{const n=hosts('ScrollView').find(n=>n.props.refreshControl);assert.ok(n);n.props.refreshControl.props.onRefresh();});
  const update=async(p:Props={},focus=true)=>{focused=focus;props={...props,...p};await flush(()=>tree.update(render()));};
  return {tree,reads,histories,checks,routes,reconciled,scrolls,focuses,hosts,all,get,tap,answer,settle,sheet,close,story,retry,refresh,update,dispose,
    clock:(h:number,m=0)=>{now=Date.parse(instant(dec,h,m));},view:()=>text(tree.toJSON())};
}

test('Seven local dates cross New Year with authoritative monthly records and stable end selection', async t=>{
  zone(t);const f=await fixture(t);const busy=Array.from({length:12},(_,i)=>macro('busy'+i,jan,8+i));
  await f.settle(r=>envelope(r,r.from===r.to?(r.from===dec?[{...crossing,title:'Obsolete edge'}]:[]):r.from===jan?busy:[claims,crossing]));
  assert.equal(f.all('calendar-week').length,1,'Embedded V5 should expose the rolling week');
  assert.deepEqual(f.reads.filter(r=>r.from!==r.to).map(r=>[r.from,r.to]).sort(),[['2026-12-01',dec],[jan,'2027-01-31']]);
  assert.equal(f.tree.root.findAll(n=>/^Day \d+, \d+ events$/.test(n.props.accessibilityLabel??'')).length,0);
  assert.equal(calendar.eventLocalDate(crossing),jan);assert.equal(f.all('event-crossing').length,1);
  assert.match(text(f.get('section-'+jan)),/Authoritative release/);assert.doesNotMatch(f.view(),/Obsolete edge/);
  for(const [i,d] of dates.entries()){
    assert.equal(f.get('day-'+d).props.accessibilityState.selected,i===0);
    await flush(()=>f.get('section-'+d).props.onLayout({nativeEvent:{layout:{y:i*200,height:i===6?40:200}}}));
  }
  await f.tap('day-'+dates[2]);assert.equal(f.scrolls.at(-1)?.y,400);assert.match(text(f.get('section-'+dates[2])),emptyCopy);
  await f.tap('day-'+jan);assert.equal(f.scrolls.at(-1)?.y,200);assert.match(text(f.get('section-'+jan)),/busy11/);
  const scroll=(y:number)=>flush(()=>f.get('agenda-scroll').props.onScroll({nativeEvent:{contentOffset:{y},layoutMeasurement:{height:440},contentSize:{height:1240}}}));
  await scroll(405);assert.equal(f.get('day-'+dates[2]).props.accessibilityState.selected,true);
  await f.tap('day-'+dates[6]);await scroll(800);assert.equal(f.get('day-'+dates[6]).props.accessibilityState.selected,true);
  await f.tap('week-next');assert.ok(f.get('day-2027-01-07'));await f.tap('week-previous');assert.ok(f.get('day-'+dec));
  await f.tap('week-next');await f.tap('calendar-today');assert.equal(f.get('day-'+dec).props.accessibilityState.selected,true);
});

test('Country and exact instant partition independently opening releases and compact earnings', async t=>{
  zone(t);const f=await fixture(t);const peer=macro('continuing'),ca=macro('canada',dec,10,{country:'CA'}),later=macro('later',dec,10,{startsAt:instant(dec,10,1)});
  await f.answer([later,ca,peer,claims,earning('AAA'),earning('BBB'),earning('CCC'),macro('payrolls',jan,9)]);
  const group=f.all('release-group').find(n=>text(n).includes('Initial jobless claims'));
  assert.ok(group,'Expected a grouped domestic release');assert.match(text(group),/continuing/);assert.doesNotMatch(text(group),/canada|later/);
  for(const event of [claims,peer,ca,later]){await f.tap('event-'+event.id);assert.ok(text(f.sheet()).includes(event.title));assert.equal(f.hosts('Reminder')[0]?.props.event.id,event.id);await f.close();}
  assert.equal(f.all('event-CCC').length,0);await f.tap('earnings-'+dec);
  const source=f.get('section-'+dec);assert.equal(source.findAll(n=>n.props.testID==='event-CCC').length,1);assert.doesNotMatch(text(f.get('section-'+jan)),/CCC/);
  assert.match(text(f.get('event-CCC')),/time unconfirmed/i);assert.doesNotMatch(text(f.get('event-CCC')),/00:00/);
  await f.tap('event-CCC');assert.match(text(f.sheet()),/CCC/);assert.match(text(f.sheet()),/31 Dec/i);assert.match(text(f.sheet()),/time unconfirmed/i);assert.equal(f.histories.length,0);await f.close();
  assert.match(text(f.get('next-macro-day')),/payrolls/i);await f.tap('next-macro-day');assert.equal(f.get('day-'+jan).props.accessibilityState.selected,true);
});

test('Overdue claims remain unpublished until the visible sheet receives the revised print', async t=>{
  zone(t);const f=await fixture(t);await f.answer([claims,cpi]);const next=text(f.get('next-release'));
  assert.match(next,/Initial jobless claims/i);assert.match(next,/10:00/);assert.match(next,/1\s*h|60\s*m/i);assert.match(next,/185K/);assert.match(next,/181K/);
  await f.tap('event-claims');const open=f.sheet();assert.match(text(open),/Forecast\s+185K/i);assert.match(text(open),/Previous\s+181K/i);
  f.clock(10,25);await f.update();await f.refresh();await f.answer([claims,cpi]);assert.equal(f.sheet(),open);assert.doesNotMatch(text(f.sheet()),/Actual|188K/i);
  await f.refresh();await f.answer([{...claims,actual:188,previous:182},cpi]);assert.equal(f.sheet(),open);
  const detail=text(f.sheet());assert.match(detail,/Actual\s+188K/i);assert.match(detail,/Forecast\s+185K/i);assert.match(detail,/Previous\s+182K/i);assert.doesNotMatch(detail,/181K/);
  assert.doesNotMatch(text(f.get('next-release')),/jobless/i);assert.match(text(f.get('next-release')),/Inflation/i);
  await f.close();await f.tap('earlier-'+dec);const row=text(f.get('event-claims'));assert.match(row,/188K/);assert.match(row,/185K/);assert.doesNotMatch(row,/181K|182K/);
});

test('Zero negative missing and unconfirmed facts never create unrelated comparisons', async t=>{
  zone(t);const f=await fixture(t);const zero=macro('zero',dec,10,{actual:0,estimate:null,previous:-0.2});
  const blank=macro('blank',dec,12,{estimate:null,previous:null,startsAt:null,timePrecision:'date'});
  const stock={...earning('XYZ'),revenueActual:3e9,revenueEstimated:4e9};await f.answer([zero,blank,stock]);
  const row=text(f.get('event-zero'));assert.match(row,/\b0%/);assert.match(row,/[-−]0\.2%/);assert.doesNotMatch(row,/forecast|consensus|—/i);
  await f.tap('event-zero');const zeroDetail=text(f.sheet());assert.match(zeroDetail,/Actual\s+0%/i);assert.match(zeroDetail,/Previous\s+[-−]0\.2%/i);
  assert.doesNotMatch(zeroDetail,/forecast|consensus|—|unknown|not available/i);assert.doesNotMatch(zeroDetail,forecastClaim);await f.close();
  const empty=text(f.get('event-blank'));assert.match(empty,/time unconfirmed/i);assert.doesNotMatch(empty,/00:00|actual|forecast|previous|—/i);
  const money=text(f.get('event-XYZ'));assert.match(money,/\$3B/);assert.match(money,/\$4B/);assert.doesNotMatch(money,/EPS|\$2\b/);
  await f.tap('event-XYZ');assert.match(text(f.sheet()),/Revenue actual\s+\$3B/i);assert.match(text(f.sheet()),/EPS estimate\s+\$2/i);assert.equal(f.histories.length,0);await f.close();
  await f.tap('event-blank');assert.doesNotMatch(text(f.sheet()),/00:00|actual|forecast|consensus|previous|—|unknown/i);
  assert.equal(calendar.releaseSummary({...release,actual:null}).comparison,'');assert.doesNotMatch(calendar.releaseSummary({...release,estimate:null,previous:3}).comparison,/forecast|consensus/i);
});

test('CPI search and real detail restore focus offset and disclosure after Story navigation', async t=>{
  zone(t);const f=await fixture(t);const others=Array.from({length:24},(_,i)=>macro('series'+i,jan,10,{title:'CPI regional '+i}));
  await f.answer([cpi,claims,earning('XYZ'),...others]);await f.tap('calendar-search');const query=(q:string)=>flush(()=>f.get('search-input').props.onChangeText(q));
  assert.ok(f.get('result-inflation'));assert.equal(f.all('result-claims').length,0);assert.equal(f.histories.length,0);
  const coverage=text(f.get('search-coverage'));assert.match(coverage,/\b(?:1|31)\s+Dec(?:ember)?\b|Dec(?:ember)?\s+(?:1|31)\b|2026-12-(?:01|31)/i);
  assert.match(coverage,/\b(?:6|31)\s+Jan(?:uary)?\b|Jan(?:uary)?\s+(?:6|31)\b|2027-01-(?:06|31)/i);
  for(const [q,id] of [['XYZ','XYZ'],['US','claims'],[dec,'claims'],['jobless','claims'],['US CPI inflation','inflation']] as const){await query(q);assert.ok(f.get('result-'+id));}
  await query('no such release');assert.ok(f.get('search-empty'));await query('CPI');assert.ok(f.get('result-series23'));assert.equal(f.histories.length,0);
  const input=f.get('search-input'),scroller=f.get('search-scroll');await flush(()=>input.props.onFocus?.());
  await flush(()=>scroller.props.onScroll({nativeEvent:{contentOffset:{y:337},layoutMeasurement:{height:400},contentSize:{height:1800}}}));
  f.focuses.length=0;f.scrolls.length=0;await f.tap('result-inflation');assert.match(text(f.sheet()),/Inflation Rate/);assert.equal(f.histories.length,1);
  const h=f.histories[0]!;assert.deepEqual([h.entity,h.before,h.series],['us-cpi',dec,'economic']);await flush(()=>h.task.resolve(history));
  for(const [day,forecast,actual,move] of [[release.date,'3%','3%','+1.20%'],['2026-10-10','—','2.8%','—'],['2026-09-10','2.6%','—','—']] as const){
    assert.equal(text(f.get('forecast-'+day)),forecast);assert.equal(text(f.get('actual-'+day)),actual);assert.equal(text(f.get('spot-'+day)),move);
  }
  assert.doesNotMatch(text(f.sheet()),legacyMove);const toggle='release-'+release.date,expanded='release-detail-'+release.date;
  assert.equal(f.all(expanded).length,0);await f.tap(toggle);const details=text(f.get(expanded));
  for(const match of [/Previous\s+2\.45%/i,/19:00|13:30/,/10 Nov.*13:00.*11 Nov.*13:00.*UTC/i,/BTC.*spot/i,/perpetual/i,/−0\.80%/])assert.match(details,match);
  assert.doesNotMatch(details,/above forecast|below forecast|beat forecast|missed forecast/i);assert.doesNotMatch(text(f.sheet()),legacyMove);
  assert.deepEqual(Array.from(f.hosts('Credit')[0]!.props.sources),[spot.attribution,perp.attribution]);assert.equal(f.get(toggle).props.accessibilityState.expanded,true);
  for(const day of ['2026-10-10','2026-09-10']){
    await f.tap('release-'+day);const facts=text(f.get('release-detail-'+day));assert.doesNotMatch(facts,forecastClaim);assert.doesNotMatch(facts,legacyMove);
    assert.doesNotMatch(facts,/—|unknown|unavailable|no reaction|no forecast/i);assert.match(facts,day==='2026-10-10'?/Previous\s+2\.7%/i:/Previous\s+2\.5%/i);
    await f.tap('release-'+day);
  }
  if(!f.get(toggle).props.accessibilityState.expanded)await f.tap(toggle);
  await f.story();assert.equal(f.checks.length,1);await flush(()=>f.checks[0]!.task.resolve({}));await f.update({active:false},false);assert.equal(f.hosts('Sheet').length,0);
  await f.update({active:true},true);assert.equal(f.histories.length,1);assert.equal(f.get(toggle).props.accessibilityState.expanded,true);assert.match(text(f.get(expanded)),/2\.45%/);
  await f.close();const returnedInput=f.get('search-input'),returnedScroll=f.get('search-scroll');assert.equal(returnedInput.props.value,'CPI');assert.ok(f.get('result-inflation'));
  const lastScroll=f.scrolls.filter(p=>p.id==='search-scroll').at(-1);
  assert.ok(lastScroll?.y===337||returnedScroll.props.contentOffset?.y===337||(returnedScroll===scroller&&!lastScroll&&returnedScroll.props.contentOffset==null));
  assert.ok(f.focuses.at(-1)==='search-input'||returnedInput.props.autoFocus===true||(returnedInput===input&&!f.focuses.includes('blur')));
});

test('Feed entry verifies the exact Story and restores its occurrence before confirmed withdrawal', async t=>{
  zone(t);const other={...cpi,id:'other',startsAt:instant(dec,14),storyTarget:undefined};const f=await fixture(t,{day:dec,eventId:cpi.id},true);await f.answer([other,cpi]);
  assert.equal(f.hosts('Reminder')[0]?.props.event.id,cpi.id);assert.equal(f.get('day-'+dec).props.accessibilityState.selected,true);
  await flush(()=>f.get('agenda-scroll').props.onScroll({nativeEvent:{contentOffset:{y:213},layoutMeasurement:{height:420},contentSize:{height:1400}}}));
  await f.story();assert.equal(f.checks.length,1);const check=f.checks[0]!;assert.deepEqual([check.slug,check.entity,check.item],[target.storySlug,target.entityId,target.itemId]);
  assert.equal(f.routes.length,0);assert.equal(occurrence.peekCalendarReturn(),null);await flush(()=>check.task.resolve({}));
  assert.deepEqual(f.routes,[stories.storyHref(target.storySlug,null,target.itemId)]);const saved=occurrence.peekCalendarReturn();assert.ok(saved);assert.equal(saved.occurrenceId,cpi.id);assert.equal(saved.scrollY,213);assert.equal(saved.scheduledAt,cpi.startsAt);
  assert.ok(f.reconciled.some(r=>r.events.some(e=>e.id===cpi.id)));await f.dispose();
  const g=await fixture(t,{day:jan});await g.answer([other,cpi]);assert.equal(g.hosts('Reminder')[0]?.props.event.id,cpi.id);assert.equal(g.get('day-'+dec).props.accessibilityState.selected,true);
  assert.equal(occurrence.peekCalendarReturn(),null);assert.ok(g.scrolls.some(p=>p.id==='agenda-scroll'&&p.y===213)||g.get('agenda-scroll').props.contentOffset?.y===213);
  await g.refresh();await g.answer([],'partial');assert.equal(g.hosts('Reminder')[0]?.props.event.id,cpi.id);await g.refresh();await g.answer([]);assert.equal(g.hosts('Sheet').length,0);assert.match(g.view(),/no longer|withdrawn|unavailable/i);
  const last=await fixture(t,{day:dec,eventId:cpi.id});await last.tap('day-'+jan);await last.answer([cpi]);assert.equal(last.hosts('Sheet').length,0);
});

test('Calendar recovery and real history retry remain independent through disposal and late answers', async t=>{
  zone(t);const f=await fixture(t);assert.ok(f.get('calendar-loading'));await f.answer([],'unavailable');assert.doesNotMatch(f.view(),emptyCopy);
  await f.retry(/calendar unavailable/i);await f.answer([cpi],'partial');assert.ok(f.get('calendar-warning'));assert.ok(f.get('event-inflation'));assert.doesNotMatch(f.view(),emptyCopy);
  await f.tap('calendar-warning');await f.answer([cpi],'stale');assert.match(text(f.get('calendar-warning')),/last|stale/i);assert.ok(f.get('event-inflation'));
  await f.tap('calendar-warning');await f.answer([cpi]);await f.refresh();await f.settle(()=>new Error('offline'));
  assert.ok(f.get('event-inflation'));assert.match(text(f.get('calendar-warning')),/last|stale|refresh/i);await f.tap('event-inflation');
  assert.equal(f.histories.length,1);const count=f.reads.length;await flush(()=>f.histories[0]!.task.reject(new Error('history')));assert.match(text(f.sheet()),/Inflation Rate/);
  await f.retry(/release history unavailable/i);assert.equal(f.histories.length,2);assert.equal(f.reads.length,count);
  await flush(()=>f.histories[1]!.task.resolve({...history,releases:[]}));assert.doesNotMatch(text(f.sheet()),/previous releases|no earlier releases|history unavailable/i);
  await f.close();await f.tap('event-inflation');const late=f.histories.at(-1)!;await f.close();assert.equal(late.signal.aborted,true);await flush(()=>late.task.resolve(history));assert.equal(f.hosts('Sheet').length,0);
  await f.tap('event-inflation');await f.refresh();const pending=f.reads.filter(r=>!r.done);assert.ok(pending.length);const before=f.reconciled.length;
  await f.dispose();assert.equal(f.histories.at(-1)!.signal.aborted,true);assert.ok(pending.every(r=>r.signal.aborted));await f.answer([claims]);await flush(()=>f.histories.at(-1)!.task.resolve(history));assert.equal(f.reconciled.length,before);
  const edge=await fixture(t,{day:jan});const valid=macro('valid','2027-01-02',12);const leading=(r:Read)=>r.from===dec&&r.to===dec;
  assert.equal(edge.reads.filter(leading).length,1,'January requires the preceding UTC date');
  await edge.settle(r=>envelope(r,r.from===jan&&r.to==='2027-01-31'?[valid]:[]),r=>!leading(r));
  assert.ok(edge.get('event-valid'));assert.doesNotMatch(text(edge.get('section-'+jan)),emptyCopy);
  await edge.settle(()=>new Error('December boundary unavailable'),leading);
  assert.ok(edge.get('event-valid'));assert.doesNotMatch(text(edge.get('section-'+jan)),emptyCopy);assert.ok(edge.get('calendar-warning'));
  assert.ok(edge.reconciled.length);assert.ok(edge.reconciled.every(r=>r.range.from>=jan));
  await edge.tap('calendar-warning');assert.equal(edge.reads.filter(r=>!r.done&&leading(r)).length,1);
  await edge.answer([valid]);assert.match(text(edge.get('section-'+jan)),emptyCopy);assert.ok(edge.get('event-valid'));assert.equal(edge.all('calendar-warning').length,0);
});

test('A remounted search restores only the requested CPI and keeps a withdrawn month closed', async t => {
  zone(t);
  const event = { ...cpi, id: 'later-cpi', date: '2027-01-04', startsAt: instant('2027-01-04', 11) };
  const f = await fixture(t);
  await f.answer([cpi, event]);
  await f.tap('calendar-search');
  await flush(() => f.get('search-input').props.onChangeText('CPI'));
  await f.tap('result-' + event.id);
  await flush(() => f.histories[0]!.task.resolve(history));
  await f.tap('release-' + release.date);
  await f.story();
  await flush(() => f.checks[0]!.task.resolve({}));
  await f.dispose();

  const g = await fixture(t);
  await g.answer([cpi, event]);
  assert.equal(g.hosts('Reminder')[0]?.props.event.id, event.id);
  await flush(() => g.histories[0]!.task.resolve(history));
  assert.equal(g.get('release-' + release.date).props.accessibilityState.expanded, true);
  assert.equal(g.get('search-input').props.value, 'CPI');
  assert.equal(g.get('day-' + dec).props.accessibilityState.selected, true);
  await g.story();
  await flush(() => g.checks[0]!.task.resolve({}));
  await g.dispose();

  const h = await fixture(t);
  await h.settle(r => r.from === jan ? new Error('offline') : envelope(r, r.from === '2026-12-01' ? [cpi] : []));
  assert.equal(h.hosts('Sheet').length, 0);
  assert.equal(occurrence.peekCalendarReturn()?.occurrenceId, event.id);
  await h.tap('calendar-warning');
  await h.answer([cpi]);
  assert.equal(h.hosts('Sheet').length, 0);
  assert.equal(occurrence.peekCalendarReturn(), null);
  assert.match(text(h.get('calendar-search-overlay')), /no longer/i);
  await h.tap('result-inflation');
  await flush(() => h.histories[0]!.task.resolve(history));
  assert.equal(h.get('release-' + release.date).props.accessibilityState.expanded, false);
});

test('Calendar resumes with retained figures and refreshes after a missed polling interval', async t => {
  zone(t);
  const f = await fixture(t);
  await f.answer([claims]);
  const count = f.reads.length;
  await f.update({ active: false });
  await f.update({ active: true });
  assert.equal(f.reads.length, count);
  await f.update({ active: false });
  f.clock(10, 10);
  await f.update({ active: true });
  assert.equal(f.reads.length, count * 2);
  await f.tap('earlier-' + dec);
  assert.match(text(f.get('event-claims')), /181K/);
  await f.answer([{ ...claims, actual: 188, previous: 182 }]);
  assert.match(text(f.get('event-claims')), /188K/);
});

test('Reminder entry follows the exact UTC occurrence into the preceding local month', async t => {
  zone(t);
  process.env.TZ = 'America/New_York';
  const event = { ...claims, date: jan, startsAt: '2027-01-01T04:30:00Z' };
  const f = await fixture(t, { day: jan, eventId: event.id }, true);
  await f.answer([event]);
  assert.equal(f.hosts('Reminder')[0]?.props.event.id, event.id);
  assert.equal(f.get('day-' + dec).props.accessibilityState.selected, true);
  await f.answer([event]);
  assert.equal(f.hosts('Reminder')[0]?.props.event.id, event.id);
  assert.equal(f.all('event-' + event.id).length, 1);
});

test('Standalone and legacy Feed calendars change monthly selection before returning to today', async t=>{
  zone(t);for(const options of [{embedded:false,feedV5:true},{embedded:true,feedV5:false}]){
    const f=await fixture(t,options,options.embedded);await f.answer([claims]);assert.equal(f.all('calendar-week').length,0);
    const days=()=>f.tree.root.findAll(n=>typeof n.type==='string'&&/^Day \d+, \d+ events$/.test(n.props.accessibilityLabel??''));
    assert.equal(days().length,31);assert.equal(days()[30]!.props.accessibilityState.selected,true);await flush(()=>days()[0]!.props.onPress());
    assert.equal(days()[0]!.props.accessibilityState.selected,true);assert.equal(days()[30]!.props.accessibilityState.selected,false);assert.doesNotMatch(f.view(),/Initial jobless claims/i);
    assert.equal(f.reads.filter(r=>r.from!==r.to).length,1);await flush(()=>f.tree.root.findByProps({accessibilityLabel:'Today'}).props.onPress());
    assert.equal(days()[30]!.props.accessibilityState.selected,true);assert.match(f.view(),/Initial jobless claims/i);await f.dispose();
  }
  assert.equal(calendar.monthGrid('2028-02-01').flat().filter(c=>c.inMonth).length,29);assert.equal(calendar.eventLocalTime(earning('XYZ')),'All day');assert.equal(calendar.shiftMonth(dec,1),jan);
});