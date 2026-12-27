// The match winner chart compares three contracts. Orders and saves belong
// to the individual contract and side, even when browsing another line.
const pitch=(()=>{
  const groups={
    winner:'Match winner',totals:'Total goals',scoring:'Both teams to score',spreads:'Handicap',
    teamTotals:'Team goals',exact:'Exact score',first:'First to score',
    anytime:'Anytime goalscorer',playerGoals:'Player goals',contributions:'Goals and assists',
    halfWinner:'Half-time result',halfTotals:'First half goals',halfScoring:'Both teams to score in the first half',
    halfSpreads:'First half handicap',halfTeamTotals:'First half team goals',secondTotals:'Second half goals'
  }
  const sections=[
    ['Full match',['winner','totals','scoring','spreads','teamTotals','exact','first']],
    ['Players',['anytime','playerGoals','contributions']],
    ['By half',['secondTotals','halfWinner','halfTotals','halfScoring','halfSpreads','halfTeamTotals']]
  ]
  const fixture=()=>gameById('mersey')
  const contracts=()=>fixture().markets.filter(m=>!m.displayOnly)
  const groupLines=k=>contracts().filter(m=>m.group===k)
  const current=()=>contracts().find(m=>m.id===route.line)||get('merseyHome')
  const win=g=>g.group==='winner'
  const saveChoices=()=>win(current())&&!route.book?groupLines('winner'):[current()]
  const resolved=g=>!pendingMatch(g)&&closed(g)
  const sideName=(g,i)=>win(g)?(i?'No on '+g.choice:g.label):g.label+' / '+side(g,i)
  const formatVolume=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2})
  const myRows=rows=>rows.filter(p=>get(p.id)?.fixture==='mersey')
  const tab=(key,name,on)=>`<button data-action="${key}" aria-pressed="${!!on}">${name}</button>`
  function page(f){
    const g=current(),done=over(f),i=route.face===1?1:0
    const count=contracts().length
    const title=win(g)?groups.winner:g.group==='spreads'?groups.spreads:g.label
    const phase=matchPhase(f)
    const scoreboard=`<div class="pmScore">
      <div>${crest(f.a)}Liverpool</div>
      <div><strong>${score(f)||'vs'}</strong><small>Demo ${phase}</small></div>
      <div>${crest(f.b)}Everton</div>
    </div>`
    const heading=`<div class="pmHeading"><h1>${title}</h1>${act('pmMenu','All '+count+' markets'+icon('down'),'pmLink')}</div>`
    const picks=myRows(ledger.positions()),orders=myRows(ledger.orders())
    const activity=!done&&picks.length+orders.length?act('pmActivity',
      `<span>${picks.length===1&&!orders.length?sideName(get(picks[0].id),picks[0].index):picks.length?'Match picks'+(orders.length?' and orders':''):'Open orders'}</span>
      <span>${picks.length?net(picks.reduce((n,p)=>n+marketValue(p)-p.cost,0)):orders.length}${icon('next')}</span>`,'pmActivity'):''
    const rule=win(g)?'The score after 90 minutes plus stoppage time decides the winner. A level score pays Draw. Extra time and penalties do not count.':g.rules
    const rules=`<details class="pmRules"><summary>Market rules ${icon('down')}</summary><p>${rule}</p>
      <p>${g.source}</p></details>`
    const tools=`<div class="pmTools"><span>Simulated prices and results</span>${act('pmDemo','Match simulator'+icon('next'),'pmLink')}</div>`
    const body=closed(g)?result(g):panel(g,i)+table(g)
    const pending=matchPending()?'<p class="pmFinal">Full time. Trading is closed while the result is confirmed.</p>'+
      picks.map(p=>stat(sideName(get(p.id),p.index),qty(p.shares)+' shares')).join(''):''
    return scoreboard+activity+heading+body+pending+rules+(done&&!matchPending()?fullReceipt(g,true):'')+directory(g)+tools
  }

  function panel(g,i){
    const chart=!route.book, plot=win(g)?get('merseyWinner'):g
    const volume=chart&&win(g)?groupLines('winner').reduce((s,m)=>s+m.volume,0):g.volume
    return `<div class="pmViews"><span><b>${chart?win(g)?i?'No on '+g.choice+' '+chance(g,i)+'%':'Result chances':side(g,i):win(g)?g.choice+' '+side(g,i):side(g,i)}</b>${formatVolume.format(volume)} traded</span>
      <div class="pmTabs">${tab('pmPanel:chart','Chart',chart)}${tab('pmPanel:book','Order book',!chart)}</div></div>
      <div class="pmData">${chart?oddsChart(plot):orderBook(g,i)}</div>`
  }
  function orderBook(g,i){
    const choices=win(g)?groupLines('winner'):[g]
    const tabs=choices.length>1?`<div class="pmTabs">${choices.map(m=>tab('pmBook:'+m.id+':'+i,m.choice,m===g)).join('')}</div>`:''
    const best=ask(g,i)
    return `${tabs}<div class="pmBookBar"><div class="pmTabs">${g.sides.map((s,j)=>tab('pmBook:'+g.id+':'+j,s,i===j)).join('')}</div>
      ${act('pick:'+g.id+':'+i,(best?'Buy '+(win(g)?g.choice+' ':'')+(g.group==='spreads'?'':side(g,i)+' ')+cents(best.price):'Set limit')+icon('next'),'pmLink')}</div>
      ${depth(g,i)}<small>Size in shares</small>`
  }
  function buy(g,i,showSide=false){
    const offer=ask(g,i)
    const price=offer?cents(offer.price):'Limit'
    const label=(win(g)?g.choice:g.label)+' '+side(g,i)
    const name=side(g,i).replace(/^Liverpool /,'LIV ').replace(/^Everton /,'EVE ')
    return `<button class="pmBuy" aria-label="${offer?'Buy':'Set limit for'} ${label} ${price}" data-action="pick:${g.id}:${i}">${showSide?'<span>'+name+'</span>':''}${price}</button>`
  }
  function table(g){
    const three=win(g)
    const rows=three?groupLines('winner').map(m=>[m,0,m.choice]):g.sides.map((s,i)=>[g,i,s])
    return `<table class="pmLadder"><thead><tr><th>Outcome</th><th>Chance</th>${three?'<th>Buy Yes</th><th>Buy No</th>':'<th>Buy</th>'}</tr></thead>
      <tbody>${rows.map(([m,i,label])=>`<tr><th scope="row">${label}</th><td>${chance(m,i)}%</td><td>${buy(m,i)}</td>${three?'<td>'+buy(m,1)+'</td>':''}</tr>`).join('')}</tbody></table>`
  }
  function result(g){
    const text=resolved(g)?(win(g)?groupLines('winner').find(m=>m.result==='Yes')?.choice:g.result):'Awaiting result'
    return `<div class="pmResult"><small>${resolved(g)?'Resolved':'Trading closed'}</small><strong>${text}</strong></div>
      ${resolved(g)&&!win(g)?'<p class="pmFinal">'+g.final+'</p>':''}`
  }

  // Search the full directory or a single group without losing the active line.
  function searchSide(g,query,words){
    const score=query.match(/\b(\d+)\s*[-–:−]\s*(\d+)\b/)
    if(score&&(g.group!=='exact'||g.choice!==score[1]+'–'+score[2]))return -1
    const spread=query.match(/([+−-])\s*(\d+\.5)\b/)
    if(spread){
      const n=spread[1]==='+'?+spread[2]:-spread[2]
      const i=words.includes('everton')?1:0
      if(!['spreads','halfSpreads'].includes(g.group)||g.line!==(i?-n:n))return -1
      if(words.includes('half')&&g.group!=='halfSpreads')return -1
      return i
    }
    if(!matchTerms([groups[g.group],g.label,g.choice,g.player,g.team,...g.sides].join(' '),words))return -1
    return words.some(w=>['under','no','everton'].includes(w)&&searchText(g.sides[1]).startsWith(w))?1:0
  }
  // The label inspects a chart. Each price targets its own contract without
  // switching the chart, the order book or the saved side underneath.
  function listRow(m,i){
    const end=closed(m)
    const name=win(m)?m.choice:m.label
    const state=end?infoResult(m):side(m,i)+' '+chance(m,i)+'%'
    const label=act('pmLine:'+m.id+':'+i,`<span>${name}<small>${state}</small></span>${icon('next')}`,'pmInspect')
    return `<div class="pmQuote">${label}${end?'':buy(m,0,true)+buy(m,1,true)}</div>`
  }
  function categories(active,all){
    return `<div class="pmCategories" role="group" aria-label="Market categories">
      ${all?tab('pmCategory:all','All',active==='all'):''}
      ${sections.map(([name],i)=>tab('pmCategory:'+i,name,active===String(i))).join('')}
    </div>`
  }
  function listing(active,query='',omit=null){
    const words=searchText(query).split(' ')
    // Keep single team names scoped to the line within this fixture.
    const match=query&&words.length>1?marketMatcher(query):null
    const keys=active==='all'?sections.flatMap(([,keys])=>keys):sections[active][1]
    return keys.map(key=>{
      const items=groupLines(key)
        .filter(m=>m!==omit&&!(omit&&win(omit)&&win(m)))
        .map(m=>[m,query?(match?.(m)?.index??searchSide(m,query,words)):0]).filter(([,i])=>i>=0)
        .sort(([a],[b])=>Number(closed(a))-Number(closed(b)))
      if(!items.length)return ''
      const rows=items.map(([m,i])=>listRow(m,i)).join('')
      const heading=`<span>${groups[key]}</span><small>${items.length}</small>`
      if(!omit)return `<section><h3>${heading}</h3>${rows}</section>`
      if(items.length===1)return rows
      return `<details class="pmGroup"><summary>${heading}${icon('down')}</summary>${rows}</details>`
    }).join('')||'<p class="pmEmpty">No matching markets. Try a player name or a score.</p>'
  }
  function directory(g){
    // On a closed detail, separate other markets' live offers from the result.
    if(closed(g))return `<div class="pmCategories" role="group" aria-label="Browse other markets">
      ${sections.map(([name],i)=>act('pmMenu:'+i,name+icon('down'))).join('')}</div>`
    const active=route.pmCategory??String(sections.findIndex(([,keys])=>keys.includes(g.group)))
    return `<section class="pmOther" aria-label="Other markets">${categories(active,false)}
      <div class="pmList">${listing(active,'',g)}</div></section>`
  }
  function menu(active='all'){
    show('All '+contracts().length+' markets',`<div class="pmFind">
      <label>${icon('search')}<input type="search" placeholder="Find a market, player or score" aria-label="Search markets in this match"></label>
      ${categories(active,true)}</div><div class="pmList">${listing(active)}</div>`)
    sheet.className='pmMenu'
    $('.pmFind input').oninput=()=>filterMarkets(sheet.dataset.pmCategory)
    sheet.dataset.pmCategory=active
  }
  function filterMarkets(active){
    const inMenu=sheet.classList.contains('pmMenu')&&sheet.open
    const root=inMenu?sheet:$('.pmOther')
    if(inMenu){
      sheet.dataset.pmCategory=active
      sheet.scrollTop=0
    }else route.pmCategory=active
    root.querySelectorAll('.pmCategories button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.action==='pmCategory:'+active))
    const query=inMenu?root.querySelector('.pmFind input').value.trim():''
    root.querySelector('.pmList').innerHTML=listing(active,query,inMenu?null:current())
  }
  function activity(){
    const picks=myRows(ledger.positions()),orders=myRows(ledger.orders())
    if(picks.length===1&&!orders.length)return pitchPosition(get(picks[0].id),picks[0].index)
    show('Your match',picks.map(p=>act('pmPick:'+p.id+':'+p.index,
      `<span>${sideName(get(p.id),p.index)}</span>${net(marketValue(p)-p.cost)}${icon('next')}`,'pmRow')).join('')+
      (orders.length?'<h3>Open orders</h3>'+orders.map(o=>`<div class="pmRow"><span>${sideName(get(o.id),o.index)}<small>${o.mode==='buy'?'Buy':o.stop?'Stop sell':'Sell'} at ${o.limit}¢</small></span>
      ${act('cancel:'+o.key,'Cancel order','pmLink')}</div>`).join(''):''))
  }
  function manageChoice(){
    show('Watchlist',eventSaveOption(current())+saveChoices().map(m=>{
      const old=saved[m.id]
      return '<h3>'+m.label+'</h3>'+m.sides.map((s,i)=>act('watch:'+m.id+':'+i,
        '<span>'+s+'</span>'+(old?.index===i?'Remove saved'+icon('check'):
        closed(m)?infoResult(m):chance(m,i)+'%'),'pmRow')).join('')
    }).join(''))
  }
  function infoResult(m){
    return resolved(m)?'Final '+m.result:'Closed'
  }
  function simulate(){
    show('Match simulator',`<p>This offline demo uses the market types and player names from Polymarket’s Everton vs Liverpool match. The fixture order, odds, score, fills and results are simulated.</p>`+
      (matchPending()?act('finishSport:merseyWinner','Confirm results and settle','pmRow'):over(fixture())?'<p>Full time. See your results in the portfolio.</p>':
      (!demoClock.secondHalf?act('secondHalf','Advance to 63 minutes','pmRow'):'')+
      act('pmFinish','Advance to full time','pmRow'))+
      act('demo','Demo settings','pmRow'))
  }
  function action(a,id,index){
    switch(a){
      case 'pmMenu':menu(id);break
      case 'pmCategory':filterMarkets(id);break
      case 'pmSave':manageChoice();break
      case 'pmLine':replace({line:id,book:false,face:Number(index)||0,pmCategory:null});break
      case 'pmBook':replace({line:id,book:true,face:+index});break
      case 'pmPanel':replace({book:id==='book'});break
      case 'pmPick':pitchPosition(get(id),+index);break
      case 'pmActivity':activity();break
      case 'pmDemo':simulate();break
      case 'pmFinish':
        demoClock.merseyPending=true
        saveClock()
        ledger.settle()
        replace({})
        break
      default:return false
    }
    return true
  }
  return {page,action,saved:()=>saveChoices().some(m=>!!saved[m.id])}
})()
