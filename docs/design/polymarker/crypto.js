const coinIcon=asset=>sampleImage(asset,asset,'coinIcon')
const tokenIcon=g=>sampleImage(g.id,g.asset||mediaLetters(g.question),'coinIcon')
const lastMins=()=>demoClock.mins||5
const lastCoin=()=>demoClock.asset||'BTC'
const fastPick=(asset=lastCoin(),mins=lastMins())=>round(asset,mins)
const currentAsset=g=>refAt(g.asset,Math.min(fastNow(),g.end))
const refDelta=g=>currentAsset(g)-refAt(g.asset,g.start)
const amountDiff=(asset,value)=>`<span class="${value<0?'fall':'up'}">${value<0?'−':'+'}${usdPrice(asset,Math.abs(value))}</span>`
const clockLabel=g=>g.mins===1440?when(g.start)+' Daily UTC':windowLabel(g)
const timeLeft=(g,t=fastNow())=>{
  const sec=Math.ceil(Math.max(0,(t<g.start?g.start:g.end)-t)/1000)
  const nums=[Math.floor(sec/60)%60,sec%60]
  if(sec>=3600)nums.unshift(Math.floor(sec/3600))
  return nums.map(n=>String(n).padStart(2,'0')).join(':')
}
const timerText=g=>({live:timeLeft(g),upcoming:timeLeft(g),pending:'Resolving',settled:'Final'})[roundState(g)]
const clockButton=g=>`<b class="roundTimer" data-count="${g.id}">${timerText(g)}</b>`
function remember(g){
  demoClock.asset=g.asset
  demoClock.mins=g.mins
  saveClock()
}
function showRound(g,change=false,bookSide=0){
  remember(g)
  if(change&&route.id==='fast')return replace({market:g.id,bookSide,plot:'price'})
  go('fast',null,{market:g.id,bookSide})
}
function liveLinks(){
  const tracked=[...ledger.positions(),...ledger.orders()]
  return [...new Set(tracked.filter(h=>h.id.startsWith('fm-')).map(p=>p.id))].map(get)
}
function recentResult(){
  const history=ledger.history()
  const latest=history.find(h=>h.mode==='settle'&&h.id.startsWith('fm-'))
  if(!latest)return ''
  const g=get(latest.id)
  const profit=history.filter(h=>h.id===g.id).reduce((sum,h)=>sum+(h.profit||0),0)
  return act('watchOpen:'+g.id+':'+latest.index,coinIcon(g.asset)+`<span>Last result for ${g.asset} ${intervalLabel(g.mins)}
    <small>${when(g.start)} at ${timeUTC(g.end)} UTC, ${g.result} won</small></span>`+net(profit)+icon('next'),'resumeLink')
}
function resumeLinks(excludeId){
  const ids=liveLinks()
  if(!ids.length&&!demoClock.asset)return ''
  const list=(ids.length?ids:[fastPick()]).filter(g=>g.id!==excludeId)
  const result=recentResult()
  if(!list.length&&!result)return ''
  return `<div class="resumeRows">${list.map(g=>act('watchOpen:'+g.id+':'+preferredSide(g),
    coinIcon(g.asset)+`<span>${ids.length?fastStatus(g):'Resume'} ${g.asset} ${intervalLabel(g.mins)}<small>${clockLabel(g)}</small></span><b data-count="${g.id}">${timerText(g)}</b>`+icon('next'),'resumeLink')).join('')}${result}</div>`
}
function durationTabs(mins){
  return `<div class="durationTabs">${windowsMins.map(m=>act('duration:'+m,intervalLabel(m),m===mins?'on':'')).join('')}</div>`
}
function arrow(i){
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${i?'M3 3l10 10m0-8v8H5':'M3 13 13 3M5 3h8v8'}"/></svg>`
}
function sideQuote(g,i){
  if(route.id!=='fast')return `<span>${arrow(i)}${side(g,i)} <b>${chance(g,i)}%</b>${icon('next')}</span>`
  const offer=ask(g,i)
  return `<span>${arrow(i)}${side(g,i)} <b>${offer?cents(offer.price):'Limit'}</b></span>`
}
function fastActions(g){
  const action=route.id==='fast'?'pick':'watchOpen'
  return `<div class="fastActions">${[0,1].map(i=>act(`${action}:${g.id}:${i}`,sideQuote(g,i),'direction '+(i?'lower':'higher'))).join('')}</div>`
}
function spark(g){
  const end=fastNow(),start=Math.min(g.start,end-30000)
  const points=Array.from({length:65},(_,i)=>refAt(g.asset,start+(end-start)*i/64))
  const lo=Math.min(...points),gap=Math.max(...points)-lo||1
  const y=p=>+(35-31*(p-lo)/gap).toFixed(1)
  const level=y(refAt(g.asset,g.start))
  return `<svg class="trace" aria-hidden="true" viewBox="0 0 112 40" preserveAspectRatio="none"><path stroke="var(--dim)" stroke-dasharray="2 4" stroke-width="1" d="M0 ${level}h112"/><polyline stroke="${refDelta(g)<0?'var(--negative)':'var(--positive)'}" points="${points.map((v,i)=>`${i*1.7},${y(v)}`).join(' ')}"/></svg>`
}
function coinRow(g,preview=false){
  if(!priceAvailable(g))return `<article class="coinRow" data-live="${g.id}">
    ${act('read:'+g.id,coinIcon(g.asset)+'<span class="coinLabel">'+coins[g.asset].name+'<small>Reference unavailable</small></span>'+icon('next'),'coinHeadline')}
    ${preview?'':fastActions(g)}
  </article>`
  return `<article class="coinRow" data-live="${g.id}">
    ${act('read:'+g.id,`${coinIcon(g.asset)}<span class="coinLabel">${coins[g.asset].name}<small>${g.asset} ${vol(g)} vol.</small></span><span class="spark">${spark(g)}</span>
    <span class="rowRef"><b>${usdPrice(g.asset,currentAsset(g))}</b>${amountDiff(g.asset,refDelta(g))}</span>${icon('next')}`,'coinHeadline')}
    <div class="targetCaption">Price to beat <b>${usdPrice(g.asset,refAt(g.asset,g.start))}</b></div>
    ${preview?'':fastActions(g)}
  </article>`
}
// Show the elapsed portion of this round, anchored to its actual opening price.
function discoverTrace(g){
  const end=Math.min(fastNow(),g.end)
  const samples=Array.from({length:121},(_,i)=>refAt(g.asset,g.start+(end-g.start)*i/120))
  const min=Math.min(...samples),range=Math.max(...samples)-min
  const y=v=>range?+(68-60*(v-min)/range).toFixed(1):38
  const path=samples.map((v,i)=>`${i*3},${y(v)}`).join(' ')
  return `<svg aria-hidden="true" viewBox="0 0 360 76" preserveAspectRatio="none">
    <defs><linearGradient id="btcFill" x2="0" y2="1"><stop stop-color="var(--positive)" stop-opacity=".21"/><stop offset="1" stop-color="var(--positive)" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,76 ${path} 360,76" fill="url(#btcFill)" stroke="none"/>
    <path d="M0 ${y(samples[0])}H360" stroke="var(--dim)" stroke-width="1.3" stroke-dasharray="5 5"/>
    <polyline points="${path}" stroke="var(--positive)" stroke-width="2.3" vector-effect="non-scaling-stroke"/>
    <circle cx="360" cy="${y(samples.at(-1))}" r="4" fill="var(--positive)" stroke="var(--screen)"/>
  </svg>`
}
function assetMenu(){
  const asset=route.asset||''
  return `<div class="assetMenu">${act('filterCoin:all','All',asset?'':'on')}${Object.keys(coins).map(a=>act('filterCoin:'+a,coinIcon(a)+a,a===asset?'on':'')).join('')}</div>`
}
function cryptoHub(){
  const kind=route.kind||'fast',mins=route.mins||lastMins()
  const assets=route.asset?[route.asset]:Object.keys(coins)
  const g=round(assets[0],mins)
  const categories=`<div class="rail cryptoKinds">${Object.keys(fastKinds).map(k=>act('kindCrypto:'+k,fastKinds[k],kind===k?'on':'')).join('')}</div>`
  const items=catalog.filter(m=>m.kind===kind&&(!route.asset||route.asset===m.asset))
  const menu=categories+(kind==='launches'?'':assetMenu())
  if(kind!=='fast')return menu+(items.length?marketList(items,fastKinds[kind]):
    `<div class="empty"><h2>No ${fastKinds[kind].toLowerCase()} for ${route.asset}</h2>${act('filterCoin:all','See all assets','text')}</div>`)
  const clock=`<div class="marketTime"><span><i></i>${clockLabel(g)}</span>${clockButton(g)}</div>`
  const one=route.asset?`<div class="section"><h2>More on ${coins[route.asset].name}</h2></div>`+catalog.filter(m=>!m.fast&&m.asset===route.asset).map(row).join(''):''
  return menu+resumeLinks()+durationTabs(mins)+clock+assets.map(asset=>coinRow(round(asset,mins))).join('')+one
}
const roundWindow=g=>when(g.start)+'  '+(g.mins===1440?'00:00 UTC':windowLabel(g))
const referenceMissing=g=>!!(route.feedOff||demoClock.referenceOutage?.[g.asset])
const priceAvailable=g=>!referenceMissing(g)&&Number.isFinite(refAt(g.asset,g.start))&&Number.isFinite(currentAsset(g))
const roundTab=(action,label,active)=>`<button data-action="${action}" aria-pressed="${active}">${label}</button>`
function fastBook(g){
  const i=route.bookSide===1?1:0
  return `<div class="fastBook">
    <div class="fastBookBar"><div class="pmTabs">${g.sides.map((s,j)=>roundTab('fastSide:'+j,s,i===j)).join('')}</div>
      <small>Size in shares</small></div>
    ${depth(g,i)}</div>`
}
function roundHeading(g,state){
  const picker=act('coins',coinIcon(g.asset)+`<span>${coins[g.asset].name} Up or Down</span>`+icon('down'),'assetPicker')
  const chooser=act('rounds',`<span>${roundWindow(g)}</span>`+icon('down'),'chooseRound')
  const clock=state==='settled'?`<small>Closed</small><b class="${g.result==='Up'?'up':'fall'}">${g.result} won</b>`:
    state==='pending'?'<small>Closed</small><b>Resolving</b>':
    `<small>${state==='live'?'Time left':'Starts in'}</small><b data-count="${g.id}">${timeLeft(g)}</b>`
  return `<div class="fastHead"><div><h1>${picker}</h1>${chooser}</div><div class="fastClock">${clock}</div></div>
    <div class="pmTabs fastDurations">${windowsMins.map(m=>roundTab('duration:'+m,intervalLabel(m),m===g.mins)).join('')}</div>`
}
function fastPage(g){
  const state=roundState(g),live=state==='live',future=state==='upcoming'
  const available=!future&&priceAvailable(g)
  const views=[...(available?['price']:[]),'odds',...(live?['book']:[])]
  const mode=views.includes(route.plot)?route.plot:views[0]
  const labels={price:'Price',odds:'Odds',book:'Order book'}
  const stats=available?`<div class="refStats" data-ref="${g.id}">
    <div><small>Price to beat</small><b>${usdPrice(g.asset,refAt(g.asset,g.start))}</b></div>
    <div><small>${live?'Current price':'Closing price'}</small><b class="refValue">${usdPrice(g.asset,currentAsset(g))}</b>
    <span class="refDiff">${amountDiff(g.asset,refDelta(g))}</span></div></div>`:
    '<p class="feedMsg">Price feed unavailable. New buys are paused. You can still check odds and manage positions.</p>'
  const viewsBar=views.length===1?'':`<div class="fastControls dtTabs">${views.map(k=>roundTab('plot:'+k,labels[k],k===mode)).join('')}</div>`
  const status=state==='pending'?'<p class="feedMsg">Trading closed. Checking the closing price.</p>':''
  const body=future?'<p class="futureRound">The price to beat is set when the round opens. Trading starts then.</p>':
    stats+status+viewsBar+(mode==='book'?fastBook(g):fastChart(g,mode))+
    `<div class="fastSource"><span>${g.source}</span><span>${vol(g)} traded</span></div>`
  const simulator=`<details class="disclosure fastSim"><summary>Round simulator ${icon('down')}</summary>
    <p>Prices update every second. The order book updates every 10 seconds. Skipping ahead moves all fast markets.</p>
    ${live||future?act('ff:'+g.id,icon('time')+(future?'Skip to round start':'Skip to round end'),'skipRound'):''}
    ${future?'':act('feedToggle',referenceMissing(g)?'Restore price feed':'Simulate missing price feed','skipRound')}</details>`
  const info=`<details class="disclosure fastRules"><summary>How this round settles ${icon('down')}</summary><p>${g.rules}</p></details>`
  $('#dock').innerHTML=live?(available?fastActions(g):act('feedToggle','Retry price feed','cta primary')):act('latest','Open live '+g.asset+' '+intervalLabel(g.mins)+' round','cta primary')
  return `<div class="fastDetail" data-window-id="${g.id}" data-state="${state}" data-price="${available}">
    ${roundHeading(g,state)}${body}${state==='settled'?fullReceipt(g,true).replaceAll(' · ',' '):detailPositions(g)}
    ${info}${simulator}</div>`
}
function rowWindow(g,active=false){
  const state=roundState(g)
  const info=state==='settled'?`<b class="${g.result==='Up'?'up':'fall'}">${g.result} won</b>`:
    state==='pending'?'Resolving':state==='upcoming'?'Next':'Live'
  const time=g.mins===1440?'':timeUTC(g.start)+'–'+timeUTC(g.end)
  return act('inspect:'+g.id,`<span>${when(g.start)} ${time}</span>${info}${icon(active?'check':'next')}`,'windowRow'+(state==='pending'?' resolving':'')+(active?' chosen':''))
}
function selectRound(g){
  const start=currentStart(g.mins)
  const starts=[1,0,-1,-2,-3,-4,-5,-6].map(n=>start+n*durationMs(g.mins))
  if(!starts.includes(g.start))starts.push(g.start)
  show(`${g.asset} ${intervalLabel(g.mins)} rounds (UTC)`,starts.map(t=>rowWindow(round(g.asset,g.mins,t),t===g.start)).join(''))
  sheet.dataset.schedule=g.id
  sheet.dataset.started=start
}
function chooseCoin(g){
  show('Switch asset',Object.keys(coins).map(a=>act('asset:'+a,coinIcon(a)+`<span>${coins[a].name}</span><b>${a}</b>`+(g.asset===a?icon('check'):''),'option chooseSaved')).join(''))
}
function endRound(g){
  const state=roundState(g)
  if(state!=='live'&&state!=='upcoming')return showRound(g,true)
  const start=state==='upcoming'
  show(start?'Skip to round start?':'Skip to round end?',`<h3>${g.asset} ${roundWindow(g)}</h3><p>This advances all fast markets. Open orders are checked against skipped quotes and expire at their round’s cutoff. Winning shares pay $1 each after resolution.</p>`+
    act((start?'beginRound:':'finish:')+g.id,'Skip to '+timeUTC(start?g.start:g.end)+' UTC','cta primary')+act('close','Keep watching','text'))
}
function cryptoAction(action,id,index,button){
  const g=route.id==='fast'?get(route.market):null
  switch(action){
    case 'previewClose':
      return show('Settle this demo market?',`<h3>${title(get(id))}</h3><p>Simulate the final result for this market only. Open orders expire and winning shares pay $1 each. Reset the demo to trade this market again.</p>`+
        act('resolve:'+id,'Show result and settle','cta primary')+act('close','Keep trading','text'))
    case 'resolve':{
      if(!get(id)?.kind||closed(get(id)))return sheet.close()
      demoClock.resolved={...demoClock.resolved,[id]:true}
      saveClock()
      ledger.settle()
      return replace({})
    }
    case 'activity':return go('portfolio',null,{panel:'history'})
    case 'kindCrypto':return replace({kind:id,asset:id==='launches'?'':route.asset})
    case 'filterCoin':return replace({asset:id==='all'?'':id})
    case 'duration':
      if(g)return showRound(round(g.asset,+id),true)
      demoClock.mins=+id;saveClock()
      return replace({mins:+id})
    case 'asset':return showRound(round(id,g.mins,g.start),true)
    case 'coins':return chooseCoin(g)
    case 'rounds':return selectRound(g)
    case 'inspect':return showRound(get(id),true)
    case 'latest':return showRound(round(g.asset,g.mins),true)
    case 'plot':
    case 'fastSide':
    case 'feedToggle':{
      if(action==='plot')route.plot=id
      if(action==='fastSide')route.bookSide=+id
      if(action==='feedToggle'){
        demoClock.referenceOutage={...demoClock.referenceOutage,[g.asset]:!referenceMissing(g)}
        delete route.feedOff
        saveClock()
      }
      history.replaceState(route,'')
      refreshRound()
      const focus=action==='feedToggle'?'feedToggle':action+':'+id
      $('.fastDetail [data-action="'+focus+'"]')?.focus({preventScroll:true})
      return
    }
    case 'ff':return endRound(get(id))
    case 'beginRound':
    case 'finish':{
      const selected=get(id)
      const to=action==='beginRound'?selected.start:selected.end
      if(fastNow()<to)jumpClock(to)
      advanceFastFeed()
      return showRound(selected,true)
    }
    case 'returnRound':return showRound(get(id),true,preferredSide(get(id)))
    default:return tradeAction(action,id,index,button)
  }
}

