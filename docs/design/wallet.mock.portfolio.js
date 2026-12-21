
// Two groupings of the same marked values. These per-pool token splits
// are fixtures, not additions to the value of the LP positions.
const assetColors={SOL:'#a991ff',USDC:'#58aaff',pUSD:'#55d8ef',Positions:'#ff995b',JUP:'#00d6ad'}
let lens='By protocol',rows=[],parts=[],total=0,pinned='',focusKey='',slide=null
const allocation=()=>rows.find(row=>row.name===focusKey)
const weight=row=>(row.value*100/total).toFixed(1)+'%'

function groupHoldings(){
  parts=[]
  for(const h of holdings){
    if(h.name==='Meteora')updateMeteoraHolding(h)
    if(h.name==='Phoenix')updatePhoenixHolding(h)
    if(h.name==='Polymarket')updatePolymarketHolding(h)
    h.value=0
    h.items.forEach(([name,value,,assets],i)=>{
      const split=h.name==='Meteora'?assets:h.name==='Solana'?{[name]:value}:
        i===0?{[h.name==='Phoenix'?'USDC':'pUSD']:value}:{Positions:value}
      for(const [asset,usd] of Object.entries(split)){
        h.value+=usd
        parts.push({location:h.name,asset,usd})
      }
    })
  }
  total=parts.reduce((v,p)=>v+p.usd,0)
  if(lens==='By protocol')return holdings
  const groups=new Map()
  for(const part of parts){
    const {asset,location,usd}=part
    if(!groups.has(asset))groups.set(asset,{name:asset,value:0,sources:new Map()})
    const g=groups.get(asset)
    g.value+=usd
    if(usd>0)g.sources.set(location,(g.sources.get(location)||0)+usd)
  }
  const grouped=[...groups.values()].filter(g=>g.value>0)
  grouped.sort((a,b)=>a.name==='Positions'?1:b.name==='Positions'?-1:b.value-a.value)
  return grouped.map((g,i)=>({...g,color:assetColors[g.name]||['#f78ead','#77d6be','#ebaa62'][i%3]}))
}

// Give each piece a different sample history while keeping the aggregate
// identical in both lenses at every scrub point.
function historySeries(row){
  const v=moves[period],noise=i=>Math.sin(i*.33+period)*.12+Math.cos(i*.81)*.06+Math.sin(i*3.53)*.052+Math.cos(i*.107)*.23
  const selected=parts.filter(p=>(lens==='By protocol'?p.location:p.asset)===row?.name)
  const share=row?row.value/total:1
  return Array.from({length:73},(_,i)=>{
    const t=i/72
    const sum=total-v*(1-t)+v*(noise(i)-(1-t)*noise(0)-t*noise(72))
    if(!row)return sum
    const offset=p=>{
      const seed=p.asset.charCodeAt(0)+p.location.charCodeAt(1)*7
      const wave=x=>.6*Math.cos(seed*.7+x*.17)+.32*Math.sin(seed+x*.42)+.16*Math.sin(seed*3+x*1.25)
      return p.usd*v/total*(wave(i)-wave(72)+1.3*Math.sin(seed)*(1-t))*.48
    }
    const drift=items=>items.reduce((n,p)=>n+offset(p),0)
    return (sum-drift(parts))*share+drift(selected)
  })
}
let curve=[],frame
function plot(){
  const row=allocation()
  const series=historySeries(row)
  const min=Math.min(...series),max=Math.max(...series)
  points=series.map((value,i)=>({x:6+i*348/72,y:94-82*(value-min)/(max-min||1),value}))
  const start=curve,started=performance.now()
  cancelAnimationFrame(frame)
  function draw(now){
    const t=!start.length||reduced()?1:1-(1-Math.min(1,(now-started)/235))**3
    curve=points.map((p,i)=>t===1?p.y:start[i]+(p.y-start[i])*t)
    const path='M'+points.map((p,i)=>p.x+','+curve[i]).join(' L')
    $('area').setAttribute('d',path+' L354 106 H6Z')
    $('trace').setAttribute('d',path)
    $('dot').setAttribute('cy',curve[point])
    if(t<1)frame=requestAnimationFrame(draw)
  }
  $('periods').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',period===i))
  $('chart').setAttribute('aria-label',(row?.name||'Portfolio')+' history')
  inspect(72)
  draw(started)
}

