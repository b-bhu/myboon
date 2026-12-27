// Sharing the market surface keeps the book, the ticket and the selected line
// bound to one catalog ID. Browsing a group never selects a side for the user.
const detailText=s=>String(s||'').replace(/\s*[·•]\s*/g,' ').trim()
const detailMoney=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2})
const detailValue=n=>detailMoney.format(n)
function detailPositions(g){
  const same=h=>sameEvent(g,h)
  const positions=ledger.positions().filter(same),orders=ledger.orders().filter(same)
  if(!positions.length&&!orders.length)return ''
  const name=h=>{
    const m=get(h.id)
    if(m.fast)return m.asset+' '+side(m,h.index)
    if(m.fixture)return detailText(m.label)+' / '+side(m,h.index)
    if(m.storyId||m.seriesId&&moreFor(m).list.length>1||m.eventId&&civicList(m).length>1)
      return m.choice+' / '+side(m,h.index)
    return side(m,h.index)
  }
  return '<div class="dtPicks"><small class="dtMine">'+(positions.length?'Your picks':'Open orders')+'</small>'+positions.map(p=>{
    const label='<span>'+name(p)+'</span>'
    return closed(get(p.id))?stat(name(p),qty(p.shares)+' shares'):
      act('dtPosition:'+p.id+':'+p.index,label+'<strong>'+net(marketValue(p)-p.cost)+icon('next')+'</strong>','dtPosition')
  }).join('')+orders.map(o=>`<div class="dtPending"><span>${name(o)}<small>${o.stop?'Stop sell':o.mode==='sell'?'Limit sell':'Limit buy'} at ${o.limit}¢</small></span>
    ${act('cancel:'+o.key,'Cancel order','more')}</div>`).join('')+'</div>'
}

