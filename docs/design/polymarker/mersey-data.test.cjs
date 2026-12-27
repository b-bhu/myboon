// Run with node --test docs/design/polymarker/mersey-data.test.cjs
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const fixture=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'football.js'),'utf8')+
  ';gameById("mersey")',{markets:[]})
const rows=Array.from(fixture.markets)
const contracts=rows.filter(m=>!m.displayOnly)
const group=name=>contracts.filter(m=>m.group===name)
const byId=id=>rows.find(m=>m.id==='mersey'+id)

test('Gamma game 90114182 has six event families and 221 distinct binary markets',()=>{
  // Counts from the six events, independent of the generators.
  const expected={
    moneyline:3,
    totals:9,spreads:10,first_half_spreads:4,first_half_totals:5,second_half_totals:5,
    soccer_team_totals:12,soccer_first_half_team_totals:8,both_teams_to_score:1,both_teams_to_score_first_half:1,
    soccer_halftime_result:3,soccer_exact_score:37,soccer_first_to_score:3,
    soccer_anytime_goalscorer:20,soccer_player_goals:40,soccer_player_goals_plus_assists:60
  }
  const actual={}
  for(const m of contracts)actual[m.sportsMarketType]=(actual[m.sportsMarketType]||0)+1
  assert.deepEqual(actual,expected)
  assert.equal(contracts.length,221)
  assert.equal(new Set(rows.map(m=>m.id)).size,rows.length)
  assert.equal(new Set(contracts.map(m=>m.label)).size,contracts.length)
  assert.equal(contracts.reduce((sum,m)=>sum+m.volume,0),fixture.volume)
  assert.equal(rows[0].id,'merseyWinner')
  assert.deepEqual(rows.filter(m=>m.displayOnly).map(m=>m.id),['merseyWinner','merseyPlayer'])
  for(const id of ['Winner','Goals','Scoring','Spread','LowGoals','HighGoals','Player'])assert.ok(byId(id))
})

test('Every line has its own side, label, resolution and compatible book snapshots',()=>{
  for(const m of contracts){
    assert.equal(m.sides.length,2)
    assert.ok(m.label&&m.choice&&m.rules&&m.source&&m.final&&m.volume>0,m.id)
    assert.doesNotMatch(m.label+m.question+m.rules,/·|•|undefined|NaN/)
    assert.ok(m.sides.includes(m.result),m.id)
    assert.ok(m.sizes.every(s=>s.length===2&&s.every(n=>Number.isInteger(n)&&n>0)),m.id)
    assert.equal(m.resolvedEarly,m.group.startsWith('half')||m.group==='first')
    for(const pair of [[m.prices[0],...m.others[0]],m.secondHalf]){
      assert.equal(pair[0]+pair[1],100,m.id)
      const floor=m.decided?0:1
      assert.ok(pair.every(n=>Number.isInteger(n)&&n>=floor&&n<=100-floor),m.id)
      if(m.decided)assert.equal(pair[m.sides.indexOf(m.result)],100,m.id)
    }
  }
  for(const key of ['winner','halfWinner','first','exact']){
    const list=group(key)
    assert.ok(list.every(m=>m.sides.join('/')==='Yes/No'))
    assert.equal(list.reduce((s,m)=>s+m.prices[0],0),100)
    assert.equal(list.reduce((s,m)=>s+m.secondHalf[0],0),100)
    assert.equal(list.filter(m=>m.result==='Yes').length,1)
  }
  assert.deepEqual(group('winner').map(m=>m.prices[0]),[68,20,12])
  assert.deepEqual(group('winner').map(m=>m.secondHalf[0]),[78,12,10])
  assert.equal(group('exact').filter(m=>m.decided).length,6)
  assert.equal(contracts.filter(m=>m.decided).length,35)
})

test('Score contracts separate the 1–0 first half from the 2–0 final result',()=>{
  for(const m of contracts.filter(m=>!m.player)){
    assert.equal(m.sides[m.resolveSide(2,0)],m.result,m.id)
    if(m.decided)assert.equal(m.resolveSide(1,7),m.resolveSide(7,0),m.id)
  }
  assert.equal(byId('Home').result,'Yes')
  assert.equal(byId('Draw').result,'No')
  assert.equal(byId('Away').result,'No')
  assert.equal(byId('Spread').result,'Liverpool −1.5')
  assert.equal(byId('Scoring').result,'No')
  assert.equal(byId('Goals').result,'Under 2.5')
  assert.equal(byId('LowGoals').result,'Over 1.5')
  assert.equal(byId('Exact20').result,'Yes')
  assert.equal(byId('FirstHome').result,'Yes')
  assert.equal(byId('HalfHome').result,'Yes')
  for(const key of ['halfTotals','secondTotals']){
    assert.deepEqual(group(key).filter(m=>m.result.startsWith('Over')).map(m=>m.line),[.5])
  }
  for(let a=1;a<=8;a++)for(let b=0;b<=8;b++){
    const winning=key=>group(key).filter(m=>m.resolveSide(a,b)===0).map(m=>m.choice)
    assert.deepEqual(winning('exact'),[Math.max(a,b)>5?'Any other score':a+'–'+b])
    assert.deepEqual(winning('winner'),[a>b?'Liverpool':a<b?'Everton':'Draw'])
    assert.deepEqual(winning('halfWinner'),['Liverpool'])
    assert.deepEqual(winning('first'),['Liverpool'])
    for(const m of group('spreads'))assert.equal(m.resolveSide(a,b),a+m.line>b?0:1)
  }
})

test('Each named player has one anytime, two goal and three contribution thresholds',()=>{
  const names=new Set(contracts.filter(m=>m.player).map(m=>m.player))
  assert.equal(names.size,20)
  for(const player of names){
    const lines=contracts.filter(m=>m.player===player)
    assert.equal(lines.length,6)
    for(const m of lines){
      assert.ok(m.label.includes(player))
      if(m.group!=='anytime')assert.ok(m.label.includes(m.threshold+'+'))
      assert.equal(m.resolvePlayer(m.threshold,0),0)
      assert.equal(m.resolvePlayer(0,m.threshold),m.group==='contributions'?0:1)
      assert.equal(m.resolvePlayer(m.minGoals,m.minAssists)===0,m.decided)
      assert.equal(m.sides[m.resolvePlayer(m.goals,m.assists)],m.result)
    }
  }
  assert.deepEqual(group('anytime').filter(m=>m.result==='Yes').map(m=>m.player),['Alexander Isak','Dominik Szoboszlai'])
  assert.equal(group('playerGoals').filter(m=>m.result==='Yes').length,0)
  assert.equal(group('contributions').filter(m=>m.result==='Yes').length,4)
})
