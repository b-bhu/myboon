
// Offline fixtures. Prices are cents per share of the owned outcome.
// The bid is a separate mock quote, not the displayed position mark.
const predictions=[
  {id:'fed',name:'Fed cuts rates in June?',side:'YES',shares:30,entry:50,now:68,bid:67},
  {id:'sol',name:'SOL above $200 by Friday?',side:'NO',shares:40,entry:82,now:76,bid:75},
  {id:'btc',name:'Bitcoin hits a new high in July?',side:'YES',shares:35,entry:44,now:52,bid:51},
  {id:'eth',name:'ETH above $4K in August?',side:'YES',shares:25,entry:56,now:48,bid:46},
  {id:'oil',name:'Oil above $90 this month?',side:'NO',shares:50,entry:24,now:30,bid:29},
  {id:'gold',name:'Gold up this week?',side:'YES',shares:20,entry:55,now:60,bid:59}
]
const winner={id:'collect',name:'Will BTC finish May above $80K?',side:'YES',shares:12}
const marked=p=>p.shares*p.now/100
const signedPct=p=>((p.now>p.entry?'+':'')+((p.now/p.entry-1)*100).toFixed(1)+'%')
function updatePolymarketHolding(h){
  h.sub=`Polygon · ${predictions.length} open`
  h.items=[['Available pUSD',moveApps.Polymarket.cash,'Cash'],
    ...predictions.map(p=>[p.name,marked(p),p.side+' · '+units(p.shares)+' shares']),
    ...(winner.shares?[[winner.name,winner.shares,'Ready to collect']]:[])]
}
function marketSymbol(id){
  const paths={
    fed:'M3 9h18L12 3zM6 12v6m6-6v6m6-6v6M3 21h18',
    gold:'M3 16l4-8h10l4 8H3zm5 0 2-5h4l2 5',
    oil:'M12 2C9 7 5 11 5 15a7 7 0 0014 0c0-4-4-8-7-13zm-4 13q0 3 3 3'
  }
  if(id==='btc')return '<span class="marketIcon btc">₿</span>'
  if(paths[id])return `<span class="marketIcon ${id}"><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${paths[id]}"/></svg></span>`
  return `<span class="marketIcon ${id}"><img alt="" src="${assets+(id==='sol'?'solana':'ethereum')}.svg"></span>`
}
function predictionCard(p,i){
  return `<button class="prediction" data-prediction="${p.id}" aria-pressed="${managed===p.id}"
    style="--performance:var(--${p.now>=p.entry?'viridian':'vermillion'});--delay:${i*40}ms">
    <span class="marketQuestion">${marketSymbol(p.id)}<strong>${p.name}</strong></span>
    <span class="predictionQuote"><strong class="predictionValue">${amount(marked(p))}</strong><span>${signedPct(p)}</span></span>
    <span class="probability" aria-label="Entry ${p.entry} cents" style="--entry:${p.entry}%;--mark:${p.now}%"><i></i><em></em><b>${p.side} ${p.now}¢</b></span>
  </button>`
}
function polymarketContent(positionsOnly=false){
  const cash=moveApps.Polymarket.cash
  const value=predictions.reduce((v,p)=>v+marked(p),0)
  const funds=`<div class="polyCash"><span>Available pUSD <b>${amount(cash)}</b></span>
    <button class="preset" data-action="Move" data-source="Polymarket">Move ${icon('Send')}</button></div>`
  return `<div class="polyFunds">${positionsOnly?'':funds}
    ${winner.shares?`<button class="collect" aria-pressed="false" data-prediction="collect"><span>Ready to collect</span><b>${amount(winner.shares)} ${icon('chevron')}</b></button>`:''}
    </div><div class="polyTotal"><span>${positionsOnly?'Polymarket':'Open positions'}</span><b>${amount(value)}</b></div>
    <div class="predictionGrid">${predictions.map(predictionCard).join('')}</div>`
}
function managePrediction(id){
  const redeem=id===winner.id,p=redeem?winner:predictions.find(x=>x.id===id)
  if(!p?.shares)return
  beginManager(id)
  const selection={qty:'100'}
  const heading=`<div class="lpHeader predictionHeader"><button id="marketDetails">${p.name} ↗</button><button id="dismissPrediction" class="link">Done</button></div>`
  $('form').innerHTML=heading+`
    <div class="predictionStats">
      <span>${p.side} shares<b>${hidden?'••••':units(p.shares)}</b></span>
      ${redeem?'<span>Result<b>Won</b></span>':`<span>Entry → Now<b>${p.entry}¢ → ${p.now}¢</b></span>`}
      <span>${redeem?'Payout':'Potential payout'}<b id="payout">${amount(p.shares)}</b></span>
    </div>
    <div class="lpEstimate"><small id="quoteContext"></small><span class="rolling" id="cashAmount"></span></div>
    ${redeem?'':swapStretch()}
    <button id="hold" class="primary hold"><strong id="intent"></strong><small id="terms"></small><span class="lit" aria-hidden="true"><strong id="litIntent"></strong><small id="litTerms"></small></span></button>`
  $('dismissPrediction').onclick=dismissManager
  $('marketDetails').onclick=()=>{
    stopHold()
    $('title').textContent=p.name
    $('sheet').innerHTML=detail('Outcome held',p.side)+detail('Shares',hidden?'••••':units(p.shares))+
      (redeem?detail('Settled',amount(p.shares)):detail('Average entry',p.entry+'¢')+detail('Current price',p.now+'¢')+
      detail('Position value',amount(marked(p)))+detail('Unrealized P&L',amount((p.now-p.entry)*p.shares/100))+
      detail('Payout if '+p.side+' wins',amount(p.shares))+
      `<p>The label on the bar shows the current price. The white marker shows your entry. Cash out uses a sample bid of ${p.bid}¢ per share.</p>`)+
      '<p>Simulated market · No real funds move.</p>'
    document.querySelector('dialog').showModal()
  }
  const quantity=()=>p.shares*(+selection.qty/100)
  const proceeds=()=>redeem?p.shares:quantity()*p.bid/100
  function estimate(){
    stopHold()
    if(!redeem)showShare(+selection.qty,100,$('share'),false)
    $('quoteContext').textContent=redeem?'Ready to collect':`Est. cash out · ${p.bid}¢ per share`
    roll($('cashAmount'),amount(proceeds()))
    $('hold').disabled=proceeds()<.005
    $('intent').textContent=$('litIntent').textContent=redeem?'Hold to collect':`Hold to cash out ${selection.qty}%`
    $('terms').textContent=$('litTerms').textContent='To available pUSD · Demo'
  }
  if(!redeem){
    $('share').setAttribute('aria-label','Percentage of shares to cash out')
    bindStretch($('share'),selection,()=>100,estimate,()=>{})
  }
  estimate()
  hold(()=>{
    const credit=proceeds()
    moveApps.Polymarket.cash+=credit
    p.shares-=quantity()
    if(!redeem&&!p.shares)predictions.splice(predictions.indexOf(p),1)
    const receipt=redeem?'Collected':'Cashed out'
    recordActivity({kind:'Trades',app:'Polymarket',logo:'Polymarket',title:receipt+' '+p.side,value:'+'+units(credit)+' pUSD',incoming:true,
      details:[['Market',p.name],['Outcome',p.side],['Received',units(credit)+' pUSD']]})
    refreshManagedFold('polyFold')
    $('form').innerHTML=`<div class="lpHeader"><h2>Polymarket</h2><button class="link" id="dismissPrediction">Done</button></div>
      <div class="lpReceipt" role="status"><strong>✓ ${receipt} ${amount(credit)}</strong><small>Available pUSD ${amount(moveApps.Polymarket.cash)} · Demo</small></div>`
    $('dismissPrediction').onclick=dismissManager
    sizeManager()
  })
  sizeManager()
}

