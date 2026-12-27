const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const path=require('node:path')
function demo(storage=new Map()){
  const ctx=vm.createContext({document:{querySelector:()=>({})},replace:()=>{},localStorage:{
    getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)
  }})
  for(const file of ['media/snapshot','markets','football','discover','rounds','ledger','political-events','world-events','more-events','more']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,file+'.js'),'utf8'),ctx)
  }
  return vm.runInContext('({get,ledger,closed,chance,moreEvents,moreAdvance,moreData,moreMain,moreNav,moreNames,moreByCategory,round,settleSport})',ctx)
}
test('pinned destinations keep their order on reload and leave all core destinations accessible',()=>{
  const store=new Map()
  demo(store).moreData({pins:['weather','finance']})
  assert.deepEqual([...demo(store).moreNav()],['all','weather','finance','sports','crypto','politics','world','more'])
})
test('every category has a tradable event with a working settlement',()=>{
  const {moreNames}=demo()
  assert.equal(Object.keys(moreNames).length,11)
  for(const id of Object.keys(moreNames)){
    const {moreByCategory,moreAdvance,ledger:l}=demo()
    const g=moreByCategory(id)[0].list[0]
    const purchase=l.execute(l.quote(g,0,500))
    assert.ok(purchase.shares>0,id)
    moreAdvance(g,4)
    assert.equal(l.positions().length,0,id)
    assert.equal(l.balance(),12500-purchase.cost+(g.result==='Yes'?purchase.shares:0),id)
  }
})
test('exclusive outcomes have coherent odds before and after updates and a single winner',()=>{
  const {moreEvents,moreAdvance,chance}=demo()
  for(const e of Object.values(moreEvents)){
    if(e.list.length===1||e.independent)continue
    const total=()=>e.list.reduce((sum,g)=>sum+chance(g),0)
    assert.equal(total(),100,e.id)
    moreAdvance(e.list[0],1)
    assert.equal(total(),100,e.id)
    moreAdvance(e.list[0],4)
    assert.equal(e.list.filter(g=>g.result==='Yes').length,1,e.id)
  }
})
test('observations lock impossible ranges, limits expire at close, and only settlement credits the payout once',()=>{
  const store=new Map()
  const {ledger:l,get,moreAdvance}=demo(store)
  const g=get('more-mumbai25-2'),low=get('more-mumbai25-0')
  assert.equal(l.execute(l.quote(g,0,1000)).shares,2475)
  assert.ok(l.execute(l.quote(g,0,500,'buy',1)).cost>0)
  const old=l.quote(low,0,500)
  moreAdvance(g,1)
  assert.ok(l.execute(old).error)
  assert.ok(l.quote(low,1,500).error)
  assert.ok(!l.quote(g,0,500).error)
  moreAdvance(g,2)
  assert.equal(l.orders().length,0)
  assert.equal(l.balance(),11500)
  moreAdvance(g,3)
  assert.equal(g.result,null)
  assert.equal(l.balance(),11500)
  moreAdvance(g,4)
  assert.equal(l.balance(),13975)
  const restart=demo(store)
  restart.ledger.settle()
  assert.equal(restart.ledger.balance(),13975)
})
test('a spoken phrase closes independently, and multiple phrases can pay',()=>{
  const {moreEvents,moreAdvance,moreMain,closed,ledger:l}=demo()
  const call=moreEvents.call,[ai,china,tariffs]=call.list
  const buys=[ai,china].map(g=>l.execute(l.quote(g,0,500)))
  moreAdvance(china,1)
  assert.ok(closed(china))
  assert.ok(!closed(tariffs)&&!closed(moreMain(call)))
  assert.equal(l.balance(),11500)
  moreAdvance(china,4)
  assert.equal(l.balance(),11500+buys[0].shares+buys[1].shares)
  assert.equal(tariffs.result,'No')
})
test('a future fixture can settle without advancing a Bitcoin round',()=>{
  const store=new Map()
  const {get,round,ledger:l,settleSport,closed}=demo(store)
  const btc=round(),winner=get('manchesterWinner')
  for(const g of [btc,winner])assert.ok(l.execute(l.quote(g,0,500)).shares>0)
  settleSport(winner)
  assert.ok(closed(winner)&&!closed(btc))
  const restart=demo(store)
  restart.ledger.settle()
  assert.deepEqual([...restart.ledger.positions()].map(h=>h.id),[btc.id])
  assert.equal(restart.ledger.balance(),l.balance())
})
