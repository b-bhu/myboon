import {Text,View} from 'react-native';
import {useRouter} from 'expo-router';
import type {WalletHoldings} from '@myboon/shared/wallet-summary';
import {holdingHref} from '../app-view/holding-detail';
import {holdingMovement} from '../portfolio-map.tiles';
import {usdText} from '../wallet-performance';
import {Action,Coverage,s,State,useWalletRead} from './WalletRead';
import {PortfolioMap} from './PortfolioMap';

export function SpotMap({solana,openList}:{solana:string;openList:()=>void}){
  const router=useRouter();
  const read=useWalletRead<WalletHoldings>(solana,'/wallet/holdings?solana='+solana);
  const tiles=(read.data?.items??[]).flatMap(h=>{
    const valueUsd=Number(h.valueUsd);
    if(!Number.isFinite(valueUsd)||valueUsd<=0)return [];
    const {label,fill}=holdingMovement(h.move24hPct,read.error?'stale':h.freshness);
    const name=(h.kind==='native'?'SOL':h.symbol??h.mint.slice(0,5))+' · '+label;
    return [{key:h.assetKey,name,fill,valueUsd,valueText:usdText(h.valueUsd),other:false,stale:!!read.error,
      accessibilityLabel:name+' market movement, holding '+usdText(h.valueUsd),
      onPress:()=>router.push(holdingHref(h.mint,h.assetKey))}];
  });
  return <View style={s.panel}>
    <Text style={s.note}>Area by holding value · 24h market movement</Text>
    <Text style={s.note}>Green up · Red down · Blue flat or unavailable</Text>
    <State read={read}/>
    {tiles.length?<PortfolioMap items={tiles} totalUsd={tiles.reduce((sum,t)=>sum+t.valueUsd,0)}/>:null}
    {read.data?<Coverage {...read.data}/>:null}
    <Action label="All Spot holdings" onPress={openList}/>
  </View>;
}
