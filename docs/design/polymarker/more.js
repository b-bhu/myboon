const moreTabs={directory:'Categories',markets:'All markets',calendar:'Calendar',mine:'Yours'}
const moreNotes={
  finance:'Stocks, earnings, IPOs, commodities',
  economy:'Rates, jobs, inflation',
  weather:'Daily highs, rainfall, snowfall',
  tech:'AI rankings, devices, compute',
  culture:'Film, awards, music',
  space:'Launches, missions, discoveries',
  gaming:'Release dates and sales',
  esports:'Tournaments and match winners',
  mentions:'Speeches and earnings calls',
  legal:'Court decisions and regulation',
  internet:'Creators, apps and rankings'
}
const pins=()=>moreState().pins||[]
const pinIcon=()=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 3 6 6-2 1-4 4-1 5-9-9 5-1 4-4zM4 20l6-6"/></svg>`
const pinButton=(id,long=false)=>`<button class="mPin${long?' long':''}" data-action="pinMore:${id}" aria-pressed="${pins().includes(id)}" aria-label="${pins().includes(id)?'Unpin':'Pin'} ${moreNames[id]}">${pinIcon()}${long?(pins().includes(id)?'Pinned':'Pin'):''}</button>`
const moreNav=()=>['all',...pins(),'sports','crypto','politics','world','more']
const moreEventsList=()=>Object.values(moreEvents)
const moreMain=e=>e.list.slice().sort((a,b)=>Number(closed(a))-Number(closed(b))||chance(b)-chance(a))[0]
const moreLink=(e,body,cls='')=>act('series:'+e.id,body,cls)
const moreFollowKey=e=>e.filter==='Earnings'?'all-Earnings':e.category+'-'+e.filter
const moreFollowed=e=>!!moreState().follows?.[moreFollowKey(e)]
const moreRows=(ids)=>ids.map(id=>`<div class="mDirectory">${act('go:'+id,categoryArt(id)+`<span>${moreNames[id]}<small>${moreNotes[id]}</small></span>`+icon('next'),'mDirLink')}${pinButton(id)}</div>`).join('')
const moreData=values=>{demoClock.more={...moreState(),...values};saveClock()}
function managePins(){
  show('Main navigation',`<p>Your pins appear after Discover. Drag the navigation sideways to see every category.</p>`+
    pins().map((id,i)=>`<div class="mDirectory">${categoryArt(id)}<strong>${moreShort[id]}</strong>${i?act('raisePin:'+id,'Move up','more'):''}${pinButton(id)}</div>`).join('')+
    act('close','Done','cta primary'))
}
function moreDirectory(){
  const ids=Object.keys(moreNames),pinned=pins()
  return act('search',icon('search')+'Search all predictions','mFind')+
    `<div class="mWhen">${act('schedule:today','Today')}${act('schedule:weekend','This weekend')}${act('schedule:releases','Releases'+icon('next'))}</div>`+
    (pinned.length?section('Pinned','managePins','Manage')+moreRows(pinned):'')+
    section('Explore categories')+`<p class="mHint">Pin a category to add it beside Discover.</p>`+
    moreRows(ids.filter(id=>!pinned.includes(id)))+
    section('All destinations')+`<div class="mWhen">${['sports','crypto','politics','world'].map(id=>link(id)).join('')}</div>`
}
function moreSaved(){
  const favorites=moreEventsList().filter(moreFollowed)
  const events=moreEventsList().filter(e=>eventSaved(e.list[0]))
  const tracked=moreEventsList().filter(e=>e.list.some(g=>held(g,0)||held(g,1)||ledger.orders().some(o=>o.id===g.id)))
  const alerts=catalog.filter(g=>g.seriesId&&!closed(g)&&moreAlert(g))
  const settled=ledger.history().filter(h=>get(h.id)?.seriesId&&h.mode==='settle')
  return (pins().length?section('Pinned','managePins','Manage')+moreRows(pins()):'')+
    (tracked.length?section('Your trades','go:portfolio','Portfolio')+tracked.flatMap(e=>[...morePositions(e),...moreOrders(e)]).map(h=>{
      const g=get(h.id)
      return act('watchOpen:'+h.id+':'+h.index,`<span>${side(g,h.index)} ${title(g)}<small>${h.key?orderDesc(h):money(h.cost)+' invested'} ${moreStatus(g)}</small></span><b>${closed(g)?'Pending':chance(g,h.index)+'%'}</b>`+icon('next'),'wStrip')
    }).join(''):'')+
    savedFinderRows()+
    (alerts.length?section('Alerts')+alerts.map(g=>worldRow(g,moreAlert(g),alertOf(g)?.index)).join(''):'')+
    section('Following')+(favorites.length?favorites.map(moreCard).join(''):'<p class="mHint">Follow a city, league or topic inside any category to see its events here.</p>')+
    (settled.length?section('Recent payouts','activity','History')+settled.slice(0,5).map(historyRow).join(''):'')+
    (events.length?section('Saved events')+events.map(e=>moreLink(e,categoryArt(e.category)+'<span>'+e.name+'</span>'+icon('next'),'wStrip')).join(''):'')+
    section('Saved outcomes','saved','All saved')+catalog.filter(g=>g.seriesId&&saved[g.id]).map(row).join('')+act('moreTab:directory','Explore categories','text')
}
function moreHome(){
  const tab=route.tab||'directory'
  return civicPicker(moreTabs,tab,'moreTab')+
    (tab==='directory'?moreDirectory():tab==='mine'?moreSaved():finderPage())
}
function moreCard(e){
  const g=moreMain(e),resolved=!!g.result
  const choices=e.list.length>1?e.list.slice().sort((a,b)=>chance(b)-chance(a)).slice(0,2):[g]
  return `<article class="mEvent">${moreLink(e,`<small>${e.filter} ${g.eventAt?when(g.eventAt):'Closes '+when(closeTime(g))} ${moreStatus(g)}</small><strong>${e.name}${icon('next')}</strong>
    <p>${resolved?e.final:moreStage(g)?e.update:e.context}</p>`,'mEventHead')}
    ${choices.map(m=>act('read:'+m.id,`<span>${e.list.length===1?'Yes':m.choice}</span><b>${m.result||chance(m)+'%'}</b>${closed(m)?icon('next'):dayChange(m)}`,'civicLine')).join('')}
    <div class="wBottom"><span>${vol({volume:worldSum(e.list)})} vol.</span>${moreLink(e,e.list.length>1?'All '+e.list.length+' outcomes'+icon('next'):'View market'+icon('next'),'more')}</div></article>`
}
function moreCategoryPage(id){
  const all=moreByCategory(id),filter=route.filter||'all'
  const filters={all:'All',...Object.fromEntries(all.map(e=>[e.filter,e.filter]))}
  const list=all.filter(e=>filter==='all'||e.filter===filter).sort((a,b)=>Number(closed(a.list[0]))-Number(closed(b.list[0])))
  const header=`<div class="mHero"><div>${act('go:more','All categories'+icon('next'),'more')}<h1>${moreNames[id]}</h1>${pinButton(id,true)}</div></div>`
  const related={gaming:'esports',esports:'gaming',internet:'culture',culture:'gaming',finance:'economy',economy:'finance',tech:'space',space:'tech',mentions:'finance'}
  const extra=id==='finance'&&['all','Earnings'].includes(filter)?[moreEvents.call]:id==='economy'&&['all','Rates'].includes(filter)?[moreEvents.presser]:id==='tech'&&filter==='all'?[moreEvents.nvda]:[]
  const follow=filter==='all'?'':act('followMore:'+list[0].id,(moreFollowed(list[0])?'Following ':'Follow ')+filter,'track')
  return header+civicFilters(filters,filter,'mFilter')+`<div class="mSub"><span>Demo ${list.length+extra.length} event${list.length+extra.length===1?'':'s'}</span>${follow||act('mAll:'+id,'Filter markets'+icon('next'),'more')}</div>`+
    list.map(moreCard).join('')+extra.map(moreCard).join('')+
    (related[id]?section('Also explore')+moreRows([related[id]]):'')
}
function morePositions(e){return ledger.positions().filter(h=>get(h.id)?.seriesId===e.id)}
function moreOrders(e){return ledger.orders().filter(h=>get(h.id)?.seriesId===e.id)}
function moreAlert(g){return alertText(g)}
const moreStages=['Update odds','Close trading','Check result','Settle market']
function openSeries(g,view,bookSide=0){
  const args={bookSide,series:g.seriesId,market:g.id,view}
  if(route.id==='series'&&route.series===g.seriesId)return replace(args)
  return go('series',null,args)
}
function matchTrades(f){
  const entries=[...ledger.positions(),...ledger.orders()].filter(p=>get(p.id)?.fixture===f.id)
  if(!entries.length)return ''
  return `<details class="disclosure"><summary>Your trades ${money(worldMoney(entries))} invested or reserved ${icon('down')}</summary>`+
    entries.map(p=>act('line:'+p.id,`<span>${get(p.id).label} ${side(get(p.id),p.index)}${p.key?' Limit':''}</span><b>${p.key?orderDesc(p):money(p.cost)}</b>`+icon('next'),'wStrip')).join('')+'</details>'
}
function settleSport(g){
  const group=g.fixture==='mersey'?[get('merseyWinner')]:g.fixture?gameById(g.fixture).markets:[g]
  demoClock.resolved={...demoClock.resolved,...Object.fromEntries(group.map(m=>[m.id,true]))}
  saveClock()
  ledger.settle()
  replace({})
}
function moreAction(action,id,index,b){
  if(action.startsWith('find'))return finderAction(action,id,index,b)
  const e=moreEvents[id]
  switch(action){
    case 'moreTab':return go('more',null,{tab:id})
    case 'mAll':return go('more',null,{tab:'markets',finder:{category:id}})
    case 'schedule':return go('more',null,{tab:'calendar',finder:{window:id}})
    case 'pinMore':case 'raisePin':{
      const list=pins().filter(k=>k!==id)
      const add=!pins().includes(id)
      if(action==='raisePin')list.splice(Math.max(0,pins().indexOf(id)-1),0,id)
      else if(add)list.unshift(id)
      const managing=sheet.open
      moreData({pins:list})
      render()
      if(managing&&list.length)return managePins()
      if(managing)sheet.close()
      return notify(add?'Pinned beside Discover':'Unpinned '+moreShort[id])
    }
    case 'managePins':return managePins()
    case 'mFilter':return replace({filter:id})
    case 'followMore':{
      const follows={...moreState().follows}
      const key=moreFollowKey(e)
      if(follows[key])delete follows[key]
      else follows[key]=true
      moreData({follows})
      render()
      if(sheet.open&&route.id==='all')return following()
      return notify(follows[key]?'Following in More':'Removed from Yours')
    }
    case 'series':return go('series',null,{series:id})
    case 'mTrack':return openSeries(get(id),'result')
    case 'mSim':return show('Advance this demo?',`<h3>${e.name}</h3><p>Only this event advances. Limits may fill before trading closes. Any remaining reservations are released. Results are final until you reset the demo.</p>`+
      act('mStep:'+id+':'+moreStage(e.list[0]),moreStages[moreStage(e.list[0])],'cta primary')+act('mStep:'+id+':end','Skip to settlement','text'))
    case 'mStep':{
      const g=e.list[0]
      if(index==='end'||+index===moreStage(g))moreAdvance(g,index==='end'?4:+index+1)
      return replace({view:'result'})
    }
    case 'mAlert':return setThreshold(get(id))
    case 'sportPreview':return show('Simulate final result?',`<h3>${title(get(id))}</h3><p>Close trading and settle all predictions for this event. Other events and fast rounds keep their own clocks.</p>`+
      act('finishSport:'+id,'Show final result','cta primary')+act('close','Keep watching','text'))
    case 'finishSport':return settleSport(get(id))
    default:return worldAction(action,id,index,b)
  }
}
