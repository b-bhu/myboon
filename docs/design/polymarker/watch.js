// A whole event is a shortcut. Only a saved outcome has a price baseline.
const watchEvents=()=>demoClock.eventsSaved||{}
const watchSeries=()=>demoClock.roundsSaved||{}
const seriesKey=g=>g.asset+'-'+g.mins
const eventSaved=g=>g.storyId?worldSaved(worldOf(g)):!!watchEvents()[eventKey(g)]
function saveEvent(g){
  const k=eventKey(g),old=eventSaved(g)
  const apply=on=>{
    const events={...watchEvents()}
    if(on)events[k]={id:g.id,stamp:Date.now()}
    else delete events[k]
    demoClock.eventsSaved=events
    if(g.storyId){
      const stories={...worldState().saved}
      if(on)stories[g.storyId]=true
      else delete stories[g.storyId]
      demoClock.world={...worldState(),saved:stories}
    }
    saveClock()
    if(sheet.open)sheet.close()
    render()
  }
  apply(!old)
  notify(old?'Event removed from Watchlist':'Event saved to Watchlist',()=>apply(old))
}
function toggleSeries(g){
  const k=seriesKey(g),old=watchSeries()[k]
  const apply=value=>{
    const list={...watchSeries()}
    if(value)list[k]=value
    else delete list[k]
    demoClock.roundsSaved=list
    saveClock()
    if(sheet.open)sheet.close()
    render()
  }
  apply(old?null:Date.now())
  notify(old?'Stopped watching live rounds':'Live '+g.asset+' '+intervalLabel(g.mins)+' rounds saved',()=>apply(old))
}
function eventSaveOption(g){
  if(g.fast)return act('watchSeries:'+g.id,'<span>'+(watchSeries()[seriesKey(g)]?'Stop watching':'Watch')+' live '+g.asset+' '+intervalLabel(g.mins)+' rounds<small>Always opens the current round. Alerts stay with one round.</small></span>'+icon('save'),'option watchOption')
  return act('watchEvent:'+g.id,'<span>'+(eventSaved(g)?'Remove whole event':'Save whole event')+'</span>'+icon(eventSaved(g)?'check':'save'),'option watchOption')
}
function watchPreview(g,html,style=''){
  const on=g.fast?!!watchSeries()[seriesKey(g)]||!!saved[g.id]:eventSaved(g)
  return `<div class="watchPreview ${style}">${html}<button class="icon watchFlag" data-action="${g.fast?'watchPick:':'watchEvent:'}${g.id}" aria-label="${on?'Manage saved':'Save'} ${detailText(eventName(g))}" aria-pressed="${on}">${icon('save')}</button></div>`
}
function watchUmbrella(g){
  if(g.fixture)return gameById(g.fixture).markets.filter(m=>!m.displayOnly)
  if(g.storyId)return worldOf(g).markets
  if(g.eventId)return civicAll(civicEvents[g.eventId])
  if(g.seriesId)return moreFor(g).list
  return [g]
}
function watchName(g){
  if(g.fast)return coins[g.asset].name+' '+intervalLabel(g.mins)
  return detailText(eventName(g))
}
function watchSide(g,i){
  const sideText=pickName(g,i)
  if(g.fixture){
    if(g.group==='winner')return i||g.choice==='Draw'?sideText:g.choice+' to win'
    if(/^Total goals/i.test(g.label))return sideText+' goals'
    if(g.label&&g.label!=='Match winner'&&!g.label.includes(sideText))return sideText+' on '+detailText(g.label)
  }
  if(g.storyId||g.eventId&&g.choice.endsWith('?'))return sideText+' on “'+detailText(g.question)+'”'
  return sideText
}
function watchArt(g){
  if(g.fast)return coinIcon(g.asset)
  if(g.fixture){const f=gameById(g.fixture);return '<span class="wlPair">'+crest(f.a)+crest(f.b)+'</span>'}
  if(g.eventId)return civicImage(civicEvents[g.eventId])
  return img(g)
}
const watchCategory=g=>moreCategory(g)
const watchLabel=k=>labels[k]||moreNames[k]||k
function watchGroups(){
  const map=new Map()
  function add(g,stamp,type){
    const key=type==='rolling'?seriesKey(g):eventKey(g)
    if(!map.has(key))map.set(key,{g,lines:[],stamp:0})
    const group=map.get(key)
    group.stamp=Math.max(stamp||0,group.stamp)
    if(type==='outcome'){
      group.lines.push(g)
    }else if(type==='rolling')group.rolling=true
    else group.whole=true
  }
  for(const [key,stamp] of Object.entries(watchSeries())){
    const [asset,mins]=key.split('-')
    add(round(asset,+mins),stamp,'rolling')
  }
  for(const item of Object.values(watchEvents())){
    const g=get(item.id)
    if(g&&eventSaved(g))add(g,item.stamp,'event')
  }
  for(const s of worldList().filter(worldSaved))add(worldFeatured(s),0,'event')
  for(const [id,s] of Object.entries(saved))if(get(id))add(get(id),s.stamp||s.time,'outcome')
  const groups=[]
  for(const group of map.values()){
    const {g,whole,rolling,lines}=group
    const isFinal=m=>closed(m)&&!!m.result&&!pendingMatch(m)
    const scope=whole?watchUmbrella(g):[]
    for(const done of [false,true]){
      const matches=lines.filter(m=>isFinal(m)===done)
      const eventHere=whole&&scope.every(isFinal)===done
      if(!matches.length&&!eventHere&&!(rolling&&!done))continue
      const target=eventHere?scope.find(m=>!closed(m))||scope.find(m=>!isFinal(m))||scope[0]||g:matches.find(m=>!closed(m))||matches[0]||g
      const diff=matches.reduce((n,m)=>Math.max(n,Math.abs(chance(m,selection(m))-saved[m.id].value)),0)
      const active=eventHere?scope:rolling?[g]:matches
      const end=Math.min(...active.filter(m=>!closed(m)).map(m=>m.fast?m.end-fastNow():closeTime(m)-now()))
      groups.push({...group,g:target,lines:matches,whole:eventHere,done,diff,end})
    }
  }
  return groups
}
const watchSorts=['Recently saved','Biggest move','Closing soon']
function watchLine(g,done){
  const s=saved[g.id],i=s.index,name=watchSide(g,i)
  const pending=closed(g)&&!done
  const change=chance(g,i)-s.value
  const delta=(change>0?'+':'')+change+' pt'+(Math.abs(change)===1?'':'s')
  const alert=alertOf(g)
  const matched=g.result===side(g,i)
  const detail=done&&!matched?'Result was '+g.result:pending?'Awaiting result':'Saved at '+s.value+'%'
  const price=done?(demoClock.split?.[g.id]!=null?'Split':matched?'Correct':'Incorrect'):pending?'':chance(g,i)+'%'
  const watchAlert=alert&&!closed(g)?'<small class="wlAlert">'+icon('bell')+detailText(alertText(g))+'</small>':''
  return `<div class="wlLine"><button class="wlQuote" data-action="watchOpen:${g.id}:${i}">
    <span>${name}<small>${detail}</small>${watchAlert}</span>
    <strong>${price}${closed(g)?'':'<small class="'+(change>0?'up':change<0?'fall':'')+'">'+delta+'</small>'}</strong></button>
    <button class="icon wlMenu" aria-label="Manage ${name}" data-action="watchMenu:${g.id}">${icon('wlMore')}</button></div>`
}
function watchGroup({g,lines,whole,rolling,done}){
  const category=watchLabel(watchCategory(g))
  const pending=closed(g)&&!done
  const timer=g.fast&&!closed(g)?`<span data-count="${g.id}">${timerText(g)}</span> left`:''
  const status=done?'Resolved':pending?'Awaiting result':timer||detailText(deadline(g))
  const subtitle=rolling?'Live rounds':g.fast?detailText(datedWindow(g)):category
  const action=rolling?'watchLive:'+seriesKey(g):whole&&g.fixture?'game:'+g.fixture:whole&&g.eventId?'race:'+g.eventId:whole&&g.storyId?'story:'+g.storyId:whole?'read:'+g.id:'watchOpen:'+g.id+':'+selection(g)
  const name=watchName(g)
  const flag=whole||rolling?`<button class="icon wlFlag" aria-label="Manage ${name}" data-action="watchMenu:${g.id}:${rolling?'live':'event'}">${icon('save')}</button>`:''
  const lead=rolling?'<span class="leadOdds">'+leadOdds(g)+'</span>':''
  const scope=whole?watchUmbrella(g):[]
  const preview=!lines.length&&whole?(scope.length>1?scope.length+' markets':done?'Result '+g.result:pending?'':side(g,0)+' '+chance(g)+'%'):''
  const deadlineLabel=whole&&scope.some(m=>!closed(m)&&m.close!==g.close)&&!done?'Multiple deadlines':status
  return `<article class="wlGroup">
    <div class="wlHead"><button data-action="${action}"><span class="wlArt">${watchArt(g)}</span>
      <span>${name}${icon('next')}<small>${subtitle}${timer||!g.fast?' <span>'+deadlineLabel+'</span>':''}</small></span></button>${flag}</div>
      ${lead||preview?act(action,lead||preview+icon('next'),'wlPreview'):''}
      ${whole&&!lines.length&&!done&&!pending?act('watchChoose:'+g.id,'Choose a side to track'+icon('next'),'wlChoose'):''}
      ${lines.map(m=>watchLine(m,done)).join('')}</article>`
}
function watchTickKey(){
  return [...Object.keys(watchSeries()).map(k=>currentStart(+k.split('-')[1])),
    ...Object.keys(saved).filter(id=>get(id)?.fast).map(id=>roundState(get(id)))].join('-')
}
function watchlist(){
  const all=watchGroups(),done=route.list==='resolved',filter=route.category||'all',sort=route.sort||0
  const items=all.filter(({g})=>filter==='all'||watchCategory(g)===filter)
  const visible=items.filter(item=>item.done===done).sort((a,b)=>(sort===1?b.diff-a.diff:sort===2?a.end-b.end:0)||b.stamp-a.stamp)
  const count=state=>items.filter(g=>g.done===state).length
  const tabs=[['active','Active',count(false)],['resolved','Resolved',count(true)],['searches','Searches']]
  const tools=`<div class="wlTools">${act('watchFilter',(filter==='all'?'All categories':watchLabel(filter))+icon('down'))}
    ${act('watchSort',watchSorts[sort]+icon('down'))}</div>`
  const empty=filter!=='all'?emptyWatch('No matches in this category','Try another category or clear the filter.','watchCategory:all','Clear filter'):
    done?emptyWatch('No results yet','Your saved outcomes move here once the result is confirmed.','wlTab:active','View active'):
    emptyWatch('Watch a market','Save an event or choose a side to track how its chances change.','go:all','Discover markets')
  const searches=savedFinderRows()
  return `<section class="wlPage" data-rounds="${watchTickKey()}">${watchTabs('wlTab',route.list||'active',tabs)}
    ${route.list==='searches'?(searches?detailText(searches):emptyWatch('Save a search','Keep a set of filters and run it again from here.','moreTab:markets','Explore markets')):
      (all.length||filter!=='all'?tools:'')+'<div class="wlBody">'+(visible.map(watchGroup).join('')||empty)+'</div>'}</section>`
}
function watchTabs(action,current,tabs){
  return '<div class="pfTabs wlTabs">'+tabs.map(([id,label,count])=>`<button data-action="${action}:${id}" aria-pressed="${current===id}">${label}${count?'<small>'+count+'</small>':''}</button>`).join('')+'</div>'
}
function emptyWatch(title,description,action,label){
  return `<div class="pfEmpty"><h2>${title}</h2><p>${description}</p>${act(action,label+icon('next'))}</div>`
}
function watchMenu(g,mode){
  const live=mode==='live',event=mode==='event',s=saved[g.id],a=alertOf(g)
  const remove=live?'watchSeries:'+g.id:event?'watchEvent:'+g.id:'watch:'+g.id+':'+s.index
  const info=live?'Follows the current round. Alerts and saved prices only apply to individual rounds.':
    event?'Removing this event keeps any outcomes you saved separately.':
    watchSide(g,s.index)+' saved at '+s.value+'% on '+when(s.time)+'.'+(a&&!closed(g)?' Removing this outcome keeps its alert active.':'')
  show(watchName(g),'<p>'+info+'</p>'+
    (live?act('watchPick:'+g.id,'Save this round'+icon('next'),'option'):
      event?act('read:'+g.id,'View event'+icon('next'),'option')+(closed(g)?'':act('watchChoose:'+g.id,'Choose a side to track'+icon('next'),'option')):
      (closed(g)?'':act('alert:'+g.id+(a?'':':'+s.index),(a?'Edit alert':'Set alert')+icon('bell'),'option'))+
      (a?act('dropAlert:'+g.id,'Remove alert'+icon('x'),'option'):'')+
      (closed(g)?'':act('watchPick:'+g.id,'Change saved outcome'+icon('next'),'option')))+
      act(remove,(live?'Stop watching live rounds':event?'Remove event':'Remove saved outcome')+icon('x'),'option'))
}
function watchOptions(){
  const alerts=alertMarkets().filter(g=>!closed(g))
  const savedItems=Object.keys(saved).map(get).filter(g=>g&&!closed(g))
  show('Watchlist alerts',(alerts.length?'<h3>Active markets</h3>'+alerts.map(g=>act('alert:'+g.id,'<span>'+detailText(title(g))+'<small>'+detailText(alertText(g))+'</small></span>'+icon('next'),'option watchOption')).join(''):'')+
    (savedItems.some(g=>!alertOf(g))?'<h3>Set an alert</h3>'+savedItems.filter(g=>!alertOf(g)).map(g=>act('alert:'+g.id+':'+selection(g),'<span>'+detailText(title(g))+'<small>'+watchSide(g,selection(g))+'</small></span>'+icon('plus'),'option watchOption')).join(''):'')+
    (!alerts.length&&!savedItems.length?'<p>Save an outcome to track probability changes. Fast rounds also support price alerts.</p>':''))
}
function watchChoices(title,action,choices,value){
  show(title,choices.map(([key,label])=>act(action+':'+key,label+(String(value)===String(key)?icon('check'):''),'option')).join(''))
}
function watchAction(a,id,index){
  switch(a){
    case 'watchEvent':saveEvent(get(id));break
    case 'watchSeries':toggleSeries(get(id));break
    case 'watchOpen':openMarket(get(id),false,+index);break
    case 'watchChoose':{
      const g=get(id),list=watchUmbrella(g).filter(m=>!closed(m))
      if(list.length===1)savePicker(list[0])
      else{
        const search=list.length>8
        show('Choose a market','<p>Save one side per market to see changes in probability.</p>'+
          (search?'<input class="wlSearch" type="search" placeholder="Search markets" aria-label="Search markets">':'')+
          '<div class="wlChoices">'+list.map(m=>act('watchPick:'+m.id,detailText(m.fixture?m.label:m.choice||m.question)+icon('next'),'option')).join('')+'</div><p class="wlNoMatch" hidden>No matching markets.</p>')
        if(search)$('.wlSearch').oninput=e=>{
          const match=marketMatcher(e.target.value)
          const rows=[...sheet.querySelectorAll('.wlChoices button')]
          rows.forEach((button,i)=>{button.hidden=!match(list[i])})
          $('.wlNoMatch').hidden=rows.some(b=>!b.hidden)
        }
      }
      break
    }
    case 'watchPick':savePicker(get(id));break
    case 'watchMenu':watchMenu(get(id),index);break
    case 'watchOpts':watchOptions();break
    case 'watchLive':{
      const [asset,mins]=id.split('-')
      showRound(round(asset,+mins));break
    }
    case 'wlTab':replace({list:id});break
    case 'watchFilter':watchChoices('Filter by category','watchCategory',[['all','All categories'],...[...new Set(watchGroups().map(x=>watchCategory(x.g)))].map(k=>[k,watchLabel(k)])],route.category||'all');break
    case 'watchCategory':replace({category:id});break
    case 'watchSort':watchChoices('Sort events','watchOrder',Object.entries(watchSorts),route.sort||0);break
    case 'watchOrder':replace({sort:+id});break
    case 'inTab':replace({inbox:id});break
    case 'inSeen':{
      if(id==='all')updateBaseline(true)
      else{
        for(const x of updateDigest().items)if(!x.read&&financial(x)===(id==='activity'))markUpdate(x.key)
      }
      render()
      break
    }
    case 'inRead':openUpdate(id);break
    case 'inSettings':inSettings();break
    case 'inPreference':setUpdatePreference(id,!updatePreferences()[id]);render();inSettings();break
    case 'inThreshold':setUpdatePreference('threshold',+id);render();inSettings();break
    default:return false
  }
  return true
}
function refreshBell(){
  const d=updateDigest(),btn=$('.bell')
  btn.querySelector('span').textContent=d.count?Math.min(d.count,99):''
  btn.setAttribute('aria-label','Updates'+(d.count?', '+d.count+' unread':''))
  return d
}
function awaySummary(items){
  const fresh=items.filter(x=>x.away&&!x.read)
  if(fresh.length<2)return ''
  const settled=fresh.filter(x=>x.kind==='settlement'),paid=totalOf(settled.flatMap(x=>x.rows).filter(r=>r.status==='won'),'cost')
  const fills=fresh.filter(x=>x.kind==='order'&&isFill(x))
  const message=[settled.length?settled.length+' event'+(settled.length===1?'':'s')+' settled':'',fills.length?fills.length+' order'+(fills.length===1?'':'s')+' filled':''].filter(Boolean).join(', ')
  return settled.length+fills.length>1?`<span>While you were away<small>${message}</small></span>${paid?'<b>'+money(paid)+' credited</b>':''}`:''
}
function returnLine(){
  const {items,count}=updateDigest()
  if(!count)return ''
  return act('go:updates',icon('bell')+(awaySummary(items)||'<span>'+count+' unread update'+(count===1?'':'s')+'</span>')+icon('next'),'returnLine')
}
const financial=x=>['order','settlement'].includes(x.kind)
function updateText(x,g){
  const pick=watchSide(g,x.index)
  const detail=watchName(g)+(g.fast?' '+windowLabel(g):'')
  const action=detail+' — '+pick
  switch(x.kind){
    case 'settlement':{
      const due=totalOf(x.rows.filter(r=>r.status==='redeemable'),'cost')
      return [due?money(due)+' to collect':x.cost?money(x.cost)+' credited':'Settled without a payout',detail+' — '+(x.lines>1?x.lines+' positions':pick),net(x.profit)+' net']
    }
    case 'order':{
      const sell=x.mode==='sell'
      const status={open:sell?x.stop?'Stop sell placed':'Limit sell placed':'Limit buy placed',expired:'Order expired',cancelled:'Order cancelled',partial:'Partially filled'}[x.status]|| (sell?'Shares sold':'Order filled')
      const value=isFill(x)?money(x.cost)+(sell?' received':' paid'):
        (sell?qty(x.shares)+' shares':money(x.cost))+(x.status==='open'?sell?' locked':' reserved':' released')
      const extra=x.released?money(x.released)+(x.reserved?' released':' unspent'):
        x.freeShares?qty(x.freeShares)+' unsold':''
      return [status,action,value+(extra?' / '+extra:'')]
    }
    case 'alert':return [(x.price?alertLabel(g,x):pick)+' reached '+alertUnit(g,x,x.hit),detail,'Alert set at '+alertUnit(g,x,x.value)]
    case 'move':return [x.before+'% → '+x.n+'%',action,Math.abs(x.n-x.before)+' pts since last review']
    case 'closing':return ['Trading closes at '+timeUTC(x.closeAt)+' UTC',action,'Closing reminder']
    case 'pending':return ['Trading closed',action,'Awaiting result']
    case 'result':return ['Result confirmed',action,demoClock.split?.[g.id]!=null?'Split payout':x.result===side(g,x.index)?'Saved outcome correct':'Result was '+x.result]
  }
}
function inRow(x){
  const g=get(x.id)
  if(!g)return ''
  const [title,detail,meta]=updateText(x,g)
  return `<button data-action="inRead:${x.key}" class="inRow ${x.read?'':'unread'}">
    <span class="wlArt">${watchArt(g)}</span>
    <span class="inCopy"><strong>${title}</strong><span>${detail}</span>
    <small>${meta}<time>${when(x.time)===when(now())?timeUTC(x.time)+' UTC':when(x.time)}</time></small></span>${icon('next')}</button>`
}
function updates(){
  if(accountFlow.signedOut())return '<section class="wlPage">'+emptyWatch('Sign in for Updates','View your orders, results and price alerts.','afEnable','Sign in')+'</section>'
  const {items}=updateDigest(),mode=route.inbox||'all'
  const list=items.filter(x=>mode==='all'||financial(x)===(mode==='activity'))
  const fresh=list.filter(x=>!x.read),earlier=list.filter(x=>x.read)
  const priority=x=>financial(x)||x.kind==='alert'?0:1
  fresh.sort((a,b)=>priority(a)-priority(b)||b.seq-a.seq)
  const summary=mode==='all'?awaySummary(items):''
  const header=`<div class="wlTools"><span>${fresh.length?fresh.length+' unread':'All caught up'}</span>${fresh.length?act('inSeen:'+mode,mode==='all'?'Mark all read':mode==='activity'?'Mark activity read':'Mark watching read'):''}</div>`
  const tabs=watchTabs('inTab',mode,[['all','All'],['activity','Activity'],['watching','Watching']])
  const empty=mode==='activity'?emptyWatch('No activity yet','Fills, cancellations and payouts will appear here.','go:profile','View profile'):
    emptyWatch('You’re caught up',mode==='watching'?'Alerts and important changes to your saved outcomes will appear here.':'Orders, results and changes you’re watching will appear here.','saved','View Watchlist')
  return `<section class="wlPage">${tabs}${summary?'<div class="inSummary">'+summary+'</div>':''}
    ${list.length?header+fresh.map(inRow).join('')+(earlier.length?'<h2 class="inEarlier">Earlier</h2>'+earlier.map(inRow).join(''):''):empty}
    ${mode==='activity'?act('activity','Full history'+icon('next'),'inFoot'):''}</section>`
}
function openUpdate(key){
  const x=markUpdate(key)
  if(!x)return
  const g=get(x.id)
  if(!financial(x))return openMarket(g,false,x.index)
  render()
  if(x.kind==='settlement')return receipts.settled(g,x)
  receipts.open(x.receipt,x)
}
function inSettings(){
  const p=updatePreferences()
  const toggle=(k,label)=>`<button class="option inSwitch" role="switch" aria-checked="${p[k]}" data-action="inPreference:${k}">${label}<span></span></button>`
  show('Update preferences',toggle('results','Saved results')+toggle('closing','Closing within one hour')+toggle('moves','Significant odds changes')+
    (p.moves?'<p>Minimum change in percentage points</p><div class="pfTabs">'+[3,5,10,20].map(n=>`<button aria-pressed="${p.threshold===n}" data-action="inThreshold:${n}">${n} pts</button>`).join('')+'</div>':'')+
    '<p>Trades, settlements and your alerts always appear here. Fast rounds only report trades, payouts and alerts. These updates stay in the demo.</p>'+
    act('watchOpts','Manage alerts'+icon('next'),'option'))
}
