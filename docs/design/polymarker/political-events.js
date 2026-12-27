// All names, dates, polling, prices, bulletins and results below are fictional demo scenarios.
const civicEvents={}
const civicMarkets=[]
const civicSteps=['Open','Voting','Counting','Projected','Verifying','Settled']
const civicState=()=>demoClock.politics||{}
const civicStage=g=>civicState()[g.cycle]||0
const civicClosed=g=>civicStage(g)>=2
const civicResolved=g=>civicStage(g)===5
const civicStatus=g=>civicEvents[g.eventId].election?civicSteps[civicStage(g)]:
  ['Open','Updated','Closed','Reported','Verifying','Settled'][civicStage(g)]
const civicGroup=g=>civicEvents[g.eventId].groups.find(k=>k.id===g.group)
const civicList=g=>civicGroup(g).list
const civicPrimary=e=>e.groups[0].list[0]
const civicAll=e=>e.groups.flatMap(k=>k.list)
const civicDay=g=>when(closeTime(g)-1)
const civicName=g=>civicEvents[g.eventId].name
const civicLabel=g=>civicList(g).length===1?g.question:g.choice
const civicScope=g=>civicMarkets.filter(m=>m.cycle===g.cycle)
const civicPrice=g=>civicResolved(g)?g.won?100:0:civicStage(g)?g.late:g.prices[day]
const civicStepName=g=>civicEvents[g.eventId].election?
  ['Voting','Counting','Projection','Verification','Settlement'][civicStage(g)]:
  ['News update','Close','Reported result','Verification','Settlement'][civicStage(g)]
