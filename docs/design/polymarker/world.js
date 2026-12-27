const worldTabs={overview:'Overview',map:'Map',latest:'Latest',calendar:'Calendar',mine:'My World',regions:'Regions',topics:'Topics'}
const worldSorts={active:'Most active',move:'Biggest moves',soon:'Closing soon',recent:'Latest updates'}
const worldPin=()=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 10C19.5 15 12 22 12 22S4.5 15 4.5 10a7.5 7.5 0 1 1 15 0Z"/><circle cx="12" cy="10" r="2.6"/></svg>`
const worldIcon=()=>`<svg viewBox="0 0 32 32" class="wGlobe" aria-hidden="true"><circle cx="16" cy="16" r="13"/><ellipse cx="16" cy="16" rx="6" ry="13"/><path d="M3 16h26M6 8q10 5 20 0M6 24q10-5 20 0"/></svg>`
const worldSum=list=>list.reduce((a,b)=>a+b.volume,0)
const worldVol=s=>vol({volume:worldSum(s.markets)})
const worldMoney=(list,key='cost')=>list.reduce((sum,m)=>sum+(m[key]||0),0)
const worldOrders=s=>ledger.orders().filter(o=>get(o.id)?.storyId===s.id)
const worldPositions=s=>ledger.positions().filter(p=>get(p.id)?.storyId===s.id)
const worldHistory=s=>ledger.history().filter(h=>get(h.id)?.storyId===s.id)
const worldOpen=s=>worldPositions(s).length||worldOrders(s).length
const worldSaved=s=>!!worldState().saved?.[s.id]
const worldTag=s=>`<span class="wTag">${worldTopics[s.topic]}</span>`
const worldVisit=(s,label,cls='')=>act('story:'+s.id,label,cls)
const worldSave=s=>`<button class="icon wSave" aria-label="${worldSaved(s)?'Unsave':'Save'} story" aria-pressed="${worldSaved(s)}" data-action="wSave:${s.id}">${icon('save')}</button>`
const worldInfo=g=>civicDay(g)+' '+vol(g)+' vol.'
const worldOdds=g=>`<span class="wOdds"><b>${g.result||chance(g)+'%'}</b>${closed(g)?`<small>${worldStatus(g)}</small>`:dayChange(g)}</span>`
const worldRow=(g,extra='',i)=>act(i==null?'read:'+g.id:'watchOpen:'+g.id+':'+i,`<span class="wQ">${g.question}<small>${extra||worldInfo(g)}</small></span>${worldOdds(g)}${icon('next')}`,'wRow')
const worldStrip=s=>worldVisit(s,`<span class="wCodes">${s.places.join(' ')}</span><span>${s.name}<small>${s.markets.length} ${s.markets.length===1?'market':'markets'} ${worldVol(s)} vol.</small></span>`+icon('next'),'wStrip')
const worldLinks=code=>Object.values(civicEvents).filter(e=>e.code===code).map(e=>civicEventButton(e,`<span>${e.name}<small>${e.election?'Elections':'Politics'} ${e.country}</small></span>`+icon('next'),'wStrip')).join('')
const worldWhen=t=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(t)
function worldQuick(g){
  if(closed(g))return act('read:'+g.id,'Track result'+icon('next'),'more')
  return `<div class="wQuick">${[0,1].map(i=>
    act('watchOpen:'+g.id+':'+i,side(g,i)+` <b>${chance(g,i)}%</b>`+icon('next'),'wBuy '+(i?'no':'yes'))).join('')}</div>`
}
function worldFeature(s=worldStories.deal){
  const g=worldFeatured(s)
  return `<article class="wFeature"><div class="wFlag">${worldTag(s)}${worldSave(s)}</div>
    ${worldVisit(s,`<h2>${s.name}${icon('next')}</h2>${worldMini(s.places[0],s.places[1])}
      <span class="wStoryText">${worldHeadline(s)}</span>`,'wFeatureLink')}
    ${worldRow(g)}${worldQuick(g)}
    <div class="wBottom"><span>${worldVol(s)} vol.</span>${worldVisit(s,'All '+s.markets.length+' markets'+icon('next'),'more')}</div>
  </article>`
}
function worldItem(s){
  const g=worldFeatured(s)
  return `<article class="wItem"><div class="wFlag">${worldTag(s)}${worldSave(s)}</div>`+
    worldVisit(s,`<h3>${s.name}${icon('next')}</h3><small>${worldCountriesText(s)}</small><p>${worldHeadline(s)}</p>`,'wItemTitle')+
    worldRow(g,`${civicDay(g)} ${s.markets.length} ${s.markets.length===1?'market':'markets'}`)+'</article>'
}
const worldRegionList=r=>Object.keys(worldCountries).filter(c=>!r||r==='all'||worldCountries[c][1]===r)
const worldRegionTabs=()=>civicFilters({all:'All regions',...Object.fromEntries(worldRegions.map(r=>[r,r]))},route.region||'all','wRegion')
function worldAtlas(map){
  const region=route.region||'all',code=route.place
  const places=worldRegionList(region)
  const counts=Object.fromEntries(Object.keys(worldCountries).map(c=>[c,worldByPlace(c).length]))
  const countryMenu=()=>`<div class="wCountries">`+places.map(c=>act('place:'+c,`<span>${worldCountries[c][0]}</span><b>${counts[c]}</b>`,'wPlace')).join('')+'</div>'
  const label=code?worldCountries[code][0]:region==='all'?'Explore countries':region
  const head=worldRegionTabs()+(map?worldMap(code,region,counts):'')
  const drawer=section(label,code?'place:all':'wCountries',code?'Clear':'Find country')
  const regions=code?worldByPlace(code):worldList().filter(s=>s.places.some(c=>places.includes(c)))
  const cross=code?worldLinks(code):''
  return head+drawer+(code?'':countryMenu())+(code?'':section('Stories in view'))+
    regions.map(worldStrip).join('')+(cross?section('Also in '+label)+cross:'')
}
function worldPersonal(){
  const active=worldList().filter(worldOpen)
  const tracked=worldList().filter(worldSaved)
  const alerts=Object.keys(worldState().alerts||{}).map(get).filter(g=>g&&!closed(g))
  const orders=ledger.history().filter(h=>get(h.id)?.storyId)
  const savedMarkets=worldList().flatMap(s=>s.markets.filter(g=>saved[g.id]))
  return section('My World','go:portfolio','Portfolio')+
    (active.length?active.map(s=>worldExposure(s,true)).join(''):'<p class="wHint">Your open trades and reserved funds will appear here.</p>')+
    (alerts.length?section('Alerts')+alerts.map(g=>worldRow(g,worldAlertText(g),alertOf(g)?.index)).join(''):'')+
    (tracked.length?section('Saved stories')+tracked.map(worldStrip).join(''):'')+
    (savedMarkets.length?section('Saved markets')+savedMarkets.map(g=>row(g)).join(''):'')+
    (orders.length?section('Activity','activity','Full history')+orders.slice(0,6).map(historyRow).join(''):'')+
    act('wTab:map','Explore the map','text')
}
function worldHub(){
  const tab=route.tab||'overview',topic=route.topic||'all'
  const head=civicPicker(worldTabs,tab,'wTab')
  const stories=worldList().filter(s=>topic==='all'||s.topic===topic)
  const caption='<div class="wHint">Simulated reports, odds and results</div>'
  if(tab==='map'||tab==='regions')return head+worldAtlas(tab==='map')
  if(tab==='mine')return head+worldPersonal()
  if(tab==='latest')return head+caption+section('Latest developments')+stories.sort((a,b)=>worldNewsTime(b)-worldNewsTime(a)).map(s=>worldVisit(s,`<small>${worldStamp(s)}</small><strong>${s.name}</strong>
    <p>${worldHeadline(s)}</p><span>${s.source} ${icon('next')}</span>`,'wLatest')).join('')
  if(tab==='calendar')return head+caption+section('Decision calendar')+'<p class="wHint">Trading deadlines in your local time</p>'+
    stories.flatMap(s=>s.markets).sort((a,b)=>Number(closed(a))-Number(closed(b))||a.close-b.close).map(g=>worldRow(g,worldOf(g).name+' '+worldWhen(closeTime(g)))).join('')
  const categories=civicFilters({all:'All topics',...worldTopics},topic,'wFilter')
  if(tab==='topics')return head+categories+caption+stories.map(worldItem).join('')+
    (['all','diplomacy','trade'].includes(topic)?section('Related in Politics')+worldLinks('BR'):'')
  const active=stories.filter(worldOpen)
  const sort=route.sort||'active'
  const sorted=stories.slice().sort((a,b)=>{
    const diff=Number(!worldDoors(a).length)-Number(!worldDoors(b).length)
    if(diff)return diff
    const rank=s=>sort==='soon'?-Math.min(...worldDoors(s).map(g=>g.close)):sort==='move'?Math.max(...worldDoors(s).map(g=>Math.abs(g.liveMove))):sort==='recent'?worldNewsTime(s):worldSum(worldDoors(s))
    return rank(b)-rank(a)
  })
  const lead=sorted.find(s=>s.markets.length>1&&worldDoors(s).length)
  return head+`<div class="wTop">${act('wTab:map',worldIcon()+'Explore map','wExplore')}${act('wTab:regions','Countries'+icon('next'),'more')}${act('wTab:topics','Topics'+icon('next'),'more')}</div>`+
    (active.length?section('Your trades','wTab:mine','My World')+active.slice(0,2).map(s=>worldExposure(s,true)).join(''):'')+
    (lead?worldFeature(lead):'')+caption+section('World stories','wSort',worldSorts[sort])+
    sorted.filter(s=>s!==lead).map(worldItem).join('')+section('Related in Politics')+worldLinks('BR')
}

