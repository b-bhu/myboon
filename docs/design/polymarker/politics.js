const civicTopics={overview:'Overview',elections:'Elections',countries:'All countries',calendar:'Calendar',my:'My politics',us:'US politics',global:'Global politics',government:'Government',geo:'Geopolitics',opinion:'Public opinion'}
const civicCountries=Object.fromEntries(Object.values(civicEvents).map(e=>[e.code,e.country]))
const civicEventButton=(e,body,cls='')=>act('race:'+e.id,body,cls)
const civicVoteIcon=()=>`<svg viewBox="0 0 32 32" class="ballot" aria-hidden="true"><path d="M6 15h20l3 6v7H3v-7zM3 21h26M11 17h10"/><path d="M10 17 5 9l12-7 7 12-5 3" fill="var(--lift)"/><path d="m11 10 4 2 2-6"/></svg>`
const civicImage=(e,cls='civicThumb')=>sampleImage(e.id,e.code,cls)
function civicIcon(g){
  if(g.party||g.group==='control')return mediaTile(null,mediaLetters(g.choice),'civicThumb')
  return civicImage(civicEvents[g.eventId])
}
const civicPicker=(items,chosen,key)=>`<div class="rail civicRail">${Object.entries(items).map(([id,label])=>act(key+':'+id,label,chosen===id?'on':'')).join('')}</div>`
const civicFilters=(items,chosen,key)=>`<div class="rail civicPills">${Object.entries(items).map(([id,label])=>act(key+':'+id,label,chosen===id?'on':'')).join('')}</div>`
const civicFacts=(...items)=>`<span class="civicFacts">${items.map(item=>`<span>${item}</span>`).join('')}</span>`
const civicHot=(e)=>civicAll(e).filter(m=>!closed(m)).sort((a,b)=>Math.abs(b.liveMove)-Math.abs(a.liveMove))[0]||civicPrimary(e)
const civicTotals=e=>vol({volume:civicAll(e).reduce((v,g)=>v+g.volume,0)})
const dayChange=g=>'<span class="dayChange">'+change(g.liveMove)+'<small>24h</small></span>'
const civicDiff=g=>closed(g)?`<small>${civicStatus(g)}</small>`:dayChange(g)
const civicPct=g=>civicResolved(g)?g.result:chance(g)+'%'
const civicResume=g=>act('read:'+g.id,`${civicIcon(g)}<span>${civicLabel(g)}<small>${civicFacts(civicName(g),civicStatus(g))}</small></span><b>${g.result||'Yes '+chance(g)+'%'}</b>`+icon('next'),'civicResume')
function civicHolding(g,i){
  const status=civicResolved(g)?'Result '+g.result:closed(g)?'Pending':chance(g,i)+'%'
  return act('watchOpen:'+g.id+':'+i,civicIcon(g)+`<span>${side(g,i)} on ${civicLabel(g)}<small>${civicFacts(civicName(g),civicStatus(g))}</small></span>
    <b>${status}</b>`+icon('next'),'civicResume')
}
function civicOwned(g){
  const mine=[...ledger.positions(),...ledger.orders()].filter(h=>h.id===g.id)
  return [...new Set(mine.map(h=>h.index))].map(i=>civicHolding(g,i)).join('')
}
const civicPositions=()=>[...new Set([...ledger.positions(),...ledger.orders()].map(h=>h.id))].map(get).filter(g=>g?.eventId)
const civicNews=(e)=>civicStage(civicPrimary(e))>=1?e.update:e.headline

