// Fictional price path shared by demo feeds. The source belongs to the round,
// so a differently sourced contract can state its own opening and closing rule.
const coins={
  BTC:{name:'Bitcoin',base:98350,dec:2,step:100,vol:842000,seed:5},
  ETH:{name:'Ethereum',base:3430,dec:2,step:9,vol:526000,seed:26},
  SOL:{name:'Solana',base:182.10,dec:2,step:0.85,vol:216000,seed:29},
  XRP:{name:'XRP',base:2.4234,dec:4,step:0.016,vol:98000,seed:84}
}
const windowsMins=[5,15,60,240,1440]
const intervalLabel=m=>({5:'5m',15:'15m',60:'1h',240:'4h',1440:'1d'})[m]
const timeUTC=t=>new Date(t).toISOString().slice(11,16)
const windowLabel=g=>timeUTC(g.start)+'–'+timeUTC(g.end)+' UTC'
const datedWindow=g=>when(g.start)+' '+(g.mins===1440?'24h from 00:00 UTC':windowLabel(g))
const decimals=Object.fromEntries([2,4].map(d=>[d,new Intl.NumberFormat('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})]))
const usdPrice=(asset,v)=>'$'+decimals[coins[asset].dec].format(v)
const clockKey='boon.fast.clock.1'
function clockLoad(){
  try{return JSON.parse(localStorage.getItem(clockKey))||{}}catch{return {}}
}
let demoClock=clockLoad()
let replayAt=null,checkedThrough=null
function fastNow(){
  if(replayAt!=null)return replayAt
  return Math.floor((Date.now()+demoClock.offset)/1000)*1000
}
function saveClock(){
  try{localStorage.setItem(clockKey,JSON.stringify(demoClock))}catch{$('#storage-alert').hidden=false}
}
function jumpClock(t){
  demoClock.offset=t-Date.now()
  saveClock()
}
function resetClock(){
  demoClock={}
  checkedThrough=null
  jumpClock(now()+156000)
}
if(!Number.isFinite(demoClock.offset))resetClock()

function refAt(asset,t){
  const {seed,base:mid,step,dec}=coins[asset]
  const sec=(t-base)/1000
  function wave(period,scale){
    const k=sec/period
    const noise=n=>{
      const value=Math.sin(n*17.713+period*21.67+seed*37.1)*17892.61
      return value-Math.floor(value)-.5
    }
    const lo=Math.floor(k)
    return (noise(lo)+(noise(lo+1)-noise(lo))*(k-lo)-noise(0))*scale
  }
  let drift=wave(37117,13)+wave(4096,5)+wave(633,2.5)+wave(92,1.4)+wave(29,.72)+wave(6,.28)+wave(2,.14)
  // A fixed first stretch for the walkthrough, then blend into the ongoing feed.
  if(sec>=0&&sec<360){
    const samples=[0,.12,.05,-.18,-.25,-.08,.02,.28,.19,.43,.52,.30,.42,.78,.69,.68,.95,.77,.67,.85,.58,.69,.4,.21,.32,.47,.75,.82,.97,1.16,1.05,.84,.76,.59,.44,.51,.67]
    const index=Math.floor(sec/10)
    const sign={BTC:1,ETH:-1,SOL:.74,XRP:-.65}[asset]
    const v=sign*(samples[index]+(samples[index+1]-samples[index])*(sec/10-index))+wave(3,.17)+wave(11,.15)
    drift=v+(drift-v)*Math.max(0,(sec-300)/60)
  }
  return Number((mid+drift*step).toFixed(dec))
}
function roundOdds(g,t){
  const m=Math.max(g.start,Math.min(g.end,t))
  const ratio=(m-g.start)/(g.end-g.start)
  const distance=(refAt(g.asset,m)-refAt(g.asset,g.start))/coins[g.asset].step
  const uncertainty=Math.pow(g.mins/5,.28)*Math.sqrt(1.05-ratio)
  const noise=Math.sin(m/19000+coins[g.asset].seed)*2
  return Math.max(2,Math.min(98,Math.round(50+46*Math.tanh(.44*distance/uncertainty)+noise)))
}
const roundState=(g,t=fastNow())=>t<g.start?'upcoming':t<g.end?'live':t<g.end+4000?'pending':'settled'
const durationMs=mins=>mins*60000
const currentStart=(mins,t=fastNow())=>Math.floor(t/durationMs(mins))*durationMs(mins)
function roundRule(g,i){
  const price=usdPrice(g.asset,refAt(g.asset,g.start))
  return g.reference+' at close '+(i?'below ':'at or above ')+price
}
function round(asset='BTC',mins=5,start=currentStart(mins)){
  const end=start+durationMs(mins)
  // Sample market metadata only. Actual contracts supply their own sources.
  const reference=mins===60?'Binance '+asset+'/USDT':mins===5||mins===15?'Chainlink '+asset+'/USD':'Demo '+asset+'/USD'
  const terms=mins===60?'the close of the one-hour candle is at least its open':'the final reading is at least the opening reading'
  const g={
    fast:true,asset,mins,start,end,id:`fm-${asset}-${mins}-${start}`,topic:'Fast markets',
    label:asset+' '+intervalLabel(mins),sides:['Up','Down'],close:(end-base)/hours,
    volume:Math.round(coins[asset].vol*Math.pow(mins/5,.28)/1000)*1000,
    sizes:[[1480,1540],[1480,1540]],reference,source:'Simulated '+reference,
    rules:`${reference} determines the result. Up wins if ${terms}. A tie pays Up and a lower close pays Down. The target is fixed when the round starts. These readings are simulated.`,
    get result(){
      if(roundState(this)!=='settled')return null
      return refAt(asset,end)>=refAt(asset,start)?'Up':'Down'
    }
  }
  g.question=`${asset} ${intervalLabel(mins)} ${datedWindow(g)}`
  return g
}
function lookupRound(id){
  const [,asset,m,s]=id.split('-')
  if(!Object.hasOwn(coins,asset)||!windowsMins.includes(+m)||!Number.isSafeInteger(+s)||currentStart(+m,+s)!==+s)return
  return round(asset,+m,+s)
}
function roundChance(g){
  if(g.result)return g.result==='Up'?100:0
  // The simulated order book updates in 10-second increments.
  return roundOdds(g,Math.floor(fastNow()/10000)*10000)
}
const fastKinds={fast:'Fast markets',targets:'Targets',ranges:'Ranges',launches:'Pre-market',events:'Events'}
// Resolution previews complete one sample market without advancing other clocks.
const scenarios=[
  ['Yes','ETH reached $4,054 on February 18.'],
  ['No','SOL peaked at $196.40 before the cutoff.'],
  ['Yes','XRP reached $3.05 on January 29.'],
  ['Yes','BTC closed at $98,625.30.'],
  ['No','ETH closed above the range at $3,542.80.'],
  ['Yes','SOL closed at $188.01.'],
  ['No','XRP closed above the range at $2.72.'],
  ['Yes','Orbit opened at a fully diluted valuation of $1.12 billion.'],
  ['No','Nimbus had not launched by the deadline.'],
  ['No','The highest daily median fee was $7.60.'],
  ['Yes','The sample upgrade activated on February 22.'],
  ['Yes','Solana recorded 104 million non-vote transactions on January 28.']
]
const otherCrypto=[
  ['ETH','targets','Will ETH reach $4,000 in February?',34,852,'Yes if the ETH/USD reference reaches $4,000 at any point in February.'],
  ['SOL','targets','Will Solana cross $200 by Friday?',42,132,'Yes if the SOL/USD reference trades above $200 before January 30 UTC.'],
  ['XRP','targets','Will XRP reach $3 this month?',23,180,'Yes if the XRP/USD reference reaches $3 before February 1 UTC.'],
  ['BTC','ranges','Bitcoin between $95k and $100k on Friday?',55,132,'Yes if the BTC/USD reference at close is at least $95,000 and below $100,000.'],
  ['ETH','ranges','Ethereum between $3,000 and $3,500 at month end?',58,180,'Yes if the closing ETH/USD reference is at least $3,000 and below $3,500.'],
  ['SOL','ranges','Solana between $180 and $190 on Friday?',29,132,'Yes if the closing SOL/USD reference is at least $180 and below $190.'],
  ['XRP','ranges','XRP between $2 and $2.50 on Friday?',62,132,'Yes if the closing XRP/USD reference is at least $2 and below $2.50.'],
  ['','launches','Will Orbit open above a $1B valuation?',38,300,'Yes if fictional token Orbit has a fully diluted valuation above $1 billion at the opening auction. No launch by close pays No.'],
  ['','launches','Will Nimbus launch before March?',51,852,'Yes if trading opens for the fictional Nimbus token before March 1 UTC.'],
  ['BTC','events','Will Bitcoin fees exceed $10 this week?',19,180,'Yes if the daily median transaction fee exceeds $10 on any day from January 25 to 31 UTC.'],
  ['ETH','events','Will the Ethereum upgrade go live in February?',65,852,'Yes if the sample upgrade activates on Ethereum mainnet during February UTC.'],
  ['SOL','events','Will Solana hit 100M daily transactions?',36,180,'Yes if daily non-vote transactions exceed 100 million in a UTC day before February 1.']
].map(([asset,kind,question,p,close,rules],n)=>({
  id:'crypto-'+n,asset,kind,question,topic:'Crypto '+fastKinds[kind],result:scenarios[n][0],final:scenarios[n][1],tags:asset+' '+(coins[asset]?.name||'token launch'),
  prices:[p,p+3],moves:[n%2?4:-6,3],volume:243000+n*17000,close,rules,source:'Demo reference and event report',sizes:[[950,730],[740,810]]
}))
Object.assign(catalog.find(g=>g.id==='bitcoin'),{asset:'BTC',kind:'targets'})
catalog.push(...otherCrypto)
// A suspended tab and "Skip to round end" must match the same book as live playback.
// Replay only quote boundaries with pending orders, never persist the temporary time.
function advanceFastFeed(){
  const until=fastNow()
  const pending=ledger.pendingWindows()
  let changed=false
  if(pending.length){
    const earliest=Math.min(...pending.map(o=>o.placedAt))
    const start=Math.max(checkedThrough??earliest,earliest)
    const last=Math.min(until,Math.max(...pending.map(o=>get(o.id).end)))
    try{
      for(let t=(Math.floor(start/10000)+1)*10000;t<last;t+=10000){
        replayAt=t
        if(ledger.tickFast()){
          changed=true
          if(!ledger.pendingWindows().length)break
        }
      }
    }finally{replayAt=null}
  }
  checkedThrough=until
  return ledger.tickFast()||changed
}
