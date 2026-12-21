// Price history revalues today's units at a shared time across all rows.
let selectedToken='',tokenSource=''
function solContent(r){
  return `<div class="solList">
    <div class="solGuide"><span>Drag across a chart</span><b id="solTime">24h change</b></div>
    ${r.items.map(([s,v,q])=>`<button class="solRow" data-sol="${s}">
      ${mark(s)}<span class="solName"><strong>${s}</strong><small>${hidden?'••••':q}</small></span>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path/><circle r="2.7"/></svg>
      <span class="solValue"><span class="rolling">${amount(v)}</span><small></small></span>
    </button>`).join('')}
    <i class="solCursor"></i>
  </div>`
}
function bindSolRows(){
  const list=$('positions').querySelector('.solList')
  const entries=Array.from(list.querySelectorAll('.solRow'),row=>{
    const s=row.dataset.sol,{values,start}=marketSeries(s,1)
    const lo=Math.min(...values),hi=Math.max(...values)
    const scale=Math.max(hi-lo,price(s)*.006)
    const ys=values.map(v=>20-32*(v-(hi+lo)/2)/scale)
    row.querySelector('path').setAttribute('d','M'+ys.map((y,i)=>(100*i/84)+','+y).join('L'))
    const quantity=lens==='By asset'?rows.find(r=>r.name===s).value/price(s):balances[s]
    return {row,quantity,values,start,ys}
  })
  let index,active
  function read(i){
    if(i===index)return
    index=i
    $('solTime').textContent=i===84?'24h change':new Date(Date.now()-(84-i)*86400000/84).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})
    list.classList.toggle('inspecting',i!==84)
    for(const {row,quantity,values,start,ys} of entries){
      const v=values[i],gain=100*(v/start-1)
      row.style.setProperty('--ink',Math.abs(gain)<.005?'var(--dim)':gain>0?'var(--viridian)':'var(--vermillion)')
      const dot=row.querySelector('circle')
      dot.setAttribute('cx',100*i/84)
      dot.setAttribute('cy',ys[i])
      roll(row.querySelector('.rolling'),amount(v*quantity))
      row.querySelector('.solValue small').textContent=(gain>=0?'+':'')+gain.toFixed(2)+'%'
    }
    if(i!==84){
      const r=list.querySelector('svg').getBoundingClientRect()
      list.style.setProperty('--cursor',(r.left-list.getBoundingClientRect().left+r.width*i/84)+'px')
    }
  }
  read(84)
  list.onpointerdown=e=>{
    const svg=e.target.closest('svg')
    if(!svg||e.button||!e.isPrimary)return
    active={x:e.clientX,y:e.clientY,id:e.pointerId,rect:svg.getBoundingClientRect()}
  }
  list.onpointermove=e=>{
    if(e.pointerId!==active?.id)return
    if(!active.drag){
      const dx=Math.abs(e.clientX-active.x),dy=Math.abs(e.clientY-active.y)
      if(Math.max(dx,dy)<4)return
      if(dy>dx){active=null;return}
      active.drag=true
      list.setPointerCapture(e.pointerId)
    }
    read(Math.max(0,Math.min(84,Math.round(84*(e.clientX-active.rect.left)/active.rect.width))))
  }
  list.onpointerup=list.onpointercancel=list.onlostpointercapture=e=>{
    if(e.type==='lostpointercapture'&&e.target!==list)return
    if(active?.id!==e.pointerId)return
    active=null
    read(84)
  }
  list.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End','Escape'].includes(e.key))return
    e.preventDefault()
    read(e.key==='Home'?0:e.key==='ArrowLeft'?Math.max(0,index-1):e.key==='ArrowRight'?Math.min(84,index+1):84)
  }
  list.onfocusout=()=>read(84)
}
function showToken(s){
  selectedToken=s
  tokenSource=s==='pUSD'?'Polymarket':balances[s]?'Solana':assetRow()?.sources.has('Phoenix')?'Phoenix':'Meteora'
  marketPeriod=1
  openMode('Token')
  $('exitToken').focus({preventScroll:true})
}
function tokenForm(){
  const row=assetRow()
  const s=selectedToken,n=row?row.value/price(s):balances[s]
  const split=row&&(row.sources.size>1||tokenSource==='Meteora')
  const cost=!split&&tokenSource==='Solana'&&{SOL:128,JUP:.58,BONK:.000014}[s]
  const pnl=n*(price(s)-cost)
  $('form').innerHTML=`<div id="swapTitle"><h2>${s}</h2><button class="link" id="exitToken">Close</button></div>
    <div class="tokenInfo"><div class="split"><span>${!split&&tokenSource!=='Solana'?'Available in '+tokenSource:'Your balance'}</span><small>${hidden?'••••':units(n)+' '+s}</small></div>
    <strong>${amount(n*price(s))}</strong>
    ${split?ownership(row):''}
    ${cost?detail('Average cost',hidden?'••••':moneyPrice(cost))+detail('Unrealized P&L',`<span style="color:var(--${pnl<0?'vermillion':'viridian'})">${signedGain(pnl)}${hidden?'':' ('+(pnl>0?'+':'')+(pnl/n/cost*100).toFixed(2)+'%)'}</span>`):''}</div>`
  if(split)bindOwnership(row)
  $('exitToken').onclick=()=>{
    settle(0)
    document.querySelector('[data-sol="'+s+'"]')?.focus({preventScroll:true})
  }
}
function tokenAction(next){
  const s=next==='Move'?tokenSource==='Solana'?selectedToken:tokenSource:selectedToken,d=drafts[next]
  if(next==='Receive')d.network='Solana'
  else if(d.from!==s){
    d.from=s;d.qty='0';d.reverseDraft=null
    if(next==='Swap'&&d.to===s)d.to=s==='USDC'?'SOL':'USDC'
    if(next==='Move'&&d.to===s)d.to=s==='Phoenix'?'USDC':'Phoenix'
  }
  chosenChart=selectedToken
  openMode(next)
}

