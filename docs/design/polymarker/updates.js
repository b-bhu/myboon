// One alert per market. Old Yes-side alerts retain their original trigger.
const alertArea=g=>g.eventId?'politics':g.storyId?'world':g.seriesId?'more':'general'
const alertGroups=()=>['politics','world','more','general'].map(key=>demoClock[key]?.alerts||{})
const alertMarkets=()=>alertGroups().flatMap(map=>Object.keys(map).map(get)).filter(Boolean)
const alertOf=g=>demoClock[alertArea(g)]?.alerts?.[g.id]
const preferredSide=g=>ledger.positions().find(h=>h.id===g.id)?.index??saved[g.id]?.index??0
const alertReading=(g,a)=>a.price?currentAsset(g):chance(g,a.index||0)
const alertLabel=(g,a)=>a.price?g.asset+' price':side(g,a.index||0)
const alertUnit=(g,a,n)=>a.price?usdPrice(g.asset,n):n+'%'
function alertText(g){
  const a=alertOf(g)
  if(!a)return ''
  return `${a.hit!=null?'Reached':closed(g)?'Ended':'Alert'} · ${alertLabel(g,a)} ${a.up?'≥':'≤'} ${alertUnit(g,a,a.value)}`
}
function checkTriggers(){
  let hit=false
  for(const g of alertMarkets()){
    const a=alertOf(g)
    if(a.hit!=null)continue
    const reached=n=>a.up?n>=a.value:n<=a.value
    if(g.fast){
      if(a.price&&demoClock.referenceOutage?.[g.asset]){a.checkedAt=fastNow();continue}
      // Reference data is sampled every second, probabilities every ten seconds.
      const step=a.price?1000:10000,until=Math.min(fastNow(),g.end-1)
      const first=Math.floor((a.checkedAt??a.armedAt??fastNow())/step)*step+step
      for(let t=first;t<=until;t+=step){
        const n=a.price?refAt(g.asset,t):a.index?100-roundOdds(g,t):roundOdds(g,t)
        if(reached(n)){a.hit=n;a.hitAt=t;hit=true;break}
      }
      a.checkedAt=until
    }else if(!closed(g)){
      const n=alertReading(g,a)
      if(reached(n)){a.hit=n;hit=true}
    }
  }
  if(hit)saveClock()
  return hit
}
function setThreshold(g,idx){
  const old=alertOf(g),price=idx==='price'||idx==null&&old?.price
  if(price&&demoClock.referenceOutage?.[g.asset])return show('Reference unavailable','<p>Price alerts are paused until the reference returns.</p>'+
    act('alert:'+g.id+':0','Set a probability alert','option')+(old?act('dropAlert:'+g.id,'Remove alert','text'):''))
  const index=price?0:idx==null?old?.index??preferredSide(g):Number(idx)
  const a={index,price},current=alertReading(g,a)
  const value=old&&!!old.price===!!price&&(old.index||0)===index&&old.hit==null?old.value:price?
    +(current*1.001).toFixed(coins[g.asset].dec):current<=94?current+5:current-5
  const sides=outcomes(g).map((s,i)=>act(`alert:${g.id}:${i}`,s,!price&&i===index?'on':''))
  if(g.fast)sides.push(act('alert:'+g.id+':price','Price',price?'on':''))
  show('Set alert',`<h3>${detailText(title(g))}</h3><div class="segments">${sides.join('')}</div>
   <p>${alertLabel(g,a)} now ${alertUnit(g,a,current)}</p>
   <label class="limitLine">Alert at <span>${price?'$':''}<input id="limit" inputmode="${price?'decimal':'numeric'}" maxlength="${price?12:2}" aria-label="${price?'Reference price':'Probability'}" value="${value}">${price?'':'%'}</span></label>
   <p>Choose a level above or below the current ${price?'reference':'chance'}. One alert per market. Checked in the open demo. Triggers appear in Updates.</p><p role="alert" id="alertError"></p>`+
   act(`setAlert:${g.id}:${price?'price':index}`,'Save alert','cta primary')+(old?act('dropAlert:'+g.id,'Remove alert','text'):''))
}
function updateThreshold(g,idx){
  const key=alertArea(g),area=demoClock[key]||{},alerts={...area.alerts}
  if(idx==null)delete alerts[g.id]
  else{
    const price=idx==='price',index=price?0:+idx,value=Number($('#limit').value)
    const a={price,index,value},n=alertReading(g,a)
    if(closed(g))return $('#alertError').textContent='This market has closed.'
    if(!Number.isFinite(value)||value<=0||value===n||(price?+value.toFixed(coins[g.asset].dec)!==value:!Number.isInteger(value)||value>99))
      return $('#alertError').textContent=price?'Choose a different positive reference price.':'Choose a different whole percentage from 1 to 99.'
    alerts[g.id]={...a,up:value>n,...(g.fast?{armedAt:fastNow()}:{})}
  }
  demoClock[key]={...area,alerts}
  saveClock()
  sheet.close()
  render()
  notify(alerts[g.id]?'Alert saved':'Alert removed')
}
function watchedSides(){
  const map=new Map()
  function add(g,i,reason){
    if(!g||!Number.isInteger(i)||!outcomes(g)[i])return
    const key=g.id+':'+i,entry=map.get(key)||{g,i}
    entry[reason]=true
    map.set(key,entry)
  }
  for(const p of ledger.positions())add(get(p.id),p.index,'held')
  for(const o of ledger.orders())add(get(o.id),o.index,'order')
  for(const [id,s] of Object.entries(saved))add(get(id),s?.index,'saved')
  for(const g of alertMarkets())add(g,alertOf(g).index||0,'alert')
  return map
}

