// Local history only. Each entry represents one intent, including multi-leg moves.
const activityLog=[]
const activityTime=date=>date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})
function recordActivity(entry){
  activityLog.unshift({...entry,date:new Date()})
}
function swapEvent(from,to,paid,got){
  return {kind:'Trades',logo:to,badge:from,title:'Swapped '+from+' → '+to,app:'Jupiter',
    value:'+'+units(got)+' '+to,sub:'−'+units(paid)+' '+from,incoming:true,
    details:[['Paid',units(paid)+' '+from],['Received',units(got)+' '+to]],
    repeat:{mode:'Swap',from,to,qty:String(paid)}}
}
function moveEvent(from,to,n,fee=0){
  const a=endpoint(from),b=endpoint(to),via=moveApps[from]&&moveApps[to]
  const got=(n*moveRate(from)-fee)/moveRate(to)
  const route=a.place+' → '+b.place
  const paid=units(n)+' '+a.unit,received=units(got)+' '+b.unit
  const steps=[['Withdrawn from '+a.place,paid,0]]
  if(via)steps.push(['Received on Solana',units(n*moveRate(from)-fee)+' USDC',12])
  steps.push(['Deposited into '+b.place,received,17])
  return {kind:'Transfers',title:'Moved '+a.unit,app:route,logo:a.logo,badge:b.logo,
    value:money(n*moveRate(from)),steps,fee,details:[['From',a.place],['Sent',paid],['To',b.place],['Received',received],['Total fees',money(fee)],['Duration','17 seconds']],
    repeat:{mode:'Move',from,to,qty:String(n)}}
}
function sampleActivity(){
  const today=new Date()
  const entries=[]
  function add(date,event){entries.push({...event,date})}
  const at=(days,h,m)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-days,h,m)
  const sample=[
    swapEvent('USDC','SOL',48,.32),
    moveEvent('Polymarket','Phoenix',200,.08),
    {kind:'Trades',title:'Opened SOL long',app:'Phoenix',logo:'Phoenix',value:'3×',sub:'$100 margin',details:[['Market','SOL-PERP'],['Side','Long'],['Leverage','3×'],['Entry price','$140.00'],['Margin','$100.00']]},
    {kind:'Liquidity',title:'Claimed fees',app:'Meteora',logo:'Meteora',value:'+$12.40',incoming:true,details:[['Pool','SOL / USDC'],['Fees claimed','12.4 USDC'],['Destination','Solana wallet']]},
    {kind:'Trades',title:'Bought YES',app:'Polymarket',logo:'Polymarket',value:'68¢',sub:'30 shares',details:[['Market','Fed cuts rates in June?'],['Outcome','YES'],['Shares','30'],['Average price','68¢'],['Paid','20.40 pUSD']]},
    {kind:'Transfers',title:'Received USDC',app:'Solana',logo:'USDC',value:'+500 USDC',incoming:true,details:[['From','7Km2…4x9R'],['Network','Solana'],['Received','500 USDC']]},
    {kind:'Liquidity',title:'Added liquidity',app:'Meteora',logo:'Meteora',value:'$240.00',sub:'SOL / USDC',details:[['Pool','SOL / USDC'],['Deposited','0.8 SOL + 120 USDC'],['Range','$134 – $166']]},
    {kind:'Transfers',title:'Sent SOL',app:'Solana',logo:'SOL',value:'−0.4 SOL',details:[['To','4g2Q…8nYk'],['Network','Solana'],['Sent','0.4 SOL']]},
    moveEvent('Phoenix','USDC',75),swapEvent('SOL','JUP',.5,150),
    {kind:'Trades',title:'Closed BTC short',app:'Phoenix',logo:'Phoenix',value:'+$16.50',incoming:true,sub:'Realized P&L',details:[['Market','BTC-PERP'],['Closed','100%'],['Entry','$90,000'],['Exit','$89,000'],['Realized P&L','+$16.50']]}
  ]
  for(let i=0;i<5;i++){
    const elapsed=today-at(0,0,0)
    add(new Date(+today-elapsed*(.08+i*.17)),sample[i])
  }
  for(let i=5;i<11;i++)add(at(1+Math.floor((i-5)/3),20-(i%3)*4,13+i),sample[i])
  // Enough dated examples to exercise the month ruler even after filtering.
  for(let month=0;month<12;month++){
    for(let i=0;i<12;i++){
      const date=new Date(today.getFullYear(),today.getMonth()-month,28-i*2,9+(i*7)%12,(i*17+month)%60)
      if(date<at(2,0,0))add(date,sample[(month*3+i)%sample.length])
    }
  }
  return entries
}

