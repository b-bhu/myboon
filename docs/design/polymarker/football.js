// Simulated fixtures; badge IDs map to archived Polymarket teams in media.js.
const clubs={
  3:'Arsenal',8:'Chelsea',14:'Liverpool',11:'Everton',6:'Tottenham',4:'Newcastle',
  1:'Man United',43:'Man City',7:'Aston Villa',21:'West Ham',31:'Crystal Palace',54:'Fulham'
}
const games=[
  // id, clubs, hours from demo start, venue, home/draw/away chances, volume in thousands, result
  ['derby',3,8,4.5,'Emirates Stadium',[52,26,22],2640,[2,1]],
  ['mersey',14,11,-1,'Anfield',[68,20,12],1820,[2,0]],
  ['spurs',6,4,2,'Tottenham Hotspur Stadium',[39,27,34],890,[1,1]],
  ['manchester',43,1,32,'Etihad Stadium',[59,23,18],1310,[3,1]],
  ['villa',7,21,55.5,'Villa Park',[47,28,25],560,[0,0]],
  ['palace',31,54,-20,'Selhurst Park',[42,26,32],320,[0,1]],
  ['cup',3,43,80,'Emirates Stadium',[38,29,33],1770,[1,2]],
  ['blues',8,14,151,'Stamford Bridge',[34,28,38],920,[1,1]]
].map(([id,a,b,start,venue,odds,volume,score])=>({
  id,a,b,start,venue,odds,volume:volume*1000,score,league:id==='cup'?'ucl':'epl',
  name:`${clubs[a]} vs ${clubs[b]}`
}))
const gameById=id=>games.find(f=>f.id===id)
const leagues={epl:'Premier League',ucl:'Champions League'}
const fullTime=(f,D)=>f.start+2<=D*24
const liveGame=(f,D)=>f.start<=D*24&&!fullTime(f,D)
const scoreText=f=>f.score.join(' – ')
function generateMarkets(f){
  const [home,away]=[clubs[f.a],clubs[f.b]]
  const [a,b]=f.score||[]
  const specs=[
    ['Winner','Match winner',[home,'Draw',away],f.odds,a===b?1:a>b?0:2,'The team ahead at full time wins. A level score pays Draw.'],
    ['Goals','Total goals · 2.5',['Over 2.5','Under 2.5'],[57,43],a+b>=3?0:1,'Over wins if there are at least three goals in total. Zero, one or two goals pays Under.'],
    ['Scoring','Both teams to score',['Yes','No'],[61,39],a&&b?0:1,'Yes if both teams score at least once. Own goals count for the team awarded the goal.'],
    ['Spread','Handicap',[home+' −1.5',away+' +1.5'],[29,71],a-b>=2?0:1,`${home} must win by at least two goals. Every other result pays ${away} +1.5.`]
  ]
  // Extra markets on the two featured matches. The player stats are fictional.
  const player=f.id==='mersey'?'Virgil van Dijk':f.id==='derby'?'Bukayo Saka':null
  if(player){
    const shots=f.id==='mersey'?0:2
    specs.push(
      ['LowGoals','Total goals · 1.5',['Over 1.5','Under 1.5'],[78,22],a+b>=2?0:1,'Over wins if the teams score at least two goals between them.'],
      ['HighGoals','Total goals · 3.5',['Over 3.5','Under 3.5'],[31,69],a+b>=4?0:1,'Over wins if the teams score at least four goals between them.'],
      ['Player',player+' · 1+ shots on target',['Yes','No'],f.id==='mersey'?[19,81]:[62,38],shots>=1?0:1,
        'Yes if '+player+' records at least one official shot on target. A shot blocked before reaching the goal does not count.']
    )
  }
  const volumes=player?[.62,.13,.09,.05,.04,.04,.03]:[.7,.15,.1,.05]
  const lines=specs.map(([key,label,sides,odds,winner,rule],i)=>{
    const next=[...odds]
    next[0]+=2
    next[next.length-1]-=2
    const sizes=odds.map((_,j)=>[980,310,550][j]-i*50)
    const result=f.score?sides[winner]:undefined
    return {
      id:f.id+key,fixture:f.id,label,badge:f.a,question:f.name+(i?' · '+label:''),topic:leagues[f.league],sides,
      tags:'football '+f.name,volume:Math.round(f.volume*volumes[i]/1000)*1000,
      close:f.start+2,prices:[odds[0],next[0]],others:[odds.slice(1),next.slice(1)],moves:[3,2],otherMoves:odds.length===3?[-1,-2]:[-3],sizes:[sizes,sizes],
      result,final:result?(key==='Player'?`${player} recorded ${f.id==='mersey'?0:2} shots on target.`:`${f.name} finished ${scoreText(f)}. ${result} wins.`):undefined,
      rules:rule+' Includes stoppage time, excludes extra time and penalties. This demo closes at the scheduled cut-off or full time.',
      source:leagues[f.league]+' match report'
    }
  })
  return f.id==='mersey'?merseyMarkets(f,lines):lines
}
// Market families, lines and names from the six Gamma events at
// https://gamma-api.polymarket.com/events?game_id=90114182&limit=100
// Home order is reversed in this rehearsal. Scores, clock, prices, volume,
// player stats and settlement examples below are fictional, never live data.
function merseyMarkets(f,legacy){
  const [home,away]=[clubs[f.a],clubs[f.b]]
  // Only score, period, elapsed and match state are used from a sports update.
  f.updates={
    half:{live:true,period:'HT',score:'1-0'},
    later:{live:true,period:'2H',elapsed:'63:00',score:'1-0'},
    final:{ended:true,score:f.score.join('-')}
  }
  const half=[1,0],first=home
  const display=legacy.filter(m=>m.id==='merseyWinner'||m.id==='merseyPlayer')
  for(const m of display){
    m.displayOnly=true
    m.label=m.label.replace(' · ', ' ')
    m.question=m.question.replaceAll(' · ',' ')
    m.secondHalf=m.id==='merseyWinner'?[78,12,10]:[10,90]
  }
  // Integer weights for every possible listed final score at 45' and 63'.
  // Rows start at 1 Liverpool goal, columns at 0 Everton goals. The final
  // 1% represents an unlisted score. Reuse these for every related quote.
  const scores=[]
  const atHalf=[[22,15,3,1,1,1],[6,14,2,1,1,1],[9,6,1,1,1,1],[1,1,1,1,1,1],[1,1,1,1,1,1]]
  const at63=[[36,8,1,1,1,1],[17,5,1,1,1,1],[7,2,1,1,1,1],[1,1,1,1,1,1],[1,1,1,1,1,1]]
  atHalf.forEach((row,i)=>row.forEach((p,j)=>scores.push([i+1,j,p,at63[i][j]])))
  scores.push([7,1,1,1])
  const groups={
    winner:'moneyline',totals:'totals',spreads:'spreads',scoring:'both_teams_to_score',
    teamTotals:'soccer_team_totals',halfWinner:'soccer_halftime_result',
    halfTotals:'first_half_totals',halfSpreads:'first_half_spreads',
    halfScoring:'both_teams_to_score_first_half',halfTeamTotals:'soccer_first_half_team_totals',
    secondTotals:'second_half_totals',exact:'soccer_exact_score',first:'soccer_first_to_score',
    anytime:'soccer_anytime_goalscorer',playerGoals:'soccer_player_goals',contributions:'soccer_player_goals_plus_assists'
  }
  const contracts=[]
  const reg=' Includes stoppage time. Extra time and shootouts are excluded.'
  const playerRule=' Official stats include extra time and exclude own goals and shootouts. If the player does not play, No wins.'
  const fullResult=home+' '+f.score.join('–')+' '+away+'.'
  const halfResult='Halftime '+home+' '+half.join('–')+' '+away+'.'
  function add({key,group,label,choice,sides=['Yes','No'],rule,yes,quotes,report, ...fields}){
    const id=f.id+key
    const period=group.startsWith('half')
    const resolvedEarly=period||group==='first'
    const resolveSide=yes?(a,b)=>yes(a,b)?0:1:undefined
    const outcome=yes?resolveSide(...f.score):fields.resolvePlayer(fields.goals,fields.assists)
    const result=sides[outcome]
    const projected=quotes||[2,3].map(t=>scores.reduce((n,row)=>n+(yes(row[0],row[1])?row[t]:0),0))
    const decided=resolvedEarly||quotes?.[0]===100||(group==='exact'&&projected[0]===0)||
      (['totals','teamTotals'].includes(group)&&yes(...half))
    // A finite sample omits extreme margins. Leave both sides tradable for
    // still-possible results, even if no sample crosses that threshold.
    const [p,later]=projected.map(v=>decided?v:Math.max(1,Math.min(99,v)))
    const sizes=legacy.find(m=>m.id===id)?.sizes[0]||[Math.max(100,10*p),Math.max(100,10*(100-p))]
    const move=decided?0:Math.min(3,p-1)
    const description=report||(period?halfResult:fullResult)
    contracts.push({
      id,fixture:f.id,group,sportsMarketType:groups[group],choice,label,sides,...fields,resolveSide,
      badge:fields.team===away?f.b:f.a,question:f.name+' / '+label,topic:leagues[f.league],tags:'football '+f.name,
      decided,resolvedEarly,close:resolvedEarly?f.start+1:f.start+2,prices:[p,later],
      others:[[100-p],[100-later]],secondHalf:[later,100-later],moves:[move,later-p],otherMoves:[-move],
      sizes:[sizes,[...sizes]],result,final:description+' '+result+' wins.',
      rules:rule+(fields.player?playerRule:reg),source:leagues[f.league]+' match report'
    })
  }
  for(const [key,choice,won] of [['Home',home,(a,b)=>a>b],['Draw','Draw',(a,b)=>a===b],['Away',away,(a,b)=>b>a]]){
    const team=choice==='Draw'?undefined:choice
    add({key,group:'winner',choice,team,label:team?team+' to win':'Match ends in a draw',
      yes:won,rule:team?'Yes if '+team+' lead at full time. A draw pays No.':'Yes if the teams are level at full time.'})
    add({key:'Half'+key,group:'halfWinner',choice,team,label:team?team+' to lead at halftime':'Draw at halftime',
      yes:()=>won(...half),rule:team?'Yes if '+team+' lead at the end of the first half.':'Yes if the teams are level at halftime.'})
  }
  for(const [key,choice] of [['Home',home],['Away',away],['Neither','Neither']]){
    const team=choice==='Neither'?undefined:choice
    add({key:'First'+key,group:'first',choice,team,label:team?team+' to score first':'Neither team scores',
      yes:()=>first===choice,report:first+' scored first.',rule:team?'Yes if '+team+' score the first goal of the match.':'Yes only for a goalless match.'})
  }
  for(const period of [false,true]){
    const prefix=period?'First half ':''
    const label=period?'Both teams to score in the first half':'Both teams to score'
    const scope=period?'first half':'match'
    add({key:period?'HalfScoring':'Scoring',group:period?'halfScoring':'scoring',label,choice:label,
      yes:(a,b)=>period?half[0]>0&&half[1]>0:a>0&&b>0,rule:'Yes if both teams score in the '+scope+'. Own goals count for the team awarded the goal.'})
    for(let n=1;n<=(period?2:5);n++)for(const sign of [-1,1]){
      const line=(n+.5)*sign
      const team=line<0?home:away,other=line<0?away:home
      const offset=x=>(x<0?'−':'+')+Math.abs(x)
      const sides=[home+' '+offset(line),away+' '+offset(-line)]
      const key=!period&&line===-1.5?'Spread':(period?'HalfSpread':'Spread')+(line<0?'Home':'Away')+n
      add({key,group:period?'halfSpreads':'spreads',line,team,sides,label:prefix+'handicap '+sides.join(' / '),choice:sides[0],
        yes:(a,b)=>(period?half[0]-half[1]:a-b)+line>0,
        rule:team+' must lead by '+(n+1)+' or more goals at the end of the '+scope+'. Otherwise '+other+' wins this line.'})
    }
  }
  function totals(group,count,name,goals,team){
    for(let n=0;n<count;n++){
      const line=n+.5
      const special=group==='totals'&&[null,'LowGoals','Goals','HighGoals'][n]
      const key=special||group+(team||'')+n
      const label=name+' '+line
      add({key,group,team,line,label,choice:String(line),sides:['Over '+line,'Under '+line],
        yes:(a,b)=>goals(a,b)>line,report:group==='secondTotals'?halfResult+' '+fullResult:undefined,
        rule:name+'. Over wins for '+(n+1)+' or more. Under wins for '+n+' or fewer.'})
    }
  }
  totals('totals',9,'Total goals',(a,b)=>a+b)
  totals('halfTotals',5,'First half goals',()=>half[0]+half[1])
  totals('secondTotals',5,'Second half goals',(a,b)=>a+b-half[0]-half[1])
  for(const [i,team] of [home,away].entries()){
    totals('teamTotals',6,team+' goals',(a,b)=>i?b:a,team)
    totals('halfTeamTotals',4,team+' first half goals',()=>half[i],team)
  }
  for(let i=0;i<=5;i++)for(let j=0;j<=5;j++){
    const choice=i+'–'+j
    add({key:'Exact'+i+j,group:'exact',choice,label:'Exact score '+choice,yes:(a,b)=>a===i&&b===j,
      rule:'Yes if the final score is '+home+' '+i+' and '+away+' '+j+'.'})
  }
  add({key:'ExactOther',group:'exact',choice:'Any other score',label:'Any other score',yes:(a,b)=>a>5||b>5,
    rule:'Yes if either team scores six or more goals.'})
  // Player names and thresholds mirror the linked props event. Team groupings,
  // weights and the two goal contributions are for the simulated match.
  const players=[
    [home,'Alexander Isak',29],[home,'Dominik Szoboszlai',14],[home,'Florian Wirtz',18],
    [home,'Bradley Barcola',16],[home,'Rio Ngumoha',9],[home,'Virgil van Dijk',6],
    [home,'Jérémy Jacquet',4],[home,'Milos Kerkez',5],[home,'Alexis Mac Allister',10],[home,'Jeremie Frimpong',8],
    [away,'Kiernan Dewsbury Hall',11],[away,'Thierno Barry',19],[away,'James Garner',6],
    [away,'Tyler Dibling',8],[away,"Jake O'Brien",4],[away,'Jarrad Branthwaite',5],[away,'Hayden Hackney',6],
    [away,'Michael Keane',5],[away,'Vitalii Mykolenko',4],[away,'Jack Grealish',9]
  ]
  for(const [team,player,weight] of players){
    const minGoals=Number(player==='Dominik Szoboszlai'),minAssists=Number(player==='Florian Wirtz')
    const goals=minGoals+Number(player==='Alexander Isak'),assists=minAssists+minGoals
    for(const combined of [false,true])for(let threshold=1;threshold<=3;threshold++){
      const group=combined?'contributions':threshold===1?'anytime':'playerGoals'
      const stat=combined?'goals + assists':'goals'
      const label=player+' '+(group==='anytime'?'anytime goalscorer':threshold+'+ '+stat)
      const resolvePlayer=(g,a)=>g+(combined?a:0)>=threshold?0:1
      const needed=threshold-minGoals-(combined?minAssists:0)
      const quotes=[1,.67].map(scale=>needed<=0?100:Math.max(1,Math.round(weight*(combined?1.65:1)*scale/Math.pow(6,needed-1))))
      add({key:group+player.replace(/[^A-Za-z]/g,'')+threshold,group,player,team,choice:player,label,
        line:threshold-.5,threshold,minGoals,minAssists,goals,assists,resolvePlayer,quotes,
        rule:'Yes if '+player+' records '+threshold+'+ '+stat+'.',
        report:player+' finished with '+goals+(goals===1?' goal':' goals')+' and '+assists+(assists===1?' assist.':' assists.')})
    }
  }
  // Apportion the existing fixture volume once, excluding legacy display rows.
  const weights=contracts.map(m=>m.group==='winner'?500:m.group==='totals'?30:m.player?1:5)
  const total=weights.reduce((a,b)=>a+b,0)
  let allocated=0
  contracts.forEach((m,i)=>{
    m.volume=Math.round(f.volume*weights[i]/total)
    allocated+=m.volume
  })
  contracts[0].volume+=f.volume-allocated
  return [...display,...contracts]
}
for(const f of games)f.markets=generateMarkets(f)
const seasons=[
  ['title','Will Arsenal win the Premier League?',3,38,'Yes if Arsenal finish first in the official final table.'],
  ['topfour','Will Chelsea finish in the top four?',8,59,'Yes if Chelsea finish fourth or higher in the official final table.'],
  ['survive','Will Everton avoid relegation?',11,80,'Yes if Everton retain their Premier League place at the end of this season.']
].map(([id,question,badge,p,rules])=>({
  id,question,badge,topic:'Premier League',tags:'epl football season',rules,source:'Premier League final table',
  result:id==='title'?'No':'Yes',final:'The demo final table puts Arsenal second, Chelsea fourth and Everton twelfth.',
  volume:830000,prices:[p,p+1],moves:[-3,1],close:3000,sizes:[[650,400],[610,420]]
}))
const worldMarkets=[
  ['politics','Will the Senate pass the budget by Friday?',41,'Yes if the US Senate passes the budget by January 29 at 23:59 UTC.','US Senate roll call'],
  ['world','Will the summit end with a joint statement?',67,'Yes if the host publishes a joint statement signed by both delegations by January 29 at 23:59 UTC.','Summit closing statement']
].map(([id,question,p,rules,source])=>({id,question,topic:id==='world'?'World':'Politics',art:'fed',rules,source,volume:755000,prices:[p,p-3],moves:[4,-3],close:132,sizes:[[215,350],[170,360]]}))
const catalog=[...markets,...worldMarkets,...seasons,...games.flatMap(f=>f.markets)]