function assetContent(){
  const items=rows.filter(r=>r.name!=='Positions').map(({name,value})=>[name,value,units(value/price(name))+' '+name])
  const list='<div id="assetList">'+solContent({items})+'</div>'
  const positions=rows.find(r=>r.name==='Positions')
  if(!positions)return list
  return list+`<div class="fold" id="assetPositions" style="--tone:${positions.color}">
    <div class="holdingLine"><button class="account" aria-expanded="false" aria-controls="assetCards">
      <span class="mark grouped">${icon('apps')}</span><span><strong>Open positions</strong>
      <small>${predictions.length} predictions · ${perps.length} perps</small></span>${icon('chevron')}</button>
      <button class="pinValue" data-pin="${rows.indexOf(positions)}"><b>${amount(positions.value)}</b><small class="shareValue">${weight(positions)}</small></button>
    </div><div id="assetCards" class="drawer" inert><div>
      ${winner.shares||predictions.length?polymarketContent(true):''}
      ${perps.length?`<div class="polyTotal"><span>Phoenix equity</span><b>${amount(positions.sources.get('Phoenix'))}</b></div>${phoenixContent(true)}`:''}
    </div></div></div>`
}
function assetRow(){
  return lens==='By asset'?rows.find(r=>r.name===selectedToken):null
}
function tokenSupports(action){
  if(tokenSource==='Solana')return true
  if(action==='Move')return tokenSource!=='Meteora'
  return action==='Receive'&&tokenSource==='Meteora'
}
function ownership(row){
  const sources=['Solana','Meteora','Phoenix','Polymarket'].filter(k=>row.sources.has(k))
  const color=k=>holdings.find(h=>h.name===k).color
  return `<div class="ownership">
    ${sources.length>1?`<div class="sourceBar" aria-hidden="true">${sources.map(k=>`<i style="background:${color(k)};flex:${row.sources.get(k)}"></i>`).join('')}</div>`:''}
    ${sources.map(k=>`<button class="assetSource" data-place="${k}" style="--source:${color(k)}" aria-pressed="${k===tokenSource}">
      <span>${k==='Solana'?'Wallet':k}</span><small>${hidden?'••••':units(row.sources.get(k)/price(row.name))+' '+row.name}</small>
      <b>${amount(row.sources.get(k))}</b>${icon('chevron')}</button>`).join('')}
    <div class="sourceNote" role="status"></div></div>`
}
function bindOwnership(row){
  const group=$('form').querySelector('.ownership')
  function select(place){
    tokenSource=place
    for(const b of group.querySelectorAll('[data-place]'))b.setAttribute('aria-pressed',b.dataset.place===place)
    for(const b of $('actions').children)b.hidden=!tokenSupports(b.textContent)
    const value=hidden?'':units(row.sources.get(place)/price(row.name))+' '+row.name+' '
    group.querySelector('.sourceNote').textContent=place==='Solana'?value+'available in Wallet':place==='Meteora'?'Tap Meteora to manage liquidity':value+'available to move from '+place
  }
  select(tokenSource)
  group.onclick=e=>{
    const place=e.target.closest('[data-place]')?.dataset.place
    if(!place)return
    if(place!=='Meteora')return select(place)
    const pairs=lpRows().filter(({position})=>position.assets[row.name]>0)
    $('form').innerHTML=`<div id="swapTitle"><button class="link" id="backAsset">‹ Back</button><b style="margin-left:auto">Meteora</b></div><div class="lpSummary"><span>${row.name} in liquidity</span><b>${amount(row.sources.get(place))}</b></div>
      <div class="lpRanges">${pairs.map(({pool,position},i)=>bRange(pool,position,i,row.name)).join('')}</div>`
    $('backAsset').onclick=()=>{tokenForm();resizeSwap()}
    $('form').querySelector('.lpRanges').onclick=event=>{
      const id=event.target.closest('[data-lp]')?.dataset.lp
      if(!id)return
      settle(0)
      lens='By protocol';pinned='';list()
      expandRow($('positions'),$('meteoraFold'))
      manageLP(id)
    }
    resizeSwap()
  }
}
