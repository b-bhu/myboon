// Offline checks for the mock's preview-to-detail boundary.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')

function catalog(){
  const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8')
  const ctx=vm.createContext({
    document:{querySelector:()=>({})},
    localStorage:{getItem:()=>null,setItem:()=>{}}
  })
  const run=source=>vm.runInContext(source,ctx)
  ctx.window=ctx
  for(const [,name] of read('indx.html').matchAll(/<script defer src="([^"]+)"/g)){
    const code=read(name)
    // Keep the route renderers; omit the browser's history and event initialization.
    run(name==='browse.js'?code.slice(0,code.indexOf('let route=')):code)
  }
  run("let route={id:'all'};jumpClock(base+156000);updateBaseline()")
  return run
}

test('Discover groups distinct fixtures and opens details from every slide',()=>{
  const run=catalog()
  const home=run('discover()')
  const actions=[...home.matchAll(/data-action="game:([^"]+)"/g)].map(m=>m[1])
  assert.deepEqual(actions,['derby','mersey','spurs'])
  assert.equal((home.match(/aria-label="Show featured market/g)||[]).length,4)
  for(const action of ['read:fm-BTC-60-','read:launch','read:fed','race:midterms','go:epl'])assert.ok(home.includes(action))
  assert.doesNotMatch(home,/data-action="pick:/)
  const tomorrow=run('day=1;discover()')
  assert.doesNotMatch(tomorrow,/game:(mersey|derby|spurs)/)
  assert.match(tomorrow,/game:manchester/)
  assert.doesNotMatch(tomorrow,/class="playing"/)
})
test('Sports, league fixtures and Politics are browse-only until a market is opened',()=>{
  const run=catalog()
  for(const id of ['sports','epl','ucl','cricket','tennis','football','politics']){
    assert.doesNotMatch(run(`route={id:'${id}'}; page()`),/data-action="(pick:|confirm")/)
  }
  const live=run("route={id:'sports',sport:'live'};page()")
  for(const market of ['match-cricket','match-tennis','match-basketball'])assert.ok(live.includes('read:'+market))
  assert.match(live,/game:mersey/)
  assert.doesNotMatch(live,/game:spurs|Starting soon/)
  assert.match(run("route={id:'politics'};page()"),/civicTab:elections/)
})
test('A simulated sports settlement pays only the selected winning contract',()=>{
  const run=catalog()
  run("const match=get('match-cricket');function replace(){}")
  assert.equal(run("ledger.execute(ledger.quote(match,0,500)).status"),'filled')
  assert.equal(run("ledger.execute(ledger.quote(match,1,500)).status"),'filled')
  run('settleSport(match)')
  assert.equal(run('closed(match)'),true)
  assert.equal(run('ledger.positions().length'),0)
  assert.equal(run("ledger.history().filter(h=>h.status==='won').length"),1)
  assert.equal(run("ledger.history().filter(h=>h.status==='lost').length"),1)
})

test('Archived Polymarket images are offline and unknown records have a text fallback',()=>{
  const run=catalog()
  const data=run('gammaSamples')
  for(const e of Object.values(data)){
    for(const record of [e,...e.teams]){
      if(!record.file)continue
      assert.match(record.file,/^media\/[a-zA-Z0-9-]+\.(jpg|png|webp)$/)
      assert.ok(fs.statSync(path.join(__dirname,record.file)).size>0)
      assert.ok((record.logo||record.image).startsWith('https://'))
    }
  }
  assert.match(run("sampleImage('unknown','GB')"),/>GB<\/span>/)
  assert.doesNotMatch(run("sampleImage('unknown','GB')"),/<img/)
  assert.match(run("storyPreview(get('launch'))"),/media\/launch.png/)
  assert.equal(run("get('launch').question"),data.launch.title)
  assert.equal(run("get('cricket').question"),data.cricket.title)
})
test('Participant logos follow the team even if team order changes; draw stays neutral',()=>{
  const run=catalog()
  for(const key of ['cricket','match-cricket','match-tennis']){
    run(`gammaSamples['${key}'].teams.reverse()`)
    const g=run(`get('${key}')`)
    for(const [index,side] of g.sides.entries()){
      const preview=run(`outcomeArt(get('${key}'),${index})`)
      if(side==='Draw')assert.doesNotMatch(preview,/<img/)
      else assert.ok(preview.includes(run(`gammaSamples['${key}'].teams.find(t=>t.name==='${side}').file`)))
    }
  }
  run("teamMedia.get(100005).file=null")
  assert.match(run('crest(3)'),/>ARS<\/span>/)
  assert.doesNotMatch(run('crest(3)'),/<img/)
})


test('Match comparison uses the three separate contracts and never assumes a feed',()=>{
  const run=catalog()
  const body=run("route={id:'game',fixture:'mersey'};page()")
  assert.match(body,/All 221 markets/)
  assert.doesNotMatch(body,/·|•|Timeline|possession|pick:merseyWinner/i)
  for(const id of ['Home','Draw','Away'])for(const side of [0,1]){
    assert.ok(body.includes('data-action="pick:mersey'+id+':'+side+'"'))
  }
  const missing=run("gameById('mersey').updates={};page()")
  assert.doesNotMatch(missing,/1 – 0|Half-time|Live [0-9]/)
  assert.match(missing,/>vs</)
  const book=run("route.book=true;route.line='merseyHome';route.face=1;page()")
  assert.match(book,/Buy Liverpool No 33¢/)
  assert.match(book,/data-action="pick:merseyHome:1"/)
})
test('Every Liverpool market has a detail, with no buy prices after trading closes',()=>{
  const run=catalog()
  const counts=run(`route={id:'game',fixture:'mersey'}
    const lines=gameById('mersey').markets.filter(m=>!m.displayOnly)
    let active=0
    for(const m of lines){
      route.line=m.id
      const html=page()
      if(/NaN|undefined|·|•/.test(html))throw Error(m.id)
      if(closed(m)){
        if(html.includes('data-action="pick:'))throw Error(m.id)
        continue
      }
      active++
      for(const index of [0,1]){
        if(!html.includes('data-action="pick:'+m.id+':'+index+'"'))throw Error(m.id)
        if(ledger.quote(m,index,1000).error)throw Error(m.id)
      }
    }
    ;[lines.length,active]`)
  assert.deepEqual([...counts],[221,186])
})
test('Full time expires orders before the result, credits winners once and keeps independent sides',()=>{
  const run=catalog()
  run(`route={id:'game',fixture:'mersey'}
    const buy=(id,index,limit=null)=>ledger.execute(ledger.quote(get(id),index,1000,'buy',limit))
    const yes=buy('merseyHome',0),no=buy('merseyDraw',1)
    buy('merseyHome',1)
    buy('merseyGoals',0,10)
    demoClock.merseyPending=true
    ledger.settle()`)
  assert.equal(run('ledger.orders().length'),0)
  assert.equal(run('ledger.positions().length'),3)
  assert.equal(run('ledger.balance()'),9500)
  assert.match(run('page()'),/Awaiting result/)
  run('demoClock.resolved={merseyWinner:true};ledger.settle();ledger.settle()')
  assert.equal(run('ledger.balance()'),run('9500+yes.shares+no.shares'))
  assert.equal(run('ledger.positions().length'),0)
  assert.match(run('page()'),/Full match net/)
})

test('Single questions and grouped outcomes offer direct orders for either side',()=>{
  const run=catalog()
  const launch=run("route={id:'series',series:'launch'};page()")
  assert.match(launch,/Through Mar 15 UTC/)
  const senate=run("route={id:'race',event:'midterms'};page()")
  const match=run("route={id:'game',fixture:'mersey'};page()")
  for(const [html,id] of [[launch,'launch'],[senate,'civ-midterms-control-1'],[match,'merseyGoals']]){
    for(const i of [0,1])assert.ok(html.includes('data-action="pick:'+id+':'+i+'"'),id)
    assert.doesNotMatch(html,/Set alert|·|undefined/)
  }
  assert.match(match,/All 221 markets/)
  assert.match(match,/Other markets/)
})

test('Independent questions keep their full wording and order book side',()=>{
  const run=catalog()
  const html=run("route={id:'story',story:'deal',market:'w-sign',display:'book',bookSide:1};page()")
  assert.ok(html.includes('Will the US and India sign the pact by Friday?'))
  assert.match(html,/dtBookFoot[^]*?pick:w-sign:1/)
  assert.match(html,/Each question settles separately/)
  assert.match(run("route={id:'story',story:'deal'};page()"),/data-action="dtSim"/)
})

test('Without a BTC reference feed, the round still offers odds and order book',()=>{
  const run=catalog()
  const html=run("route={id:'fast',market:round('BTC',5).id,feedOff:true};page()")
  assert.match(html,/Price feed unavailable/)
  assert.match(html,/plot:book/)
  assert.doesNotMatch(html,/plot:price|NaN/)
})

test('Profile and portfolio show the same picks, reservations and credited payouts',()=>{
  const run=catalog()
  assert.match(run("route={id:'profile'};page()"),/No open positions/)
  run("ledger.execute(ledger.quote(get('merseyGoals'),1,1000));ledger.execute(ledger.quote(get('w-sign'),0,500,'buy',12))")
  const picks=run('page()')
  assert.match(picks,/dtPosition:merseyGoals:1/)
  assert.match(picks,/Under 2.5 goals/)
  assert.equal(run("route={id:'portfolio'};page()"),picks)
  const orders=run("route.panel='orders';page()")
  assert.match(orders,/Cancel order/)
  const history=run("route.panel='history';page()")
  assert.match(history,/Open order at 12¢/)
  assert.match(history,/reserved/)
  run('demoClock.resolved={merseyWinner:true};ledger.settle()')
  const settled=run('page()')
  assert.match(settled,/Payout credited/)
  assert.doesNotMatch(settled,/Redeem|undefined|NaN|·/)
})

test('Profile can name each available outcome including all Liverpool lines',()=>{
  const run=catalog()
  const count=run(`let count=0
    for(const g of [...catalog,round('BTC',5)]){
      if(closed(g))continue
      outcomes(g).forEach((name,index)=>{
        const label=profileMarket({id:g.id,index})
        if(/undefined|NaN|·/.test(label))throw Error(g.id+name)
        count++
      })
    }
    count`)
  assert.ok(count>350)
})

test('Watchlist groups outcomes under one match and keeps pending decisions active',()=>{
  const run=catalog()
  run(`route={id:'saved'}
    demoClock.eventsSaved={'match:mersey':{id:'merseyWinner',stamp:1}}
    saved={merseyHome:{index:0,value:58},merseyGoals:{index:1,value:50}}`)
  const watch=run('page()')
  assert.equal((watch.match(/class="wlGroup"/g)||[]).length,1)
  assert.match(watch,/watchOpen:merseyGoals:1/)
  assert.match(watch,/\+10 pts/)
  assert.match(watch,/-7 pts/)
  assert.doesNotMatch(watch,/pick:|share depth|·/)
  assert.match(run('demoClock.merseyPending=true;page()'),/Awaiting result/)
  assert.equal(run("demoClock.resolved={merseyWinner:true};watchGroups().every(x=>x.done)"),true)
  assert.match(run("route.list='resolved';page()"),/Correct/)
})

test('A rolling series always opens the current round and never carries a saved baseline',()=>{
  const run=catalog()
  run(`route={id:'saved'}
    const first=round('BTC',5)
    demoClock.roundsSaved={'BTC-5':1}
    saved[first.id]={index:1,value:chance(first,1),time:now()};updateBaseline(true)`)
  assert.match(run('page()'),/watchLive:BTC-5/)
  assert.match(run('jumpClock(first.end+5000);page()'),/Live rounds/)
  assert.doesNotMatch(run('page()'),/Saved at/)
  assert.equal(run("watchGroups().find(x=>x.rolling).g.id"),run("round('BTC',5).id"))
  assert.equal(run("watchGroups().find(x=>x.done).g.id"),run('first.id'))
  assert.equal(run('updateDigest().count'),0)
})

test('Updates count grouped settlements once and keep the read receipt after a return',()=>{
  const run=catalog()
  run(`route={id:'updates'}
    for(const id of ['merseyHome','merseyGoals'])ledger.execute(ledger.quote(get(id),0,1000))
    updateBaseline(true);leaveVisit();leaveVisit()
    demoClock.resolved={merseyWinner:true};ledger.settle();resumeVisit();resumeVisit()`)
  assert.equal(run('updateDigest().count'),1)
  assert.equal(run("updateDigest().items.find(x=>x.kind==='settlement').lines"),2)
  assert.equal(run('updateDigest().items[0].cost'),run("ledger.history().filter(h=>h.mode==='settle').reduce((s,h)=>s+h.cost,0)"))
  assert.equal(run("markUpdate(updateDigest().items[0].key);updateDigest().count"),0)
  assert.match(run('page()'),/credited/)
})

test('An odds change needs the selected threshold and multiple moves share one unread item',()=>{
  const run=catalog()
  run(`saved.launch={index:0,value:chance(get('launch'))};updateBaseline(true)
    const odds=chance(get('launch'))
    demoClock.visit.odds['launch:0']=odds-4`)
  assert.equal(run('updateDigest().count'),0)
  assert.equal(run("setUpdatePreference('threshold',3);updateDigest().count"),1)
  assert.equal(run("demoClock.visit.odds['launch:0']=odds-8;updateDigest().count"),1)
  assert.equal(run("ledger.execute(ledger.quote(get('launch'),0,1000));updateDigest().count"),2)
  assert.equal(run("markUpdate(updateDigest().items.find(x=>x.kind==='order').key);updateDigest().count"),1)
  assert.equal(run('updateBaseline(true);updateDigest().count'),0)
})

test('Universal search shows the side requested and keeps fixture results grouped',()=>{
  const run=catalog()
  const html=run("route={id:'search',finder:{q:'Liverpool under 2.5'}};page()")
  assert.equal((html.match(/class="qsEvent"/g)||[]).length,2)
  assert.match(html,/watchOpen:merseyGoals:1/)
  assert.match(html,/Full match\s+Under 2\.5/)
  assert.doesNotMatch(html,/Over 2\.5|data-action="pick:/)
  assert.match(run("route.finder.q='Liverpool';page()"),/View 186 markets/)
  assert.match(run("route.finder.q='Livrpool';page()"),/qsSuggest/)
  assert.match(run("route.finder.q='No on Democrats';page()"),/watchOpen:civ-midterms-control-1:1/)
})

test('Search and More share exact intervals and outcome-specific price filters',()=>{
  const run=catalog()
  for(const id of ['search','more']){
    run("route={id:'"+id+"',tab:'markets'}")
    for(const q of ['BTC 5m','bitcoin 5 minutes']){
      const rows=run('searchData.query({q:'+JSON.stringify(q)+'})')
      assert.equal(rows.length,1)
      assert.equal(rows[0].g.mins,5)
    }
    assert.equal(run("searchData.query({q:'Liverpool U2.5',depth:'20'}).some(r=>r.g.id==='merseyGoals')"),false)
    const row=run("searchData.query({q:'Liverpool U2.5',spread:'5'}).find(r=>r.g.id==='merseyGoals')")
    assert.equal(row.index,1)
    assert.equal(row.prob,43)
    assert.equal(row.offer.price,run("ledger.book(get('merseyGoals'),1).asks[0].price"))
  }
})

test('Search supports relative dates, explicit UTC ranges, live play and resolved questions',()=>{
  const run=catalog()
  run("route={id:'search'}")
  assert.equal(run("searchData.query({q:'Liverpool today'})[0].g.fixture"),'mersey')
  assert.ok(run("searchData.query({q:'Premier League this weekend'}).length"))
  assert.equal(run("searchData.query({q:'Liverpool',window:'dates',from:'2027-01-30',to:'2027-01-30'})[0].g.fixture"),'blues')
  assert.ok(run("searchData.query({q:'Liverpool',status:'live'}).every(r=>r.g.fixture==='mersey')"))
  assert.ok(run("searchData.query({q:'Liverpool',status:'resolved'}).some(r=>r.g.resolvedEarly)"))
})

test('All Search categories render valid event rows and recent searches stay escaped',()=>{
  const run=catalog()
  run("route={id:'search',browse:true}")
  for(const category of run('Object.keys(moreLabels)')){
    const html=run("route.finder={category:'"+category+"'};page()")
    assert.match(html,/class="qsEvent"/,category)
    assert.doesNotMatch(html,/undefined|NaN|data-action="pick:|·/,category)
  }
  const landing=run("demoClock.recentSearches=['<img onerror=bad>'];route={id:'search'};page()")
  assert.match(landing,/&lt;img onerror=bad&gt;/)
  assert.doesNotMatch(landing,/<img onerror=bad>/)
})

test('A side from the previous three-way book cannot leak into the next binary market',()=>{
  const run=catalog()
  const html=run("route={id:'game',fixture:'derby',line:'derbyGoals',display:'book',bookSide:2};page()")
  assert.match(html,/dtBookFoot[^]*?pick:derbyGoals:0/)
  assert.doesNotMatch(html,/undefined|pick:derbyGoals:2/)
})

test('Chart and search use one 24-hour move for each winner and its opposite',()=>{
  const run=catalog()
  const html=run("route={id:'search',finder:{q:'Everton'}};page()")
  assert.match(html,/Everton to win[^]*?−2 pts[^]*?24h/)
  for(const half of [false,true]){
    run('demoClock.secondHalf='+half)
    for(const [i,key] of ['Home','Draw','Away'].entries()){
      const delta=run("change24h(get('merseyWinner'),"+i+")")
      assert.equal(run("change24h(get('mersey"+key+"'),0)"),delta)
      assert.equal(run("change24h(get('mersey"+key+"'),1)"),-delta)
    }
  }
})

test('Competition pages preserve the score on detail and keep unrelated matches out',()=>{
  const run=catalog()
  const league=run("route={id:'sports',sport:'cricket',competition:'T20 World Cup'};page()")
  assert.match(league,/India/)
  assert.doesNotMatch(league,/Test match|Australia/)
  const detail=run("route={id:'market',market:'match-cricket'};page()")
  for(const value of ['16.2 overs','168/6','139/4'])assert.ok(league.includes(value)&&detail.includes(value))
  const split=run("demoClock.split={'match-cricket':50};demoClock.resolved={'match-cricket':true};page()")
  assert.match(split,/50\/50 split/)
  assert.doesNotMatch(split,/16.2 overs|168\/6/)
})

test('All category previews open details and single-market charts retain No',()=>{
  const run=catalog()
  for(const id of ['world','crypto']){
    const html=run("route={id:'"+id+"'};page()")
    assert.doesNotMatch(html,/data-action="pick:/)
    assert.match(html,/watchOpen:[^"]+:1/)
  }
  const details=run("route={id:'race',event:'midterms',market:'civ-midterms-control-0',bookSide:1};page()")
  assert.match(details,/data-pol-side="1"/)
  const my=run("demoClock.eventsSaved={'politics:midterms':{id:'civ-midterms-control-0'}};route={id:'politics',topic:'my'};page()")
  assert.match(my,/Saved events[^]*?race:midterms/)
})

test('Round source, closing rule and unavailable-feed recovery belong to the selected window',()=>{
  const run=catalog()
  const refs=run("[5,60].map(m=>roundRule(round('BTC',m),1))")
  assert.match(refs[0],/Chainlink BTC\/USD at close below/)
  assert.match(refs[1],/Binance BTC\/USDT at close below/)
  run("const dock={};document.querySelector=()=>dock;route={id:'fast',market:round('BTC',5).id,feedOff:true};page()")
  assert.match(run("dock.innerHTML"),/Retry price feed/)
  assert.doesNotMatch(run("dock.innerHTML"),/pick:/)
})
test('Individual purchase receipts keep their own amount, even after buying the same outcome again',()=>{
  const run=catalog()
  run("const buy=n=>ledger.execute(ledger.quote(get('merseyGoals'),1,n)); buy(500);buy(700);updateBaseline()")
  const receipt=run("const log=ledger.history(); receipts.view(log[1],1,log)")
  assert.match(receipt,/Under 2.5 goals/)
  assert.match(receipt,/watchOpen:merseyGoals:1/)
  assert.match(receipt,/\$5\.00/)
  assert.doesNotMatch(receipt,/\$12\.00/)
  assert.equal(run("receipts.actionFor(log[1])"),"receipt:1")
  assert.equal(run("receipts.actionFor(log[0])"),"receipt:2")
  assert.equal(run("updateDigest().fills.find(x=>x.cost===500).receipt"),1)
  assert.match(run("route={id:'profile'};page()"),/watchOpen:merseyGoals:1/)
})

test('Signing out hides financial activity everywhere and does not cancel an open order',()=>{
  const run=catalog()
  run("const g=get('merseyHome');ledger.execute(ledger.quote(g,0,1000));const limit=ledger.execute(ledger.quote(g,0,500,'buy',15)); updateBaseline()")
  assert.equal(run("ledger.positions().length"),1)
  assert.equal(run("ledger.orders().length"),1)
  run("demoClock.access='guest'")
  assert.equal(run("ledger.history().length+ledger.orders().length+ledger.positions().length+ledger.activity().length+ledger.claims().length"),0)
  assert.equal(run("updateDigest().count"),0)
  assert.match(run("route={id:'updates'};page()"),/Sign in/)
  assert.doesNotMatch(run("route={id:'game',fixture:'mersey'};page()"),/pmActivity|Cancel order/)
  assert.match(run("ledger.cancel(limit.key).error"),/Sign in/)
  run("demoClock.access='exit'")
  assert.equal(run("ledger.orders().length"),1)
  assert.equal(run("updateDigest().fills.length"),2)
  assert.equal(run("ledger.cancel(limit.key).error"),undefined)
})

test('Collection updates existing settlement in place and keeps the settlement date',()=>{
  const run=catalog()
  run("demoClock.manualCollect=true;ledger.execute(ledger.quote(get('merseyGoals'),1,500));day=1;ledger.settle();updateBaseline()")
  const date=run("const h=ledger.claims()[0];activityDate(h,get(h.id))")
  assert.equal(run("updateDigest().items.find(x=>x.kind==='settlement').rows[0].status"),'redeemable')
  run('ledger.collect(h.key)')
  assert.equal(run("activityDate(ledger.history()[0],get(h.id))"),date)
  assert.equal(run("updateDigest().items.find(x=>x.kind==='settlement').rows[0].status"),'won')
  assert.equal(run("updateDigest().settlements.length"),1)
})

test('Australian Open shows match and title. An absent reference stays missing on a new route.',()=>{
  const run=catalog()
  const html=run("route={id:'sports',sport:'tennis',competition:'Australian Open'};page()")
  assert.match(html,/read:match-tennis/)
  assert.match(html,/read:tennis/)
  run("demoClock.referenceOutage={BTC:true};route={id:'fast',market:round('BTC',5).id}")
  assert.equal(run("priceAvailable(round('BTC',5))"),false)
  assert.equal(run("priceAvailable(round('ETH',5))"),true)
  assert.doesNotMatch(run("coinRow(round('BTC',5))"),/rowRef|spark/)
  assert.doesNotMatch(run("discoverLead(round('BTC',5))"),/leadNow|leadChart/)
})
test('Switching the visible keypad from spending to cents keeps the two values independent',()=>{
  const run=catalog()
  run(`const fields={}
    document.querySelector=selector=>fields[selector]??={id:selector.slice(1),classList:{toggle(){}},select(){},setAttribute(){}}
    sheet.open=true
    sheet.dataset={}
    sheet.querySelector=selector=>$(selector)
    sheet.querySelectorAll=()=>[$('#ptAmount'),$('#ptLimit')]
    const press=(action,id)=>pitchTicketAction(action,id)
    pitchTicket(get('merseyHome'),0)
    press('ptKind','limit')
    press('ptQuick','1000')
    $('#ptLimit').value='68'
    $('#ptLimit').onclick()
    press('ptKey','7')`)
  assert.equal(run("$('#ptLimit').value"),'7')
  assert.equal(run("$('#ptAmount').value"),'10')
  run("press('ptKey','1');$('#ptAmount').onclick();press('ptKey','5')")
  assert.equal(run("$('#ptLimit').value"),'71')
  assert.equal(run("$('#ptAmount').value"),'5')
  assert.equal(run("press('ptPadToggle');$('#ptKeys').hidden"),true)
})
