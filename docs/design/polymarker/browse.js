const destinations={all:'Discover',sports:'Sports',crypto:'Crypto',politics:'Politics',world:'World',more:'More'}
const labels={profile:'Profile',updates:'Updates',...moreShort,atlas:'World map',elections:'Elections',race:'Politics',portfolio:"Portfolio",market:"Market",...destinations,...leagues,football:'Football',tennis:'Tennis',cricket:'Cricket',bitcoin:'Bitcoin',saved:'Watchlist',live:'Live now',upcoming:'Coming up',trending:'Trending',space:'Space',economy:'Economy',weather:'Weather',culture:'Culture',energy:'Energy'}
const sections={crypto:['bitcoin'],politics:['politics'],world:['world'],cricket:['cricket'],tennis:['tennis'],space:['launch'],economy:['fed'],weather:['snow'],culture:['awards'],energy:['oil']}
const crest=(id,cls='crest')=>id==='league39'?sampleImage('derby','EPL',cls):id==='league2'?mediaTile(null,'UCL',cls):clubLogo(id,cls)
const section=(label,link='',text='See all')=>`<div class="section"><h2>${label}</h2>${link?act(link,text+icon('next'),'more'):''}</div>`
const link=(id,text=labels[id],cls='')=>act('go:'+id,text,cls)
const byTime=(a,b)=>a.start-b.start
const live=f=>!over(f)&&liveGame(f,day)
const over=f=>closed(f.markets[0])
const today=()=>24+day
const matchDay=f=>Math.floor((12+f.start)/24)+24
const startTime=f=>new Date(base+f.start*hours).toISOString().slice(11,16)
const dateLabel=d=>d===today()?'Today':d===today()+1?'Tomorrow':d===today()-1?'Yesterday':`Jan ${d}`
const kickoff=f=>`${dateLabel(matchDay(f))} · ${startTime(f)} UTC`
const matchUpdate=f=>f.updates?.[over(f)?'final':demoClock.secondHalf?'later':'half']
function matchPhase(f){
  const update=matchUpdate(f)
  if(update?.ended)return 'Full time'
  if(!update?.live)return ''
  if(update.period==='HT')return 'Half-time'
  const elapsed=update.elapsed?.match(/^(\d+):\d{2}$/)
  return elapsed?'Live '+elapsed[1]+'′':'Live'
}
const score=f=>f.id==='mersey'?matchUpdate(f)?.score?.replace('-',' – ')||'':over(f)?scoreText(f):live(f)?'1 – 0':startTime(f)
const mark=(id)=>moreNames[id]?categoryArt(id):id==='atlas'?worldIcon():id==='elections'?civicVoteIcon():id==='epl'||id==='ucl'?crest(id==='epl'?'league39':'league2','leagueIcon'):img(get((sections[id]||[id])[0]))
function shortcuts(ids){
  return `<div class="rail shortcuts">${ids.map(id=>link(id,`<span class="medallion ${id}">${mark(id)}</span><span>${labels[id]}</span>`,'shortcut')).join('')}</div>`
}
function followButton(id){
  const on=follows.includes(id)
  return act('track:'+id,icon(on?'check':'plus')+(on?'Following':'Follow'),'track'+(on?' on':''))
}
function nameOf(id){return clubs[id]||labels[id]}
function directory(ids){
  return ids.map(id=>link(id,mark(id)+`<span>${nameOf(id)}</span>`+icon('next'),'directory')).join('')
}
function team(id){
  return `<span class="team">${crest(id)}${clubs[id]}</span>`
}
function matchHeader(f){
  const status=live(f)?`<span class="matchLive">${f.id==='mersey'?matchPhase(f):'Live'}</span>`:over(f)?'Full time':dateLabel(matchDay(f))
  return `<span class="teams">${team(f.a)}<span class="kick">${status}<b>${score(f)}</b>${over(f)||live(f)?'':'UTC'}</span>${team(f.b)}</span>`
}
function mini(f){
  return '<article class="fixture">'+fixturePreview(f,true)+'</article>'
}
function league(id){
  const all=games.filter(f=>f.league===id).sort(byTime)
  const mode=route.mode||'matches'
  const dates=[...new Set([today()-1,today(),today()+1,...all.map(matchDay)])].sort((a,b)=>a-b)
  const current=route.date||matchDay(all.find(f=>!over(f))||all.at(-1))
  const banner=`<div class="leagueTitle">${mark(id)}<h1>${leagues[id]}</h1>${followButton(id)}</div>`
  const modes={matches:'Matches',...(id==='epl'?{season:'Season markets'}:{}),results:'Results'}
  const tabs=`<div class="segments">${Object.keys(modes).map(k=>act('mode:'+k,modes[k],mode===k?'on':'')).join('')}</div>`
  if(mode==='season')return banner+tabs+marketList(seasons,'Season markets')
  if(mode==='results'){
    const results=all.filter(over).reverse()
    return banner+tabs+(results.length?results.map(f=>section('Jan '+matchDay(f))+mini(f)).join(''):'<div class="empty">No matches have finished yet.</div>')
  }
  const strip=`<div class="dates"><div class="rail days">${dates.map(d=>act('date:'+d,`${dateLabel(d)}<small>${new Date(Date.UTC(2027,0,d)).toUTCString().slice(0,3)} ${d}</small>`,d===current?'on':'')).join('')}</div>${act('calendar',icon('calendar')+'<span class="sr">Calendar</span>','icon')}</div>`
  const items=all.filter(f=>matchDay(f)===current)
  const empty=`<div class="empty">No fixtures on Jan ${current}.${act('date:'+matchDay(all.find(f=>!over(f))||all[0]),'View next matchday','text')}</div>`
  return banner+tabs+strip+(items.length?items.map(mini).join(''):empty)
}
function rank(a,b){
  if(closed(a)!==closed(b))return closed(a)?1:-1
  if(closed(a))return b.close-a.close
  if(ui.order===1)return a.close-b.close
  if(ui.order===2||(!ui.order&&ui.saved))return Math.abs(delta(b))-Math.abs(delta(a))
  if(ui.order===3)return b.volume-a.volume
  return 0
}
function marketList(items,heading){
  const sortBy=act('sort',icon('order')+(ui.saved&&!ui.order?'Changes':orders[ui.order]),'sort')
  return `<div class="section"><h2>${heading}</h2>${items.length>1?sortBy:''}</div>`+
    (items.length?`<div class="legend">${ui.saved?'Change since saved':'Chance · 24h change'}</div>`+items.slice().sort(rank).map(row).join(''):
    `<div class="empty">${icon('save')}<h2>Save a prediction to follow it</h2><p>Choose an outcome to compare its chance with what you saw when you saved it.</p>${link('all','Browse markets','cta')}</div>`)
}
function page(){
  const id=route.id
  if(id==='all')return discover()
  if(id==='more')return moreHome()
  if(['series','story','race','market'].includes(id))return details.page()
  if(moreNames[id])return moreCategoryPage(id)
  if(id==='world')return worldHub()
  if(id==='politics')return politics()
  if(id==='crypto')return cryptoHub()
  if(id==='fast')return fastPage(get(route.market))
  if(id==='game'&&route.fixture==='mersey')return pitch.page(gameById(route.fixture))
  if(id==='game')return gamePage(gameById(route.fixture))
  if(id==='profile'||id==='portfolio')return portfolio()
  if(leagues[id])return league(id)
  if(id==='search')return universal.page()
  if(id==='saved')return watchlist()
  if(id==='updates')return updates()
  if(id==='sports'||id==='football'||id==='cricket'||id==='tennis')return sports(id==='football')
  if(id==='live'||id==='upcoming'){
    const items=games.filter(f=>id==='live'?live(f):!over(f)&&f.start>day*24).sort(byTime)
    return section(labels[id])+(items.map(mini).join('')||'<p>No matches live right now.</p>')
  }
  if(id==='trending')return marketList([...markets,...worldMarkets].filter(g=>!closed(g)),'Trending predictions')+(day?section('Recently closed')+markets.filter(closed).map(row).join(''):'')
  return marketList(sections[id].map(get),labels[id])
}
function followedTopics(){
  return moreEventsList().filter(moreFollowed).filter((e,i,arr)=>arr.findIndex(x=>moreFollowKey(x)===moreFollowKey(e))===i)
}
function following(){
  const leaguesList=Object.keys(leagues).map(id=>'<div class="directory">'+mark(id)+link(id)+followButton(id)+'</div>').join('')
  const topics=followedTopics().map(e=>act('followMore:'+e.id,e.filter+'<small>Unfollow</small>','option')).join('')
  show('Discover preferences','<h3>Leagues</h3>'+leaguesList+'<h3>Topics</h3>'+topics+link('more','Browse topics'+icon('next'),'option'))
}
function render(){
  const id=route.id
  ui.saved=id==='saved'
  ui.search=id==='search'
  ui.order=route.order||0
  const inboxView=id==='saved'||id==='updates'
  $('#app').classList.toggle('inboxView',inboxView)
  if(inboxView){
    $('.inTitle').textContent=labels[id]
    $('.inOpts').dataset.action=id==='saved'?'watchOpts':'inSettings'
    $('.inOpts').setAttribute('aria-label',id==='saved'?'Manage alerts':'Update preferences')
  }
  const active=pins().includes(id)?id:destinations[id]?id:['game','football','cricket','tennis','epl','ucl','upcoming','live'].includes(id)?'sports':id==='bitcoin'?'crypto':id==='saved'||id==='search'||id==='trending'?'':'more'
  $('#app').classList.toggle('accountView',id==='profile'||id==='portfolio')
  $('#app').classList.toggle('pitchView',id==='game'&&route.fixture==='mersey')
  $('#app').classList.toggle('searchView',ui.search)
  $('.mast').hidden=ui.search
  const topLevel=id==='all'||(id==='sports'&&!route.sport)||(id==='politics'&&(!route.topic||route.topic==='overview'))
  $('.back').hidden=topLevel
  $('.searchbar').hidden=!ui.search
  $('.stash').setAttribute('aria-pressed',ui.saved)
  $('.stash').classList.toggle('filled',!!Object.keys(saved).length||!!Object.keys(watchSeries()).length||!!Object.keys(watchEvents()).length||worldList().some(worldSaved))
  const nav=$('nav')
  nav.hidden=ui.search||['updates','saved','game','profile','portfolio','market','fast','race','story','series'].includes(id)
  const hub=inboxView||['all','politics','sports','football','cricket','tennis','epl','ucl','upcoming','live'].includes(id)
  $('#app').classList.toggle('catalogView',hub)
  const cash=money(ledger.balance())
  const guest=accountFlow.signedOut()
  $('.inOpts').hidden=guest&&id==='updates'
  $('.balance').innerHTML=hub||guest?icon('profile'):'<small>Demo</small>'+cash
  $('.balance').setAttribute('aria-label',guest?'Sign in to MyBoon':'Profile, '+cash+' available')
  $('#dock').innerHTML=''
  $('#app').classList.toggle('detail',nav.hidden&&!ui.search)
  $('#app').classList.toggle('discoverHome',id==='all')
  const tab=k=>link(k,labels[k],k===active?'tab on':'tab')
  nav.innerHTML='<div class="navStrip">'+moreNav().filter(k=>k!=='more').map(tab).join('')+'</div>'+tab('more')
  const strip=nav.querySelector('.navStrip'),current=strip.querySelector('.on')
  nav.querySelector('.on')?.setAttribute('aria-current','page')
  if(current)strip.scrollLeft=current.offsetLeft-strip.clientWidth/2+current.offsetWidth/2
  checkTriggers()
  updateBaseline()
  refreshBell()
  details.header()
  const priorAmounts=valuesUI.snapshot()
  $('#list').innerHTML=page()
  rehearsal.status()
  valuesUI.portfolio(priorAmounts)
  valuesUI.segments()
  $('#app').classList.toggle('docked',!!$('#dock').innerHTML)
  if(id==='all')wireFeatured()
  wireOdds()
  wireFastCharts()
  wirePoliticalCharts()
  wireWorldMap()
  if(id==='more')wireFinder()
  document.querySelectorAll('.civicRail,.civicPills,.dtGroups').forEach(el=>{
    const active=el.querySelector('.on')
    if(active)el.scrollLeft=active.offsetLeft-el.clientWidth/2+active.offsetWidth/2
  })
  const kind=$('.cryptoKinds .on')
  if(kind)kind.parentNode.scrollLeft=kind.offsetLeft-kind.parentNode.clientWidth/2+kind.offsetWidth/2
  $('#clock').innerHTML=demoTime(id)
  document.title=(id==='series'?moreEvents[route.series].name:id==='story'?worldStories[route.story].name:id==='race'?civicEvents[route.event].name:id==='fast'?get(route.market).question:route.fixture?gameById(route.fixture).name:labels[id]||'Search')+' · MyBoon Polymarket'
  const days=$('.days')
  if(days)days.scrollLeft=Math.max(0,days.querySelector('.on').offsetLeft-days.clientWidth/2+38)
}
function snapshot(){
  route.scroll=window.scrollY
  route.rails=[...document.querySelectorAll('.rail')].map(el=>el.scrollLeft)
  if(ui.search)route.query=$('#query').value
  history.replaceState(route,'')
}
function restore(){
  if(sheet.open)sheet.close()
  $('#toast').hidden=true
  $('#query').value=route.query||''
  render()
  store()
  document.querySelectorAll('.rail').forEach((el,i)=>{if(route.rails?.[i]!=null)el.scrollLeft=route.rails[i]})
  window.scrollTo(0,route.scroll||0)
  if(ui.search&&route.focusQuery){route.focusQuery=false;$('#query').focus({preventScroll:true})}
}
function go(id,fixture,extra={}){
  snapshot()
  route={id,fixture,parent:true,...extra}
  history.pushState(route,'')
  restore()
}
function replace(fields){
  route={...route,...fields,scroll:0,rails:[]}
  history.replaceState(route,'')
  restore()
}
function back(){
  if(route.parent)history.back()
  else replace({id:'all'})
}
function start(id){
  route={id}
  history.replaceState(route,'')
  restore()
}
// Stable entry points for reviewing details in the file-based mock.
function initialPage(){
  const q=new URLSearchParams(location.search)
  if(q.has('search')){
    const query=q.get('search').slice(0,100)
    return {id:'search',query,finder:{q:query}}
  }
  if(q.has('watchlist'))return {id:'saved'}
  if(q.has('updates'))return {id:'updates'}
  if(q.has('profile'))return {id:'profile'}
  if(q.get('match')==='mersey')return {id:'game',fixture:'mersey'}
  if(q.get('detail')==='fast')return {id:'fast',market:round('BTC',5).id}
  if(q.has('event')&&Object.hasOwn(civicEvents,q.get('event')))return {id:'race',event:q.get('event')}
  if(q.has('series')&&Object.hasOwn(moreEvents,q.get('series')))return {id:'series',series:q.get('series')}
  if(q.has('story')&&Object.hasOwn(worldStories,q.get('story')))return {id:'story',story:q.get('story')}
  const g=get(q.get('market'))
  if(g&&!g.fixture&&!g.eventId&&!g.seriesId&&!g.storyId&&!g.fast)return {id:'market',market:g.id}
  return {id:ui.saved?'saved':'all'}
}
let route=history.state?.id?history.state:initialPage()
history.scrollRestoration='manual'
window.onpopstate=e=>{route=e.state||{id:'all'};restore()}
$('#query').oninput=universal.input
$('#query').onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing){universal.remember();e.target.blur()}
}
document.onkeydown=e=>{
  if(e.key==='Escape'&&!sheet.open&&route.id!=='all'){e.preventDefault();back()}
}
document.onclick=e=>{
  const b=e.target.closest('[data-action]')
  if(!b)return
  const [action,id,index]=b.dataset.action.split(':')
  if(!sheet.open)restoreFocus=b.dataset.action
  if(rehearsal.action(action,id,index)||accountFlow.action(action,id,index)||receipts.action(action,id,index))return
  if(universal.action(action,id,index)||watchAction(action,id,index)||details.action(action,id,index)||pitch.action(action,id,index,b)||pitchTicketAction(action,id,index,b))return
  if(sportsAction(action,id))return
  switch(action){
    case 'go':return id==='energy'?go('finance',null,{filter:'Commodities'}):id==='atlas'?go('world',null,{tab:'map'}):id==='elections'?go('politics',null,{topic:id}):id==='bitcoin'?showRound(fastPick('BTC')):go(id)
    case 'game':return go('game',id)
    case 'saved':case 'all':return go(action)
    case 'exit':case 'back':return back()
    case 'clear':$('#query').value='';return $('#query').oninput()
    case 'calendar':{
      const dates=[...new Set(games.filter(f=>f.league===route.id).map(matchDay))].sort((a,b)=>a-b)
      return show('January 2027',dates.map(d=>act('date:'+d,`Jan ${d}  ${dateLabel(d)}`+icon('next'),'option')).join(''))
    }
    case 'date':return replace({date:+id})
    case 'mode':return replace({mode:id})
    case 'following':return following()
    case 'track':{
      snapshot()
      const on=follows.includes(id)
      follows=on?follows.filter(k=>k!==id):[...follows,id]
      store();render()
      if(sheet.open)return following()
      return notify((on?'Unfollowed ':'Following ')+nameOf(id))
    }
    case 'read':case 'news':return openMarket(get(id),action==='news')
    case 'secondHalf':return secondHalf()
    case 'evidence':return readEvidence(get(id))
    case 'seen':updateBaseline(true);return replace({})
    case 'alert':return setThreshold(get(id),index)
    case 'setAlert':return updateThreshold(get(id),index)
    case 'dropAlert':return updateThreshold(get(id))
    case 'pick':return pitchTicket(get(id),+index)
    case 'line':return replace({line:id,face:0,bookSide:0})
    case 'watch':snapshot();return toggle(get(id),+index)
    case 'mark':snapshot();return toggle(get(id))
    case 'close':return sheet.close()
    case 'sort':return sort()
    case 'order':return replace({order:+id})
    case 'demo':return demo()
    case 'later':{
      leaveVisit()
      demoClock.openingProfit=accountSnapshot().profit
      saveClock()
      day=1
      const settled=ledger.settle()
      if(settled?.error){day=0;return show('Could not advance',`<p>${settled.error}</p>`)}
      resumeVisit()
      return start(ledger.history().length?'portfolio':Object.keys(saved).length?'saved':'all')
    }
    case 'reset':return show('Reset this demo?', '<p>Restore $125 in demo cash and clear sample trades, orders, pins, saved searches and markets on this device.</p>'+act('erase','Clear and reset','cta')+act('close','Keep my activity','text'))
    case 'erase':ledger.reset();day=0;resetClock();rehearsal.reset();saved={};follows=[];return start('all')
    default:return moreAction(action,id,index,b)
  }
}
// Let a mouse wheel reach destinations beyond the mobile viewport.
document.addEventListener('wheel',e=>{
  const rail=e.target.closest('.navStrip,.shortcuts,.days,.cryptoKinds,.civicRail,.civicPills')
  if(!rail||e.deltaX||e.ctrlKey||rail.scrollWidth<=rail.clientWidth)return
  const before=rail.scrollLeft
  rail.scrollLeft+=e.deltaY
  if(before!==rail.scrollLeft)e.preventDefault()
},{passive:false})
history.replaceState(route,'')
runFast()
resumeVisit()
window.addEventListener('pagehide',leaveVisit)
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)leaveVisit()
  else if(demoClock.away){
    resumeVisit()
    refreshBell()
    if(['all','updates','saved','portfolio','profile'].includes(route.id))render()
  }
})
restore()
