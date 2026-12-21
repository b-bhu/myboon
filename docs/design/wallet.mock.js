
const $=id=>document.getElementById(id)
const paths={
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  feed:'M3 9v11h11M7 5v11h11M11 2h10v10H11Z',
  apps:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  wallet:'M20 8V5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h15V8H3m17 4h-6v4h6',
  Swap:'M3 8h17l-5-5M21 16H4l5 5',Move:'M3 5h6v6H3ZM15 13h6v6h-6ZM13 5h5v4M11 19H6v-4',
  Send:'M5 19 19 5M6 5h13v13',Receive:'M19 5 5 19M18 19H5V6',chevron:'M6 9l6 6 6-6'
}
const icon=id=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)))

// All prices, balances and positions are illustrative. DEMO entries test long lists.
const assets='../../apps/web/public/wallet-mock/'
const balances={USDC:125.28,SOL:1.3,JUP:30,USDT:10,BONK:250000}
const catalogue=[
 ['USDC','USD Coin',1,'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
 ['SOL','Solana',150,'So11111111111111111111111111111111111111112'],
 ['JUP','Jupiter',.5,'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'],
 ['USDT','Tether',1,'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'],
 ['BONK','Bonk',.00002],['JTO','Jito',2],['RAY','Raydium',1.25],['ORCA','Orca',1.85],['PYTH','Pyth Network',.15],['WIF','dogwifhat',.55],['HNT','Helium',4],['TRUMP','Official Trump',6],['PENGU','Pudgy Penguins',.011],
 ...Array.from({length:3000},(_,i)=>['D'+String(i+1).padStart(4,'0'),'Demo token '+(i+1),1+i/100])
].map(([symbol,name,price,mint],i)=>({symbol,name,price,mint:mint||'DEMO-MINT-'+symbol,id:i}))
const tokens=new Map(catalogue.map(t=>[t.symbol,t]))
// Protocol cash is chartable but absent from the Solana swap catalogue.
tokens.set('pUSD',{symbol:'pUSD',name:'Polymarket USD',price:1,id:4010})
const names={Polymarket:'pUSD',Phoenix:'USDC','Solana wallet':'USDC',...Object.fromEntries(catalogue.map(t=>[t.symbol,t.name]))}
const price=s=>tokens.get(s).price
const units=n=>n.toLocaleString('en-US',{maximumFractionDigits:6})
const holdings=[
  {name:'Meteora',kind:'positions',color:'#9d89ff',items:[]},
  {name:'Solana',kind:'tokens',sub:'5 tokens',color:'var(--viridian)',items:Object.entries(balances).map(([s,n])=>[s,n*price(s),units(n)+' '+s]).sort((a,b)=>b[1]-a[1])},
  {name:'Polymarket',kind:'balances & positions',color:'#5b9aff',items:[]},
  {name:'Phoenix',kind:'balances & positions',color:'#ff995b',items:[]}
]
for(const h of holdings)h.value=h.items.reduce((sum,row)=>sum+row[1],0)
function mark(name){
  if(name==='pUSD')return mark('Polymarket')
  if(name==='USDC')return '<span class="coin usd" aria-hidden="true">$</span>'
  const key=({SOL:'solana','Solana wallet':'solana',JUP:'jupiter'})[name]||name.toLowerCase()
  if(!['solana','jupiter','polygon','polymarket','phoenix','meteora'].includes(key))
    return `<span class="coin initial" aria-hidden="true">${name.slice(0,2)}</span>`
  return `<span class="coin ${key}"><img alt="" src="${assets+key+(['polygon','jupiter'].includes(key)?'.png':'.svg')}"></span>`
}
function openList(title,placeholder,draw){
  stopHold()
  const dialog=document.querySelector('dialog')
  $('title').textContent=title
  $('sheet').innerHTML=`<input type="search" id="search" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off"><div id="results"></div>`
  dialog.classList.add('browser')
  const search=$('search')
  function update(){draw(search.value.trim());$('results').scrollTop=0}
  search.oninput=update
  dialog.onclose=()=>{dialog.classList.remove('browser');dialog.onclose=null}
  update();dialog.showModal()
}
function changePay(s){
  const d=drafts.Swap
  d.reverseDraft=null
  if(s===d.to)d.to=d.from
  d.from=s;d.qty='0'
}
function seeAll(h){
  openList(h.name+' · '+h.items.length,'Search '+h.kind,query=>{
    const matches=h.items.filter(([n,,note])=>(n+' '+note).toLowerCase().includes(query.toLowerCase()))
    $('results').innerHTML=matches.map(([n,v,note])=>{
      const token=h.name==='Solana'
      return `<div class="result">${token?mark(n):''}<span><b>${n}</b><small>${hidden&&token?'••••':note}</small></span><b>${amount(v)}</b>${token?`<button class="link" data-pay="${n}">Swap</button>`:''}</div>`
    }).join('')||'<p>No matching holdings.</p>'
    $('results').onclick=e=>{
      const s=e.target.closest('[data-pay]')?.dataset.pay
      if(!s)return
      document.querySelector('dialog').close()
      changePay(s);openMode('Swap')
    }
  })
}
function chooseToken(side){
  const d=drafts[mode],pay=side==='from'
  tokenBrowser(side,query=>{
    const needle=query.toLowerCase()
    const matches=catalogue.filter(t=>t.symbol!==d[pay?'to':'from']&&(!pay||balances[t.symbol])&&(t.name.toLowerCase().includes(needle)||t.symbol.toLowerCase().includes(needle)||t.mint===query))
    if(!query){
      const selected=matches.findIndex(t=>t.symbol===d[side])
      if(selected>0)matches.unshift(...matches.splice(selected,1))
    }
    const results=$('results')
    results.innerHTML=''
    if(!matches.length)results.insertAdjacentHTML('beforeend','<p>No match. Try a symbol or check the full mint.</p>')
    let at=0
    function more(){
      results.querySelector('#more')?.remove()
      const end=Math.min(at+32,matches.length)
      let html=''
      for(;at<end;at++){
        const {symbol:s,name,mint}=matches[at]
        const held=balances[s]
        const info=held?(hidden?'••••':units(held)):name
        html+=`<button data-asset="${s}" aria-pressed="${d[side]===s}" title="${name} · ${mint}" aria-label="${s}, ${name}, ${info}, ${mint}">${mark(s)}<span>${s}<small>${info}</small></span></button>`
      }
      results.insertAdjacentHTML('beforeend',html+(end<matches.length?'<button class="link" id="more">Show more assets</button>':''))
    }
    more()
    results.onclick=e=>{
      if(e.target.closest('#more')){more();return}
      const s=e.target.closest('[data-asset]')?.dataset.asset
      if(!s)return
      closePicker(s)
    }
  })
}
let hidden=false,period=0,point=72
const money=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'})
const amount=n=>hidden?'••••':money(n)
const detail=(name,value)=>`<div class="detail"><span>${name}</span><b>${value}</b></div>`
const periods=['1D','1W','1M','3M','1Y','All']
const days=[1,7,30,90,365,490]
const moves=[42.18,86.85,129.26,240.10,405.13,547.06]
const now=Date.now()
let points=[]
function inspect(i){
  point=Math.max(0,Math.min(72,i))
  const {x,y,value}=points[point],delta=value-points[0].value
  const t=new Date(now-(72-point)/72*days[period]*86400000)
  const date=point===72?['Today','Past week','Past month','Past 3 months','Past year','All time'][period]:t.toLocaleString('en-US',period===0?{hour:'numeric',minute:'2-digit'}:{month:'short',day:'numeric',year:'numeric'})
  roll($('total'),amount(value))
  $('change').textContent=hidden?'••••':(delta>=0?'+':'')+money(delta)+'  ('+(delta/points[0].value*100).toFixed(2)+'%)'
  $('change').style.color=delta<0?'var(--vermillion)':'var(--viridian)'
  const part=allocation()
  roll($('miniTotal'),amount(value))
  $('miniChange').textContent=hidden?'':part?weight(part):(delta>=0?'+':'')+(delta/points[0].value*100).toFixed(2)+'%'
  $('miniChange').style.color=part?part.color:$('change').style.color
  $('miniPortfolio').setAttribute('aria-label',(part?.name||'Portfolio')+' '+amount(value)+'. Return to overview')
  $('time').textContent=date
  $('dot').setAttribute('cx',x);$('dot').setAttribute('cy',curve[point]??y)
  $('cursor').setAttribute('d',point===72?'':`M${x} 0V106`)
  $('chart').setAttribute('aria-valuenow',point)
  $('chart').setAttribute('aria-valuetext',date+' '+amount(value))
}
$('periods').onclick=e=>{if(e.target.tagName==='BUTTON'){period=periods.indexOf(e.target.textContent);plot()}}
const chart=$('chart')
function scrub(e){const r=chart.getBoundingClientRect();inspect(Math.round(((e.clientX-r.left)/r.width*360-6)*72/348))}
chart.onpointerdown=e=>{chart.setPointerCapture(e.pointerId);scrub(e)}
chart.onpointermove=e=>{if(chart.hasPointerCapture(e.pointerId))scrub(e)}
chart.onlostpointercapture=()=>inspect(72)
chart.onkeydown=e=>{
  const n={Home:0,End:72,ArrowLeft:point-1,ArrowRight:point+1}[e.key]
  if(n!==undefined){e.preventDefault();inspect(n)}
}
chart.onblur=()=>inspect(72)
$('positions').onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  if(b.dataset.sol)return showToken(b.dataset.sol)
  if(b.dataset.perp)return managePerp(b.dataset.perp)
  if(b.dataset.prediction)return managePrediction(b.dataset.prediction)
  if(b.dataset.lp)return manageLP(b.dataset.lp)
  if(managed)dismissManager()
  if(b.hasAttribute('data-pin'))return pin(rows[+b.dataset.pin].name)
  if(b.dataset.all)return seeAll(rows[+b.dataset.all])
  if(b.dataset.action){
    if(b.dataset.action==='Move') {drafts.Move.qty='0';drafts.Move.reverseDraft=null;drafts.Move.from=b.dataset.source;drafts.Move.to=b.dataset.source==='Phoenix'?'Polymarket':'USDC'}
    openMode(b.dataset.action)
  } else {
    expandRow($('positions'),b.closest('.fold'))
  }
}
$('privacy').onclick=()=>{
  if(picking)closePicker()
  dismissManager()
  hidden=!hidden
  $('privacy').innerHTML=icon('eye').replace('</svg>',hidden?'<path d="M3 3L21 21"/></svg>':'</svg>')
  $('privacy').setAttribute('aria-label',hidden?'Show balances':'Hide balances')
  list();form()
}


