// Shared catalog and calendar. Saved searches retain rolling criteria, not snapshots.
const {finderPage,wireFinder,finderAction,savedFinderRows,searchData}=(()=>{
  const statuses={open:'Open',live:'Live now',pending:'Awaiting result',resolved:'Settled',all:'All statuses'}
  const periods={all:'Any time',today:'Today',tomorrow:'Tomorrow',dates:'Date range',weekend:'This weekend','48h':'Next 48 hours',week:'Next 7 days',releases:'Upcoming releases'}
  const sorts={rank:'Best match',volume:'Volume',soon:'Closing soon',liquidity:'Ask depth',tight:'Tightest spread',chance:'Highest chance'}
  const types={all:'All formats',binary:'Yes or No',multi:'Multiple sides',fast:'Up or Down',range:'Numerical ranges'}
  const chances={all:'Any chance',low:'Below 25%',middle:'25% to 75%',high:'Above 75%'}
  const depths={all:'Any depth',20:'20+ shares',50:'50+ shares',100:'100+ shares'}
  const volumes={all:'Any volume',100000:'$100K+',500000:'$500K+',1000000:'$1M+',5000000:'$5M+'}
  const spreads={all:'Any spread',2:'2¢ or less',5:'5¢ or less',10:'10¢ or less'}
  const clocks={all:'Next milestone',event:'Event time',close:'Trading closes',result:'Expected result'}
  const filterLabels={category:'Category',status:'Status',type:'Market type',milestone:'Schedule by',window:'Period',probability:'Probability',volume:'Volume',depth:'Ask depth',spread:'Bid–ask spread'}
  const categories=()=>({all:'All categories',...moreLabels})
  const options=calendar=>({category:categories(),status:calendar?{...statuses,all:'Upcoming only'}:statuses,type:types,...(calendar?{milestone:clocks}:{}),window:periods,probability:chances,volume:volumes,depth:depths,spread:spreads})
  const cfg=()=>route.finder||{}
  const isCal=()=>route.tab==='calendar'
  const fallback=(key,cal)=>key==='status'?(cal?'all':'open'):key==='sort'?'volume':'all'
  const val=(f,key,cal=isCal())=>f[key]||fallback(key,cal)
  const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const clean=s=>String(s).trim().toLowerCase().replace(/\s+/g,' ')
  const clock=t=>new Date(t).toISOString().slice(11,16)
  const short=t=>when(t)+' '+clock(t)
  const dayMs=hours*24
  const dayFloor=t=>Math.floor(t/dayMs)*dayMs
  function inside(t,window,reference){
    if(!Number.isFinite(t))return false
    if(window==='all'||window==='releases')return true
    if(window==='tomorrow')return dayFloor(t)===dayFloor(reference)+dayMs
    if(window==='today')return dayFloor(reference)===dayFloor(t)
    if(window==='weekend'){
      const d=new Date(reference).getUTCDay()
      const saturday=dayFloor(reference)+(d===0?-1:6-d)*dayMs
      return t>=saturday&&t<saturday+2*dayMs
    }
    return t>=reference&&t<reference+(window==='48h'?48:168)*hours
  }
  function timing(g){
    const kickoff=g.fixture?base+gameById(g.fixture).start*hours:null
    return {
      event:g.eventAt??kickoff??(g.fast?g.start:null),
      close:closeTime(g),
      result:g.resultAt??(g.fast?g.end+4000:null)
    }
  }
  // Do not backfill unknown result dates with the trading cutoff.
  function due(g,f,calendar){
    const times=timing(g)
    const reference=g.fast&&!calendar?fastNow():now()
    // Fast rounds have an independent clock. Keep calendar shortcuts on the main UTC date.
    if(calendar&&g.fast&&times.close<reference)return null
    const period=val(f,'window',calendar)
    if(!calendar&&period!=='all'&&period!=='releases'&&period!=='48h'){
      const t=times.event??times.close
      if(!(period==='dates'?inDates(t,f):inside(t,period,reference)))return null
      return {times,key:'close',stamp:times.close}
    }
    let keys=calendar?['event','close','result']:['close']
    if(period==='releases'){
      if(!g.release||closed(g)||!(times.event>=reference))return null
      keys=['event']
    }else if(calendar&&val(f,'milestone',true)!=='all')keys=[f.milestone]
    else if(calendar&&closed(g)&&!g.result&&times.result)keys=['result']
    const possible=keys.filter(k=>period==='dates'?inDates(times[k],f):inside(times[k],period,reference)).sort((a,b)=>times[a]-times[b])
    if(!possible.length)return null
    const key=possible.find(k=>times[k]>=(g.fast?fastNow():reference))||possible.at(-1)
    if(calendar&&val(f,'status',true)==='all'&&(times[key]<reference||closed(g)&&(g.result||key!=='result')))return null
    return {times,key,stamp:times[key]}
  }
  function inDates(t,f){
    if(!Number.isFinite(t))return false
    const day=new Date(t).toISOString().slice(0,10)
    return (!f.from||day>=f.from)&&(!f.to||day<=f.to)
  }
  function marketType(g,sides){
    if(g.fast)return 'fast'
    if(['range','ranges'].includes(g.kind)||g.group==='seats'||g.format==='range'||g.type==='range')return 'range'
    if(g.category==='weather'&&moreFor(g)?.list.length>1)return 'range'
    if(g.fixture==='mersey'&&g.group==='winner')return 'multi'
    if(g.eventId&&civicGroup(g).format==='single')return 'multi'
    if(g.seriesId&&moreFor(g).list.length>1&&!moreFor(g).independent)return 'multi'
    return sides.length>2||sides[0]!=='Yes'?'multi':'binary'
  }
  const runs=()=>Object.keys(coins).flatMap(a=>windowsMins.map(m=>round(a,m)))
  function intent(input){
    let period,liveOnly=false
    const q=(input||'').replace(/\b(this weekend|this week|today|tomorrow|live(?: now)?)\b/gi,word=>{
      const w=word.toLowerCase()
      if(w.startsWith('live'))liveOnly=true
      else period=w==='this weekend'?'weekend':w==='this week'?'week':w
      return ' '
    }).trim()
    return {q,period,liveOnly}
  }
  function onNow(g){
    if(closed(g))return false
    if(g.fast)return roundState(g)==='live'
    if(g.fixture)return live(gameById(g.fixture))
    return !!(g.sport&&g.eventAt<=now()||g.id==='cricket'&&g.updates?.length)
  }
  function query(f,calendar=false){
    const getValue=k=>val(f,k,calendar)
    const {q,period,liveOnly}=intent(f.q)
    const match=marketMatcher(q)
    const stateFilter=getValue('status')
    const needsBook=calendar||(!f.q&&route.id!=='search')||getValue('depth')!=='all'||getValue('spread')!=='all'||['liquidity','tight'].includes(f.sort)
    const archived=new Map()
    if(!['open','live'].includes(stateFilter)){
      for(const id of [...Object.keys(saved),...ledger.history().map(h=>h.id)]){
        if(id.startsWith('fm-')&&closed(get(id)))archived.set(id,get(id))
      }
    }
    const list=[]
    for(const g of [...catalog,...runs(),...archived.values()]){
      if(g.displayOnly)continue
      const category=moreCategory(g),done=closed(g)
      const state=done?g.result&&!pendingMatch(g)?'resolved':'pending':'open'
      if(getValue('category')!=='all'&&category!==f.category)continue
      if(liveOnly&&!onNow(g))continue
      if(stateFilter==='live'?!onNow(g):stateFilter!=='all'&&state!==stateFilter)continue
      const dims=due(g,f,calendar)
      if(!dims)continue
      const sides=outcomes(g)
      if(getValue('type')!=='all'&&f.type!==marketType(g,sides))continue
      if(getValue('volume')!=='all'&&g.volume<Number(f.volume))continue
      if(period&&!inside(dims.times.event??dims.times.close,period,g.fast?fastNow():now()))continue
      const hit=match(g)
      if(!hit)continue
      const {index,score}=hit
      const prob=chance(g,index)
      if(getValue('probability')!=='all'&&(done||
        f.probability==='low'&&prob>=25||f.probability==='middle'&&(prob<25||prob>75)||f.probability==='high'&&prob<=75))continue
      const book=done||!needsBook?null:ledger.book(g,index)
      const offer=book?.asks[0],buy=book?.bids[0]
      const depth=offer?.size||0,spread=buy&&offer?offer.price-buy.price:Infinity
      if(getValue('depth')!=='all'&&depth<Number(f.depth))continue
      if(getValue('spread')!=='all'&&spread>Number(f.spread))continue
      list.push({g,index,score,category,state,prob,offer,depth,spread,...dims})
    }
    const sortBy=calendar?'soon':f.sort||(f.q||route.id==='search'?'rank':'volume')
    const order={
      rank:(a,b)=>b.score-a.score||Number(onNow(b.g))-Number(onNow(a.g))||
        (a.g.fast&&b.g.fast?a.g.mins-b.g.mins:0)||b.g.volume-a.g.volume,
      soon:(a,b)=>a.stamp-b.stamp,
      volume:(a,b)=>b.g.volume-a.g.volume,
      tight:(a,b)=>a.spread-b.spread,
      liquidity:(a,b)=>b.depth-a.depth,
      chance:(a,b)=>(b.state==='open'?b.prob:-1)-(a.state==='open'?a.prob:-1)
    }[sortBy]
    return list.sort((a,b)=>order(a,b)||a.stamp-b.stamp||b.g.volume-a.g.volume)
  }

  const savedFinders=()=>Array.isArray(demoClock.finders)?demoClock.finders:[]
  function criteria(f,calendar){
    return Object.entries(options(calendar)).filter(([k])=>val(f,k,calendar)!==fallback(k,calendar)).map(([k,list])=>[k,k==='window'&&f.window==='dates'?[f.from||'Any',f.to||'Any'].join(' to '):list[f[k]]])
  }
  function summary(f,calendar){
    const active=criteria(f,calendar).map(([k,name])=>k==='depth'?name+' at ask':k==='volume'?name+' vol.':name)
    return [f.q?.trim(),...active].filter(Boolean).join(', ')||(calendar?'Upcoming events':'All open markets')
  }
  function signature(f,calendar){
    return JSON.stringify([calendar,clean(f.q||''),criteria(f,calendar),f.sort||(f.q?'rank':'volume')])
  }
  const savedIndex=()=>savedFinders().findIndex(item=>(item.tab==='calendar')===isCal()&&signature(item.finder,item.tab==='calendar')===signature(cfg(),isCal()))
  function savedFinderRows(){
    if(!savedFinders().length)return ''
    return `<section class="finderSaved">${section('Saved searches')}${savedFinders().map(({tab,finder,name},i)=>{
      const calendar=tab==='calendar'
      const description=summary(finder,calendar)
      return `<div>${act('findLoad:'+i,`${icon('search')}<span>${escape(name)}<small>${calendar?'Calendar':'Markets'} ${escape(name===description?calendar?'Rolling schedule':sorts[val(finder,'sort',false)]:description)}</small></span>`,'finderLoad')}
        <button class="icon" aria-label="Remove search ${escape(name)}" data-action="findRemove:${i}">${icon('x')}</button></div>`
    }).join('')}</section>`
  }
  function marketRow(r,calendar=false){
    const {g,index,category,state,prob,offer,depth,spread,times,key,stamp}=r
    const done=state!=='open'
    const label=moreLabels[category]||g.topic
    const question=detailText(title(g))
    const price=done?`<b>${state==='resolved'?g.result:'Closed'}</b><small>${statuses[state]}</small>`:`<b>${prob}%</b><small>${side(g,index)}</small>`
    const timingLabels={event:g.release?'Release':g.fixture?'Kickoff':'Event',close:done?'Closed':'Closes',result:'Result est.'}
    const secondary=Object.keys(times).filter(k=>k!==key&&Number.isFinite(times[k])).map(k=>timingLabels[k]+' '+short(times[k])).join(' ')
    const footer=calendar?secondary:done?'':`${depth?`${+depth.toFixed(2)} shares at ${offer.price}¢`:'No asks'} ${Number.isFinite(spread)?spread+'¢ spread':'No spread'}`
    const whenLabel=calendar?`<strong>${clock(stamp)}</strong> ${timingLabels[key]} ${label}`:`${label} ${timingLabels[key]} ${short(stamp)}`
    return act('watchOpen:'+g.id+':'+index,`<span class="finderMeta">${whenLabel}</span>
      <span class="finderTitle">${question}</span>
      <span class="finderOdds">${price}</span>
      <span class="finderLiquidity">${calendar&&footer?'':vol(g)+' vol.'}${footer?(calendar?'':' ')+footer:''}</span>`, 'finderRow')
  }
  function calendarRows(rows){
    const blocks=new Map()
    for(const row of rows){
      const {g,stamp,key}=row
      const id=[stamp,key,g.fast?'fast':g.fixture||g.seriesId||g.eventId||g.storyId||g.id].join(':')
      if(!blocks.has(id))blocks.set(id,[])
      blocks.get(id).push(row)
    }
    let date
    const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
    return Array.from(blocks.values(),items=>{
      const {stamp,g,key}=items[0]
      const stampDay=dayFloor(stamp)
      const head=date===stampDay?'':`<h3>${weekdays[new Date(stamp).getUTCDay()]} ${when(stamp)}</h3>`
      date=stampDay
      const all=items.map(r=>marketRow(r,true)).join('')
      if(items.length===1)return head+all
      const durations=g.fast?[...new Set(items.map(i=>intervalLabel(i.g.mins)))].join(' / '):''
      const label=g.fast?'Crypto Fast markets '+durations:g.fixture?gameById(g.fixture).name:
        g.seriesId?moreFor(g).name:g.eventId?civicName(g):worldOf(g).name
      const what=key==='close'?'Trading close':key==='result'?'Expected result':g.release?'Release':g.fixture?'Kickoff':'Event'
      const id=g.id
      return `${head}<details data-find-group="${id}" ${route.findGroups?.includes(id)?'open':''}>
        <summary><span><strong>${clock(stamp)}</strong> ${what} ${items.length} markets</span>
        <b>${label}</b>${icon('down')}</summary>${all}</details>`
    }).join('')
  }
  function results(){
    const f=cfg(),calendar=isCal(),list=query(f,calendar)
    const count=list.length+' '+(list.length===1?'market':'markets')
    const sort=sorts[f.sort||(f.q?'rank':'volume')]
    const chips=criteria(f,calendar).filter(([key])=>key!=='window'||!calendar||!['today','weekend','releases'].includes(f.window))
    const applied=chips.length?`<div class="finderTags">${chips.map(([key,name])=>act('findDrop:'+key,`${name}${icon('x')}`)).join('')}${act('findResetFilters','Clear filters')}</div>`:''
    const header=`<div class="finderCount"><strong>${count}</strong>
      ${calendar?'<small>Demo UTC</small>':act('findSort',icon('order')+sort,'sort')}
      ${act('findSave',icon('save')+(savedIndex()>=0?'Saved':'Save search'),'more')}</div>`
    const noMatches=`<div class="empty"><h2>No matches</h2><p>Try a broader time range or fewer filters.</p>${act('findReset','Clear search and filters','cta')}</div>`
    if(!calendar&&f.q?.trim()&&list.length)return applied+header+universal.grouped(list,route.findLimit||12)
    const visible=calendar?list:list.slice(0,route.findLimit||24)
    return applied+header+(list.length?(calendar?calendarRows(visible):
      `<p class="finderCaption">UTC Volume, best ask and spread for the side shown</p>`+visible.map(r=>marketRow(r)).join('')+
        (visible.length<list.length?act('findMore','Show more markets','cta finderMore'):''))
      :noMatches)
  }
  function finderPage(){
    const f=cfg(),calendar=isCal()
    const count=criteria(f,calendar).length
    const shortcuts={all:'Upcoming',today:'Today',weekend:'This weekend',releases:'Upcoming releases'}
    const nav=calendar?`<div class="rail finderTimes">${Object.entries(shortcuts).map(([k,n])=>act('findTime:'+k,n,k===val(f,'window')?'on':'')).join('')}</div>`:''
    return `<section class="finderRoot">${nav}
      <div class="finderBar"><label>${icon('search')}<input type="search" id="finderInput" aria-label="Search all markets" autocomplete="off" placeholder="Search markets" maxlength="100" value="${escape(f.q||'')}"></label>
        ${act('findFilters',`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>Filters${count?' '+count:''}`,'finderFilter')}</div>
      <div class="finderBody ${calendar?'finderAgenda':''}">${results()}</div></section>`
  }

  let ticker
  function wireFinder(){
    clearInterval(ticker)
    const input=$('#finderInput')
    if(!input)return
    const active=$('.finderTimes .on')
    if(active)active.parentNode.scrollLeft=active.offsetLeft-active.parentNode.clientWidth/2+active.offsetWidth/2
    const body=$('.finderBody')
    function update(){
      const focus=body.contains(document.activeElement)?document.activeElement.dataset.action:null
      const group=document.activeElement.closest('details[data-find-group]')?.dataset.findGroup
      body.innerHTML=results()
      if(focus)body.querySelector(`[data-action="${focus}"]`)?.focus({preventScroll:true})
      else if(group)body.querySelector(`[data-find-group="${group}"] summary`)?.focus({preventScroll:true})
    }
    input.oninput=()=>{
      route.finder={...cfg(),q:input.value}
      route.findLimit=24
      route.findGroups=[]
      history.replaceState(route,'')
      update()
    }
    body.addEventListener('toggle',e=>{
      const id=e.target.dataset.findGroup
      if(!id||!e.target.isConnected)return
      const all=new Set(route.findGroups||[])
      if(e.target.open)all.add(id)
      else all.delete(id)
      route.findGroups=[...all]
      history.replaceState(route,'')
    },true)
    let last=Math.floor(fastNow()/10000)
    ticker=setInterval(()=>{
      const tick=Math.floor(fastNow()/10000)
      if(!body.isConnected)return clearInterval(ticker)
      if(document.hidden||sheet.open||tick===last)return
      last=tick
      update()
    },1000)
  }
  function filters(){
    const f=cfg(),calendar=isCal()
    const controls=Object.entries(options(calendar)).map(([key,items])=>
      `<label><span>${filterLabels[key]}</span><select name="${key}">${Object.entries(items).map(([k,n])=>
        `<option value="${k}" ${k===val(f,key)?'selected':''}>${n}</option>`).join('')}</select></label>${key==='window'?`<div class="findDates" hidden><label>From<input type="date" name="from" value="${escape(f.from||'')}"></label><label>Through<input type="date" name="to" value="${escape(f.to||'')}"></label></div>`:''}`)
    const advanced=controls.slice(-2).join('')
    show('Filter markets',`<p>${calendar?'Schedule in UTC. Releases use the event time.':'Dates use event times when available, then trading deadlines. All times in UTC.'}</p>
      <div class="finderControls">${controls.slice(0,-2).join('')}<details ${val(f,'depth')!=='all'||val(f,'spread')!=='all'?'open':''}><summary>Advanced</summary>${advanced}<p>Depth is shares at the best ask for the side shown.</p></details></div><div class="finderApply">${act('findApply','Show markets','cta primary')}${act('findClear','Reset','text')}</div>`)
    const panel=$('.finderControls')
    panel.onchange=()=>{
      const period=panel.querySelector('[name="window"]'),moment=panel.querySelector('[name="milestone"]')
      if(moment){
        if(period.value==='releases')moment.value='all'
        moment.disabled=period.value==='releases'
      }
      $('.findDates').hidden=period.value!=='dates'
      const next=edited(),apply=$('[data-action="findApply"]')
      apply.disabled=next.window==='dates'&&(!next.from||!next.to||next.from>next.to)
      if(apply.disabled){apply.textContent='Choose a valid date range';return}
      const list=query(next,calendar)
      const events=new Set(list.map(r=>eventKey(r.g))).size
      const description=route.id==='search'?events+(events===1?' event, ':' events, '):''
      apply.textContent=`Show ${description}${list.length} ${list.length===1?'market':'markets'}`
    }
    panel.onchange()
  }
  function edited(){
    const next={...cfg()}
    for(const el of document.querySelectorAll('.finderControls [name]'))next[el.name]=el.value
    if(next.window!=='dates'){delete next.from;delete next.to}
    return next
  }
  function showSave(){
    const found=savedIndex()
    if(found>=0)return remove(found)
    const name=summary(cfg(),isCal())
    show('Save this search',`<p>${escape(name)}</p><label class="finderName">Search name<input id="finderName" type="text" value="${escape(name.slice(0,80))}" maxlength="80" autocomplete="off"></label>
      <p>Reopen it in Watchlist under Searches. Time filters move forward with the demo clock.</p>`+act('findSaveNow','Save search','cta primary'))
  }
  function remove(i){
    const item=savedFinders()[i]
    if(item)show('Remove saved search?',`<p>${escape(item.name)}</p>`+act('findDelete:'+i,'Remove search','cta primary')+act('close','Keep search','text'))
  }
  function persist(searches,message){
    demoClock.finders=searches
    saveClock()
    sheet.close()
    render()
    notify(message)
  }
  function finderAction(action,id){
    const f=cfg()
    const change=next=>route.id==='search'?universal.change(next):replace({finder:next,findLimit:24,findGroups:[]})
    switch(action){
      case 'findFilters':return filters()
      case 'findTime':return change({...f,window:id,milestone:'all'})
      case 'findDrop':return change({...f,[id]:fallback(id,isCal())})
      case 'findResetFilters':return change({q:f.q})
      case 'findReset':return route.id==='search'?universal.change({},false):change({})
      case 'findApply':return change(edited())
      case 'findClear':{
        $('.finderControls details').open=false
        for(const el of document.querySelectorAll('.finderControls select'))el.value=fallback(el.name,isCal())
        for(const el of document.querySelectorAll('.findDates input'))el.value=''
        return $('.finderControls').onchange()
      }
      case 'findSort':return show('Sort markets',Object.entries(sorts).map(([k,n])=>act('findRank:'+k,n+((f.sort||(f.q||route.id==='search'?'rank':'volume'))===k?icon('check'):''),'option')).join(''))
      case 'findRank':return change({...f,sort:id})
      case 'findMore':{
        route.findLimit=(route.findLimit||24)+24
        history.replaceState(route,'')
        $('.finderBody').innerHTML=results()
        return
      }
      case 'findSave':return showSave()
      case 'findSaveNow':{
        const name=$('#finderName').value.trim()||summary(f,isCal())
        if(savedIndex()<0)return persist([{tab:route.id==='search'?'search':route.tab,finder:{...f},name},...savedFinders()],'Search saved in Watchlist')
        return sheet.close()
      }
      case 'findRemove':return remove(+id)
      case 'findDelete':return persist(savedFinders().filter((_,i)=>i!==+id),'Search removed')
      case 'findLoad':{
        const item=savedFinders()[+id]
        if(item?.tab==='search'||item&&route.id==='search'&&item.tab!=='calendar')return go('search',null,{finder:{...item.finder},query:item.finder.q||'',browse:true})
        if(item)return go('more',null,{tab:item.tab,finder:{...item.finder}})
      }
    }
  }
  const searchData={query,criteria,escape,sorts,saved:savedFinders,savedIndex,onNow,intent}
  return {finderPage,wireFinder,finderAction,savedFinderRows,searchData}
})()