function showAllocation(name){
  focusKey=name
  const row=allocation()
  const color=row?.color||'var(--viridian)'
  $('portfolio').style.setProperty('--scope',color)
  $('scope').textContent=row?row.name+' · '+weight(row):'Portfolio'
  $('scope').classList.toggle('specific',!!row)
  $('unpin').hidden=!row||!!slide
  $('mix').classList.toggle('focused',!!row)
  const targets=lens==='By asset'?$('positions').querySelectorAll('.solRow,#assetPositions'):$('positions').children
  rows.forEach((r,i)=>{
    const button=$('mix').children[i]
    button.classList.toggle('active',r===row)
    button.setAttribute('aria-pressed',r.name===pinned)
    const fold=targets[i]
    fold.classList.toggle('highlight',r===row)
    fold.querySelector('.pinValue')?.setAttribute('aria-pressed',r.name===pinned)
  })
  plot()
}
function list(){
  clearTimeout(slide?.timer)
  slide=null
  rows=groupHoldings()
  if(!rows.some(r=>r.name===pinned))pinned=''
  for(const b of $('filters').children)b.setAttribute('aria-pressed',b.textContent===lens)
  $('mix').innerHTML=rows.map(r=>`<button style="--tone:${r.color};flex:${r.value}" aria-label="${r.name}, ${weight(r)}" title="${r.name} · ${weight(r)}"></button>`).join('')
  if(lens==='By asset'){
    $('positions').innerHTML=assetContent()
    bindSolRows()
    showAllocation(pinned)
    return
  }
  $('positions').innerHTML=rows.map((r,i)=>{
    const isLP=r.name==='Meteora',isPoly=r.name==='Polymarket',isSol=r.name==='Solana'
    const logo=`<span class="mark ${r.name.toLowerCase()}"><img alt="" src="${assets+r.name.toLowerCase()}.svg"></span>`
    return `<div class="fold" ${isLP?'id="meteoraFold"':isPoly?'id="polyFold"':isSol?'id="solFold"':'id="phoenixFold"'} style="--tone:${r.color}"><div class="holdingLine"><button class="account" aria-controls="info-${i}" aria-expanded="false">
      ${logo}<span><strong>${r.name}</strong><small>${r.sub}</small></span>
      ${icon('chevron')}</button>
      <button class="pinValue" data-pin="${i}" aria-pressed="false" aria-label="Explore ${r.name}, ${amount(r.value)}, ${weight(r)}"><b>${amount(r.value)}</b><small class="shareValue">${weight(r)}</small></button></div>
      <div class="previewItems">${r.items.slice(0,2).map(([n,v])=>detail(n,amount(v))).join('')}</div>
      <div class="drawer" id="info-${i}" inert><div>${isLP?meteoraContent():isPoly?polymarketContent():isSol?solContent(r):phoenixContent()}</div></div></div>`
  }).join('')
  if($('solFold'))bindSolRows()
  showAllocation(pinned)
}
function pin(name){
  pinned=name===pinned?'':name
  showAllocation(pinned)
  if($('portfolio').scrollTop>0&&$('miniPortfolio').inert)$('portfolio').scrollTo({top:0,behavior:reduced()?'instant':'smooth'})
}
function bindPortfolio(){
  const mix=$('mix')
  function at(x){
    const idx=Array.from(mix.children).findIndex(b=>x<=b.getBoundingClientRect().right)
    return rows[idx<0?rows.length-1:idx].name
  }
  function peek(name){
    if(name===focusKey)return
    showAllocation(name)
    if(!reduced())navigator.vibrate?.(7)
  }
  mix.onpointerdown=e=>{
    if(!e.isPrimary||e.button||slide)return
    mix.setPointerCapture(e.pointerId)
    const name=at(e.clientX)
    slide={id:e.pointerId,start:e.clientX,name,dragged:false}
    slide.timer=setTimeout(()=>{slide.dragged=true;peek(name)},230)
  }
  mix.onpointermove=e=>{
    if(slide?.id!==e.pointerId)return
    if(!slide.dragged&&Math.abs(e.clientX-slide.start)<5)return
    clearTimeout(slide.timer)
    slide.dragged=true
    peek(at(e.clientX))
  }
  mix.onpointerup=mix.onpointercancel=mix.onlostpointercapture=e=>{
    if(slide?.id!==e.pointerId)return
    const {timer,dragged,name}=slide
    clearTimeout(timer);slide=null
    if(e.type==='pointerup'&&!dragged)pin(name)
    else showAllocation(pinned)
  }
  mix.oncontextmenu=e=>e.preventDefault()
  mix.onclick=e=>{
    if(!e.detail&&e.target.tagName==='BUTTON')pin(rows[Array.from(mix.children).indexOf(e.target)].name)
  }
  $('unpin').onclick=()=>pin('')
  $('filters').onclick=e=>{
    if(e.target.tagName!=='BUTTON'||lens===e.target.textContent)return
    dismissManager()
    lens=e.target.textContent
    pinned=''
    list()
    if(!reduced()){
      Array.from(mix.children).forEach((b,i)=>b.animate([{transform:'scaleX(.5)',opacity:.2},{transform:'none',opacity:1}],{delay:i*18,duration:210,fill:'backwards'}))
      $('positions').animate([{opacity:.3,transform:'translateY(7px)'},{opacity:1,transform:'none'}],{duration:220})
    }
  }
  $('periods').innerHTML=periods.map(n=>`<button>${n}</button>`).join('')
  list()
}