function bindActivity(){
  const screen=$('activity'),list=$('timeline'),rail=$('monthRail'),search=$('activitySearch')
  const shade=$('receiptShade'),filterBar=$('activityFilters')
  const types=['All','Trades','Transfers']
  let type='All',visible=[],months=[],monthIndex=0,dismissTimer,dragId,origin
  const example=sampleActivity()
  const wallet=[...$('phone').children].filter(el=>el!==screen)
  const layers=[...screen.children].filter(el=>el!==shade)
  const fmt=(date,opts)=>date.toLocaleDateString('en-US',opts)
  const monthName=date=>fmt(date,{month:'long',year:'numeric'})
  const mask=s=>hidden?'••••':s
  const motion=(node,frames,duration=270)=>{if(!reduced())node.animate(frames,{duration,easing:'cubic-bezier(.2,.8,.2,1)'})}
  function open(){
    stopHold()
    wallet.forEach(el=>el.inert=true)
    screen.hidden=false
    type='All';search.value='';search.hidden=true
    $('findActivity').setAttribute('aria-expanded',false)
    render()
    $('activityBack').focus({preventScroll:true})
    motion(screen,[{opacity:0,transform:'translateY(32px)'},{opacity:1,transform:'none'}])
    motion(tray,[{transform:'none'},{transform:'translateY(100%)'}])
    motion($('overview'),[{transform:'none'},{transform:'translateY(-20%) scale(.85)'}])
  }
  function back(){
    screen.hidden=true
    wallet.forEach(el=>el.inert=false)
    $('history').focus({preventScroll:true})
    motion($('workspace'),[{opacity:.4,transform:'translateY(-10px)'},{opacity:1,transform:'none'}])
  }
  $('history').onclick=open
  $('activityBack').onclick=back
  $('findActivity').onclick=()=>{
    search.hidden=!search.hidden
    $('findActivity').setAttribute('aria-expanded',!search.hidden)
    if(search.hidden){search.value='';render();$('findActivity').focus()}
    else search.focus()
  }
  search.oninput=render
  filterBar.innerHTML=types.map(t=>`<button>${t}</button>`).join('')
  filterBar.onclick=e=>{
    if(e.target.tagName!=='BUTTON')return
    type=e.target.textContent;render()
  }
  function heading(date,id){
    const now=new Date(),yesterday=new Date(now)
    yesterday.setDate(now.getDate()-1)
    const label=date.toDateString()===now.toDateString()?'Today':date.toDateString()===yesterday.toDateString()?'Yesterday':fmt(date,{weekday:'long'})
    return `<button class="dayLabel" aria-expanded="true" aria-controls="${id}"><b>${label} ${icon('chevron')}</b><small>${fmt(date,{month:'short',day:'numeric',year:'numeric'})}</small></button>`
  }
  function journey(item){
    return `<div class="journey"><div>${item.steps.map(([name,qty,sec],i)=>{
      const time=new Date(+item.date+(sec-17)*1000).toLocaleTimeString('en-GB')
      return `<div class="leg" style="--delay:${i*105}ms"><b>${name}</b><small>${mask(qty)}</small><time>${time}</time></div>`
    }).join('')}<div class="routeEnd"><span>${mask(money(item.fee))} fees · 17s</span><button>View receipt ${icon('chevron')}</button></div></div></div>`
  }
  function row(item,i){
    return `<div class="event"><button class="entry" data-index="${i}" ${item.steps?'aria-expanded="false"':'aria-haspopup="dialog"'}>
      <span class="eventIcon">${mark(item.logo)}${item.badge?mark(item.badge):''}</span>
      <span class="eventName"><b>${item.title}</b><small>${item.app} · ${activityTime(item.date)}</small></span>
      <span class="eventValue"><b class="${item.incoming?'creditValue':''}">${mask(item.value)}</b>${item.steps?'<small>Route '+icon('chevron')+'</small>':item.sub?'<small>'+mask(item.sub)+'</small>':''}</span>
    </button></div>`
  }
  function render(){
    const words=search.value.trim().toLowerCase().split(/\s+/)
    for(const b of filterBar.children)b.setAttribute('aria-pressed',type===b.textContent)
    visible=[...activityLog,...example].filter(item=>{
      if(type!=='All'&&type!==item.kind)return false
      const text=[item.title,item.app,item.kind,item.logo,item.badge,item.details.flat().join(' '),monthName(item.date)].join(' ').toLowerCase()
      return words.every(w=>text.includes(w))
    })
    months=[]
    const days=new Map()
    visible.forEach((item,i)=>{
      const key=item.date.toDateString()
      if(!days.has(key))days.set(key,{date:item.date,entries:[]})
      days.get(key).entries.push(row(item,i))
    })
    list.innerHTML=Array.from(days.values(),({date,entries},i)=>{
      const month=monthName(date),id='events-'+i
      if(months.at(-1)?.name!==month)months.push({name:month,id})
      return heading(date,id)+'<div class="dayEvents" id="'+id+'"><div>'+entries.join('')+'</div></div>'
    }).join('')||'<div class="emptyEvents">No matching activity<button>Clear filters</button></div>'
    for(const m of months)m.el=$(m.id)
    list.scrollTop=0
    fitLastMonth()
    rail.hidden=months.length<2
    rail.setAttribute('aria-valuemax',Math.max(0,months.length-1))
    $('monthTicks').innerHTML=months.map(()=>'<i></i>').join('')
    monthIndex=0
    syncRail()
  }
  // Leave space below sparse results so even the final month aligns at the top.
  function fitLastMonth(){
    list.style.paddingBottom=''
    if(months.length<2||screen.hidden)return
    const last=months.at(-1).el.previousElementSibling
    const used=list.lastElementChild.getBoundingClientRect().bottom-last.getBoundingClientRect().top
    if(used<list.clientHeight-30)list.style.paddingBottom=Math.ceil(list.clientHeight-used)+'px'
  }
  new ResizeObserver(fitLastMonth).observe(list)
  list.addEventListener('transitionend',e=>{if(e.propertyName==='grid-template-rows')fitLastMonth()})
  function expand(entry){
    const event=entry.parentElement,wasOpen=event.classList.contains('unfold')
    const previous=list.querySelector('.unfold')
    if(previous){
      previous.classList.remove('unfold')
      previous.firstElementChild.setAttribute('aria-expanded','false')
      previous.lastElementChild.inert=true
    }
    if(wasOpen){if(reduced())fitLastMonth();return}
    if(!entry.nextElementSibling)event.insertAdjacentHTML('beforeend',journey(visible[entry.dataset.index]))
    entry.nextElementSibling.inert=false
    entry.setAttribute('aria-expanded','true')
    void event.offsetHeight
    event.classList.add('unfold')
    if(reduced())fitLastMonth()
    setTimeout(()=>{
      if(!event.isConnected||!event.classList.contains('unfold'))return
      const r=event.getBoundingClientRect(),v=list.getBoundingClientRect()
      const delta=Math.min(r.top-v.top-4,Math.max(0,r.bottom-v.bottom+10))
      if(delta)list.scrollBy({top:delta,behavior:reduced()?'instant':'smooth'})
    },reduced()?0:320)
  }
  list.onclick=e=>{
    const day=e.target.closest('.dayLabel')
    if(day){
      const collapse=day.getAttribute('aria-expanded')==='true'
      day.setAttribute('aria-expanded',!collapse)
      day.nextElementSibling.inert=collapse
      if(reduced())fitLastMonth()
      return
    }
    if(e.target.closest('.emptyEvents button')){type='All';search.value='';render();return}
    const entry=e.target.closest('.event')?.firstElementChild
    if(!entry)return
    const item=visible[entry.dataset.index]
    if(item.steps&&entry.contains(e.target))return expand(entry)
    if(!e.target.closest('button'))return
    receipt(item,e.target.closest('button'))
  }
  function receipt(item,button){
    origin=button
    const panel=$('receipt')
    panel.innerHTML=`<div class="split"><h2 id="receiptTitle">${item.title}</h2><button class="link" id="closeReceipt">Done</button></div>
      <small>${item.app} · ${fmt(item.date,{dateStyle:'medium'})} · ${activityTime(item.date)}</small>
      <div id="receiptLines"></div>
      <small>Simulated activity · No real funds moved</small>
      ${item.repeat?`<button class="again">${item.repeat.mode} again ${icon('Send')}</button>`:''}`
    for(const [name,value] of item.details){
      const line=document.createElement('div')
      line.className='detail'
      const label=document.createElement('span'),content=document.createElement('b')
      label.textContent=name
      content.textContent=mask(value)
      line.append(label,content);$('receiptLines').append(line)
    }
    layers.forEach(el=>el.inert=true)
    shade.hidden=false
    $('closeReceipt').onclick=closeReceipt
    $('closeReceipt').focus({preventScroll:true})
    motion(panel,[{transform:'translateY(100%)'},{transform:'none'}])
    if(item.repeat)panel.querySelector('.again').onclick=()=>{
      const {mode:next,...draft}=item.repeat
      closeReceipt();back();settle(0)
      Object.assign(drafts[next],draft,{reverseDraft:null})
      openMode(next)
    }
  }
  function closeReceipt(){
    shade.hidden=true
    layers.forEach(el=>el.inert=false)
    origin?.focus({preventScroll:true})
  }
  shade.onclick=e=>{if(e.target===shade)closeReceipt()}
  screen.onkeydown=e=>{
    if(e.key!=='Escape')return
    e.preventDefault()
    if(!shade.hidden)closeReceipt()
    else if(!search.hidden)$('findActivity').click()
    else back()
  }
  function pointTo(i){
    if(rail.hidden)return
    monthIndex=i
    rail.style.setProperty('--progress',100*i/(months.length-1)+'%')
    rail.setAttribute('aria-valuenow',i)
    rail.setAttribute('aria-valuetext',months[i].name)
    $('monthThumb').firstElementChild.textContent=months[i].name
  }
  function reveal(){
    clearTimeout(dismissTimer)
    rail.classList.add('awake')
    dismissTimer=setTimeout(()=>rail.classList.remove('awake'),1350)
  }
  function syncRail(){
    if(rail.hidden||dragId!=null||screen.hidden)return
    const top=list.getBoundingClientRect().top+2
    const i=months.findLastIndex(m=>m.el.previousElementSibling.getBoundingClientRect().top<=top)
    pointTo(Math.max(0,i))
    reveal()
  }
  list.onscroll=syncRail
  function jump(i){
    if(!months.length)return
    const next=Math.max(0,Math.min(months.length-1,i))
    if(next!==monthIndex&&!reduced())navigator.vibrate?.(6)
    pointTo(next)
    const label=months[next].el.previousElementSibling
    list.scrollTop+=label.getBoundingClientRect().top-list.getBoundingClientRect().top
    reveal()
  }
  function seek(e){
    const box=$('monthTicks').getBoundingClientRect()
    jump(Math.round((e.clientY-box.top)/box.height*(months.length-1)))
  }
  rail.onpointerdown=e=>{
    if(!e.isPrimary||e.button)return
    dragId=e.pointerId
    rail.setPointerCapture(dragId)
    rail.classList.add('seeking')
    seek(e)
  }
  rail.onpointermove=e=>{if(e.pointerId===dragId)seek(e)}
  rail.onlostpointercapture=e=>{
    if(e.pointerId!==dragId||e.target!==rail)return
    dragId=null;rail.classList.remove('seeking');reveal()
  }
  rail.onkeydown=e=>{
    const to={ArrowUp:monthIndex-1,ArrowDown:monthIndex+1,Home:0,End:months.length-1}[e.key]
    if(typeof to==='number'){e.preventDefault();jump(to)}
  }
  rail.onmouseenter=reveal
}
