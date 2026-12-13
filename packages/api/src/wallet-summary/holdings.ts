import type { Holding,WalletHoldings } from '@myboon/shared/wallet-summary'
import { SOL_MINT } from '@myboon/shared/latest-updates'
import type { CoingeckoClient } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { getWalletBalances,type CoingeckoWalletHolding } from '../coingecko/wallets.js'
import { balanceOrigin, fetchWalletBalances,type SpotWalletBalances } from '../spot/balances.js'

export const validAssetKey = (key:string) => key === 'solana:native:'+SOL_MINT || /^solana:spl:[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)
export const decimal = (s:unknown):s is string => typeof s==='string' && /^-?\d{1,36}(?:\.\d{1,36})?$/.test(s)

export type Quote = {row:CoingeckoWalletHolding; at:number; stale:boolean}
export function joinHoldings(wallet:SpotWalletBalances,quotes:Quote[],now:number,gaps:string[]=[],origin=balanceOrigin):WalletHoldings {
  const items:Holding[]=[]
  const seen=new Set<string>()
  for(const token of wallet.tokens) {
    const kind=origin(token)
    const assetKey='solana:'+kind+':'+token.mint
    if(!kind || !validAssetKey(assetKey) || !Number.isSafeInteger(Number(token.amount)) ||
      !/^\d+$/.test(token.amount) || !Number.isInteger(token.decimals) || token.decimals<0 || token.decimals>255) {
      gaps.push('Unconfirmed holding identity or quantity')
      continue
    }
    if(seen.has(assetKey)){gaps.push('Duplicate holding excluded');continue}
    seen.add(assetKey)
    if(BigInt(token.amount)===0n)continue
    const matches=quotes.filter(({row})=>row.network==='solana' && (kind==='native'?
      row.token_type==='native':row.address===token.mint && row.token_type!=='native'))
    const q=matches.length===1?matches[0]:undefined
    const confirmed=q && q.row.balance_raw===token.amount && q.row.decimals===token.decimals
    const freshness=!confirmed?'missing':q.stale || now-q.at>900000 || q.at>now?'stale':'fresh'
    const move=freshness==='fresh' && decimal(q?.row.h24_price_change_percentage)?q.row.h24_price_change_percentage:null
    const ref=kind==='native'||token.mint===SOL_MINT?'solana':confirmed?q.row.coingecko_coin_id:null
    const assetRef=ref && /^[a-z0-9][a-z0-9-]{0,63}$/.test(ref)?ref:undefined
    if(!assetRef)gaps.push('Some holdings have no public asset mapping')
    if(move===null)gaps.push('Some market changes are unavailable or stale')
    if(q&&!confirmed)gaps.push('Provider quantity differs from confirmed holdings')
    items.push({assetKey,kind,mint:token.mint,symbol:token.symbol,assetRef,quantityRaw:token.amount,decimals:token.decimals,
      valueUsd:token.valueUsd==null?null:String(token.valueUsd),priceUsd:token.priceUsd==null?null:String(token.priceUsd),
      move24hPct:move,quoteAt:q && Number.isFinite(q.at)?new Date(q.at).toISOString():null,freshness,
      source:confirmed?'Helius + CoinGecko':'Helius'})
  }
  return {asOf:new Date(now).toISOString(),items,gaps:[...new Set(gaps)],partial:!!gaps.length,
    ...(quotes.length?{attribution:COINGECKO_ATTRIBUTION}:{})}
}

export async function readHoldings(solana:string,client?:CoingeckoClient) {
  const wallet=await fetchWalletBalances(solana)
  if(wallet.wallet!==solana)throw new Error('Account mismatch')
  const gaps:string[]=[],quotes:Quote[]=[]
  if(wallet.tokens.length>=1000)gaps.push('Spot page limit reached')
  if(!client)gaps.push('Market enrichment unavailable')
  if(client && wallet.tokens.length) for(let page=1;page<=5;page++) {
    const result=await getWalletBalances(client,solana,['solana'],{page,perPage:100}).catch(()=>null)
    const attrs=result?.ok?result.data.data?.attributes:undefined
    if(!result?.ok || attrs?.wallet_address!==solana || !Array.isArray(attrs.balances)){
      gaps.push('Market page unavailable'); break
    }
    const stamp=attrs.networks?.find(n=>n.network==='solana')?.last_updated_at
    const at=stamp?Date.parse(stamp):result.fetchedAt
    for(const row of attrs.balances)if(row)quotes.push({row,at,stale:result.stale||!Number.isFinite(at)})
    if(attrs.total_holdings!==undefined?quotes.length>=attrs.total_holdings:attrs.balances.length<100)break
    if(page===5)gaps.push('Market page limit reached')
  }
  return joinHoldings(wallet,quotes,Date.now(),gaps)
}