const details=(()=>{
  function context(){
    const id=route.id
    if(id==='game'){
      const f=gameById(route.fixture)
      const g=f.markets.find(m=>m.id===route.line)||f.markets[0]
      return {g,category:f.league,list:[g]}
    }
    if(id==='race'){
      const e=civicEvents[route.event],k=e.groups.find(a=>a.id===route.group)||e.groups[0]
      return event(e,k.list,e.election?'elections':'politics',k.format)
    }
    if(id==='story'){
      const s=worldStories[route.story]
      return event(s,s.markets,'world','independent')
    }
    if(id==='series'){
      const e=moreEvents[route.series]
      return event(e,e.list,e.category,e.independent?'independent':'single')
    }
    if(id==='fast'||id==='market'){
      const g=get(route.market)
      return {g,category:moreCategory(g),list:[g]}
    }
    return null
  }
  function event(e,list,category,format){
    const g=list.find(m=>m.id===route.market)||list.find(m=>!closed(m))||list[0]
    return {e,list,g,category,format}
  }
  function header(){
    const ctx=context(),bar=$('#eventBar')
    const active=!!ctx
    $('#app').classList.toggle('hasEvent',active)
    bar.hidden=!active
    if(!active){bar.innerHTML='';return}
    $('.mast').hidden=true
    const {g,category,list}=ctx,match=route.fixture==='mersey'
    const many=list?.length>1
    const marked=eventSaved(g)||(g.fast&&!!watchSeries()[seriesKey(g)])||(match?pitch.saved():many?list.some(m=>saved[m.id]):!!saved[g.id])
    const save=match?'pmSave':many?'dtSave':'watchPick:'+g.id
    const name=category==='elections'?'Elections':leagues[category]||moreShort[category]||labels[category]
    bar.innerHTML=`<button class="icon" data-action="back" aria-label="Go back">${icon('back')}</button>
      ${link(category,name+icon('next'),'dtCategory')}
      <button class="icon bookmark" data-action="${save}" aria-label="Save outcome" aria-pressed="${marked}">${icon('save')}</button>
      <button class="icon dtAvatar" data-action="go:profile" aria-label="Open profile">${icon('profile')}</button>`
  }
  function choices(g){
    return '<div class="dtSides">'+outcomes(g).map((label,i)=>{
      const offer=ask(g,i)
      return act('pick:'+g.id+':'+i,'<span>'+label+'</span><b>'+(offer?cents(offer.price):'Set limit')+'</b>','dtSide')
    }).join('')+'</div>'
  }
  function priceCell(g,i){
    const offer=ask(g,i),price=offer?cents(offer.price):'Limit'
    return `<button class="dtQuote" ${route.market===g.id&&selected(g)===i?'data-chosen="true"':''} data-action="pick:${g.id}:${i}" aria-label="Buy ${side(g,i)} on ${g.choice} ${price}">${price}</button>`
  }
  const tab=(key,label,on)=>`<button data-action="${key}" aria-pressed="${!!on}">${label}</button>`
  const desc=g=>g.storyId?g.question:g.choice
  const lineName=g=>detailText(desc(g))
  function closeSummary(g){
    // An exclusive midnight cutoff covers the previous calendar day.
    const cutoff=closeTime(g)
    if(g.id==='launch'&&cutoff%86400000===0)return (closed(g)?'Closed after ':'Through ')+when(cutoff-1)+' UTC'
    return (closed(g)?'Closed ':'Closes ')+when(cutoff,true)
  }
  function rows(list,focus){
    const labels=list.every(closed)?'<span></span><span class="dtResultLabel">Result</span>':'<span>Yes %</span><span>Buy Yes</span><span>Buy No</span>'
    return '<div class="dtDirectory"><div class="dtColumns"><span>Outcome</span>'+labels+'</div>'+
      list.map(m=>{
        const picked=m===focus
        const art=m.party||m.group==='control'?civicIcon(m):''
        const name=lineName(m)
        const inspect=`<button data-action="dtLine:${m.id}" class="dtInspect" aria-pressed="${picked}">${art}<span>${name} ${icon('next')}</span>${closed(m)?'':'<b>'+chance(m)+'%</b>'}</button>`
        return `<div class="dtLine${picked?' selected':''}">${inspect}${closed(m)?
          '<strong>'+(m.result?'Resolved '+m.result:'Awaiting result')+'</strong>':priceCell(m,0)+priceCell(m,1)}</div>`
      }).join('')+'</div>'
  }
  const selected=g=>Number.isInteger(route.bookSide)&&outcomes(g)[route.bookSide]?route.bookSide:0
  function book(g){
    const i=selected(g),offer=ask(g,i)
    return `<div class="dtDepth"><div class="dtTabs">${outcomes(g).map((s,j)=>tab('dtBook:'+j,s,j===i)).join('')}</div>
      ${depth(g,i)}
      <div class="dtBookFoot"><small>Size in shares</small>
        ${act('pick:'+g.id+':'+i,(offer?'Buy '+side(g,i)+' '+cents(offer.price):'Set limit for '+side(g,i))+icon('next'),'more')}</div></div>`
  }
  function content(g,list,focus){
    const bookOn=route.display==='book'
    const comparing=list.length>1&&!focus&&!bookOn
    const lines=comparing?list.filter(m=>!closed(m)):[g]
    const slot=lines.length===1?lines[0]:g
    const volume=comparing?list.reduce((n,m)=>n+m.volume,0):g.volume
    const name=list.length===1?'':comparing&&lines.length>1?'Chance of Yes':lineName(slot)
    const display=bookOn?book(g):slot.sides?oddsChart(slot):politicalChart(lines,selected(slot))
    return `<div class="dtViews"><div>${name?'<b>'+name+'</b>':''}<small>${detailValue(volume)} traded</small></div>
      <div class="dtTabs">${tab('dtView:chart','Chart',!bookOn)}${tab('dtView:book','Order book',bookOn)}</div></div>
      <div class="dtVisual">${display}</div>`
  }
  function rulesFor(g){
    return `<p>${detailText(g.rules)}</p><small>${detailText(g.source)}</small>`
  }
  function rulesBlock(g,list,focus){
    const all=list.length>1&&!focus
    const label=list.length>1?'Market rules':'How this settles'
    return `<details class="dtRules"><summary>${label}${icon('down')}</summary>${all?
      list.map(m=>'<b>'+detailText(m.choice)+'</b>'+rulesFor(m)).join(''):rulesFor(g)}</details>`
  }
  function simulator(g,list,focus){
    if(!focus&&list.length>1&&(g.storyId||g.eventId&&list.some(m=>m.cycle!==g.cycle))&&list.some(m=>!m.result)){
      return '<div class="dtTools">'+act('dtSim','Market simulator'+icon('next'),'more')+'</div>'
    }
    if(closed(g)&&g.result)return ''
    const action=g.eventId?'simCivic:'+g.id:g.seriesId?'mSim:'+g.seriesId:g.storyId?'wSim:'+g.id:g.kind?'previewClose:'+g.id:'sportPreview:'+g.id
    return `<div class="dtTools">${act(action,'Market simulator'+icon('next'),'more')}</div>`
  }
  function verdict(g,multi){
    const final=g.result
    return `<div class="dtVerdict"><small>${multi?lineName(g):'Trading closed'}</small>
      <strong>${final?'Resolved '+final:'Awaiting result'}</strong>
      <p>${final?detailText(g.seriesId?moreFor(g).final:g.final)||'Winning shares pay $1 each.':'Open orders have expired. Held shares await confirmation.'}</p></div>`
  }
  function page(){
    const {e,g,list,format}=context()
    const multi=list.length>1,done=closed(g),groups=e?.groups||[]
    const focus=multi&&(route.market===g.id||route.display==='book'||done)?g:null
    const scope=e&&(multi||groups.length>1)
    const titleText=detailText(scope?e.name:g.fixture?g.label:g.question)
    const graphic=g.fixture?'':g.eventId?civicImage(e):img(g)
    const labels=groups.length>1?'<div class="dtTabs dtGroups rail">'+groups.map(k=>tab('dtGroup:'+k.id,k.name,k.id===g.group)).join('')+'</div>':''
    const closeLabel=multi&&!focus&&list.some(m=>m.close!==g.close)?'Separate deadlines':
      closeSummary(g)
    const scoreboard=g.scoreboard&&!done&&now()>=g.eventAt?
      `<div class="dtScoreboard"><span>${g.topic}</span><b>${g.scoreboard.status}</b>
        ${g.sides.map((name,i)=>'<span>'+name+'</span><strong>'+g.scoreboard.scores[i]+'</strong>').join('')}</div>`:''
    const head=`<div class="dtTitle">${graphic}<h1>${titleText}</h1></div>
      <div class="dtMeta"><span>${closeLabel}</span><span>Demo</span></div>${scoreboard}${labels}`+
      (groups.length>1&&!multi?'<h2>'+detailText(g.question)+'</h2>':'')
    const hint=format==='deadline'?'Several dates can resolve Yes.':format==='independent'?'Each question settles separately.':''
    const compare=multi&&focus&&list.filter(m=>!closed(m)).length>1?act('dtCompare','Compare outcomes','more'):''
    const tools=multi&&(hint||compare)?'<div class="dtNote"><span>'+hint+'</span>'+compare+'</div>':''
    const winner=multi&&['single','range'].includes(format)&&list.every(m=>m.result)&&list.find(m=>m.result==='Yes')
    const primary=winner?'<div class="dtVerdict"><small>Final result</small><strong>'+lineName(winner)+'</strong></div>':
      done?verdict(g,multi):content(g,list,focus)
    const prices=multi?tools+rows(list,focus):done?'':choices(g)
    const receipt=fullReceipt(g,true)
    return `<section class="dtPage">${head}${primary}${prices}${detailPositions(g)}${receipt}${rulesBlock(g,list,focus)}${simulator(g,list,focus)}</section>`
  }
  function action(a,id,index){
    switch(a){
      case 'dtView':replace({display:id});break
      case 'dtLine':replace({market:id,bookSide:0});break
      case 'dtBook':replace({bookSide:+id});break
      case 'dtCompare':replace({market:null,display:'chart',bookSide:0});break
      case 'dtGroup':replace({group:id,market:null,display:'chart',bookSide:0});break
      case 'dtPosition':pitchPosition(get(id),+index);break
      case 'dtSim':{
        const {list}=context()
        show('Simulate a market',list.filter(m=>!m.result).map(m=>act((m.storyId?'wSim:':'simCivic:')+m.id,
          '<span>'+lineName(m)+'</span>'+icon('next'),'option')).join(''))
        break
      }
      case 'dtSave':{
        const {list}=context()
        show('Watchlist',eventSaveOption(list[0])+list.map(m=>act('watchPick:'+m.id,'<span>'+lineName(m)+'</span>'+(saved[m.id]?'Saved':icon('next')),'option')).join(''))
        break
      }
      default:return false
    }
    return true
  }
  return {page,header,action}
})()
