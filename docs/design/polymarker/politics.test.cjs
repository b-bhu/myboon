// node --test docs/design/polymarker/*.test.cjs
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')

function harness(storage=new Map()){
  const ctx=vm.createContext({
    document:{querySelector:()=>({})},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}
  })
  for(const script of ['media/snapshot','media','markets','football','discover','rounds','ledger','political-events','politics']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,script+'.js'),'utf8'),ctx)
  }
  return vm.runInContext('({ledger,get,closed,civicAdvance,civicEvents,chance,discoverPolitics,civicSenate,civicCount,civicCountryLine,civicElectionCard,civicIcon})',ctx)
}

test('India winner and majority resolve together only after verification, once across reload',()=>{
  const storage=new Map()
  const {get,ledger:l,civicAdvance:step,closed}=harness(storage)
  const unity=get('civ-india-winner-1'),majority=get('civ-india-majority-0')
  const ticket=l.execute(l.quote(unity,0,1000))
  assert.equal(ticket.shares,3000)
  assert.equal(l.execute(l.quote(majority,1,500)).cost,500)
  const reserved=l.execute(l.quote(unity,1,1000,'buy',5))
  assert.equal(reserved.status,'open')
  step(unity,1)
  assert.equal(closed(majority),false)
  step(unity,2)
  assert.equal(closed(majority),true)
  assert.equal(l.orders().length,0)
  assert.equal(l.balance(),11000)
  for(const stage of [3,4]){
    step(unity,stage)
    assert.equal(l.balance(),11000)
    assert.equal(unity.result,null)
    assert.ok(l.quote(unity,0,100).error)
  }
  const next=harness(storage)
  next.civicAdvance(next.get(unity.id),5)
  assert.equal(next.ledger.balance(),14000)
  assert.equal(next.ledger.positions().length,0)
  const restored=harness(storage)
  restored.ledger.settle()
  assert.equal(restored.ledger.balance(),14000)
  assert.equal(restored.ledger.history().filter(h=>h.mode==='settle').length,2)
})

test('skipping settlement matches a limit during voting and releases any unfilled order at close',()=>{
  const {get,ledger:l,civicAdvance:step}=harness()
  const front=get('civ-india-winner-0')
  const order=l.execute(l.quote(front,0,500,'buy',40))
  assert.equal(order.status,'open')
  step(front,5)
  assert.equal(l.history()[0].status,'lost')
  assert.equal(l.history()[1].status,'filled')
  assert.equal(l.balance(),12500-l.history()[1].cost)
})

test('separate bills and dates stay tradeable after another contract settles',()=>{
  const {get,ledger:l,civicAdvance:step,closed}=harness()
  for(const key of ['civ-policy-laws','civ-leader-date']){
    const a=get(key+'-0'),b=get(key+'-1')
    assert.equal(l.execute(l.quote(b,0,100)).status,'filled')
    step(a,5)
    assert.equal(closed(b),false)
    assert.ok(!l.quote(b,1,100).error)
    assert.ok(l.positions().some(p=>p.id===b.id))
  }
})

test('every exclusive race and range has one winner and coherent opening and voting prices',()=>{
  const {civicEvents, chance,civicAdvance}=harness()
  for(const e of Object.values(civicEvents).filter(e=>e.election)){
    for(const stage of [0,1,5]){
      civicAdvance(e.groups[0].list[0],stage)
      for(const {format,list} of e.groups.filter(k=>['single','range'].includes(k.format))){
        assert.equal(list.reduce((sum,g)=>sum+chance(g,0),0),100,e.id+' '+format)
        if(stage===5)assert.equal(list.filter(g=>g.result==='Yes').length,1)
      }
    }
  }
})

