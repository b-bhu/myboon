const $=selector=>document.querySelector(selector)
const icon=id=>`<svg aria-hidden="true"><use href="#${id}"/></svg>`
const act=(key,label,cls='')=>`<button class="${cls}" data-action="${key}">${label}</button>`
const key='discover_sample_v1'
const ui={saved:false,search:false,order:0}
const orders=['Top','Closing soon','Biggest move','Volume']
let follows=[],day=0,saved={},timer,restoreFocus
const sheet=$('#sheet')
try{
  const past=JSON.parse(localStorage.getItem(key))
  if(past){follows=(past.follows||[]).filter(id=>leagues[id]);day=past.day===1?1:0;saved=past.saved||{};ui.saved=!!past.watching&&!!Object.keys(saved).length}
}catch{$('#storage-alert').hidden=false}
function store(){
  try{localStorage.setItem(key,JSON.stringify({day,saved,follows,watching:ui.saved}))}
  catch{$('#storage-alert').hidden=false}
}
const get=id=>id?.startsWith('fm-')?lookupRound(id):catalog.find(g=>g.id===id)
const now=()=>base+day*24*hours
const closeTime=g=>g.fast?g.end:base+g.close*hours
// A score can be final while positions still await a settlement decision.
const merseyFinal=()=>!!(day||demoClock.resolved?.merseyWinner)
const matchPending=()=>!merseyFinal()&&!!demoClock.merseyPending
const pendingMatch=g=>g.fixture==='mersey'&&!g.resolvedEarly&&!merseyFinal()&&!!(g.decided||matchPending())
function closed(g){
  if(g.fixture==='mersey')return !!g.decided||merseyFinal()||matchPending()
  return g.seriesId?moreClosed(g):g.storyId?worldClosed(g):g.eventId?civicClosed(g):g.fast?roundState(g)!=='live':!!demoClock.resolved?.[g.id]||closeTime(g)<=now()
}
const price=g=>g.seriesId?morePrice(g):g.storyId?worldPrice(g):g.eventId?civicPrice(g):g.fast?roundChance(g):g.prices[day]
function move(g){
  if(typeof change24h==='function')return change24h(g,selection(g))
  if(g.eventId||g.storyId||g.seriesId)return selection(g)?-g.liveMove:g.liveMove
  if(g.fast)return 0
  const index=selection(g)
  if(!index)return g.moves[day]
  return g.sides?g.otherMoves[index-1]:-g.moves[day]
}
const title=g=>g.storyId?worldOf(g).name+' · '+g.question:g.eventId&&!g.question.includes(civicName(g))?civicName(g)+' · '+g.question:day&&g.id==='bitcoin'?g.question.replace('today','on Jan 24'):g.question
const vol=g=>g.volume>=1e6?'$'+ +(g.volume/1e6).toFixed(2)+'M':'$'+g.volume/1000+'K'
const when=(t,full=false)=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric',...(full?{year:'numeric',hour:'numeric',minute:'2-digit',hour12:false}:{})}).format(t)+(full?' UTC':'')
function deadline(g){
  if(g.seriesId&&moreStage(g))return moreStatus(g)
  if(g.storyId&&worldStage(g))return worldStatus(g)
  if(g.eventId&&civicStage(g))return civicStatus(g)
  if(g.fast)return timerText(g)
  if(demoClock.resolved?.[g.id])return 'Resolved'
  const h=(closeTime(g)-now())/hours
  return h<=0?(g.result?'Resolved':'Match underway'):h<24?'Closes in '+Math.floor(h)+'h'+(h%1?' 30m':''):when(closeTime(g)-1)
}
const outcomes=g=>g.sides||['Yes','No']
const selection=g=>saved[g.id]?.index||0
const side=(g,i=0)=>outcomes(g)[i]
const chance=(g,i=0)=>typeof liveQuotes==='function'&&liveQuotes(g)?liveQuotes(g)[i]:i===0?price(g):g.others?.[day][i-1]??(100-price(g))
const change=n=>`<span class="change ${n>0?'up':n<0?'fall':''}">${n>0?'+':n<0?'−':''}${Math.abs(n)} pts</span>`
function img(g){
  if(g.sides&&(g.id==='cricket'||g.id==='match-cricket'||g.id==='match-tennis'))return pairImage(g)
  if(gammaSamples[g.id])return sampleImage(g.id,mediaLetters(g.topic))
  if(g.sport)return sportIcon(g.sport,'thumb')
  if(g.seriesId)return categoryArt(g.category)
  if(g.storyId)return worldIcon()
  if(g.eventId)return civicIcon(g)
  if(g.kind==='launches')return tokenIcon(g)
  if(g.asset||g.id==='bitcoin')return coinIcon(g.asset||'BTC')
  if(g.badge)return crest(g.badge,'thumb')
  return mediaTile(null,mediaLetters(g.topic),'thumb')
}
const bookmark=g=>`<button class="icon bookmark" aria-pressed="${!!saved[g.id]}" aria-label="Save ${title(g)}" data-action="mark:${g.id}">${icon('save')}</button>`
function row(g){
  const baseline=saved[g.id], end=closed(g)
  const since=ui.saved&&baseline&&!end
  const index=selection(g)
  const status=end?g.result?'Result':'Closed':side(g,index)
  const amount=end?(pendingMatch(g)?'Pending':g.result||'Pending'):chance(g,index)+'%'
  const meta=route.id==='all'?deadline(g):since||end&&!g.result?deadline(g):g.sides&&!end?g.sides.length+' outcomes · '+deadline(g):vol(g)+' vol. · '+deadline(g)
  const best=since?ask(g,index):null
  const offer=best?`<span class="offer">Buy ${best.price}¢ · ${best.size.toLocaleString('en-US')} shares</span>`:''
  const diff=since?delta(g):move(g)
  const note=ui.saved&&baseline?`<span class="snapshot">${end?side(g,selection(g))+' · ':''}${baseline.value}% when saved · ${when(baseline.time)}</span>`:''
  return `<article class="row">
    <button class="rowinfo" data-action="watchOpen:${g.id}:${index}">${g.fixture?outcomeArt(g,index):img(g)}
    <span class="copy"><span class="question">${title(g)}</span><span class="meta">${since&&!meta.startsWith('Closes')?'Closes ':''}${meta}</span>${offer}${note}</span>
    <span class="quote"><small>${status}</small><strong class="${end?'final':''}">${amount}</strong>${end?'':change(diff)}</span>
    </button>${end&&!baseline?'<span class="icon bookmark"></span>':bookmark(g)}</article>`
}
const delta=g=>ui.saved?chance(g,selection(g))-saved[g.id].value:move(g)
function notify(message,undo){
  const toast=$('#toast')
  clearTimeout(timer)
  toast.hidden=false
  toast.textContent=message
  if(undo){
    const b=document.createElement('button')
    b.textContent='Undo'
    b.onclick=()=>{undo();toast.hidden=true}
    toast.append(b)
  }
  timer=setTimeout(()=>toast.hidden=true,4200)
}
function toggle(g,index){
  const old=saved[g.id]
  if(!old&&index===undefined)return savePicker(g)
  const remove=old&&(index===undefined||index===selection(g))
  if(remove)delete saved[g.id]
  else saved[g.id]={index:index??0,value:chance(g,index),time:g.fast?fastNow():now(),stamp:Date.now()}
  store()
  render()
  if(sheet.open){sheet.close();restoreFocus='read:'+g.id}
  const next=$('[data-action="mark:'+g.id+'"]')||$('[data-action=saved]')
  next?.focus({preventScroll:true})
  notify(remove?'Removed from Watchlist':'Saved '+side(g,index)+' at '+chance(g,index)+'%',()=>{
    if(old)saved[g.id]=old
    else delete saved[g.id]
    store();render()
  })
}
function show(label,body){
  for(const key of ['schedule','book','side'])delete sheet.dataset[key]
  $('#toast').hidden=true
  sheet.className=''
  sheet.innerHTML=`<div class="status"><h2 id="sheet-title">${label}</h2><button class="icon" data-action="close" aria-label="Close">${icon('x')}</button></div>${body}`
  const grip=sheet.querySelector('.status')
  grip.onpointerdown=e=>{
    if(e.target.closest('button'))return
    const start=e.clientY
    grip.setPointerCapture(e.pointerId)
    grip.onpointerup=end=>{if(end.clientY-start>48)sheet.close()}
  }
  if(!sheet.open)sheet.showModal()
  sheet.scrollTop=0
}
function savePicker(g){
  const old=saved[g.id]
  show('Watchlist',eventSaveOption(g)+'<h3>'+detailText(title(g))+'</h3>'+
    (closed(g)?'<p>This market is closed.</p>':'<p>'+(g.fast?'Save this round only. ':'')+'Track one outcome from its current probability.</p>')+
    outcomes(g).map((s,i)=>old?.index===i?act('watch:'+g.id+':'+i,s+'<span>Remove saved</span>','option chooseSaved'):
      closed(g)?'':act('watch:'+g.id+':'+i,s+'<b>'+chance(g,i)+'%</b>','option chooseSaved')).join(''))
}
function demo(){
  show('Visit simulator','<p>Offline sample data and simulated funds. No real orders or transfers.</p>'+
    accountFlow.settingsButton()+rehearsal.options()+
    (day?act('go:portfolio','See portfolio'+icon('next'),'option'):
      act('later','Visit again on January 25'+icon('next'),'option'))+
    act('reset','Reset demo','text'))
}
function sort(){
  const names=ui.saved?['Change since saved','Closing soon','Change since saved','Volume']:orders
  show('Sort markets',names.map((name,i)=>ui.saved&&i===2?'':act('order:'+i,name+(i===ui.order?icon('check'):''),'option'+(i===ui.order?' active':''))).join('')+
    '<p class="caption">'+(ui.saved?'Biggest changes come first, measured from when you saved each market. Closed events stay at the end.':'Top shows the default order. Biggest move compares changes in percentage points over the past 24 hours, up or down.')+'</p>')
}
sheet.onclick=e=>{
  const box=sheet.getBoundingClientRect()
  if(e.target===sheet&&(e.clientY<box.top||e.clientY>box.bottom||e.clientX<box.left||e.clientX>box.right))sheet.close()
}
sheet.onclose=()=>{
  if(sheet.open)return
  sheet.replaceChildren()
  if(restoreFocus)$('[data-action="'+restoreFocus+'"]')?.focus({preventScroll:true})
  restoreFocus=null
}
