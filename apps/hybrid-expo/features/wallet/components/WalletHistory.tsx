import {useEffect,useState} from 'react';
import {Pressable,Text,View} from 'react-native';
import type {WalletHistoryPage,WalletEvent} from '@myboon/shared/wallet-summary';
import {quantity,mergeHistory,walletWindow} from '../wallet-history';
import {Action,Coverage,s,State,useWalletRead} from './WalletRead';

export function WalletHistory({solana,assetKey}:{solana:string;assetKey?:string}){
  const [period]=useState(()=>walletWindow(7));
  const [cursor,setCursor]=useState<string>();
  const [rows,setRows]=useState<WalletEvent[]>([]);
  const [expanded,expand]=useState<string>();
  const query=new URLSearchParams({solana,...period,...(assetKey?{assetKey}:{}),...(cursor?{cursor}:{})});
  const read=useWalletRead<WalletHistoryPage>(solana,'/wallet/history?'+query);
  const data=read.data;
  useEffect(()=>{if(data)setRows(prev=>mergeHistory(cursor?prev:[],data.events));},[data,cursor]);
  return <View style={s.panel}>
    <Text style={s.title}>History · 7 days</Text>
    <Text selectable style={s.note}>{solana}{'\n'}{period.from} – {period.to}{assetKey?'\n'+assetKey:''}</Text>
    {rows.map(e=><Pressable key={e.id} style={s.entry} accessibilityRole="button"
      accessibilityState={{expanded:expanded===e.id}} onPress={()=>expand(expanded===e.id?undefined:e.id)}>
      <Text style={s.title}>{e.kind==='unknown'?'Balance change':e.kind} · {e.status}</Text>
      <Text style={s.note}>{new Date(e.at).toLocaleString()} · {e.venue??'Solana'}</Text>
      {e.legs.map((l,i)=><Text key={i} style={s.body}>{quantity(l.deltaRaw,l.decimals,true)} {l.assetKey.includes(':native:')?'SOL':l.assetKey.split(':').pop()}</Text>)}
      {expanded===e.id?<Text selectable style={s.note}>{e.sources.join(' + ')}{'\n'}{e.tx??e.id}{rows.filter(f=>e.tx&&f.tx===e.tx&&f.kind==='fee'&&f.id!==e.id)
        .map(f=>'\nFee '+f.legs.map(l=>quantity(l.deltaRaw,l.decimals)+' SOL').join(' · '))}</Text>:null}
    </Pressable>)}
    {!rows.length&&data&&!data.events.length?<Text style={s.note}>No records in the covered period.</Text>:null}
    <State read={read} restart={()=>{setCursor(undefined);setRows([]);}}/>
    {data?<Coverage {...data}/>:null}
    {data?.nextCursor?<Action label="Older events" onPress={()=>setCursor(data.nextCursor!)}/>:null}
  </View>;
}
