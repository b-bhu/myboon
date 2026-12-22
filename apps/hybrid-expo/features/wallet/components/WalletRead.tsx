import { MarketCredit } from '@/components/MarketCredit';
import {useEffect,useState} from 'react';
import {Pressable,StyleSheet,Text,View} from 'react-native';
import {fetchWithTimeout,resolveApiBaseUrl} from '@/lib/api';
import {apiClientSessionHeaders} from '@/lib/api-client-session';
import {swapTheme as color} from '@/features/swap/swap.theme';

export function useWalletRead<T>(scope:string,path:string|null){
  const key=scope+'|'+path;
  const [version,retry]=useState(0);
  const [result,set]=useState<{key:string;data?:T;loading:boolean;error?:string}>({key:'',loading:false});
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    set(prev=>({key,loading:true,data:prev.key===key?prev.data:undefined}));
    void fetchWithTimeout(resolveApiBaseUrl()+path,{headers:{Accept:'application/json',...apiClientSessionHeaders()},
      signal:controller.signal,timeoutMs:25000}).then(async res=>{
      if(!res.ok){
        const contentType=res.headers?.get('content-type');
        const code=contentType&&!contentType.includes('json')?null:await res.json().then(body=>body?.code,()=>null);
        throw new Error(code || 'HTTP '+res.status);
      }
      const data=await res.json();
      if(!controller.signal.aborted)set({key,data,loading:false});
    }).catch(err=>{
      if(!controller.signal.aborted)set(prev=>({key,loading:false,error:err.message||'unavailable',data:prev.key===key?prev.data:undefined}));
    });
    return ()=>controller.abort();
  },[key,path,version]);
  const state=key===result.key?result:{data:undefined,error:undefined,loading:!!path};
  return {...state,retry:()=>retry(n=>n+1)};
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
