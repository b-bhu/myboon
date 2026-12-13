import {useState} from 'react';
import {View} from 'react-native';
import {Action,s} from './WalletRead';
import {HoldingUpdates} from './HoldingUpdates';
import {WalletPerformance} from './WalletPerformance';
import {WalletHistory} from './WalletHistory';

export function WalletInsights({solana,evm}:{solana:string;evm:string|null}){
  const [tab,set]=useState<string>();
  return <View style={s.panel}>
    <View style={s.row}>{['Change','History','Updates'].map(label=><Action key={label} active={label===tab} label={label}
      onPress={()=>set(tab===label?undefined:label)}/>)}</View>
    {tab==='Change'?<WalletPerformance solana={solana} evm={evm}/>:tab==='History'?<WalletHistory solana={solana}/>:tab==='Updates'?<HoldingUpdates solana={solana}/>:null}
  </View>;
}