// 543 seats. Uncalled seats retain their outline until the count is released.
function chamber(totals=[]){
  const dots=[]
  for(let r=0;r<11;r++){
    const count=29+4*r+(r<4?1:0)
    for(let i=0;i<count;i++){
      const angle=.025+(Math.PI-.05)*i/(count-1)
      dots.push({angle,x:120-(46+r*6.95)*Math.cos(angle),y:119-(46+r*6.95)*Math.sin(angle)})
    }
  }
  let n=0
  const ends=totals.map(v=>n+=v)
  return `<svg class="chamber" aria-hidden="true" viewBox="0 0 240 124">${dots.sort((a,b)=>a.angle-b.angle).map((d,i)=>{
    const k=ends.findIndex(end=>i<end)
    return `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="2.13" class="bench${k<0?' uncalled':' tone'+k}"/>`
  }).join('')}</svg>`
}
function civicFeature(){
  const e=civicEvents.india,g=civicPrimary(e),stage=civicStage(g)
  const seats=stage>=3?[181,279,60,23]:stage===2?[100,147,35,12]:[]
  const label=stage>=2?civicStatus(g):'Election spotlight'
  const lines=civicList(g).slice(0,2).map((m,i)=>act('read:'+m.id,
    `${m.choice}<b>${stage>=2?seats[i]+' seats':civicPct(m)}</b>`+icon('next'),'civicRunner')).join('')
  const count=stage>=2?`<span class="chamberWrap">${chamber(seats)}<span><b>${seats[1]}</b>Unity seats</span></span>`:''
  return `<article class="civicFeature">${civicEventButton(e,`<span class="civicFeatureTop">${civicImage(e)}<span>
    <span class="civicTag">${civicFacts(label,civicDay(g))}</span><strong>${e.name}</strong></span></span>${count}
    <span class="civicFeatureLine">${civicFacts(stage>=2?'Seat count':'272 for majority',civicTotals(e)+' vol.')}<b>${civicAll(e).length} markets ${icon('next')}</b></span>`,'civicHero')}${lines}</article>`
}
function civicTile(e){
  const g=e.election?civicPrimary(e):civicHot(e),k=civicGroup(g)
  const title=e.election||k.list.length>1?e.name:g.question
  const list=e.election?civicList(g).slice(0,2):[g]
  return `<article class="civicTile">${civicEventButton(e,`${civicImage(e)}<span><span class="civicMeta">${civicFacts(e.country,civicDay(g),civicTotals(e)+' vol.')}</span><strong>${title}${icon('next')}</strong></span>`,'civicTitle')}
    ${list.map(m=>act('read:'+m.id,`<span>${e.election?m.choice:k.format==='binary'?'Yes':m.choice}</span><b>${civicPct(m)}</b>${civicDiff(m)}`,'civicLine')).join('')}
    ${civicEventButton(e,`<span>${civicResolved(g)?'See the final result':civicNews(e)}</span>`,'civicHeadline')}</article>`
}
function civicMover(g){
  return act('read:'+g.id,`<span>${g.question}<small>${civicNews(civicEvents[g.eventId])}</small></span><span><b>${civicPct(g)}</b>${civicDiff(g)}</span>`,'civicMover')
}
function civicCalendar(events){
  const available=events.flatMap(e=>e.id==='leader'?civicAll(e):[civicPrimary(e)]).sort((a,b)=>a.close-b.close)
  return available.map(g=>act('read:'+g.id,`<time>${civicDay(g)}</time><span>${civicName(g)}<small>${civicFacts(civicEvents[g.eventId].country,civicStatus(g),new Date(closeTime(g)).toISOString().slice(11,16)+' UTC')}</small></span>`+icon('next'),'civicDate')).join('')
}

function civicPersonal(){
  const positions=civicPositions()
  const pinned=civicMarkets.filter(g=>saved[g.id])
  const tracked=Object.values(civicEvents).filter(e=>eventSaved(civicPrimary(e)))
  const notices=civicMarkets.filter(g=>civicState().alerts?.[g.id]&&!closed(g))
  const history=ledger.history().filter(h=>get(h.id)?.eventId)
  return section('My politics','go:portfolio','Portfolio')+
    (positions.length?positions.map(civicOwned).join(''):'<p class="civicNote">Open positions and limit orders appear here.</p>')+
    (notices.length?section('Probability alerts')+notices.map(g=>civicAlertLabel(g)+act('watchOpen:'+g.id+':'+alertOf(g).index,title(g)+icon('next'),'wStrip')).join(''):'')+
    (tracked.length?section('Saved events')+tracked.map(e=>civicEventButton(e,civicImage(e)+'<span>'+e.name+
      '<small>'+civicFacts(e.country,civicStatus(civicPrimary(e)))+'</small></span>'+icon('next'),'civicResume')).join(''):'')+
    (pinned.length?section('Saved outcomes')+pinned.map(g=>civicHolding(g,selection(g))).join(''):'')+
    (history.length?section('Recent activity','activity','All trades')+history.slice(0,8).map(h=>historyRow(h).replaceAll(' · ',' &nbsp; ')).join(''):'')+
    act('civicTab:elections','Browse elections','text')
}