// Hold on a card to compare the owned side's sample price with its entry.
// A normal swipe before the hold threshold still scrolls the portfolio.
function bindPredictionPreview(){
  const list=$('positions')
  let gesture,preview,consumeClick=false
  function show(card){
    const p=predictions.find(x=>x.id===card?.dataset.prediction)
    if(!p||p.id===gesture.active)return
    gesture.active=p.id
    if(!preview){
      preview=document.createElement('section')
      preview.id='oddsPreview'
      $('phone').append(preview)
    }
    list.querySelector('.comparing')?.classList.remove('comparing')
    card.classList.add('comparing')
    const seed=p.name.length+p.entry
    const noise=i=>Math.sin(i*.36+seed)*6+Math.cos(i*.99)*2+Math.sin(i*2.4+seed)*1.8
    const path=Array.from({length:49},(_,i)=>{
      const t=i/48
      const value=p.entry*(1-t)+p.now*t+noise(i)-noise(0)*(1-t)-noise(48)*t
      return (i?'L':'M')+(i*5)+' '+(100-value)
    }).join('')
    preview.style.setProperty('--line',p.now>=p.entry?'var(--viridian)':'var(--vermillion)')
    preview.innerHTML=`<div><b>${p.name}</b><strong>${p.side} · ${p.now}¢</strong><small>Entry ${p.entry}¢ · Sample</small></div>
      <svg viewBox="0 0 244 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 ${100-p.entry}H244" stroke="var(--dim)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
        <path d="${path}" stroke="var(--line)" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>
        <circle cx="240" cy="${100-p.now}" r="4" fill="var(--line)"/></svg>`
  }
  function clear(){
    if(!gesture)return
    clearTimeout(gesture.timer)
    gesture=null
    preview?.remove();preview=null
    list.querySelector('.comparing')?.classList.remove('comparing')
  }
  list.addEventListener('pointerdown',e=>{
    consumeClick=false
    const card=e.target.closest('.prediction')
    if(!card||!e.isPrimary||e.button)return
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY}
    gesture.timer=setTimeout(()=>{
      if(!card.isConnected||!card.hasPointerCapture(e.pointerId)&&!card.matches(':active'))return clear()
      card.setPointerCapture(e.pointerId)
      consumeClick=true
      show(card)
    },340)
  })
  list.addEventListener('pointermove',e=>{
    if(e.pointerId!==gesture?.id)return
    if(!preview){
      if(Math.hypot(gesture.x-e.clientX,gesture.y-e.clientY)>6)clear()
      return
    }
    e.stopPropagation()
    show(document.elementFromPoint(e.clientX,e.clientY)?.closest('.prediction'))
  })
  list.addEventListener('touchmove',e=>{if(preview&&e.cancelable)e.preventDefault()},{passive:false})
  list.addEventListener('contextmenu',e=>{if(e.target.closest('.prediction'))e.preventDefault()})
  list.addEventListener('click',e=>{
    if(consumeClick&&e.detail){consumeClick=false;e.stopImmediatePropagation()}
  },true)
  for(const event of ['pointerup','pointercancel'])window.addEventListener(event,e=>{if(e.pointerId===gesture?.id)clear()})
  window.addEventListener('blur',clear)
}
window.addEventListener('DOMContentLoaded',bindPredictionPreview)