const modes=['Swap','Move','Send','Receive']
const drafts={
  Swap:{from:'USDC',to:'SOL',qty:'0'},Move:{from:'Polymarket',to:'Phoenix',qty:'0'},
  Send:{from:'USDC',qty:'0',address:''},Receive:{network:'Solana'}
}
let mode='Swap',level=0,drag=null,stopHold=()=>{}
const tray=$('tray'),grip=$('handle')
const maximum=()=>Math.max(0,$('workspace').clientHeight-$('actions').offsetHeight-31)
const snaps=()=>[0,Math.min($('form').offsetHeight-30,maximum()),maximum()]
function height(h){$('phone').style.setProperty('--open',Math.min(maximum(),Math.max(0,h))+'px')}
function settle(i){
  dismissManager()
  if(mode==='Token'){
    if(!i){mode='Swap';form()}
    else i=1
  }
  if(!i){if(picking)closePicker();exitInput()}
  if(i&&!level)portfolioScroll.suspend()
  for(const b of $('actions').children)b.hidden=!!i&&mode==='Token'&&!tokenSupports(b.textContent)
  level=i;$('phone').classList.remove('moving');tray.classList.remove('dragging');height(snaps()[i])
  $('phone').classList.toggle('walletAction',!!i&&mode!=='Swap'&&mode!=='Token')
  syncMarket();resizeSwap()
  if(!i)portfolioScroll.resume()
  $('body').inert=!i
  $('portfolio').inert=i===2
  grip.setAttribute('aria-expanded',!!i)
  grip.setAttribute('aria-label',i?'Collapse wallet actions':'Expand wallet actions')
  for(const b of $('actions').children)b.setAttribute('aria-pressed',!!i&&b.textContent===mode)
  if(!i){expandRow($('form'),null);stopHold();$('body').scrollTop=0;if($('body').contains(document.activeElement))document.activeElement.blur()}
}
new ResizeObserver(()=>{if(managed)return sizeManager();if(!drag){if(level)resizeSwap();else height(snaps()[level])}}).observe($('workspace'))
function openMode(next){
  dismissManager()
  if(picking)closePicker()
  exitInput();stopHold();mode=next;form();settle(level||1)
}
$('actions').innerHTML=modes.map(n=>`<button>${icon(n)}${n}</button>`).join('')
$('actions').onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  const n=b.textContent
  if(mode==='Token')return tokenAction(n)
  if(n===mode&&level)settle(0)
  else if(n===mode)settle(1)
  else openMode(n)
}
grip.onpointerdown=e=>{
  if(!e.isPrimary||e.button)return
  stopHold()
  if(exitInput())return
  grip.setPointerCapture(e.pointerId)
  drag={id:e.pointerId,start:e.clientY,y:e.clientY,t:e.timeStamp,h:tray.offsetHeight-105,v:0}
  $('phone').classList.add('moving');tray.classList.add('dragging')
}
grip.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return
  const d=drag
  d.v=(d.y-e.clientY)/Math.max(8,e.timeStamp-d.t)
  d.y=e.clientY;d.t=e.timeStamp
  height(d.h+d.start-d.y)
}
grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=e=>{
  if(drag?.id!==e.pointerId)return
  const d=drag;drag=null
  if(e.type!=='pointerup')return settle(level)
  if(Math.abs(e.clientY-d.start)<5)return settle(level?0:1)
  const projected=d.h+d.start-e.clientY+(e.timeStamp-d.t<80?Math.max(-1,Math.min(1,d.v))*120:0)
  const dist=snaps().map(h=>Math.abs(projected-h))
  settle(dist.indexOf(Math.min(...dist)))
}
grip.onclick=e=>{if(!e.detail&&!exitInput())settle(level?0:1)}
grip.onkeydown=e=>{
  if(['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();if(exitInput())return
    settle(Math.max(0,Math.min(2,level+(e.key==='ArrowUp'?1:-1))))
  }
}
$('home').onclick=()=>{settle(0);$('portfolio').scrollTop=0}
bindActivity()
$('close').onclick=()=>document.querySelector('dialog').close()

const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
function expandRow(group,selected){
  const open=selected&&!selected.classList.contains('expanded')?selected:null
  for(const row of group.querySelectorAll('.fold')){
    const active=row===open
    row.classList.toggle('expanded',active)
    row.querySelector('[aria-expanded]').setAttribute('aria-expanded',active)
    row.querySelector('.drawer').inert=!active
  }
  if(open?.id==='assetPositions'||open?.id==='solFold'||open?.id==='polyFold'||open?.id==='phoenixFold'){
    if(level)settle(0)
    const view=$('portfolio')
    const start=performance.now(),from=view.scrollTop
    // Follow the growing drawer. A single scrollTo here is clamped to its
    // collapsed height and leaves the lower cards behind the action tray.
    function align(now){
      if(!open.isConnected||!open.classList.contains('expanded')||managed||level)return
      const t=reduced()?1:Math.min(1,(now-start)/430)
      const top=view.getBoundingClientRect().top+$('holdingsHead').offsetHeight
      const target=view.scrollTop+open.getBoundingClientRect().top-top-2
      view.scrollTop=from+(target-from)*(1-(1-t)**3)
      if(t<1||now-start<90)requestAnimationFrame(align)
    }
    requestAnimationFrame(align)
    return
  }
  if(open?.id==='meteoraFold'){
    if(level)settle(0)
    $('portfolio').scrollTo({top:$('overview').offsetHeight,behavior:reduced()?'instant':'smooth'})
    return
  }
  if(group===$('form')&&level===1)height(snaps()[1])
  if(open){
    const reveal=()=>{
      if(!open.isConnected||!open.classList.contains('expanded'))return
      const view=group===$('form')?$('body'):$('portfolio')
      const rect=open.getBoundingClientRect(),bounds=view.getBoundingClientRect()
      const delta=rect.top<bounds.top?rect.top-bounds.top:Math.max(0,rect.bottom-bounds.bottom+6)
      if(delta)view.scrollBy({top:delta,behavior:reduced()?'instant':'smooth'})
    }
    if(reduced())requestAnimationFrame(reveal)
    else open.querySelector('.drawer').addEventListener('transitionend',reveal,{once:true})
  }
}
// BNumber keeps one strip per place, so a new tick can interrupt the last roll.
function roll(el,text){
  const old=el.dataset.value||''
  if(old===text)return
  el.dataset.value=text
  el.setAttribute('aria-label',text)
  const up=parseFloat(text.replace(/[$,]/g,''))>=parseFloat(old.replace(/[$,]/g,''))
  const places=s=>s.includes('.')?s.indexOf('.'):s.length
  const digits=Array.from(text,(ch,i)=>{
    const prev=old[i+places(old)-places(text)]
    const col=document.createElement('span')
    col.textContent=ch
    if(prev&&prev!==ch&&/\d/.test(ch)&&/\d/.test(prev)&&!reduced()){
      col.textContent=up?prev+'\n'+ch:ch+'\n'+prev
      const frames=[{transform:'translateY(0)'},{transform:'translateY(-1.2em)'}]
      col.animate(up?frames:frames.reverse(),{duration:145,fill:'both',easing:'cubic-bezier(.2,.7,.3,1)'})
    }
    return col
  })
  el.replaceChildren(...digits)
  if(el.id==='total'||el.id==='miniTotal')return
  el.classList.toggle('long',text.length>9)
  el.style.fontSize=text.length>10?'clamp(10px,'+(52/text.length)+'cqw,16px)':''
}
function form(){
  stopHold();clearProjection();setEditing(false)
  $('body').scrollTop=0
  if(mode==='Token')tokenForm()
  else if(mode==='Receive')receiveForm()
  else transactionForm()
}
function hold(onComplete){
  const button=$('hold')
  stopHold=bindBConfirm(button,()=>!button.classList.contains('empty')&&!button.classList.contains('success'),onComplete)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopHold()})
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||document.querySelector('dialog').open||e.defaultPrevented||!$('activity').hidden)return
  if(managed)return dismissManager()
  if(exitInput())return
  const pick=$('form').querySelector('.expanded .pick')
  if(pick){expandRow($('form'),null);pick.focus({preventScroll:true})}
  else settle(0)
})
bindPortfolio();form();const portfolioScroll=bindPortfolioScroll();settle(0)