const worldSteps=['News update','Trading close','Reported result','Verification','Settlement']
const worldNewsTime=s=>{
  const latest=worldReported(s)[0]
  return latest?worldDecision(latest):now()-(s.markets.some(g=>worldStage(g))?0:6*hours)
}
const worldStamp=s=>when(worldNewsTime(s),true)
function worldAlertText(g){return alertText(g)}
function worldConflict(g,i){
  const other=g.id==='w-sign'&&i===0?'w-march':g.id==='w-march'&&i===1?'w-sign':null
  if(!other)return ''
  const existing=[...ledger.positions(),...ledger.orders()].find(h=>h.id===other&&h.index!==i)
  if(!existing)return ''
  return `<p class="notice">Friday Yes and March No cannot both win. If the pact is signed after Friday but before April, both lose.</p>`
}
function worldExposure(s,mini=false){
  const positions=worldPositions(s),orders=worldOrders(s)
  if(!positions.length&&!orders.length)return ''
  const paid=worldMoney(positions),reserved=worldMoney(orders)
  if(mini)return act('story:'+s.id+':trades',`<span>${s.name}<small>${positions.length} position${positions.length===1?'':'s'} ${orders.length} order${orders.length===1?'':'s'}</small></span><b>${money(paid+reserved)}<small>${reserved?'Incl. reserves':'Invested'}</small></b>`+icon('next'),'wStrip')
  if(positions.length===1&&!orders.length)return positionCard(positions[0])
  const risk=positions.length>1?'<p class="wHint">These markets can move together. Each position is settled separately.</p>':''
  return `<div class="wExposure">${stat('Invested in open positions',money(paid))}${stat('Reserved for orders',money(reserved))}${risk}</div>`+
    positions.map(p=>positionCard(p)).join('')+orders.map(orderCard).join('')
}
function worldSimulator(g){
  const related=worldAffected(g).filter(m=>m!==g&&!m.result)
  show('Simulate this market',`<h3>${g.question}</h3>
    <p>Prices can change and limits can fill before trading closes. Outstanding reservations are released at close. Verification triggers the demo payout.</p>
    ${related.length?`<p>Also advances ${related.map(m=>m.choice).join(', ')} in this story. Each outcome is checked separately.</p>`:''}`+
    act('wAdvance:'+g.id+':'+worldStage(g),'Simulate '+worldSteps[worldStage(g)],'cta primary')+
    (worldStage(g)<4?act('wAdvance:'+g.id+':end','Skip to settlement','text'):'')+act('close','Keep watching','text'))
}