function roundEnded(g){
  show('Round closed',`<h3>${g.asset} ${roundWindow(g)}</h3><p>No trade was placed. This ticket belonged to the round that just ended.</p>`+
    act('returnRound:'+g.id,'View round','cta primary')+act('close','Done','text'))
}
function checkTicket(){
  if(!sheet.open)return
  if(pitchTick())return
  if(sheet.dataset.schedule){
    const g=get(sheet.dataset.schedule)
    if(+sheet.dataset.started!==currentStart(g.mins)||$('.windowRow.resolving')&&fastNow()-currentStart(g.mins)>=4000)selectRound(g)
  }
}
// Preserve open disclosures when a price update changes the selected view.
function refreshRound(){
  const open=[...document.querySelectorAll('.fastDetail details')].map(el=>el.open)
  const scroll=window.scrollY
  const rails=[...document.querySelectorAll('.rail')].map(r=>r.scrollLeft)
  render()
  document.querySelectorAll('.rail').forEach((r,i)=>{r.scrollLeft=rails[i]||0})
  document.querySelectorAll('.fastDetail details').forEach((el,i)=>{el.open=!!open[i]})
  window.scrollTo(0,scroll)
}
function demoTime(id){
  if(id==='world'||id==='story')return 'Simulated World timeline'
  if(id==='portfolio')return 'Demo dates vary by market'
  const mixed=['all','portfolio','search'].includes(id)
  const fast=id==='fast'||id==='crypto'&&(!route.kind||route.kind==='fast')
  const stamp=t=>when(t)+' at '+timeUTC(t)+' UTC'
  return fast?'Demo '+stamp(fastNow()):mixed?'Fast '+stamp(fastNow())+'<br>Other '+stamp(now()):'Demo '+stamp(now())
}
let fastQuoteStamp
function updateFast(){
  if(typeof rehearsal!=='undefined'&&rehearsal.paused())return
  const t=fastNow(),event=advanceFastFeed()
  const quoteStamp=Math.floor(t/10000),quoteChanged=quoteStamp!==fastQuoteStamp
  fastQuoteStamp=quoteStamp
  const clock=$('#clock'),label=demoTime(route.id)
  if(clock.innerHTML!==label)clock.innerHTML=label
  const detail=$('.fastDetail')
  const market=detail&&get(detail.dataset.windowId)
  const changed=market&&(detail.dataset.state!==roundState(market,t)||
    detail.dataset.state!=='upcoming'&&detail.dataset.price!==String(priceAvailable(market)))
  const lead=$('[data-lead]')
  const elapsed=(lead&&closed(get(lead.dataset.lead)))||[...document.querySelectorAll('[data-live]')].some(el=>closed(get(el.dataset.live)))
  const refresh=event||changed||elapsed
  if(refresh)refreshRound()
  else if(market&&quoteChanged){
    const book=$('.fastBook .depth'),picks=$('.fastDetail .dtPicks')
    if(book)book.outerHTML=depth(market,route.bookSide===1?1:0)
    if(picks){
      const summary=detailPositions(market)
      if(picks.outerHTML!==summary)picks.outerHTML=summary
    }
  }
  const hit=checkTriggers()
  if(hit)notify('Alert reached. Check Updates')
  if(quoteChanged)universal.tick()
  if(hit||quoteChanged){
    const d=refreshBell()
    if(route.id==='updates'&&hit)render()
    if(route.id==='all'&&d.count&&!$('.returnLine'))$('.homeActivity')?.insertAdjacentHTML('afterbegin',returnLine())
    if(route.id==='all'&&$('.returnLine'))$('.returnLine').outerHTML=returnLine()
    if($('.statement')&&ledger.positions().some(p=>get(p.id).fast)){
      const priorAmounts=valuesUI.snapshot()
      $('.statement').outerHTML=accountHeader()
      valuesUI.portfolio(priorAmounts)
    }
  }
  if(route.id==='saved'&&!refresh&&route.list!=='searches'&&
    (Object.keys(watchSeries()).length||Object.keys(saved).some(id=>get(id)?.fast))){
    const key=watchTickKey()
    if(hit||quoteChanged||key!==$('.wlPage')?.dataset.rounds)render()
  }
  checkTicket()
  if(lead&&!refresh){
    const g=get(lead.dataset.lead)
    if(priceAvailable(g)&&lead.querySelector('.leadNow')){
      valuesUI.roll(lead.querySelector('.leadNow'),usdPrice(g.asset,currentAsset(g)))
      lead.querySelector('.leadChart').innerHTML=discoverTrace(g)
    }
    lead.querySelector('.leadOdds').innerHTML=leadOdds(g)
  }
  document.querySelectorAll('[data-count]').forEach(el=>{el.textContent=timerText(get(el.dataset.count))})
  document.querySelectorAll('[data-live]').forEach(el=>{
    const g=get(el.dataset.live)
    if(!priceAvailable(g)||!el.querySelector('.rowRef'))return
    valuesUI.roll(el.querySelector('.rowRef b'),usdPrice(g.asset,currentAsset(g)))
    el.querySelector('.rowRef span').outerHTML=amountDiff(g.asset,refDelta(g))
    el.querySelector('.spark').innerHTML=spark(g)
  })
  document.querySelectorAll('[data-ref]').forEach(el=>{
    const g=get(el.dataset.ref)
    if(priceAvailable(g))valuesUI.roll(el.querySelector('.refValue'),usdPrice(g.asset,currentAsset(g)))
    const diff=el.querySelector('.refDiff')
    if(diff)diff.innerHTML=amountDiff(g.asset,refDelta(g))
  })
  document.querySelectorAll('.direction').forEach(btn=>{
    const [,id,idx]=btn.dataset.action.split(':')
    const next=sideQuote(get(id),Number(idx))
    if(btn.innerHTML!==next)btn.innerHTML=next
  })
  if(quoteChanged){
    document.querySelectorAll('.holding[data-position],.pfRow[data-position]').forEach(el=>{
      const p=held(get(el.dataset.position),Number(el.dataset.outcome))
      if(p)el.outerHTML=el.classList.contains('pfRow')?profilePosition(p):positionCard(p)
    })
  }
  wireFastCharts()
}
function runFast(){
  advanceFastFeed()
  let previous=fastNow()
  setInterval(()=>{
    if(document.hidden||previous===fastNow())return
    previous=fastNow()
    updateFast()
  },250)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateFast()})
  window.addEventListener('storage',e=>{
    if(e.key===clockKey){
      demoClock=clockLoad()
      updateFast()
    }
  })
}
