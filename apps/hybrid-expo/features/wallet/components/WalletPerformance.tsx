import {useState} from 'react';
import {Pressable,Text,View} from 'react-native';
import type {Contributions,WalletPerformanceResponse} from '@myboon/shared/wallet-summary';
import {walletWindow} from '../wallet-history';
import {drivers,usdText} from '../wallet-performance';
import {Coverage,s,State,useWalletRead} from './WalletRead';

export function WalletPerformance({solana,evm}:{solana:string;evm:string|null}){
  const [period]=useState(()=>walletWindow(1));
  const [active,select]=useState<keyof Contributions>();
  const params=new URLSearchParams({...period,solana,...(evm?{evm}:{})});
  const read=useWalletRead<WalletPerformanceResponse>(solana,'/wallet/performance?'+params);
  const data=read.data;
  return <View style={s.panel}>
    <Text style={s.title}>Portfolio change · 24 hours</Text>
    <Text selectable style={s.note}>{[solana,evm,period.from+' – '+period.to].filter(Boolean).join('\n')}</Text>
    <State read={read}/>
    {data?<>{data.delta===null?<Text style={s.note}>The full portfolio comparison is unavailable. Expand a row for covered positions.</Text>:null}
      {drivers.map(([key,label])=>{
        const rows=data.byPosition.filter(row=>row[key]!==null);
        const signed=key!=='opening'&&key!=='closing';
        return <Pressable key={key} accessibilityRole="button" accessibilityState={{expanded:active===key}}
          onPress={()=>select(active===key?undefined:key)} style={s.entry}>
          <Text style={s.body}>{label}   {usdText(data[key],signed)} {rows.length?' · '+rows.length+' positions':''}</Text>
          {active===key?(rows.length?rows.map(row=><Text key={row.assetKey} style={s.note}>
            {row.assetKey.includes(':native:')?'Native SOL':row.assetKey} · {usdText(row[key],signed)}</Text>)
            :<Text style={s.note}>No verified position breakdown</Text>):null}
        </Pressable>;
      })}
      <Coverage {...data}/></>:null}
  </View>;
}