function bindPortfolioScroll(){
  const view=$('portfolio'),hero=$('overview'),mini=$('miniPortfolio')
  const heading=hero.querySelector('.heading'),periods=$('periods')
  const total=$('total'),change=$('change'),graph=$('chart')
  const grid=graph.querySelector('path'),dot=$('dot')
  const clamp=n=>Math.max(0,Math.min(1,n))
  let distance=0,paused=false,saved=0,mouse=null,skipClick=false
  const toggle=$('toggleHoldings')
  function paint(){
    if(paused||!distance)return
    const y=Math.min(distance,Math.max(0,view.scrollTop))
    const progress=y/distance
    const shrink=clamp(progress/.60)
    const exit=clamp((progress-.68)/.32)
    const compact=clamp((progress-.82)/.16)
    const motion=!reduced()
    // Counter the native scroll while the graph contracts toward its right edge.
    const lines=view.clientHeight>=586?2:view.clientHeight>=482?1:0
    const reveal=motion?clamp((progress-.19)/.81):Math.floor(progress)
    view.style.setProperty('--previewHeight',lines*26*reveal+'px')
    view.style.setProperty('--previewOpacity',reveal)
    const drift=y-exit*distance*.36
    const move=(node,x,top,scale)=>{
      node.style.transform=motion?'translate('+x+'px,'+(drift-top*shrink)+'px) scale('+scale+')':''
    }
    move(total,exit*55,22,1-.27*shrink-.23*exit)
    move(change,0,34,1-.1*shrink)
    if(motion){
      const width=1-.60*(1-(1-shrink)**2)
      const height=1-.55*shrink
      const dest=Math.max(9,(distance*.4-graph.clientHeight*.45)/2-5)
      graph.style.transform='translateY('+(drift-($('chartBox').offsetTop-dest)*shrink)+'px) scale('+width+','+height+')'
    }else graph.style.transform=''
    heading.style.opacity=1-clamp(progress/.21)
    periods.style.opacity=1-clamp(progress/.32)
    heading.inert=progress>.2
    periods.inert=progress>.32
    grid.style.opacity=dot.style.opacity=1-shrink
    graph.style.opacity=change.style.opacity=1-clamp(exit*1.8)
    graph.inert=exit>.54
    total.style.opacity=1-clamp(exit*1.35)
    $('phone').style.setProperty('--compact',compact)
    mini.inert=compact<.5
    const expanded=compact===1
    toggle.setAttribute('aria-expanded',expanded)
    toggle.setAttribute('aria-label',expanded?'Return to portfolio overview':'Expand holdings')
  }
  function measure(){
    if(paused||view.hidden)return
    const before=distance
    distance=hero.offsetHeight
    if(before&&view.scrollTop>=before-1&&before!==distance)view.scrollTop+=distance-before
    paint()
  }
  // Let native wheel and touch deltas accumulate, including short trackpad strokes.
  view.addEventListener('scroll',paint,{passive:true})

  // Mouse dragging lets the desktop mock demonstrate the same direct control.
  view.addEventListener('pointerdown',e=>{
    skipClick=false
    if(paused||e.pointerType!=='mouse'||e.button)return
    mouse={id:e.pointerId,x:e.clientX,y:e.clientY,top:view.scrollTop}
  })
  window.addEventListener('pointermove',e=>{
    if(mouse?.id!==e.pointerId)return
    const dy=mouse.y-e.clientY
    if(!skipClick){
      const dx=Math.abs(e.clientX-mouse.x)
      if(Math.max(dx,Math.abs(dy))<5)return
      if(dx>=Math.abs(dy)){mouse=null;return}
    }
    if(!skipClick)view.setPointerCapture(e.pointerId)
    view.classList.add('scrolling')
    skipClick=true
    view.scrollTop=mouse.top+dy
  })
  function endMouse(e){
    if(mouse?.id!==e.pointerId)return
    mouse=null
    view.classList.remove('scrolling')
  }
  window.addEventListener('pointerup',endMouse)
  window.addEventListener('pointercancel',endMouse)
  view.addEventListener('click',e=>{
    if(skipClick&&e.detail){e.preventDefault();e.stopPropagation();skipClick=false}
  },true)
  const scrollTo=top=>view.scrollTo({top,behavior:reduced()?'instant':'smooth'})
  mini.onclick=()=>scrollTo(0)
  toggle.onclick=()=>scrollTo(toggle.getAttribute('aria-expanded')==='true'?0:distance)
  view.addEventListener('transitionend',e=>{if(e.target===view&&managed)revealManagedPosition()})
  const observer=new ResizeObserver(measure)
  observer.observe(hero);observer.observe(view)
  measure()
  return {
    suspend(){
      mouse=null;saved=view.scrollTop;view.scrollTop=0;paint();paused=true
    },
    resume(){
      if(!paused)return
      paused=false;measure();view.scrollTop=saved;paint()
    }
  }
}
// The selected holding stays in the scroll view above the shared Wallet tray.
let managed=''
function revealManagedPosition(){
  const selected=document.querySelector(':is(.bRange,[data-prediction],[data-perp])[aria-pressed=true]')
  if(!selected)return
  const view=$('portfolio'),rect=selected.getBoundingClientRect()
  const top=$('holdingsHead').getBoundingClientRect().bottom+5
  const bottom=view.getBoundingClientRect().bottom-6
  if(rect.top<top||rect.bottom>bottom)view.scrollTop+=rect.top-(top+bottom-rect.height)/2
}
function sizeManager(){
  if(!managed)return
  $('phone').style.setProperty('--open',Math.max(0,$('form').offsetHeight+1-105)+'px')
  requestAnimationFrame(revealManagedPosition)
}
function dismissManager(){
  if(!managed)return
  stopHold()
  const selected=document.querySelector(':is(.bRange,[data-prediction],[data-perp])[aria-pressed=true]')
  managed=''
  $('phone').classList.remove('managing')
  $('body').inert=true
  height(0)
  form()
  if(selected){selected.setAttribute('aria-pressed',false);selected.focus({preventScroll:true})}
}
function beginManager(id){
  if(level)settle(0)
  stopHold();clearProjection()
  managed=id
  for(const b of document.querySelectorAll('[data-lp],[data-prediction],[data-perp]')){
    b.setAttribute('aria-pressed',(b.dataset.lp||b.dataset.prediction||b.dataset.perp)===id)
  }
  $('phone').classList.add('managing')
  $('body').inert=false
}
function refreshManagedFold(id){
  const scroll=$('portfolio').scrollTop
  list()
  const fold=lens==='By asset'?$('assetPositions'):$(id)
  if(!fold)return
  fold.classList.add('expanded')
  fold.querySelector('.account').setAttribute('aria-expanded',true)
  fold.querySelector('.drawer').inert=false
  $('portfolio').scrollTop=scroll

}
