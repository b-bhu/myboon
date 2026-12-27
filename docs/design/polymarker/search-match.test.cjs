// Run with node --test docs/design/polymarker/search-match.test.cjs
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const ctx=vm.createContext({document:{querySelector:()=>({})},localStorage:{getItem:()=>null,setItem(){}}})
for(const file of ['media/snapshot','markets','football','discover','rounds','ledger','political-events',
  'world-events','more-events','sports','research','search-match']){
  vm.runInContext(fs.readFileSync(path.join(__dirname,file+'.js'),'utf8'),ctx)
}
const matcher=vm.runInContext('marketMatcher',ctx)
const markets=vm.runInContext('[...catalog,...Object.keys(coins).flatMap(a=>windowsMins.map(m=>round(a,m)))]',ctx)
function hits(text){
  const match=matcher(text)
  return Array.from(markets).map(g=>({g,m:match(g)})).filter(x=>x.m).sort((a,b)=>b.m.score-a.m.score)
}
function top(q,id,index=0){
  const result=hits(q)[0]
  assert.equal(result?.g.id,id,q)
  assert.equal(result.m.index,index,q)
}

test('Blank keeps the catalog and unmatched searches return no fake default',()=>{
  assert.deepEqual({...matcher('  ')(markets[0])},{index:0,score:0})
  assert.equal(hits('liverpolllll').length,0)
  assert.equal(hits('12.5 goals').length,0)
})
test('Team, score order and signed line select different soccer contracts',()=>{
  top('LFC','merseyHome')
  top('Everton','merseyAway')
  assert.equal(hits('Liverpool').filter(x=>x.g.fixture==='mersey').length,221)
  top('Liverpool 2-1','merseyExact21')
  top('Liverpool 1–2','merseyExact12')
  top('Liverpool 1−2','merseyExact12')
  top('Liverpool U2.5','merseyGoals',1)
  top('Liverpool over 2.5','merseyGoals')
  top('Liverpool BTTS No','merseyScoring',1)
  top('Liverpool −1.5','merseySpread')
  top('Everton +1.5','merseySpread',1)
  top('Liverpool +1.5','merseySpreadAway1')
  top('Everton -1.5','merseySpreadAway1',1)
  top('Arsenal Chelsea draw','derbyWinner',1)
  top('Jannik Sinner','match-tennis',1)
})
test('Fast searches distinguish asset, duration and direction from price targets',()=>{
  for(const [text,asset,mins,index] of [
    ['bitcoin 5 minutes','BTC',5,0],['BTC 15m down','BTC',15,1],['ETH 1 hour','ETH',60,0],
    ['Solana 4h','SOL',240,0],['Ripple 24h down','XRP',1440,1]
  ]){
    const list=hits(text)
    assert.deepEqual(list.map(x=>[x.g.asset,x.g.mins,x.m.index]),[[asset,mins,index]],text)
  }
  assert.equal(hits('BTC 2m').length,0)
  assert.equal(hits('BTC down').length,5)
  top('bitcoin over $100,000','bitcoin')
  top('BTC 95k to 100k','crypto-3')
})
test('Countries, leagues and parties resolve against their own events',()=>{
  top('U.S.–India trade','w-sign')
  top('United States India trade','w-sign')
  top('India cricket','match-cricket')
  top('South Africa cricket','match-cricket',1)
  assert.equal(hits('India election').length,10)
  assert.ok(hits('India election').every(x=>x.g.eventId==='india'))
  assert.deepEqual([...new Set(hits('Senate').map(x=>x.g.eventId))].sort(),['midterms','senate'])
  top('No on Democrats','civ-midterms-control-1',1)
  top('Senate GOP','civ-midterms-control-0')
  assert.ok(hits('Canada').some(x=>x.g.storyId==='power'))
})
test('Outcome ranges distinguish boundaries and do not treat prices as temperatures',()=>{
  top('India seats 199','civ-india-seats-0')
  top('India seats 200','civ-india-seats-1')
  top('India seats 200-249','civ-india-seats-1')
  top('India seats 250','civ-india-seats-2')
  top('India seats 300+','civ-india-seats-3')
  assert.deepEqual(hits('Mumbai 32°C').map(x=>x.g.choice),['32°C','32°C','32°C'])
  assert.deepEqual(hits('100k').map(x=>x.g.id).sort(),['bitcoin','crypto-3'])
  top('Fed no change','more-fedmarch-1')
  top('S&P500','more-index-0')
})