function discoverPolitics(){
  const e=civicEvents.midterms
  const lead=civicAll(e).sort((a,b)=>chance(b)-chance(a))[0]
  const result=civicResolved(lead)?lead.choice+' won':closed(lead)?civicStatus(lead):`${lead.choice} <b>${chance(lead)}%</b>`
  return civicEventButton(e,`<span><small>US midterms</small><strong>${e.name}</strong><span class="civicLead">${result}</span></span>
    ${civicImage(e,'civicCoverImage')}`,'civicCover civicPreview')
}
function civicElectionCard(all){
  const next=all.filter(e=>e.election&&!closed(civicPrimary(e))).sort((a,b)=>a.close-b.close).slice(0,2)
  const dates=next.map(e=>`<span><time>${civicDay(civicPrimary(e))}</time>${e.name}</span>`).join('')
  return act('civicTab:elections',`<span class="civicDirectoryTop">${civicVoteIcon()}<strong>Elections</strong>
    <span class="civicExplore">Explore ${icon('next')}</span></span>
    <span class="civicDates">${dates||'See final results and counts'}</span>`,'civicCover civicBallot')
}
function civicSenate(){
  const e=civicEvents.midterms,g=civicPrimary(e)
  const info=closed(g)?civicStatus(g):civicDay(g)
  const outcomes=civicList(g).map(m=>`<span class="civicShare"><span>${m.choice}</span><span class="civicBar"><i style="width:${chance(m)}%"></i></span><b>${civicResolved(m)?m.won?'Won':'Lost':chance(m)+'%'}</b></span>`).join('')
  return civicEventButton(e,`<span class="civicSenateLead">${civicImage(e)}
    <span><span class="civicRaceTop"><small>Congress</small><small>${info}</small></span>
    <strong>${e.name}</strong></span></span>${outcomes}`,'civicCover civicSenate')
}
function civicCountryLine(g){
  const e=civicEvents[g.eventId]
  const value=civicResolved(g)?`<small>Result</small>${g.result}`:closed(g)?'<small>Pending</small>':`<small>Yes</small>${chance(g)}%`
  return act('read:'+g.id,`${civicImage(e)}<span><small>${e.country}</small>${g.question}</span><b>${value}</b>`,'civicCountryLine')
}
function civicOverview(all){
  const open=civicPositions()
  const movers=civicMarkets.filter(g=>!closed(g)).sort((a,b)=>Math.abs(b.liveMove)-Math.abs(a.liveMove)).slice(0,3)
  const international=[get('civ-brazil-runoff-0'),civicPrimary(civicEvents.budget),civicPrimary(civicEvents.confidence)]
  const directory=Object.entries(civicTopics).filter(([k])=>!['overview','calendar','countries','elections','government'].includes(k)).map(([k,label])=>act('civicTab:'+k,label+icon('next'),'directory')).join('')
  return civicElectionCard(all)+section('US midterms','civicBrowse:elections:US','All races')+civicSenate()+
    section('Around the world','civicTab:countries','All countries')+`<div class="civicBox">${international.map(civicCountryLine).join('')}</div>`+
    section('Policy decisions','civicTab:government','Government')+civicTile(civicEvents.policy)+
    section('Browse politics','civicTab:calendar','Calendar')+`<div class="civicBox">${directory}</div>`+
    (open.length?section('Your positions','civicTab:my','My politics')+open.slice(0,2).map(civicOwned).join(''):'')+
    (movers.length?section('Biggest moves in 24 hours')+movers.map(civicMover).join(''):'')
}
function politics(){
  const topic=route.topic||'overview',country=route.country||'all'
  const all=Object.values(civicEvents)
  const menus=civicPicker(civicTopics,topic,'civicTab')
  const caption='<div class="civicDemo">Demo with fictional races, prices and results</div>'
  const wrap=body=>`<div class="politicsBrowse">${body}${caption}</div>`
  if(topic==='overview')return wrap(civicOverview(all))
  if(topic==='my')return wrap(menus+civicPersonal())
  const events=all.filter(e=>['calendar','countries'].includes(topic)||e.topics.includes(topic))
  const filtered=events.filter(e=>country==='all'||e.code===country)
  const filters=civicFilters({all:'All countries',...Object.fromEntries(events.map(e=>[e.code,e.country]))},country,'civicCountry')
  const top=menus+filters
  if(topic==='calendar')return wrap(top+section('Trading deadlines')+`<div class="civicBox">${civicCalendar(filtered)}</div>`)
  const total=e=>civicAll(e).reduce((s,m)=>s+m.volume,0)
  const sorted=filtered.sort((a,b)=>route.sort==='volume'?total(b)-total(a):a.close-b.close)
  return wrap(top+section(civicTopics[topic],'civicSort',route.sort==='volume'?'By volume':'By date')+
    sorted.map(e=>topic==='elections'&&e.id==='india'?civicFeature():civicTile(e)).join(''))
}