function civicEvent(id,country,code,name,close,election,topics,headline,update,source){
  return civicEvents[id]={id,country,code,name,close,election,topics,headline,update,source,groups:[]}
}
// Related contracts share an event. Independent votes and deadlines have separate cutoffs.
function civicAdd(e,id,name,format,rows,rule,source=e.source){
  const group={id,name,format,list:[]}
  e.groups.push(group)
  rows.forEach(([choice,p,move,late,won,party,poll,close],index)=>{
    const key=e.id==='senate'?'politics':`civ-${e.id}-${id}-${index}`
    const question=format==='binary'||format==='independent'?choice:`${e.name} (${name}) — ${choice}`
    const volume=Math.round((2300+p*181+e.close%200-index*35)/(e.election?1:4))*1000
    const market=get(key)||{}
    const drift=['single','range'].includes(format)?(index===0?1:index===1?-1:0):Math.sign(move)
    Object.assign(market,{
      id:key,eventId:e.id,group:id,choice,party,poll,question,won,late,topic:e.country+' politics',
      cycle:e.election?e.id:key,close:close||e.close,source,volume,
      tags:[e.country,e.name,e.code,...e.topics,name,party,choice].join(' '),
      rules:rule(choice,index),sizes:[[660,720],[700,800]],prices:[p,p+drift],moves:[move,drift]
    })
    Object.defineProperties(market,{
      result:{get:()=>civicResolved(market)?(won?'Yes':'No'):null},
      liveMove:{get:()=>civicStage(market)?civicPrice(market)-market.prices[day]:market.moves[day]}
    })
    if(!get(key))catalog.push(market)
    civicMarkets.push(market)
    group.list.push(market)
  })
}
{
  const india=civicEvent('india','India','IN','India general election',106,true,['global','government','elections','india lok sabha parliament'],
    'New survey narrows the gap between the two largest alliances.',
    'The final pre-vote survey puts the Unity Alliance within two points of the lead.','Election commission — certified seat totals')
  civicAdd(india,'winner','Most seats','single',[
    ['People’s Front',46,8,35,false,'PF',38],['Unity Alliance',32,-5,48,true,'UA',36],
    ['Federal Bloc',16,-2,12,false,'FB',19],['Other alliances',6,-1,5,false,'Others',7]
  ],c=>`Yes if ${c==='Other alliances'?'an unlisted alliance':c} wins the most of the 543 elected seats. Forming a government is a separate question. A seat tie goes to the higher national vote total.`)
  civicAdd(india,'majority','Majority','binary',[
    ['Will one alliance win an outright majority?',54,7,61,true]
  ],()=>`Yes if any single pre-election alliance wins at least 272 of 543 seats. Post-election deals do not count.`)
  civicAdd(india,'seats','Unity seats','range',[
    ['Under 200',14,-2,8,false],['200–249',30,-4,26,false],['250–299',41,8,48,true],['300 or more',15,-2,18,false]
  ],(_,i)=>`Yes if Unity Alliance wins ${['fewer than 200','200 to 249 inclusive','250 to 299 inclusive','at least 300'][i]} seats in the certified count.`)
  civicAdd(india,'turnout','Turnout','binary',[['Will turnout exceed 70%?',57,5,66,true]],
    ()=>`Yes if final national voter turnout exceeds 70%. Exactly 70% settles No.`,'Election commission — final turnout bulletin')
  function race(id,country,code,name,close,rows,headline,update,source){
    const e=civicEvent(id,country,code,name,close,true,[code==='US'?'us':'global','elections'],headline,update,source)
    civicAdd(e,'winner','Winner','single',rows,c=>`Yes if ${c} is certified as the winner, including any runoff. Withdrawal or losing the final vote settles No.`)
    civicAdd(e,'turnout','Turnout','binary',[['Will turnout exceed 65%?',68,4,75,true]],
      ()=>`Yes if official first-round turnout exceeds 65% of registered voters. A runoff does not count.`,'Election office — official turnout')
  }
  race('france','France','FR','French presidential election',176,[
    ['Camille Vidal',45,6,37,false,'Civic Party',36],['Luc Moreau',33,-4,43,true,'Renewal',32],
    ['Nina Laurent',14,-3,13,false,'Union',21],['Hugo Blanc',8,1,7,false,'Independent',11]
  ],'Vidal leads the latest first-round survey.','Moreau gains support after cross-party endorsements.','Interior ministry — final presidential results')
  race('brazil','Brazil','BR','Brazil presidential election',538,[
    ['Ana Dias',53,-2,56,true,'Forward',47],['Rui Alves',37,5,36,false,'Civic',41],['Eva Lima',10,-3,8,false,'Green',12]
  ],'Dias and Alves meet in the final debate.','A new nationwide survey puts Dias ahead.','Electoral court — certified results')
  civicAdd(civicEvents.brazil,'runoff','Second round','binary',[
    ['Will the presidential election go to a runoff?',72,3,78,true]
  ],()=> 'Yes if the electoral court calls a second round because no candidate won a majority of valid first-round votes.')
  race('us','United States','US','California governor',1024,[
    ['Jordan Reed',55,-7,43,false,'Civic',49],['Sam Park',41,6,54,true,'Reform',45],['Chris Lee',4,1,3,false,'Independent',6]
  ],'New poll puts Reed and Park four points apart.','Early ballots reach a new high in the state.','State election office — certified results')
  race('uk','United Kingdom','GB','London mayoral election',2360,[
    ['Iris Bell',43,-2,56,true,'Forward',38],['Lee Patel',35,6,31,false,'United',34],['Jo West',22,-4,13,false,'Independent',28]
  ],'Housing leads the agenda at the mayoral debate.','Bell gains ground in the final survey.','London election office — official result')
  const senate=civicEvent('senate','United States','US','Senate budget vote',132,false,['us','government','congress usa legislation'],
    'Senate leaders schedule a final budget vote.','The clerk confirms a floor vote before the deadline.','US Senate roll call')
  civicAdd(senate,'vote','Passage','binary',[['Will the Senate pass the budget by Friday?',41,14,68,true]],
    ()=>'Yes if the US Senate passes the budget by Jan 29 at 23:59 UTC. A procedural vote alone does not count.')
  const midterms=civicEvent('midterms','United States','US','Who will control the Senate?',(Date.UTC(2027,10,3,23)-base)/hours,true,['us','elections','government','us midterms congress'],
    'Two close races could decide the Senate majority.','The last polls are closing in the two closest states.','Senate clerk, certified caucus totals')
  civicAdd(midterms,'control','Senate control','single',[
    ['Republicans',56,3,47,false],['Democrats',44,-3,53,true]
  ],party=>`Yes if the ${party} control the incoming Senate. Independents count with their caucus. A 50–50 tie goes to the party of the vice president.`)
  const budget=civicEvent('budget','France','FR','French budget vote',(Date.UTC(2027,11,1)-base)/hours,false,['government','global','finance fiscal policy'],
    'The budget committee released its proposal.','The final text will go to a vote this week.','French parliamentary record')
  civicAdd(budget,'vote','Budget passage','binary',[['Will parliament pass the budget by December?',34,-3,42,true]],
    ()=>'Yes if parliament adopts the full national budget before December 1 UTC. Interim funding bills do not qualify.')
  const confidence=civicEvent('confidence','United Kingdom','GB','UK leadership vote',2400,false,['global','government','uk leadership'],
    'Members of the governing party have requested a leadership review.','The party has announced a special meeting.','Governing party, official vote record')
  civicAdd(confidence,'vote','Leadership vote','binary',[['Will the prime minister face a leadership vote?',28,4,34,false]],
    ()=>'Yes if the governing party holds a formal vote on the sitting prime minister’s leadership before the trading deadline. A petition alone does not qualify.')
  const pm=civicEvent('leader','United Kingdom','GB','Prime minister resignation',3768,false,['global','government','uk leadership'],
    'Cabinet faces a confidence vote.','The prime minister announces a leadership review.','Cabinet Office — resignation record')
  civicAdd(pm,'date','Resignation by','deadline',[
    ['Jan 31',18,4,10,false,null,null,180],['Mar 31',37,12,56,true,null,null,1596],['Jun 30',68,6,78,true,null,null,3780]
  ],c=>`Yes if the sitting prime minister formally resigns by ${c}, 23:59 UTC. A promise to resign does not qualify.`)
  const bills=civicEvent('policy','United States','US','US policy agenda',852,false,['government','us','congress legislation'],
    'New bills enter committee review.','Two proposals advance to the floor.','Federal register — signed legislation')
  civicAdd(bills,'laws','Bills signed','independent',[
    ['Will transit funding become law?',66,3,72,true],['Will the tax credit become law?',49,-9,32,false],['Will housing reform become law?',33,6,58,true]
  ],(_,i)=>`Yes if the ${['transit funding','tax credit','housing reform'][i]} bill is signed into law before March 1 UTC. Each bill settles independently.`)
  const treaty=civicEvent('treaty','Brazil','BR','Regional trade summit',56,false,['geo','global','geopolitics'],
    'Negotiators publish a draft trade pact.','Ministers remove the last disputed clause.','Summit secretariat — signed agreement')
  civicAdd(treaty,'deal','Agreement','binary',[['Will a trade pact be signed at the summit?',62,17,73,true]],
    ()=>'Yes if both delegations sign the agreement before the summit closes. A joint statement alone is insufficient.')
  const polls=civicEvent('approval','France','FR','Presidential approval',180,false,['opinion','global','polls approval'],
    'The latest panel puts approval at 39%.','The final survey enters its last day of fieldwork.','Public survey panel — January release')
  civicAdd(polls,'polls','Approval','binary',[['Will approval reach 40% in January’s final poll?',38,-12,31,false]],
    ()=>'Yes if the January final survey publishes approval of at least 40%. Interim polls are excluded.')
}
function civicAdvance(g,target){
  // Skipping follows the same trading window, cutoff and payout as stepping through.
  if(!g?.eventId||!Number.isInteger(target)||target>5)return
  while(civicStage(g)<target){
    const stage=civicStage(g)+1
    const next={...civicState(),[g.cycle]:stage}
    if(g.group==='date'&&stage>=2){
      // A completed deadline decides earlier windows. A resignation also decides every later window.
      for(const m of civicList(g)){
        if(m.close<g.close||g.won)next[m.cycle]=Math.max(civicStage(m),stage)
      }
    }
    demoClock.politics=next
    saveClock()
    if(typeof checkTriggers==='function')checkTriggers()
    ledger.settle()
  }
}