const updatePreferences=()=>({threshold:5,moves:true,closing:true,results:true,...demoClock.updatePrefs})
function setUpdatePreference(name,value){
  const prefs=updatePreferences()
  if(name==='threshold'){
    value=Number(value)
    if(!Number.isInteger(value)||value<1||value>100)return prefs
  }else if(!['moves','closing','results'].includes(name)||typeof value!=='boolean')return prefs
  if(prefs[name]!==value){
    demoClock.updatePrefs={...prefs,[name]:value}
    saveClock()
  }
  return updatePreferences()
}

// Market clocks are independent. Sequence, not the simulated time of a trade,
// identifies new activity and preserves ordering across reloads.
const inboxLimit=120
const inboxOrder=(a,b)=>Number(a.read)-Number(b.read)||b.seq-a.seq
// Some stories and elections pay each deadline separately.
const updateWindow=g=>eventKey(g)+'/'+(g.window??g.cycle??g.close)
function syncUpdates(){
  if(demoClock.access==='guest')return {items:[],seq:demoClock.inbox?.seq||0}
  const box=demoClock.inbox??={items:[],seq:0}
  const prefs=updatePreferences(),prev=demoClock.visit||{}
  const history=ledger.history()
  const visit={odds:{},hits:{},phase:{},history:history.length,profit:prev.profit??0}
  const previousSeq=box.seq
  // A changed order replaces its earlier status, even after it was read.
  // Earlier receipts are still accessible from its timeline. Separate orders,
  // including two fills on the same side in the same minute, stay separate.
  function post(g,index,kind,fields,group){
    const prior=group&&box.items.find(x=>x.kind===kind&&x.group===group&&
      (kind==='order'?x.id===g.id&&x.index===index&&x.mode===fields.mode:!x.read))
    const seq=++box.seq
    const item={key:prior?.key||'u'+seq,seq,kind,id:g.id,index,read:false,
      time:g.fast?fastNow():now(),away:!!demoClock.away,group,...fields}
    if(prior)Object.assign(prior,item)
    else box.items.push(item)
  }

  // History is append-only, newest first. Only process the new prefix. Build
  // one receipt across all settled sides of an event, including losing sides.
  const rows=history.slice(0,Math.max(0,history.length-(prev.history||0))).reverse()
  const settled=new Map(),paidIds=new Set(),paidWindows=new Set()
  for(const [offset,row] of rows.entries()){
    const g=get(row.id)
    if(!g)continue
    if(row.mode==='settle'){
      const event=eventKey(g)
      if(!settled.has(event))settled.set(event,[])
      settled.get(event).unshift(row)
      paidIds.add(g.id)
      paidWindows.add(updateWindow(g))
      continue
    }
    const {key:orderKey,...fields}=row
    post(g,row.index,'order',{...fields,orderKey,receipt:history.length-rows.length+offset+1},orderKey)
  }
  for(const [event,lines] of settled){
    const row=lines[0],g=get(row.id)
    // Keep unread payouts together. Already-reviewed payouts stay in their
    // original receipt, never in the next incremental payout or its net.
    const unread=box.items.find(x=>x.kind==='settlement'&&x.group===event&&!x.read)
    if(unread)lines.push(...unread.rows)
    post(g,row.index,'settlement',{time:row.time,lines:lines.length,rows:lines,
      profit:totalOf(lines,'profit'),cost:totalOf(lines,'cost'),eventProfit:totalOf(eventHistory(g),'profit')},event)
  }
  // Collection changes the settlement status in place, without another payout.
  const byClaim=new Map(history.filter(h=>h.mode==='settle'&&h.key).map(h=>[h.key,h]))
  let refreshed=false
  for(const item of box.items)if(item.kind==='settlement'){
    item.rows=item.rows.map(row=>{
      const current=byClaim.get(row.key)
      if(row.status!=='redeemable'||current?.status!=='won')return row
      refreshed=true
      return current
    })
  }
  for(const g of alertMarkets()){
    const a=alertOf(g)
    if(a.hit==null)continue
    const key=alertText(g)
    visit.hits[g.id]=key
    if(prev.hits?.[g.id]!==key)post(g,a.index||0,'alert',{
      price:!!a.price,value:a.value,up:a.up,hit:a.hit,time:a.hitAt??now()
    })
  }

  for(const [key,{g,i,held,order,saved:explicit}] of watchedSides()){
    // A five-minute price feed would overwhelm the inbox. Fast contracts
    // contribute only their actual order activity, payouts and chosen alerts.
    if(g.fast)continue
    const deadline=updateWindow(g)
    const tracked=held||order||explicit
    const stopped=closed(g),result=stopped&&!pendingMatch(g)&&g.result
    const closeAt=closeTime(g)
    const phase=stopped?(result?'result':'pending'):
      closeAt>now()&&closeAt<=now()+hours?'closing':'open'
    if(tracked){
      visit.phase[key]=phase
      if(phase!==prev.phase?.[key]){
        if(phase==='closing'&&prefs.closing)post(g,i,'closing',{closeAt},deadline)
        if(phase==='pending')post(g,i,'pending',{resultAt:g.resultAt},deadline)
        if(phase==='result'&&explicit&&prefs.results&&!paidWindows.has(deadline))post(g,i,'result',{result},key)
      }
    }
    if(stopped)continue
    const n=chance(g,i)
    const before=prefs.moves?prev.odds?.[key]??n:n
    visit.odds[key]=before
    if(Math.abs(n-before)>=prefs.threshold){
      const move=box.items.find(x=>x.kind==='move'&&!x.read&&x.group===key)
      if(move?.n!==n)post(g,i,'move',{before,n},key)
    }
  }
  // An expired reminder should no longer demand attention. Keep it in the
  // archive, and never show a second result alongside the financial receipt.
  for(const item of box.items){
    if(item.read||!['closing','pending','result','move'].includes(item.kind))continue
    const g=get(item.id)
    if(!g||paidIds.has(item.id)||(item.kind==='move'&&closed(g))||
      ((item.kind==='closing'||item.kind==='pending')&&visit.phase[item.id+':'+item.index]!==item.kind))item.read=true
  }
  if(refreshed||box.seq!==previousSeq||JSON.stringify(prev)!==JSON.stringify(visit)){
    box.items.sort(inboxOrder)
    box.items.length=Math.min(box.items.length,inboxLimit)
    demoClock.visit=visit
    saveClock()
  }
  return box
}

