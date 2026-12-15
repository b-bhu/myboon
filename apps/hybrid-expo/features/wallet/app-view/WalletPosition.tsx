import {useState} from 'react';
import {Text,View} from 'react-native';
import type {TradingResult,WalletHoldings} from '@myboon/shared/wallet-summary';
import {selectHolding} from './holding-detail';
import {quantity} from '../wallet-history';
import {usdText} from '../wallet-performance';
import {Action,Coverage,s,State,useWalletRead} from '../components/WalletRead';
import {HoldingUpdates} from '../components/HoldingUpdates';
import {WalletHistory} from '../components/WalletHistory';

type Props={solana:string|null;mint:string;assetKey?:string};
export function WalletPosition(props:Props){
  return props.solana?<Position key={[props.solana,props.mint,props.assetKey].join('|')} {...props} solana={props.solana}/>:null;
}
function Position({solana,mint,assetKey}:Props&{solana:string}){
  const [tab,set]=useState<string>();
  const [selected,choose]=useState(assetKey);
  const holdings=useWalletRead<WalletHoldings>(solana,'/wallet/holdings?solana='+solana);
  const matches=holdings.data?.items.filter(h=>h.mint===mint)??[];
  const holding=selectHolding(matches,mint,selected);
  const read=useWalletRead<TradingResult>(solana,holding?'/wallet/trading-result?'+new URLSearchParams({solana,assetKey:holding.assetKey}):null);
  const data=read.data;
  if(holdings.data&&!matches.length)return null;
  return <View style={s.panel}>
    <Text style={s.title}>Your position</Text>
    <State read={holdings}/>
    {matches.length>1?<View style={s.row}>{matches.map(h=><Action key={h.assetKey} label={h.kind==='native'?'Native SOL':'Wrapped SOL'}
      active={selected===h.assetKey} onPress={()=>{choose(h.assetKey);set(undefined);}}/>)}</View>:null}
    {holding?<><Text style={s.body}>{quantity(holding.quantityRaw,holding.decimals)} {holding.symbol??holding.mint} · {usdText(holding.valueUsd)}</Text>
      <State read={read}/>
      {data?<><Text style={s.note}>{data.scope}{data.attribution && /coingecko/i.test(data.source) ? '' : ' · ' + data.source}</Text>
        <Text style={s.body}>Acquisition price   {usdText(data.acquisitionUsd)}{'\n'}Average buy   {usdText(data.averageBuyUsd)}
          {'\n'}Realized trading P&L   {usdText(data.realizedUsd,true)}{'\n'}Unrealized trading P&L   {usdText(data.unrealizedUsd,true)}</Text>
        <Text style={s.note}>{data.method}</Text><Coverage {...data}/></>:null}
      <View style={s.row}><Action label="History" active={tab==='history'} onPress={()=>set(tab==='history'?undefined:'history')}/>
        {holding.assetRef?<Action label="Updates" active={tab==='updates'} onPress={()=>set(tab==='updates'?undefined:'updates')}/>:null}
      </View>
      {tab==='history'?<WalletHistory key={holding.assetKey} solana={solana} assetKey={holding.assetKey}/>:null}
      {tab==='updates'&&holding.assetRef?<HoldingUpdates solana={solana} assetRef={holding.assetRef}/>:null}
    </>:null}
  </View>;
}
