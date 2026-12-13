import type {Holding} from '@myboon/shared/wallet-summary';
export function selectHolding(rows:Holding[],mint:string,assetKey?:string){
  const matches=rows.filter(h=>h.mint===mint&&(!assetKey||h.assetKey===assetKey));
  return matches.length===1?matches[0]:null;
}
export function holdingHref(mint:string,assetKey?:string){
  return {pathname:'/token/[mint]' as const,params:{mint,...(assetKey?{assetKey}:{})}};
}
