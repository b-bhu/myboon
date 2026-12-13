import {useEffect,useState} from 'react';
import {Pressable,Text,View} from 'react-native';
import {useRouter} from 'expo-router';
import type {TimelineUpdate} from '@myboon/shared/latest-updates';
import type {WalletHoldings} from '@myboon/shared/wallet-summary';
import {storyHref} from '@/features/feed/feed-stories';
import {mergeUpdates,publicReferences,updatePath} from '../holding-updates';
import {Action,Coverage,s,State,useWalletRead} from './WalletRead';

export function HoldingUpdates({solana,assetRef}:{solana:string;assetRef?:string}){
  const holdings=useWalletRead<WalletHoldings>(solana,assetRef?null:'/wallet/holdings?solana='+solana);
  const refs=assetRef?[assetRef]:publicReferences(holdings.data?.items??[]);
  return <View style={s.panel}>
    <Text style={s.title}>Updates for your holdings</Text>
    <State read={holdings}/>
    {holdings.data?<Coverage {...holdings.data}/>:null}
    {refs.length>30?<Text style={s.note}>Showing the first 30 mapped assets</Text>:null}
    {refs.length?<Posts key={solana+refs.join(',')} refs={refs} scope={solana}/>:holdings.data?
      <Text style={s.note}>{holdings.data.items.length?'No public asset mappings':'No Spot holdings'}</Text>:null}
  </View>;
}

function Posts({refs,scope}:{refs:string[];scope:string}){
  const router=useRouter();
  const [cursor,setCursor]=useState<string>();
  const [rows,setRows]=useState<TimelineUpdate[]>([]);
  const read=useWalletRead<{items:TimelineUpdate[];nextCursor:string|null}>(scope,updatePath(refs,cursor));
  const data=read.data;
  useEffect(()=>{if(data)setRows(prev=>mergeUpdates(cursor?prev:[],data.items));},[data,cursor]);
  return <>
    {rows.map(row=><View key={row.id} style={s.entry}>
      <Pressable accessibilityRole="button" onPress={()=>router.push({pathname:'/feed',params:{updateId:row.id}})}>
        <Text style={s.title}>{row.headline}</Text>
        <Text style={s.note}>{new Date(row.publishedAt).toLocaleString()}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={()=>router.push(storyHref(row.entitySlug))}>
        <Text style={s.link}>Open {row.entityName} story</Text>
      </Pressable>
    </View>)}
    {data&&!data.items.length&&!rows.length?<Text style={s.note}>No matching public updates yet.</Text>:null}
    <State read={read}/>
    {data?.nextCursor?<Action label="Older updates" onPress={()=>setCursor(data.nextCursor!)}/>:null}
  </>;
}
