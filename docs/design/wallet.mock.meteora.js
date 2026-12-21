
// Design fixtures only. LP principal is stored as USD per token. Unclaimed
// fees are separate, and credited in the quote token on simulated claim.
const lpPools=[
  {id:'sol-usdc',base:'SOL',quote:'USDC',tier:'0.25%',positions:[
    {id:'7Ki2',lo:134,hi:166,assets:{SOL:120,USDC:120},fees:4.82},
    {id:'9Qm8',lo:163,hi:180,assets:{SOL:85},fees:1.16}
  ]},
  {id:'jup-sol',base:'JUP',quote:'SOL',tier:'0.30%',positions:[
    {id:'2Ap7',lo:.002,hi:.005,assets:{JUP:55,SOL:34},fees:3.71},
    {id:'6Vc3',lo:.0025,hi:.0034,assets:{JUP:5,SOL:41},fees:2.22}
  ]},
  {id:'usdt-usdc',base:'USDT',quote:'USDC',tier:'0.01%',positions:[
    {id:'4Bx6',lo:.99,hi:1.01,assets:{USDT:12,USDC:12},fees:.36},
    {id:'3Fw9',lo:.998,hi:1.002,assets:{USDT:8,USDC:8},fees:.21}
  ]}
]
const lpRows=()=>lpPools.flatMap(pool=>pool.positions.map(position=>({pool,position})))
const poolName=pool=>pool.base+' / '+pool.quote
const lpValue=position=>Object.values(position.assets).reduce((a,b)=>a+b,0)
const rangePrice=(pool,n)=>(pool.quote==='USDC'?'$':'')+Number(n.toFixed(6))
function rangeInfo(pool,p){
  const current=price(pool.base)/price(pool.quote)
  const fraction=(current-p.lo)/(p.hi-p.lo)
  const outside=fraction<0||fraction>1
  const state=outside?'Out of range':'In range'
  const label=rangePrice(pool,p.lo)+' – '+rangePrice(pool,p.hi)
  return {current,state,label,style:outside?'outside':'inside'}
}
function updateMeteoraHolding(h){
  const pairs=lpRows()
  const pools=lpPools.filter(pool=>pool.positions.length).length
  h.sub=`${pairs.length} position${pairs.length===1?'':'s'} · ${pools} pool${pools===1?'':'s'}`
  h.items=pairs.map(({pool,position:p})=>[poolName(pool),lpValue(p),rangeInfo(pool,p).state,p.assets])
}
function updateSolanaHolding(){
  const sol=holdings.find(h=>h.name==='Solana')
  sol.items=Object.entries(balances).filter(([,v])=>v>0).map(([s,v])=>[s,v*price(s),units(v)+' '+s]).sort((a,b)=>b[1]-a[1])
  sol.sub=sol.items.length+' tokens'
}
function bRange(pool,p,i,asset){
  const {current,state,label,style}=rangeInfo(pool,p)
  const min=Math.min(current,p.lo),span=Math.max(current,p.hi)-min
  const at=n=>100*(n-min)/span
  return `<button class="bRange ${style}" data-lp="${p.id}" aria-pressed="${managed===p.id}" aria-label="Manage ${poolName(pool)}, ${label}, ${state}, position ${p.id}" style="--delay:${i*55}ms">
    <span class="poolTitle"><span class="pairMarks">${mark(pool.base)}${mark(pool.quote)}</span><strong>${poolName(pool)}</strong></span>
    <span class="lpMeta"><span>${pool.tier}</span><span>Now ${rangePrice(pool,current)}</span></span>
    <span class="lpValue"><b>${amount(asset?p.assets[asset]:lpValue(p))}</b><span>${state}</span></span>
    <span class="rangeTop"><b>${rangePrice(pool,p.lo)}</b><b>${rangePrice(pool,p.hi)}</b></span>
    <span class="rangeTrack" style="--left:${at(p.lo)}%;--width:${at(p.hi)-at(p.lo)}%;--now:${at(current)}%"><i></i><em></em></span>
  </button>`
}
function meteoraContent(){
  const pairs=lpRows()
  if(!pairs.length)return '<div class="lpEmpty">No open positions</div>'
  const outside=pairs.filter(({pool,position})=>rangeInfo(pool,position).style==='outside').length
  const fees=pairs.reduce((sum,{position})=>sum+position.fees,0)
  return `<div class="lpSummary"><span>${outside?outside+' out of range':'Open positions · '+pairs.length}</span><span>Unclaimed <b>${amount(fees)}</b></span></div>`+
    `<div class="lpRanges">${pairs.map(({pool,position},i)=>bRange(pool,position,i)).join('')}</div>`
}
let lpAction='claim',lpPercent=50
function manageLP(id){
  beginManager(id)
  lpAction='claim';lpPercent=50
  renderManager()
}
function showPool(pool,p){
  stopHold()
  $('title').textContent=poolName(pool)
  $('sheet').innerHTML=detail('Fee tier',pool.tier)+detail('Current price',rangePrice(pool,price(pool.base)/price(pool.quote))+' '+pool.quote)+
    detail('Your liquidity',amount(pool.positions.reduce((n,x)=>n+lpValue(x),0)))+
    pool.positions.map(x=>`<h3>${rangeInfo(pool,x).label} · #${x.id}${x===p?' · Selected':''}</h3>`+
      Object.entries(x.assets).map(([symbol,value])=>detail(symbol,hidden?'••••':units(value/price(symbol)))).join('')+
      detail('Unclaimed fees',amount(x.fees))).join('')+
    '<p>Sample positions and fees. No live pool data.</p>'
  document.querySelector('dialog').showModal()
}
function renderManager(){
  stopHold()
  const {position:p,pool}=lpRows().find(({position})=>position.id===managed)
  const {label}=rangeInfo(pool,p)
  const remove=lpAction==='remove',claim=lpAction==='claim'
  $('form').innerHTML=`<div class="lpHeader"><button id="viewPool" aria-label="View pool details for ${poolName(pool)}"><strong>${poolName(pool)} ↗</strong><small>${label} · #${p.id}</small></button><button id="dismissLP" class="link">Done</button></div>
    <div class="lpTabs">${['claim','remove','close'].map((k,i)=>`<button data-option="${k}" aria-pressed="${lpAction===k}">${['Claim fees','Remove','Close LP'][i]}</button>`).join('')}</div>
    <div class="lpEstimate"><span id="lpAmount" class="rolling"></span><small id="lpNote"></small></div>
    ${remove?swapStretch():''}
    <button id="hold" class="primary hold"><strong id="intent"></strong><small id="terms"></small><span class="lit" aria-hidden="true"><strong id="litIntent"></strong><small id="litTerms"></small></span></button>`
  $('dismissLP').onclick=dismissManager
  $('viewPool').onclick=()=>showPool(pool,p)
  for(const b of document.querySelectorAll('[data-option]'))b.onclick=()=>{
    lpAction=b.dataset.option;renderManager()
  }
  const selection={qty:String(lpPercent)}
  function estimate(){
    stopHold()
    lpPercent=Number(selection.qty)
    if(remove)showShare(lpPercent,100,$('share'),false)
    const ratio=remove?lpPercent/100:1
    const value=claim?p.fees:lpValue(p)*ratio
    roll($('lpAmount'),amount(value))
    $('lpNote').textContent=claim?'Unclaimed fees · '+pool.quote:remove?
      hidden?'Return to Solana':Object.entries(p.assets).map(([symbol,v])=>units(v*ratio/price(symbol))+' '+symbol).join(' + '):
      'Plus '+amount(p.fees)+' fees · Position will close'
    $('hold').disabled=lpAction!=='close'&&value<=0
    $('intent').textContent=$('litIntent').textContent=claim?(p.fees?'Hold to claim fees':'No fees to claim'):remove?
      (value?'Hold to remove '+lpPercent+'%':lpValue(p)?'Choose a percentage':'No liquidity left'):'Hold to claim and close'
    $('terms').textContent=$('litTerms').textContent=remove?'Fees stay in position · Demo':'To Solana wallet · Demo'
  }
  if(remove){
    $('share').setAttribute('aria-label','Percentage of liquidity to remove')
    bindStretch($('share'),selection,()=>100,estimate,()=>{})
  }
  estimate()
  hold(()=>completeLP(pool,p))
  sizeManager()
}
function completeLP(pool,p){
  const action=lpAction
  const ratio=action==='remove'?lpPercent/100:action==='close'?1:0
  const returned=lpValue(p)*ratio+(action==='remove'?0:p.fees)
  const credit=(symbol,value)=>{balances[symbol]=(balances[symbol]||0)+value/price(symbol)}
  if(ratio)for(const [symbol,value] of Object.entries(p.assets)){
    credit(symbol,value*ratio)
    p.assets[symbol]=value*(1-ratio)
  }
  if(action!=='remove'){credit(pool.quote,p.fees);p.fees=0}
  if(action==='close')pool.positions.splice(pool.positions.indexOf(p),1)
  const receipt=action==='claim'?'Fees claimed':action==='close'?'Position closed':lpPercent+'% removed'
  recordActivity({kind:'Liquidity',app:'Meteora',logo:'Meteora',title:receipt,value:money(returned),incoming:true,sub:poolName(pool),
    details:[['Pool',poolName(pool)],['Position',p.id],['Action',receipt],['Value returned',money(returned)]]})
  updateSolanaHolding()
  refreshManagedFold('meteoraFold')
  $('form').innerHTML=`<div class="lpHeader"><div><h2>${poolName(pool)}</h2><small>${rangeInfo(pool,p).label} · #${p.id}</small></div><button id="dismissLP" class="link">Done</button></div>
    <div class="lpReceipt" role="status"><strong>✓ ${receipt}</strong><small>Simulation only · No real funds moved</small></div>`
  $('dismissLP').onclick=dismissManager
  sizeManager()
}
