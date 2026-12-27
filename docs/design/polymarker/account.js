// All calculations use ledger cents. Displayed marks are estimates, not executable bids.
const totalOf=(rows,key)=>rows.reduce((sum,h)=>sum+(h[key]||0),0)
const isFill=h=>['filled','partial'].includes(h.status)
const isSale=h=>h.mode==='sell'&&isFill(h)
const marketValue=p=>Math.round(p.shares*chance(get(p.id),p.index)/100)
function accountSnapshot(){
  const held=ledger.positions(),cash=ledger.balance(),reserved=totalOf(ledger.orders(),'cost')
  const marked=held.reduce((n,p)=>n+marketValue(p),0),realized=totalOf(ledger.history(),'profit')
  const open=marked-totalOf(held,'cost'),profit=open+realized
  // A confirmed award is part of account value, but cannot fund an order until collected.
  const collectible=totalOf(ledger.claims(),'cost')
  return {cash,reserved,marked,collectible,total:cash+reserved+marked+collectible,open,realized,profit,today:profit-(demoClock.openingProfit||0)}
}
function accountHeader(){
  const a=accountSnapshot()
  return `<button class="statement" data-action="accountInfo" aria-haspopup="dialog">
    <span class="accountHead"><span><small>Account value in pUSD ${icon('next')}</small><strong>${money(a.total)}</strong></span>
      <span><small>Total P&amp;L</small>${net(a.profit)}</span></span>
    <span class="accountBar" aria-hidden="true">${['cash','reserved','marked','collectible'].map(k=>`<i style="flex:${a[k]}"></i>`).join('')}</span>
    <span class="accountAmounts"><span>Available<b>${money(a.cash)}</b></span><span>Reserved<b>${money(a.reserved)}</b></span><span>Positions<b>${money(a.marked)}</b></span></span>
  </button>`
}
function accountInfo(){
  const a=accountSnapshot()
  show('Account value',stat('Available cash',money(a.cash))+stat('Reserved for buy orders',money(a.reserved))+
    stat('Estimated position value',money(a.marked))+(a.collectible?stat('Ready to collect',money(a.collectible)):'')+stat('Total',money(a.total))+
    '<p>Positions use the latest probability, including the last quote while a result is pending. Shares locked for sale still count. Cashing out depends on bids and fees.</p>'+
    stat('Realized',net(a.realized))+stat('Unrealized',net(a.open))+stat('Total profit or loss',net(a.profit))+
    stat('This demo day',net(a.today))+'<p>Transfers do not change profit. Awards count toward account value at resolution and become available when credited.</p>'+accountFlow.settingsButton())
}
function cashSheet(withdraw,resume,requested){
  if(!accountFlow.gate(()=>cashSheet(withdraw,resume,requested),withdraw?'withdraw':'deposit'))return
  if(accountFlow.pending())return accountFlow.transferDetail(accountFlow.pending().key,resume)
  const verb=withdraw?'Withdraw':'Deposit'
  const cash=ledger.balance()
  show(verb+' pUSD',`<p>${withdraw?'Move available pUSD back to your demo wallet.':'Add demo funds to your Polymarket balance.'} No real money moves.</p>
    <form class="cashForm">
      <label for="cashAmount">Amount in pUSD</label>
      <input id="cashAmount" inputmode="decimal" placeholder="0.00" autocomplete="off" maxlength="10">
      <div>${[1000,2500,5000,withdraw?cash:10000].map((n,i)=>`<button type="button" data-cents="${n}" ${withdraw&&n>cash?'disabled':''}>${withdraw&&i===3?'Max':'$'+n/100}</button>`).join('')}</div>
      ${stat('Available now',money(cash))}
      <output aria-live="polite"></output>
      <button type="submit" class="cta primary" disabled>${verb}</button>
    </form>`)
  const form=$('.cashForm'),input=form.querySelector('input'),submit=form.querySelector('[type=submit]')
  if(requested>cash&&!withdraw){
    input.value=((requested-cash)/100).toFixed(2)
    form.querySelector('label').textContent='Amount needed for your order in pUSD'
    preview()
  }
  function preview(){
    const amount=/^\d+(?:\.\d{0,2})?$/.test(input.value)?Math.round(Number(input.value)*100):0
    const next=cash+(withdraw?-amount:amount)
    const error=!amount?'Enter an amount with up to two decimals.':next<0?'Amount exceeds available cash.':next>100000000?'Choose a smaller deposit.':''
    form.querySelector('output').textContent=!input.value?'':error||'Available after transfer '+money(next)
    submit.disabled=!!error
    submit.textContent='Review '+verb.toLowerCase()+(error?'':' of '+money(amount))
    return error?0:amount
  }
  input.oninput=preview
  form.querySelectorAll('[data-cents]').forEach(btn=>btn.onclick=()=>{
    input.value=(Number(btn.dataset.cents)/100).toFixed(2)
    preview()
  })
  form.onsubmit=e=>{
    e.preventDefault()
    const amount=preview()
    if(!amount)return
    accountFlow.review(amount,withdraw,resume)
  }
}
const eventKey=g=>g.fixture?'match:'+g.fixture:g.storyId?'world:'+g.storyId:g.eventId?'politics:'+g.eventId:g.seriesId?'series:'+g.seriesId:g.id
const eventName=g=>g.fixture?gameById(g.fixture).name:g.storyId?worldOf(g).name:g.eventId?civicName(g):g.seriesId?moreFor(g).name:title(g)
const sameEvent=(g,h)=>eventKey(get(h.id))===eventKey(g)
const eventHistory=g=>ledger.history().filter(h=>sameEvent(g,h))
const orderDesc=o=>o.mode==='sell'?qty(o.shares)+' shares locked':money(o.cost)+' reserved'
function fastStatus(g){
  const pos=ledger.positions().some(h=>h.id===g.id)
  const waiting=ledger.orders().some(h=>h.id===g.id)
  return pos?(waiting?'Filled + waiting':'Filled'):'Waiting'
}
// Enumerate possible final scores up to the highest threshold in this demo.
// Include an independent shot-on-target outcome for the player market.
function footballCases(f){
  const list=[]
  const max=f.id==='mersey'?10:6
  for(let a=liveGame(f,day)?1:0;a<=max;a++)for(let b=0;b<=max;b++)for(const shot of [0,1]){
    const goals=a+b
    const picks={Winner:a===b?1:a>b?0:2,Spread:a-b>=2?0:1,Scoring:a&&b?0:1,
      LowGoals:goals>=2?0:1,Goals:goals>=3?0:1,HighGoals:goals>=4?0:1,Player:shot}
    list.push(m=>m.resolveSide?m.resolveSide(a,b):picks[m.id.slice(f.id.length)])
  }
  return list
}
function possibleCases(g,positions){
  if(g.fixture==='mersey'){
    const markets=[g,...positions.map(p=>get(p.id))]
    const player=markets.find(m=>m.player)
    if(player){
      // A score cannot tell us who scored or assisted. Do not project
      // joint player/score payoffs without linked player results.
      if(markets.some(m=>m.player!==player.player))return []
      const cases=[]
      for(let goals=player.minGoals;goals<=3;goals++)for(let assists=player.minAssists;assists<=3;assists++){
        cases.push(m=>m.resolvePlayer(goals,assists))
      }
      return cases
    }
  }
  if(g.fixture)return footballCases(gameById(g.fixture))
  if(g.seriesId&&moreFor(g).list.length>1&&!moreFor(g).independent)return moreFor(g).list.filter(m=>m.later!==0||!moreStage(m)).map(win=>m=>m===win?0:1)
  const ids=[...new Set([g.id,...positions.map(p=>p.id)])]
  if(ids.length===1)return outcomes(g).map((_,i)=>()=>i)
  // Binary contracts may resolve independently. Filter impossible joint outcomes.
  const markets=ids.map(get),cases=[]
  const groups=g.eventId?civicEvents[g.eventId].groups:[]
  for(let bits=0;bits<2**ids.length;bits++){
    const pick=m=>bits>>ids.indexOf(m.id)&1
    if(groups.some(k=>{
      const subset=k.list.filter(m=>markets.includes(m))
      const wins=subset.filter(m=>!pick(m))
      if(k.format==='deadline')return wins.some(m=>subset.some(n=>n.close>m.close&&pick(n)))
      return ['single','range'].includes(k.format)&&(wins.length>1||(!wins.length&&subset.length===k.list.length))
    }))continue
    if(g.eventId==='india'){
      const [winner,majority,seats]=groups
      const permits=(m,i)=>!markets.includes(m)||pick(m)===i
      const possible=winner.list.some((w,j)=>winner.list.every(m=>permits(m,m===w?0:1))&&
        seats.list.some((s,n)=>seats.list.every(m=>permits(m,m===s?0:1))&&[0,1].some(i=>
          permits(majority.list[0],i)&&(n===3?j===1&&!i:n===2?j===1||i:j!==1||i))))
      if(!possible)continue
    }
    if(g.storyId==='deal'){
      const wins=id=>ids.includes(id)?!pick(get(id)):get(id)?.result==='Yes'
      const loses=id=>ids.includes(id)?!!pick(get(id)):get(id)?.result==='No'
      if(wins('w-sign')&&loses('w-march'))continue
    }
    if(markets.some(m=>m.seriesId&&moreClosed(m)&&pick(m)!==(m.later===100?0:1)))continue
    cases.push(pick)
  }
  return cases
}
function payoffs(g,q){
  const list=ledger.positions().filter(h=>sameEvent(g,h))
  let base=totalOf(eventHistory(g),'profit')-totalOf(list,'cost')
  if(q){
    const direction=q.mode==='buy'?1:-1
    base-=q.cost*direction
    list.push({id:q.id,index:q.index,shares:q.shares*direction})
  }
  const cases=possibleCases(g,list)
  const exclusive=g.seriesId&&!moreFor(g).independent&&moreFor(g).list.length>1?moreFor(g).list:
    g.eventId&&['single','range'].includes(civicGroup(g).format)&&list.some(p=>p.id!==g.id&&civicList(g).includes(get(p.id)))?civicList(g):null
  const labels=exclusive?exclusive.map(m=>m.choice):outcomes(g)
  return labels.map((label,i)=>{
    const nets=cases.filter(pick=>exclusive?pick(exclusive[i])===0:pick(g)===i)
      .map(pick=>list.reduce((n,p)=>n+(pick(get(p.id))===p.index?p.shares:0),base))
    return nets.length?{label,min:Math.min(...nets),max:Math.max(...nets)}:null
  }).filter(Boolean)
}
function payoffView(g,q){
  const cases=payoffs(g,q),range=cases.some(c=>c.min!==c.max)
  if(!cases.length)return '<p>These picks depend on different players or match results. Check each position for its payout.</p>'
  const pending=ledger.orders().filter(o=>sameEvent(g,o)).length
  return `<div class="payoffs"><b>${g.fast?'Round':g.fixture?'Match':'Event'} net ${q?.stop?'at trigger estimate':q?'if filled':'at settlement'}</b>
    ${cases.map(r=>stat(r.label,net(r.min)+(r.min!==r.max?' to '+net(r.max):''))).join('')}
    <small>Includes ${q?'this order, ':''}all fills, fees and earlier sales.${range?' Ranges depend on other outcomes.':''}${pending?' Other waiting orders excluded.':''}</small></div>`
}
function fullReceipt(g,inline=false){
  const rows=eventHistory(g)
  const settled=rows.filter(h=>h.mode==='settle'),sold=rows.filter(isSale)
  const claims=settled.filter(h=>h.status==='redeemable')
  const credited=totalOf(settled,'cost')-totalOf(claims,'cost')
  const expired=rows.filter(h=>h.status==='expired')
  if(!settled.length&&!sold.length&&!expired.length)return ''
  const open=ledger.positions().some(h=>sameEvent(g,h))
  return `<div class="roundReceipt"><small>${inline?'Your trades':eventName(g)}</small>
    ${credited?stat('Payout credited',money(credited)):settled.length&&!claims.length?stat('Payout',money(0)):''}
    ${claims.length?stat('Ready to collect',money(totalOf(claims,'cost')))+act('afClaim:'+claims[0].key,'Review payout'+icon('next'),'more'):''}
    ${sold.length?stat('Sale proceeds',money(totalOf(sold,'cost')))+ (settled.length?stat('Net on earlier sales',net(totalOf(sold,'profit'))):''):''}
    ${settled.length&&sold.length?stat('Net on settled shares',net(totalOf(settled,'profit'))):''}
    ${expired.map(h=>stat('Expired '+(h.mode==='sell'?'sell':'buy')+' released',h.mode==='sell'?qty(h.shares)+' shares':money(h.cost))).join('')}
    ${stat(open?'Realized so far':g.fast?'Full round net':g.fixture?'Full match net':sold.length?'Net including sales':'Net profit or loss',net(totalOf(rows,'profit')))}
    <details><summary>Trade breakdown</summary>${rows.filter(h=>isFill(h)||h.mode==='settle').reverse().map(h=>stat(`${h.mode==='settle'?h.split?'Split payout':h.status:h.mode} ${[...new Set([get(h.id).label||get(h.id).choice,side(get(h.id),h.index)].filter(Boolean))].join(' ')} (${qty(h.shares)} shares)`,money(h.cost))).join('')}${stat('Fees already included',money(totalOf(rows,'fee')))}</details>
    <div class="pair"><span>Balance ${money(ledger.balance())}</span>${act('activity','History'+icon('next'),'more')}</div></div>`
}
function positionSummary(positions){
  const items=uniqueEvents(positions).filter(g=>!closed(g))
  return items.length?`<details class="disclosure"><summary>Net by outcome ${icon('down')}</summary>${items.map(g=>`<h3>${eventName(g)}</h3>`+payoffView(g)).join('')}</details>`:''
}
function uniqueEvents(rows){
  const seen=new Set()
  return rows.map(h=>get(h.id)).filter(g=>g&&!seen.has(eventKey(g))&&seen.add(eventKey(g)))
}
function recentReceipts(history){
  const resolved=uniqueEvents(history.filter(h=>h.mode==='settle'))
  return resolved.length?section('Results')+resolved.map(g=>`<details class="resultRow"><summary>${eventName(g)} ${net(totalOf(eventHistory(g),'profit'))} ${icon('down')}</summary>${fullReceipt(g)}</details>`).join('')+section('Activity'):''
}
