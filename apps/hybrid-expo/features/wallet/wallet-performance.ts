import type {Contributions} from '@myboon/shared/wallet-summary';

export const drivers = [
  ['opening','Opening value'],['closing','Closing value'],['delta','Observed change'],
  ['market','Market movement'],['external','External flows'],['trading','Trading'],
  ['fees','Fees'],['rewards','Rewards'],['unexplained','Unexplained'],
] as const satisfies readonly (readonly [keyof Contributions,string])[];

export function usdText(value:string|null,signed=false){
  if(value===null||!Number.isFinite(Number(value)))return 'Unavailable';
  const n=Number(value);
  return (n<0?'−':n>0&&signed?'+':'')+'$'+Math.abs(n).toLocaleString('en-US',{
    minimumFractionDigits:2,maximumFractionDigits:Math.abs(n)<1?8:2,
  });
}