function updateBaseline(clear=false){
  const box=syncUpdates()
  if(!clear)return
  for(const item of box.items)item.read=true
  const visit=demoClock.visit
  visit.profit=accountSnapshot().profit
  for(const [key,{g,i}] of watchedSides())if(!g.fast&&!closed(g))visit.odds[key]=chance(g,i)
  saveClock()
}
function markUpdate(key){
  const box=syncUpdates()
  const item=box.items.find(x=>x.key===key)
  if(!item||item.read)return item
  item.read=true
  if(item.kind==='move'){
    const g=get(item.id)
    if(g&&!closed(g))demoClock.visit.odds[item.group]=chance(g,item.index)
  }
  saveClock()
  return item
}
function updateDigest(){
  const items=syncUpdates().items.slice().sort(inboxOrder)
  const unread=items.filter(x=>!x.read)
  const markets=kind=>unread.filter(x=>x.kind===kind).map(x=>get(x.id)).filter(Boolean)
  const changes=unread.filter(x=>x.kind==='move').map(x=>({g:get(x.id),i:x.index,before:x.before,n:x.n}))
  return {items,count:unread.length,changes,hits:markets('alert'),settlements:markets('settlement'),
    fills:unread.filter(x=>x.kind==='order'),delta:demoClock.access==='guest'?0:accountSnapshot().profit-demoClock.visit.profit}
}

// The away view is a filter over these same inbox items. Both visibilitychange
// and pagehide can fire on a single departure, so only take the first snapshot.
function leaveVisit(){
  if(demoClock.away)return
  const box=syncUpdates()
  for(const item of box.items)item.away=false
  demoClock.away={after:box.seq}
  saveClock()
}
function resumeVisit(){
  if(!demoClock.away)return
  checkTriggers()
  syncUpdates()
  delete demoClock.away
  delete demoClock.sinceVisit
  saveClock()
}
