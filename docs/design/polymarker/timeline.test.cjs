const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')

function demo(){
  const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8')
  const ctx=vm.createContext({document:{querySelector:()=>({})},localStorage:{getItem:()=>null,setItem(){}}})
  ctx.window=ctx
  const run=code=>vm.runInContext(code,ctx)
  for(const [,file] of read('indx.html').matchAll(/<script defer src="([^"]+)"/g)){
    const code=read(file)
    run(file==='browse.js'?code.slice(0,code.indexOf('let route=')):code)
  }
  run(`let route={id:'profile',panel:'history'}
    jumpClock(base+156000)
    updateBaseline()
    const g=get('merseyGoals')
    const buy=(n,i=1,limit=null)=>ledger.execute(ledger.quote(g,i,n,'buy',limit))
    const receipt=n=>{
      const log=ledger.history()
      return receipts.view(log[log.length-n],n,log)
    }`)
  return run
}

test('A read placement becomes one unread cancellation and keeps both receipts',()=>{
  const run=demo()
  run(`const a=buy(500,1,10)
    const item=updateDigest().fills[0]
    markUpdate(item.key)
    ledger.transfer(2500)
    ledger.cancel(a.key)`)
  assert.equal(run("updateDigest().items.filter(x=>x.kind==='order').length"),1)
  assert.equal(run('updateDigest().fills[0].status'),'cancelled')
  assert.equal(run('updateDigest().fills[0].key'),run('item.key'))
  const profile=run('portfolio()')
  assert.equal((profile.match(/class="pfActivity"/g)||[]).length,1)
  assert.match(profile,/receipt:2/)
  assert.match(profile,/Deposit/)
  const last=run('receipt(2)')
  assert.match(last,/Order placed[\s\S]*receipt:1[\s\S]*Order cancelled[\s\S]*Funds released/)
  assert.match(run('receipt(1)'),/receipt:2/)
})

test('Partial crossing order shows unspent cash without inventing a reservation',()=>{
  const run=demo()
  run("ledger.execute(ledger.quote(get('merseyAway'),0,1000,'buy',13))")
  const view=run('receipt(1)')
  assert.match(view,/Spend up to \$10\.00/)
  assert.match(view,/Partial fill/)
  assert.match(view,/\$9\.21 stayed in your balance/)
  assert.doesNotMatch(view,/reserved|Funds released|NaN/)
})

test('Settlement links only fills from the same outcome since the last complete sale',()=>{
  const run=demo()
  run(`const a=buy(250)
    ledger.execute(ledger.quote(g,1,a.shares,'sell'))
    buy(300)
    buy(400)
    buy(120,0)
    demoClock.manualCollect=true
    demoClock.resolved={merseyWinner:true}
    ledger.settle()`)
  const ordinal=run("const claim=ledger.claims()[0]; Number(receipts.actionFor(claim).split(':')[1])")
  const position=run('receipt('+ordinal+')')
  assert.match(position,/Position activity/)
  assert.match(position,/receipt:3/)
  assert.match(position,/receipt:4/)
  assert.doesNotMatch(position,/receipt:[125]"/)
  assert.doesNotMatch(run('receipt(1)'),/Position settled/)
  assert.match(run('receipt(3)'),new RegExp('receipt:'+ordinal))
  run('ledger.collect(claim.key)')
  assert.match(run('receipt('+ordinal+')'),/Ready to collect[\s\S]*Payout collected/)
})