function civicSince(g,p){
  const c=chance(g,p.index)
  const trajectory=p.entryChance==null?c+'%':`${p.entryChance}% → ${c}%`
  return stat(`${side(g,p.index)} at entry and now`,trajectory)
}
function civicAlertLabel(g){
  return alertOf(g)&&!closed(g)?`<div class="civicAlert">${alertText(g)}</div>`:''
}
function civicCount(g){
  const e=civicEvents[g.eventId],stage=civicStage(g),india=e.id==='india'
  if(!e.election||stage<2)return ''
  if(e.id==='midterms'){
    const report=stage===2?'41 Republican seats, 46 Democratic seats and 13 uncalled.':'Democrats hold 52 seats and Republicans hold 48.'
    return `<div class="civicCount"><strong>${civicStatus(g)}</strong><p>${report}</p></div>`
  }
  const seats=stage===2?[100,147,35,12]:[181,279,60,23]
  const share={france:[47,53,0,0],brazil:[58,42,0],us:[46,51,3],uk:[49,37,14]}[e.id]
  const counts=india?seats:share
  const votes=stage===2?54:100
  const entries=e.groups[0].list
  const winner=entries.find(m=>m.won)
  return `<div class="civicCount"><div class="pair"><strong>${stage===2?'Counting':stage===3?'Projected winner':stage===4?'Checking results':'Certified winner'}</strong>
    <b>${stage>2?winner.choice:votes+'% counted'}</b></div>
    <div class="civicTrack"><i style="width:${votes}%"></i></div>
    <small>${india?`${seats.reduce((a,b)=>a+b)} / 543 seats called, 272 for a majority`:`${votes}% counted in the ${e.id==='france'||e.id==='brazil'?'runoff':'final ballot'}`}</small>
    ${india?`<div class="civicArch">${chamber(seats)}</div>`:''}
    ${entries.map((m,i)=>`<div class="civicLine"><i class="tone${i}"></i><span>${m.choice}</span><b>${counts[i]}${india?' seats':'%'}</b></div>`).join('')}
    ${stage>2?`<small>Turnout ${india?'72.4':'68.9'}%</small>`:''}</div>`
}
function openCivic(g,track=false,bookSide=0){
  const args={bookSide,event:g.eventId,group:g.group,market:g.id,view:track||closed(g)?'results':'markets'}
  if(route.id==='race'&&route.event===g.eventId)return replace(args)
  return go('race',null,args)
}
function civicSim(g){
  const election=civicEvents[g.eventId].election
  show(election?'Election simulator':'Result simulator',`<h3>${civicName(g)}</h3>${election?'':'<p>'+g.question+'</p>'}<p>${g.group==='date'?'This advances earlier deadlines too. A resignation also decides all later dates.':election?'This advances all markets for this election.':'This advances only the selected prediction.'} Demo prices can move and open orders can fill before trading closes. Unfilled orders expire at close. Settlement is final until reset.</p>`+
    act('advanceCivic:'+g.id+':'+civicStage(g),'Simulate '+civicStepName(g),'cta primary')+
    (civicStage(g)<4?act('advanceCivic:'+g.id+':end','Skip to settlement','text'):'')+act('close','Keep watching','text'))
}
function civicAction(action,id,index,b){
  const g=get(id)
  switch(action){
    case 'race':return go('race',null,{event:id})
    case 'civicBrowse':return go('politics',null,{topic:id,country:index||'all'})
    case 'civicTab':return route.topic===id?undefined:go('politics',null,{topic:id})
    case 'civicCountry':return replace({country:id})
    case 'civicSort':return replace({sort:route.sort==='volume'?'date':'volume'})
    case 'trackCivic':return openCivic(g,true)
    case 'simCivic':return civicSim(g)
    case 'advanceCivic':{
      if(index!=='end'&&Number(index)!==civicStage(g))return openCivic(g,true)
      const target=index==='end'?5:civicStage(g)+1
      civicAdvance(g,target)
      return openCivic(g,true)
    }
    case 'alertCivic':return setThreshold(g)
    default:return cryptoAction(action,id,index,b)
  }
}
