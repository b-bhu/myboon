import type {WalletEvent} from '@myboon/shared/wallet-summary';

export function walletWindow(days:number,now=Date.now()){
  const end=Math.floor(now/3600000)*3600000;
  return {from:new Date(end-days*86400000).toISOString(),to:new Date(end).toISOString()};
}
export function quantity(raw:string,decimals:number,signed=false){
  if(!/^-?\d+$/.test(raw)||!Number.isInteger(decimals)||decimals<0||decimals>255)return '—';
  const value=raw.replace('-','').padStart(decimals+1,'0');
  const tail=decimals?value.slice(-decimals).replace(/0+$/,''):'';
  return (raw.startsWith('-')?'−':signed?'+':'')+(decimals?value.slice(0,-decimals):value)+(tail?'.'+tail:'');
}
export function mergeHistory(before:WalletEvent[],page:WalletEvent[]){
  return [...new Map([...before,...page].map(e=>[e.id,e])).values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
}