test('a resignation in March closes June too, refunds its limits and rejects old quotes',()=>{
  const {get,ledger:l,civicAdvance:step,closed}=harness()
  const [jan,mar,jun]=[0,1,2].map(i=>get('civ-leader-date-'+i))
  const earlier=l.execute(l.quote(jun,0,1000))
  const limit=l.execute(l.quote(jun,1,500,'buy',1))
  assert.equal(limit.status,'open')
  const stale=l.quote(jun,0,500)
  step(mar,3)
  assert.ok(closed(jun))
  assert.ok(l.execute(stale).error)
  assert.equal(l.orders().length,0)
  assert.equal(l.balance(),12500-earlier.cost)
  step(mar,5)
  assert.equal(jan.result,'No')
  assert.equal(mar.result,'Yes')
  assert.equal(jun.result,'Yes')
  assert.equal(l.balance(),12500+earlier.profit)
  assert.ok(l.quote(jun,0,1000).error)
})

test('Senate control previews open the race, stay independent of the budget vote and settle together',()=>{
  const {get,ledger,civicAdvance,discoverPolitics,civicSenate,civicCount}=harness()
  const republican=get('civ-midterms-control-0'),democrat=get('civ-midterms-control-1')
  for(const view of [discoverPolitics,civicSenate]){
    assert.match(view(),/data-action="race:midterms"/)
    assert.match(view(),/Republicans[^]*56%/)
    assert.doesNotMatch(view(),/data-action="pick:/)
  }
  assert.match(civicSenate(),/Democrats[^]*44%/)
  assert.equal(ledger.execute(ledger.quote(democrat,0,500)).status,'filled')
  civicAdvance(democrat,1)
  assert.match(discoverPolitics(),/Democrats[^]*53%/)
  civicAdvance(democrat,2)
  assert.match(civicCount(democrat),/13 uncalled/)
  assert.match(discoverPolitics(),/Counting/)
  assert.equal(ledger.positions().length,1)
  civicAdvance(democrat,5)
  assert.match(discoverPolitics(),/Democrats won/)
  assert.match(civicSenate(),/Democrats[^]*Won/)
  assert.equal(republican.result,'No')
  assert.equal(democrat.result,'Yes')
  assert.equal(ledger.history()[0].status,'won')
  assert.equal(get('politics').result,null)
})

test('around-the-world rows open the exact binary market and switch to result labels',()=>{
  const {get,civicCountryLine,civicAdvance}=harness()
  for(const id of ['civ-brazil-runoff-0','civ-budget-vote-0','civ-confidence-vote-0']){
    const g=get(id)
    assert.ok(civicCountryLine(g).includes('data-action="read:'+id+'"'))
    assert.ok(civicCountryLine(g).includes(g.question))
    civicAdvance(g,2)
    assert.match(civicCountryLine(g),/Pending/)
    civicAdvance(g,5)
    assert.ok(civicCountryLine(g).includes('Result</small>'+g.result))
  }
})

test('Civic previews use matching event media, keeping missing and candidate art distinct',()=>{
  const {get,civicEvents,discoverPolitics,civicSenate,civicElectionCard,civicCountryLine,civicIcon}=harness()
  for(const page of [discoverPolitics(),civicSenate()]){
    assert.match(page,/src="media\/midterms\.png"/)
    assert.match(page,/<span>US<\/span>/)
  }
  assert.match(civicCountryLine(get('civ-brazil-runoff-0')),/src="media\/brazil\.png"/)
  assert.match(civicCountryLine(get('civ-budget-vote-0')),/src="media\/budget\.jpg"/)
  const uk=civicCountryLine(get('civ-confidence-vote-0'))
  assert.doesNotMatch(uk,/<img/)
  assert.match(uk,/<span>GB<\/span>/)
  const elections=civicElectionCard(Object.values(civicEvents))
  assert.doesNotMatch(elections,/<img/)
  assert.match(elections,/civicTab:elections/)
  assert.match(elections,/<time>Jan 28<\/time>India general election/)
  for(const name of ['midterms','brazil','france','uk','india']){
    const tiles=civicEvents[name].groups[0].list.map(civicIcon)
    assert.equal(new Set(tiles).size,tiles.length)
    for(const tile of tiles)assert.doesNotMatch(tile,/<img/)
  }
})
