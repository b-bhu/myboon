import { MarketCredit } from '@/components/MarketCredit';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {Outcome} from '../wallet-summary.store';
import {Pressable,StyleSheet,Text,View} from 'react-native';
import {fetchWithTimeout as requestWithTimeout,resolveApiBaseUrl} from '@/lib/api';
import {apiClientSessionHeaders} from '@/lib/api-client-session';
import {swapTheme as color} from '@/features/swap/swap.theme';

type Source = 'summary' | 'holdings' | 'collateral';
type Outcomes = Partial<Record<Source, Outcome | 'pending'>>;
type ManualOptions = {
  identity: string;
  active: boolean;
  summary?: () => Promise<Outcome>;
  collateral?: () => Promise<Outcome>;
  chart?: () => Promise<unknown> | void;
};

function failedRead(error: unknown): Outcome {
  const name = (error as { name?: string } | null)?.name;
  return name === 'TimeoutError' ? 'timeout' : name === 'AbortError' ? 'cancelled' : 'failure';
}

export type ActivitySchedule = <T>(
  key: string,
  signal: AbortSignal | null | undefined,
  read: (signal: AbortSignal) => Promise<T>,
) => Promise<T>;

export function useWalletRead<T>(scope:string,path:string|null,options?:ManualOptions,schedule?:ActivitySchedule){
  const key=options?JSON.stringify([scope,path,options.identity]):scope+'|'+path;
  const fetchWithTimeout=useMemo(()=>{
    if(!schedule)return requestWithTimeout;
    return (...args:Parameters<typeof requestWithTimeout>)=>{
      const init=args[1];
      return schedule(key,init?.signal,async signal=>{
        args[1]={...init,signal};
        const response=await requestWithTimeout(...args);
        // Hold the slot and cancellation signal through body consumption.
        // Replay the parsed result so the existing status and error handling stays intact.
        let json:()=>Promise<unknown>;
        try{
          const body:unknown=await response.json();
          json=async()=>body;
        }catch(error){
          json=async()=>{throw error;};
        }
        return new Proxy(response,{
          get(target,property){
            if(property==='json')return json;
            const value=Reflect.get(target,property,target);
            return typeof value==='function'?value.bind(target):value;
          },
        });
      });
    };
  },[key,schedule]);
  const owner=useMemo(()=>({key}),[key,options?.active]);
  const current=useRef<typeof owner|null>(null);
  const latest=useRef(options);
  const live=useRef<{controller:AbortController;promise:Promise<Outcome>}|null>(null);
  const group=useRef<Outcomes|null>(null);
  const [snapshot,publish]=useState<{owner:typeof owner;outcomes:Outcomes;refreshing:boolean}|null>(null);
  const [result,set]=useState<{key:string;data?:T;loading:boolean;error?:string}>({key:'',loading:false});

  useLayoutEffect(()=>{latest.current=options;});
  useLayoutEffect(()=>{
    current.current=owner;
    return ()=>{
      current.current=null;
      group.current=null;
      live.current?.controller.abort();
      live.current=null;
    };
  },[owner]);

  const start=useCallback((join:boolean):Promise<Outcome>=>{
    if(!path||current.current!==owner)return Promise.resolve('cancelled');
    if(join&&live.current)return live.current.promise;
    live.current?.controller.abort();
    const controller=new AbortController();
    const {signal}=controller;
    set(prev=>({key,loading:true,data:prev.key===key?prev.data:undefined}));
    const promise=new Promise<Outcome>((resolve)=>{
      const finish=(outcome:Outcome)=>{
        if(live.current?.controller===controller)live.current=null;
        resolve(outcome);
      };
      signal.addEventListener('abort',()=>finish('cancelled'),{once:true});
      void (async()=>{
        try{
          const res=await fetchWithTimeout(resolveApiBaseUrl()+path,{headers:{Accept:'application/json',...apiClientSessionHeaders()},
            signal,timeoutMs:25000});
          if(!res.ok){
            const contentType=res.headers?.get('content-type');
            const code=contentType&&!contentType.includes('json')?null:await res.json().then(body=>body?.code,()=>null);
            throw new Error(code || 'HTTP '+res.status);
          }
          const data=await res.json();
          if(signal.aborted)return;
          set({key,data,loading:false});
          finish('success');
        }catch(error){
          if(signal.aborted)return;
          const message=(error as {message?:string}|null)?.message||'unavailable';
          set(prev=>({key,loading:false,error:message,data:prev.key===key?prev.data:undefined}));
          finish(failedRead(error));
        }
      })();
    });
    live.current={controller,promise};
    void promise.then(()=>{if(live.current?.controller===controller)live.current=null;});
    return promise;
  },[key,path,owner]);
  useEffect(()=>{if(path)void start(true);},[path,start]);
  const retry=useCallback(()=>{void start(false);},[start]);

  const pull=useCallback(()=>{
    const config=latest.current;
    if(!config?.active||current.current!==owner||group.current)return;
    const reads:Partial<Record<Source,()=>Promise<Outcome>>>={};
    if(config.summary)reads.summary=config.summary;
    if(path)reads.holdings=()=>start(true);
    if(config.collateral)reads.collateral=config.collateral;
    const sources=Object.keys(reads) as Source[];
    const outcomes:Outcomes={};
    for(const source of sources)outcomes[source]='pending';
    group.current=sources.length?outcomes:null;
    publish({owner,outcomes:{...outcomes},refreshing:!!sources.length});
    for(const source of sources){
      const settle=(outcome:Outcome)=>{
        if(current.current!==owner||group.current!==outcomes)return;
        outcomes[source]=outcome;
        const refreshing=sources.some(id=>outcomes[id]==='pending');
        if(!refreshing)group.current=null;
        publish({owner,outcomes:{...outcomes},refreshing});
      };
      try{
        void reads[source]!().then(settle,error=>settle(failedRead(error)));
      }catch(error){settle(failedRead(error));}
    }
    // Public price history has independent loading and recovery controls.
    try{void Promise.resolve(config.chart?.()).catch(()=>{});}catch{}
  },[owner,path,start]);
  const visible=snapshot?.owner===owner?snapshot:null;
  const manual=options?{pull,refreshing:visible?.refreshing??false,outcomes:visible?.outcomes??{}}:undefined;
  const state=key===result.key?result:{data:undefined,error:undefined,loading:!!path};
  return {...state,retry,manual};
}
export function Action({label,onPress,active=false,disabled=false}:{label:string;onPress:()=>void;active?:boolean;disabled?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityState={{selected:active,disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[s.action,pressed&&{opacity:0.6},active&&{borderColor:color.gold},disabled&&{opacity:0.45}]}>
    <Text style={s.link}>{label}</Text></Pressable>;
}
export function State({read,restart}:{read:{loading:boolean;error?:string;data?:unknown;retry:()=>void};restart?:()=>void}){
  if(read.loading)return <Text style={s.note}>{read.data?'Refreshing previous results…':'Loading…'}</Text>;
  if(!read.error)return null;
  const expired=read.error==='CURSOR_EXPIRED'&&restart;
  return <View style={s.row}><Text style={s.note}>{expired?'History window expired':read.data?'Showing stale results':'Couldn’t load this section'}</Text>
    <Action label={expired?'Restart history':'Retry'} onPress={expired||read.retry}/></View>;
}
export function Coverage({gaps,attribution,asOf}:{gaps:string[];attribution?:string;asOf:string}){
  return <MarketCredit style={s.note} sources={attribution} detail={[...gaps,'As of '+new Date(asOf).toLocaleString()].join(' · ')} />;
}
export const s=StyleSheet.create({
  panel:{gap:10,paddingVertical:10},row:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8},
  action:{borderWidth:1,borderColor:color.border,borderRadius:8,paddingHorizontal:12,minHeight:40,justifyContent:'center'},
  link:{color:color.gold,fontSize:13,fontWeight:'600'},title:{color:color.text,fontWeight:'600',fontSize:15},
  note:{color:color.dim,fontSize:12,lineHeight:18},body:{color:color.text,fontSize:13,lineHeight:20},
  entry:{paddingVertical:10,gap:4,borderBottomWidth:StyleSheet.hairlineWidth,borderColor:color.border},
});
