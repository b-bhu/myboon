// Demo money and share amounts are integer hundredths throughout the ledger.
const qty=n=>(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const money=n=>(n<0?'−':'')+'$'+qty(Math.abs(n))
const net=n=>`<b class="${n<0?'fall':'up'}">${n>0?'+':''}${money(n)}</b>`
const cents=n=>+n.toFixed(2)+'¢'
const ask=(g,i)=>ledger.book(g,i).asks[0]
const bid=(g,i)=>ledger.book(g,i).bids[0]
const stat=(label,value)=>`<div class="pair"><span>${label}</span><strong>${value}</strong></div>`
const held=(g,i)=>ledger.positions().find(p=>p.id===g.id&&p.index===i)
function openMarket(g,news=false,bookSide=0){
  if(!g||!outcomes(g)[bookSide])return notify('This outcome is no longer available.')
  if(g.seriesId)return openSeries(g,undefined,bookSide)
  if(g.storyId)return worldOpenMarket(g,undefined,bookSide)
  if(g.eventId)return openCivic(g,false,bookSide)
  if(g.fast)return showRound(g,true,bookSide)
  if(g.fixture)return go('game',g.fixture,{line:g.id,face:bookSide,bookSide})
  go('market',null,{market:g.id,news,bookSide})
}
function outcomeArt(g,i){
  const name=side(g,i)
  if(name==='Draw')return '<span class="tieMark" aria-hidden="true">=</span>'
  if(g.sport||g.id==='cricket')return participantImage(g,name,'thumb')
  if(!g.fixture)return img(g)
  const f=gameById(g.fixture)
  if(name.startsWith(clubs[f.a]))return crest(f.a)
  if(name.startsWith(clubs[f.b]))return crest(f.b)
  return mark(f.league)
}
const descriptor=(g,i)=>g.seriesId?side(g,i)+' · '+(moreFor(g).list.length===1?moreFor(g).filter:g.choice):g.storyId?side(g,i)+' · '+g.choice:g.eventId?side(g,i)+' · '+(g.group==='laws'?'Bill signed':civicList(g).length>1?g.choice:civicGroup(g).name):g.fast?g.asset+' '+side(g,i):g.label==='Match winner'&&side(g,i)!=='Draw'?side(g,i)+' to win':side(g,i)
function depth(g,i){
  const {asks,bids}=ledger.book(g,i)
  return `<div class="depth"><small>Bid size</small><small>Sell at</small><small>Buy at</small><small>Ask size</small>
    ${Array.from({length:Math.max(asks.length,bids.length)},(_,j)=>{
      const a=asks[j],b=bids[j]
      return `<span>${b?.size??'–'}</span><b>${b?cents(b.price):'–'}</b><b>${a?cents(a.price):'–'}</b><span>${a?.size??'–'}</span>`
    }).join('')}</div>`
}
function gamePage(f){
  const g=f.markets.find(m=>m.id===route.line)||f.markets[0]
  const goals=f.markets.filter(m=>m.id.endsWith('Goals')).sort((a,b)=>a.label.localeCompare(b.label))
  const main=f.markets.filter(m=>!goals.includes(m)||m.id===f.id+'Goals')
  const names=[main.length>4?'Winner':'Match winner','Goals','Both score','Handicap','Player']
  const tabs=main.map((m,i)=>act('line:'+m.id,names[i],g===m||goals.includes(g)&&i===1?'on':'')).join('')
  const extra=goals.includes(g)&&goals.length>1?
    `<div class="goalLines">Total goals${goals.map(m=>act('line:'+m.id,m.label.slice(-3),g===m?'selected':'')).join('')}</div>`:
    g.id.endsWith('Player')?`<h3 class="playerProp">${detailText(g.label)}</h3>`:''
  return '<div class="scoreboard">'+matchHeader(f)+'</div><div class="segments matchTabs">'+tabs+'</div>'+extra+details.page()
}
function tradeTitle(g,i){
  return `<div class="ticketName">${outcomeArt(g,i)}<div><strong>${descriptor(g,i)}</strong>
    <small>${title(g)}${g.label==='Match winner'?' · 90 min + stoppage time':''}</small></div></div>`
}
function positionCard(p){
  const g=get(p.id),free=ledger.available(p.id,p.index),exit=ledger.quote(g,p.index,free,'sell')
  const available=!exit.error
  const sellButton=free&&!closed(g)?act(`sell:${p.id}:${p.index}`,'Sell','track'):''
  const link=act('watchOpen:'+p.id+':'+p.index,tradeTitle(g,p.index),'holdingTitle')
  return `<article class="holding" ${g.fast?'data-position="'+p.id+'" data-outcome="'+p.index+'"':''}>${link}<div class="positionStats">
    <span>Shares<b>${qty(p.shares)}</b></span><span>Paid<b>${money(p.cost)}</b></span><span>Avg. incl. fee<b>${cents(p.cost*100/p.shares)}</b></span></div>
    ${(g.seriesId||g.eventId||g.storyId)&&!closed(g)?civicSince(g,p):''}
    ${stat('Est. value · '+chance(g,p.index)+'%',money(marketValue(p))+' '+net(marketValue(p)-p.cost))}
    ${free<p.shares?stat('Locked for sale',qty(p.shares-free)+' shares'):''}
    ${available?stat(exit.partial||free<p.shares?'Sell '+qty(exit.shares)+' shares now':'If you sell now',money(exit.payout)+' '+net(exit.profit))+
      `<small class="exitNote">Buyers offer ${cents(exit.average)} per share on average. Proceeds include a ${money(exit.fee)} sale fee.</small>`:!free||closed(g)?'':stat('Sell value','No bids available')}
    <div class="holdingFoot"><span>${closed(g)?'Awaiting result':'If correct'} · ${money(p.shares)}</span>
    ${sellButton}</div></article>`
}
function orderCard(o){
  return `<article class="holding">${act('watchOpen:'+o.id+':'+o.index,tradeTitle(get(o.id),o.index),'holdingTitle')}
    ${stat(o.stop?'Waiting · stop sell':o.mode==='sell'?'Waiting · limit sell':'Waiting · limit buy',`${qty(o.shares)} shares at ${o.limit}¢`)}
    <div class="holdingFoot"><span>${orderDesc(o)}</span>${act('cancel:'+o.key,'Cancel order','track')}</div></article>`
}
function activityDate(h,g){
  if(h.mode==='settle')return when(h.time,!!g.fast)
  if(h.status==='expired'){
    if(g.storyId)return when(worldDecision(g))
    if(g.seriesId||g.eventId||g.fixture)return civicDay(g)
    if(g.kind&&demoClock.resolved?.[g.id])return when(closeTime(g))
  }
  return when(h.time,!!g.fast)
}
function historyRow(h){
  const g=get(h.id)
  const text=({redeemable:'Ready to collect',won:h.split?'Split payout':'Won',lost:'Lost',expired:'Expired',open:h.stop?'Stop sell':h.mode==='sell'?'Limit sell':'Limit buy',cancelled:'Cancelled'})[h.status]||
    (h.status==='partial'?'Partial fill':h.mode==='sell'?h.stop?'Stop sold':'Sold':'Bought')
  const release=h.released?money(h.released)+(h.reserved?' released':' unspent'):''
  return act(receipts.actionFor(h),`<span><strong>${text} / ${side(g,h.index)}</strong><small>${detailText(title(g))}</small>
    <small>${activityDate(h,g)} / ${qty(h.shares)} shares</small>${release?`<small>${release}</small>`:''}</span>
    <span>${h.mode==='sell'&&!isFill(h)?h.limit+'¢':money(h.cost)}${h.profit!=null?`<small>${net(h.profit)} net</small>`:''}</span>`,'activity')
}
function profileMarket(h){
  const g=get(h.id)
  const name=g.fixture?eventName(g):g.eventId&&civicList(g).length>1&&!g.choice.endsWith('?')?civicName(g):
    g.seriesId&&moreFor(g).list.length>1?moreFor(g).name:g.question
  const pick=pickName(g,h.index)
  let line=pick
  if(g.fixture&&g.label&&!g.label.includes(pick)&&g.group!=='winner'){
    line=/^Total goals/i.test(g.label)?pick+' goals':pick+' on '+g.label
  }
  return `<span class="pfArt">${g.fast?coinIcon(g.asset):outcomeArt(g,h.index)}</span>
    <span class="pfName"><strong>${detailText(name)}</strong><small>${detailText(line)}</small></span>`
}
function profilePosition(p){
  const g=get(p.id),value=marketValue(p),pending=closed(g)
  const locked=p.shares-ledger.available(p.id,p.index)
  const average=cents(p.cost*100/p.shares)
  const action=pending?'watchOpen:'+p.id+':'+p.index:'dtPosition:'+p.id+':'+p.index
  return `<article class="pfRow" ${g.fast?'data-position="'+p.id+'" data-outcome="'+p.index+'"':''}>
    <button data-action="${action}" class="pfMain">${profileMarket(p)}
      <span class="pfValue">${money(value)}${net(value-p.cost)}</span></button>
    <div class="pfInfo"><span>${qty(p.shares)} shares</span><span>Entry ${average} → ${cents(chance(g,p.index))}</span></div>
    <div class="pfLinks">${act('watchOpen:'+p.id+':'+p.index,'View market'+icon('next'))}
      ${pending?'<span>Awaiting result</span>':locked===p.shares?act('panel:orders','Shares locked'+icon('next')):
        act(action,'Manage'+icon('next'))}</div></article>`
}
function profileOrder(o){
  const kind=o.stop?'Stop sell':o.mode==='sell'?'Limit sell':'Limit buy'
  return `<article class="pfRow">
    <button class="pfMain" data-action="watchOpen:${o.id}:${o.index}">${profileMarket(o)}<span class="pfValue">${o.limit}¢<small>${kind}</small></span></button>
    <div class="pfInfo"><span>${qty(o.shares)} shares</span><span>${orderDesc(o)}</span></div>
    <div class="pfLinks">${act('watchOpen:'+o.id+':'+o.index,'View market'+icon('next'))}${act('cancel:'+o.key,'Cancel order')}</div></article>`
}
function profileActivity(h){
  if(h.tradeCount!=null&&h.key&&typeof accountFlow!=='undefined')return accountFlow.transferRow(h)
  if(h.tradeCount!=null)return `<div class="pfMain pfTransfer"><span class="pfName"><strong>${h.withdraw?'Withdrawal':'Deposit'}</strong><small>${when(h.time)} in demo pUSD</small></span>
    <span class="pfValue">${h.withdraw?'−':'+'}${money(h.cents)}</span></div>`
  const g=get(h.id),sale=h.mode==='sell',fill=isFill(h)
  const active=h.status==='open'&&ledger.orders().some(o=>o.key===h.key)
  const amount=sale&&!fill?qty(h.shares)+' sh':money(h.cost)
  const status={redeemable:'Ready to collect',won:h.split?'Split payout credited':'Payout credited',lost:'Lost',open:active?'Open order':'Order placed',cancelled:'Cancelled',expired:'Expired'}[h.status]||
    (h.status==='partial'?'Partially filled':sale?'Sold':'Bought')
  const note=h.status==='open'?(sale?'locked':'reserved'):['cancelled','expired'].includes(h.status)?'released':''
  const price=h.limit?' at '+h.limit+'¢':''
  const extra=h.released?'<small>'+money(h.released)+(h.reserved?' released':' unspent')+'</small>':''
  return act(h.ordinal?'receipt:'+h.ordinal:receipts.actionFor(h),`<span class="pfMain">${profileMarket(h)}
    <span class="pfValue">${amount}${note?'<small>'+note+'</small>':h.profit!=null?net(h.profit):''}</span></span>
    <span class="pfInfo"><span>${status}${price}${extra}</span><span>${activityDate(h,g)}</span></span>`,'pfActivity')

}
function portfolio(){
  if(typeof accountFlow!=='undefined'&&accountFlow.signedOut())return accountFlow.signedOutProfile()
  const history=typeof accountFlow!=='undefined'?accountFlow.activity():ledger.activity(),positions=ledger.positions(),orders=ledger.orders().sort((a,b)=>Number(b.key===route.target)-Number(a.key===route.target))
  const mode=route.panel||(positions.length?'positions':orders.length?'orders':history.length?'history':'positions')
  const tabs={positions:'Positions',orders:'Orders',history:'History'}
  const rows={positions,orders,history}
  const renderRow={positions:profilePosition,orders:profileOrder,history:profileActivity}
  const empty={positions:['No open positions','Once you buy a side, you can track its value or sell shares here.'],
    orders:['No open orders','Unfilled limit orders will appear here.'],
    history:['No activity yet','Trades, payouts and transfers will appear here.']}
  const list=(mode==='history'?receipts.grouped(history):rows[mode]).map(renderRow[mode]).join('')
  return `<section class="pfPage">${accountHeader()}
    <div class="pfActions">${act('cash:deposit',icon('pfArrow')+'Deposit')}
      <button data-action="cash:withdraw" ${ledger.balance()?'':'disabled'}>${icon('pfArrow')}Withdraw</button></div>
    ${typeof accountFlow!=='undefined'?accountFlow.banner():''}
    <div class="pfTabs">${Object.entries(tabs).map(([k,name])=>`<button aria-pressed="${mode===k}" data-action="panel:${k}">${name}${rows[k].length&&k!=='history'?'<small>'+rows[k].length+'</small>':''}</button>`).join('')}</div>
    ${list?(mode==='history'?detailText(recentReceipts(ledger.history())):'')+list:
      `<div class="pfEmpty"><h2>${empty[mode][0]}</h2><p>${empty[mode][1]}</p>${link('all','Discover markets'+icon('next'))}</div>`}
    ${mode==='positions'?detailText(positionSummary(positions)):''}
  </section>`
}
function tradeAction(action,id,index,b){
  if(['cancel','release'].includes(action)&&!accountFlow.gate(()=>tradeAction('cancel',id),'cancel'))return
  switch(action){
    case 'sell':return pitchTicket(get(id),Number(index),'sell')
    case 'accountInfo':return accountInfo()
    case 'cash':return cashSheet(id==='withdraw')
    case 'panel':return replace({panel:id})
    case 'viewOrders':return go('portfolio',null,{panel:'orders'})
    case 'funds':if(typeof accountFlow!=='undefined')return accountFlow.deposit()
      return show('Add demo funds',`<p>These funds are simulated. You currently have ${money(ledger.balance())} available.</p>`+
      [25,100,500].map(n=>act(`add:${n}:${action}`,`Add $${n} in demo cash`+icon('plus'),'option')).join(''))
    case 'add':{
      const result=ledger.add(+id*100)
      if(result.error)return show('Demo balance',`<p>${result.error}</p>`)
      render()
      sheet.close()
      return notify(`Added $${id} in demo cash`)
    }
    case 'cancel':{
      const order=ledger.orders().find(o=>o.key===id)
      if(!order)return notify('This order is no longer open.')
      show('Cancel order?','<div class="pfMain">'+profileMarket(order)+'</div>'+
        stat(order.mode==='sell'?'Shares to unlock':'Funds to release',order.mode==='sell'?qty(order.shares):money(order.cost))+
        stat('Limit price',cents(order.limit))+act('release:'+id,'Cancel order','cta primary')+act('close','Keep order','text'))
      holdConfirm.bind(sheet.querySelector('[data-action^="release:"]'),'Cancel order',()=>{
        if(rehearsal.paused())return rehearsal.blocked()
        if(!accountFlow.gate(()=>tradeAction('cancel',id),'cancel'))return
        const result=ledger.cancel(id)
        sheet.close()
        render()
        notify(result.error||'Order cancelled')
      })
      return
    }
  }
}
