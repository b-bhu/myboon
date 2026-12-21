
// Offline perp fixtures. Equity is margin plus open P&L. Notional is
// informational only and never contributes to the portfolio total.
const perps=[
  {symbol:'SOL',side:'Long',lev:3,margin:28,entry:140,mark:150,liq:95,tp:175,sl:132},
  {symbol:'BTC',side:'Short',lev:5,margin:27,entry:90000,mark:92000,liq:107500,tp:84000,sl:95000},
  {symbol:'ETH',side:'Long',lev:3,margin:20,entry:3000,mark:3200,liq:2020,tp:3500,sl:0},
  {symbol:'JUP',side:'Long',lev:4,margin:13.75,entry:.55,mark:.50,liq:.415,tp:0,sl:.46},
  {symbol:'LINK',side:'Short',lev:2,margin:15,entry:15,mark:14,liq:22.3,tp:12,sl:16},
  {symbol:'AVAX',side:'Long',lev:4,margin:16.25,entry:32.5,mark:30.5,liq:24.6,tp:0,sl:0}
]
const perpSize=p=>p.margin*p.lev/p.entry
const perpGain=p=>perpSize(p)*(p.mark-p.entry)*(p.side==='Long'?1:-1)
const perpEquity=p=>p.margin+perpGain(p)
const signedGain=n=>hidden?'••••':Math.abs(n)<.005?money(0):(n>0?'+':'')+money(n)
const showPrice=n=>n?'$'+units(n):'Not set'
function updatePhoenixHolding(h){
  h.sub=perps.length+' open position'+(perps.length===1?'':'s')
  h.items=[['Available USDC',moveApps.Phoenix.cash,'Cash'],...perps.map(p=>[p.symbol+'-PERP',perpEquity(p),p.side+' · '+p.lev+'× · Equity'])]
}
function triggerRange(p){
  const long=p.side==='Long'
  const left=long?p.sl:p.tp,right=long?p.tp:p.sl
  const at=left&&right?100*(p.mark-left)/(right-left):50
  const label=(key,n)=>`<span class="${n?key:''}">${n?key.toUpperCase()+' '+showPrice(n):'+ '+key.toUpperCase()}</span>`
  return `<span class="perpOrders">${label(long?'sl':'tp',left)}${label(long?'tp':'sl',right)}</span>
    <span aria-hidden="true" class="triggerRail" style="--at:${at}%;--left:${left?(long?'var(--vermillion)':'var(--viridian)'):'var(--lift)'};--right:${right?(long?'var(--viridian)':'var(--vermillion)'):'var(--lift)'}"></span>`
}
function phoenixContent(positionsOnly=false){
  const gain=perps.reduce((n,p)=>n+perpGain(p),0)
  const cash=`<div class="polyCash"><span>Available USDC <b>${amount(moveApps.Phoenix.cash)}</b></span>
      <button class="preset" data-action="Move" data-source="Phoenix">Move ${icon('Send')}</button></div>`
  return `${positionsOnly?'':cash}<div class="polyTotal"><span>Unrealized P&L</span><b>${signedGain(gain)}</b></div>
    <div class="predictionGrid">${perps.map(p=>{
      const pnl=perpGain(p),rate=pnl/p.margin*100
      const logo=['BTC','SOL','ETH'].includes(p.symbol)?marketSymbol(p.symbol.toLowerCase()):mark(p.symbol)
      return `<button class="perp" data-perp="${p.symbol}" aria-pressed="${managed===p.symbol}" style="--performance:var(--${pnl>=0?'viridian':'vermillion'})">
        <span class="perpTitle">${logo}<strong>${p.symbol}</strong><small>${p.side} ${p.lev}×</small></span>
        <span class="perpGain"><b>${signedGain(pnl)}</b><span>${rate>0?'+':''}${rate.toFixed(1)}%</span></span>
        <span class="perpMark">Mark <b>${showPrice(p.mark)}</b></span>
        ${triggerRange(p)}
      </button>`
    }).join('')||'<div class="lpEmpty">No open positions</div>'}</div>`
}
function managePerp(symbol,tab='close'){
  const p=perps.find(x=>x.symbol===symbol)
  if(!p)return
  beginManager(symbol)
  const closing=tab==='close'
  const selection={qty:'50'}
  $('form').innerHTML=`<div class="lpHeader"><div><h2>${symbol}-PERP · ${p.side} ${p.lev}×</h2>
    <small>${hidden?'••••':units(perpSize(p))+' '+symbol} · Equity ${amount(perpEquity(p))}</small></div><button class="link" id="donePerp">Done</button></div>
    <div class="predictionStats"><span>Entry<b>${showPrice(p.entry)}</b></span><span>Mark<b>${showPrice(p.mark)}</b></span><span>Est. liquidation<b>${showPrice(p.liq)}</b></span></div>
    <div class="lpTabs perpTabs"><button aria-pressed="${closing}" data-perp-tab="close">Close position</button><button data-perp-tab="orders" aria-pressed="${!closing}">Edit TP / SL</button></div>
    ${closing?`<div class="lpEstimate"><small>Est. realized P&L at mark</small><span class="rolling" id="realized"></span></div>${swapStretch()}`:
    `<div class="perpInputs"><label>Take profit<input id="tp" type="number" min="0" step="any" inputmode="decimal" placeholder="Not set" value="${p.tp||''}"></label><label>Stop loss<input id="sl" type="number" min="0" step="any" inputmode="decimal" placeholder="Not set" value="${p.sl||''}"></label></div>`}
    <button id="hold" class="primary hold"><strong id="intent"></strong><small id="terms"></small><span class="lit" aria-hidden="true"><strong id="litIntent"></strong><small id="litTerms"></small></span></button>`
  $('donePerp').onclick=dismissManager
  for(const b of document.querySelectorAll('[data-perp-tab]'))b.onclick=()=>managePerp(symbol,b.dataset.perpTab)
  const ratio=()=>Number(selection.qty)/100
  function update(){
    stopHold()
    let label,terms,disabled
    if(closing){
      showShare(+selection.qty,100,$('share'),false)
      roll($('realized'),signedGain(perpGain(p)*ratio()))
      $('realized').style.color=perpGain(p)>=0?'var(--viridian)':'var(--vermillion)'
      disabled=!ratio()
      label=disabled?'Choose a percentage':'Hold to close '+selection.qty+'%'
      terms=hidden?'Demo only':units(perpSize(p)*ratio())+' '+symbol+' · Demo at mark'
    }else{
      const long=p.side==='Long',tp=+$('tp').value,sl=+$('sl').value
      const invalid=(id,n,above)=>$(id).validity.badInput||($(id).value!==''&&!(n>0&&(above?n>p.mark:n<p.mark)))
      const issue=invalid('tp',tp,long)?'TP must be '+(long?'above':'below')+' mark':
        invalid('sl',sl,!long)?'SL must be '+(long?'below':'above')+' mark':''
      disabled=!!issue||tp===p.tp&&sl===p.sl
      label=issue||(disabled?'Edit trigger prices':!tp&&!sl?'Hold to clear triggers':'Hold to update TP / SL')
      terms='Clear a field to remove its trigger · Demo'
    }
    $('hold').disabled=disabled
    $('intent').textContent=$('litIntent').textContent=label
    $('terms').textContent=$('litTerms').textContent=terms
  }
  if(closing){
    $('share').setAttribute('aria-label','Percentage of position to close')
    bindStretch($('share'),selection,()=>100,update,()=>{})
  }else $('tp').oninput=$('sl').oninput=update
  update()
  hold(()=>{
    if(closing){
      moveApps.Phoenix.cash+=perpEquity(p)*ratio()
      p.margin*=1-ratio()
      if(!p.margin)perps.splice(perps.indexOf(p),1)
    }else{
      p.tp=+$('tp').value;p.sl=+$('sl').value
    }
    const status=closing?selection.qty+'% closed':'TP / SL updated'
    recordActivity({kind:'Trades',app:'Phoenix',logo:'Phoenix',title:symbol+'-PERP',value:status,
      details:[['Market',symbol+'-PERP'],['Action',status],['Mark',showPrice(p.mark)],['Take profit',showPrice(p.tp)],['Stop loss',showPrice(p.sl)]]})
    refreshManagedFold('phoenixFold')
    $('form').innerHTML=`<div class="lpHeader"><h2>${symbol}-PERP</h2><button class="link" id="donePerp">Done</button></div>
      <div class="lpReceipt" role="status"><strong>✓ ${status}</strong><small>Simulation only · No orders submitted</small></div>`
    $('donePerp').onclick=dismissManager
    sizeManager()
  })
  sizeManager()
}