function worldOpenMarket(g,panel=closed(g)?'result':'market',bookSide=0){
  const args={bookSide,story:g.storyId,market:g.id,panel,compare:false,sub:true}
  if(route.id==='story'&&route.sub&&route.story===g.storyId)return replace(args)
  go('story',null,args)
}
function worldAction(action,id,index,b){
  switch(action){
    case 'wTab':return go('world',null,{tab:id})
    case 'wRegion':return replace({region:id,place:null})
    case 'wFilter':return replace({topic:id})
    case 'wAt':return go('world',null,{tab:'map',place:id,region:worldCountries[id][1]})
    case 'place':return replace({place:id==='all'?null:id})
    case 'wCountries':return show('Select a country',worldRegionList(route.region).map(c=>act('place:'+c,worldCountries[c][0]+icon('next'),'option')).join(''))
    case 'wSort':return show('Order stories',Object.entries(worldSorts).map(([k,n])=>act('wRank:'+k,n+((route.sort||'active')===k?icon('check'):''),'option')).join(''))
    case 'wRank':return replace({sort:id})
    case 'story':
      if(route.id==='story'&&route.story===id&&!route.sub)return replace({panel:index||'story'})
      return go('story',null,{story:id,panel:index||'story'})
    case 'wSave':return saveEvent(worldFeatured(worldStories[id]))
    case 'wAlert':return setThreshold(get(id))
    case 'wTrack':return worldOpenMarket(get(id),'result')
    case 'wSim':return worldSimulator(get(id))
    case 'wAdvance':{
      const g=get(id)
      if(index==='end'||+index===worldStage(g))worldAdvance(g,index==='end'?5:+index+1)
      return worldOpenMarket(g,'result')
    }
    default:return civicAction(action,id,index,b)
  }
}
