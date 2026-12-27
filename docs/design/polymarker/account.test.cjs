// Run with node --test docs/design/polymarker/*.test.cjs
const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path')
function demo(store=new Map()){
  const ctx=vm.createContext({document:{querySelector:()=>({})},localStorage:{
    getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)
  }})
  const files=['media/snapshot','markets','football','discover','rounds','ledger','trade','political-events','world-events','world',
    'more-events','more','account','account-flow','updates','research']
  for(const file of files)vm.runInContext(fs.readFileSync(path.join(__dirname,file+'.js'),'utf8'),ctx)
  vm.runInContext('function replace(){}; jumpClock(base+156000)',ctx)
  return vm.runInContext(`({ledger,get,round,accountSnapshot,accountFlow,payoffs,fullReceipt,settleSport,moreAdvance,civicAdvance,
    advanceFastFeed,jumpClock,base,checkTriggers,matchTerms,searchText,alertText,updateDigest,updateBaseline,demoClock,catalog,closed,outcomes,secondHalf})`,ctx)
}
test('A collectible award is not spendable before collection, and collection never duplicates profit',()=>{
  const store=new Map()
  const {ledger,get,accountSnapshot,settleSport,demoClock,fullReceipt}=demo(store)
  demoClock.manualCollect=true
  const market=get('merseyHome')
  const buy=ledger.execute(ledger.quote(market,0,1000))
  settleSport(market)
  const before=accountSnapshot()
  assert.equal(before.collectible,buy.shares)
  assert.equal(before.cash,11500)
  assert.equal(before.total,before.cash+buy.shares)
  assert.match(fullReceipt(market),/Ready to collect/)
  assert.doesNotMatch(fullReceipt(market),/Payout credited/)
  const next=demo(store),key=next.ledger.claims()[0].key
  next.ledger.collect(key)
  assert.ok(next.ledger.collect(key).error)
  assert.equal(next.accountSnapshot().total,before.total)
  assert.equal(next.accountSnapshot().profit,before.profit)
  assert.equal(next.accountSnapshot().collectible,0)
  assert.equal(next.ledger.balance(),before.total)
  assert.match(next.fullReceipt(next.get(market.id)),/Payout credited/)
})
test('A pending withdrawal leaves cash alone and unsuccessful attempts remain below the successful retry',()=>{
  const {ledger,accountFlow,demoClock}=demo()
  ledger.transfer(2500,false,'a')
  demoClock.transfers=[{key:'b',status:'pending',after:1}]
  assert.equal(accountFlow.pending().key,'b')
  assert.equal(ledger.balance(),15000)
  demoClock.transfers[0].status='failed'
  ledger.transfer(1000,true,'c')
  ledger.transfer(1000,true,'c')
  assert.equal(ledger.balance(),14000)
  assert.deepEqual(Array.from(accountFlow.activity(),h=>h.key),['c','b','a'])
  demoClock.access='guest'
  assert.equal(accountFlow.signedOut(),true)
  assert.doesNotMatch(accountFlow.signedOutProfile(),/140|Available|\$/)
})
test('BTC hedge nets each possible payoff against the full $35 cost',()=>{
  const {round,ledger:l,payoffs}=demo(),g=round()
  assert.equal(l.execute(l.quote(g,0,2500)).shares,3586)
  const hedge=l.quote(g,1,1000)
  assert.equal(hedge.profit,2000)
  assert.deepEqual([...payoffs(g,hedge)].map(n=>n.min),[86,-500])
  l.execute(hedge)
  assert.deepEqual([...payoffs(g)].map(n=>n.max),[86,-500])
})
test('every open demo outcome shows both its potential profit and its downside',()=>{
  const {catalog,closed,ledger:l,payoffs,outcomes}=demo()
  for(const g of catalog.filter(m=>!closed(m)))for(const [i,s] of outcomes(g).entries()){
    const q=l.quote(g,i,500),rows=payoffs(g,q)
    assert.ok(rows.some(n=>n.min===-q.cost),g.id+s)
    assert.ok(rows.some(n=>n.max===q.profit),g.id+s)
  }
})
test('a resting sale locks inventory, survives reload, and can be cancelled without changing cash',()=>{
  const store=new Map(),{get,ledger:l,accountSnapshot}=demo(store),g=get('merseyWinner')
  const buy=l.execute(l.quote(g,0,5000)),before=accountSnapshot()
  const sale=l.execute(l.quote(g,0,1000,'sell',99))
  assert.equal(sale.status,'open')
  assert.deepEqual(accountSnapshot(),before)
  assert.ok(l.quote(g,0,buy.shares,'sell').error)
  const next=demo(store).ledger
  assert.equal(next.available(g.id,0),buy.shares-1000)
  next.cancel(sale.key)
  assert.equal(next.available(g.id,0),buy.shares)
  assert.equal(next.balance(),7500)
})
test('the next match quote automatically fills a sell above its minimum and only once',()=>{
  const {get,ledger:l,secondHalf,settleSport}=demo(),g=get('merseyWinner')
  const buy=l.execute(l.quote(g,0,2500))
  assert.equal(l.execute(l.quote(g,0,1000,'sell',75)).status,'open')
  secondHalf()
  l.settle()
  assert.equal(l.orders().length,0)
  assert.equal(l.balance(),10762)
  assert.equal(l.available(g.id,0),buy.shares-1000)
  settleSport(g)
  assert.equal(l.balance(),10762+buy.shares-1000)
})
test('unmatched exit expires before payout, and match net includes a previous partial sale',()=>{
  const {get,ledger:l,settleSport,fullReceipt,accountSnapshot}=demo(),g=get('merseyWinner')
  const buy=l.execute(l.quote(g,0,5000))
  l.execute(l.quote(g,0,Math.floor(buy.shares/2),'sell'))
  const rest=l.available(g.id,0)
  l.execute(l.quote(g,0,rest,'sell',99))
  settleSport(g)
  assert.equal(l.balance(),13438)
  assert.equal(l.orders().length,0)
  assert.equal(accountSnapshot().realized,938)
  assert.match(fullReceipt(g),/Full match net.*\+\$9\.38/)
  assert.doesNotMatch(fullReceipt(g),/NaN/)
})
test('reservations count once and deposits never increase profit',()=>{
  const {get,ledger:l,accountSnapshot}=demo()
  const o=l.execute(l.quote(get('merseyWinner'),0,1000,'buy',20))
  assert.equal(accountSnapshot().reserved,1000)
  assert.equal(accountSnapshot().total,12500)
  l.add(5000)
  l.cancel(o.key)
  assert.equal(accountSnapshot().total,17500)
  assert.equal(accountSnapshot().profit,0)
})
test('No alert follows the owned side, and a read marker resets the change baseline',()=>{
  const {get,ledger:l,demoClock,civicAdvance,updateBaseline,updateDigest,alertText}=demo()
  const g=get('civ-india-winner-1')
  l.execute(l.quote(g,1,500))
  demoClock.politics={alerts:{[g.id]:{index:1,value:60,up:false}}}
  updateBaseline(true)
  civicAdvance(g,1)
  const {changes,hits}=updateDigest()
  assert.equal(hits.length,1)
  assert.equal(changes[0].n-changes[0].before,-16)
  assert.match(alertText(g),/Reached · No ≤ 60%/)
  updateBaseline(true)
  assert.equal(updateDigest().count,0)
})
test('search accepts punctuation and line aliases',()=>{
  const {matchTerms,searchText}=demo()
  for(const [term,label] of [['US-India trade','US–India trade talks'],['Liverpool vs. Everton','Liverpool vs Everton'],
    ['Liverpool BTTS','Liverpool vs Everton · Both teams to score'],['O2.5','Over 2.5']]){
    assert.ok(matchTerms(label,searchText(term).split(' ')),term)
  }
})
test('watching, skipping and reopening a BTC round produce identical limit fills, alerts and payouts',()=>{
  for(const path of ['watch','skip','reload']){
    const store=new Map()
    let d=demo(store)
    const g=d.round()
    d.ledger.execute(d.ledger.quote(g,0,2500))
    const sell=d.ledger.execute(d.ledger.quote(g,0,1793,'sell',72))
    assert.equal(sell.status,'open')
    const a={price:true,value:98435,up:true,index:0,armedAt:d.base+156000}
    if(path==='reload')d=demo(store)
    d.demoClock.general={alerts:{[g.id]:a}}
    if(path==='watch'){
      for(let i=157;i<300;i++){
        d.jumpClock(d.base+i*1000)
        d.advanceFastFeed()
        d.checkTriggers()
      }
    }
    d.jumpClock(g.end+5000)
    d.advanceFastFeed()
    d.checkTriggers()
    assert.ok(a.hit>=98435)
    const sale=d.ledger.history().find(h=>h.mode==='sell'&&h.status==='filled')
    assert.equal(sale.cost,1331)
    assert.equal(d.ledger.balance(),13124)
    assert.equal(d.ledger.orders().length,0)
    assert.equal(d.ledger.positions().length,0)
  }
})
test('stop exits use executable bids after a gap, and release the remainder on a partial fill',()=>{
  const {get,ledger:l,secondHalf}=demo()
  const g=get('merseyGoals')
  const buy=l.execute(l.quote(g,0,1000))
  assert.ok(l.quote(g,0,buy.shares,'sell',60,true).error)
  const exit=l.execute(l.quote(g,0,buy.shares,'sell',50,true))
  assert.equal(exit.status,'open')
  assert.equal(l.available(g.id,0),0)
  g.sizes[0][0]=20
  secondHalf()
  const trade=l.history()[0]
  assert.equal(trade.status,'partial')
  assert.equal(trade.mode,'sell')
  assert.equal(trade.shares,300)
  assert.equal(trade.cost,109)
  assert.equal(l.available(g.id,0),buy.shares-300)
  assert.equal(l.orders().length,0)
})

test('Withdrawals protect reserved cash and transfers never count as trading profit',()=>{
  const store=new Map(),{ledger:l,accountSnapshot,get}=demo(store)
  l.execute(l.quote(get('merseyHome'),0,1000))
  const order=l.execute(l.quote(get('merseyGoals'),0,500,'buy',10))
  const before=accountSnapshot()
  assert.equal(before.reserved,500)
  for(const amount of [0,-1,0.5,NaN,before.cash+1])assert.ok(l.transfer(amount,true).error)
  assert.deepEqual(accountSnapshot(),before)
  l.transfer(before.cash,true)
  assert.equal(l.balance(),0)
  l.add(1000)
  assert.equal(accountSnapshot().profit,before.profit)
  assert.equal(accountSnapshot().today,before.today)
  l.cancel(order.key)
  const saved=demo(store).ledger
  assert.equal(saved.balance(),1500)
  assert.deepEqual(Array.from(saved.activity(),h=>h.status|| (h.withdraw?'withdraw':'deposit')),
    ['cancelled','deposit','withdraw','open','filled'])
  assert.equal(saved.history().length,3)
  saved.reset()
  assert.equal(saved.activity().length,0)
})
