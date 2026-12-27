const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')

function demo(){
  const ctx=vm.createContext({
    document:{querySelector:()=>({})},
    localStorage:{getItem:()=>null,setItem(){}}
  })
  for(const name of ['media/snapshot','markets','football','discover','rounds','ledger','ticket-controls']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,name+'.js'),'utf8'),ctx)
  }
  return vm.runInContext("({g:get('merseyAway'),ledger,ticketControls})",ctx)
}

test('Execution preview uses only the quoted levels and never spends the fee on shares',()=>{
  const {g,ledger,ticketControls:t}=demo()
  const book=ledger.book(g,0)
  const q=ledger.quote(g,0,1000,'buy',14)
  const levels=t.breakdown(book,q)
  assert.equal(q.partial,true)
  assert.equal(levels.length,2)
  assert.equal(levels[0].price,13)
  assert.equal(levels[0].used,600)
  assert.equal(levels[1].price,14)
  assert.equal(levels[1].used,500)
  const gross=levels.reduce((n,row)=>n+row.used*row.price,0)/100
  assert.equal(gross+q.fee,q.cost)
  assert.equal(q.unspent,851)
  assert.equal(t.breakdown(book,ledger.quote(g,0,1000,'buy',10)).length,0)
  assert.equal(t.breakdown(book,ledger.quote(g,0,0)).length,0)
})

test('A sale consumes actual bids, with an unsold remainder below the sell limit',()=>{
  const {g,ledger,ticketControls:t}=demo()
  const buy=ledger.execute(ledger.quote(g,0,1000))
  const bids=ledger.book(g,0)
  const sell=ledger.quote(g,0,buy.shares,'sell',10)
  const levels=t.breakdown(bids,sell)
  assert.equal(levels.length,2)
  assert.equal(levels.reduce((n,l)=>n+l.used,0),sell.shares)
  assert.equal(sell.amount-sell.shares,200)
  assert.equal(levels.reduce((n,l)=>n+l.used*l.price,0)/sell.shares,sell.average)
  assert.equal(t.breakdown(bids,ledger.quote(g,0,buy.shares,'sell'))[2].used,200)
  ledger.execute(sell)
  assert.equal(ledger.book(g,0).bids[0].price,8)
})

test('Sell slider uses free shares and matches the ticket presets after a reservation',()=>{
  const {g,ledger,ticketControls:t}=demo()
  const buy=ledger.execute(ledger.quote(g,0,1000))
  ledger.execute(ledger.quote(g,0,301,'sell',95))
  const max=ledger.available(g.id,0)
  assert.equal(max,buy.shares-301)
  for(const pct of [0,25,50,75,100])assert.equal(t.sharesFor(pct,max),Math.floor(max*pct/100))
  assert.equal(t.sharesFor(107,max),max)
  assert.equal(t.sharesFor(-1,max),0)
})
