// Offline stories. All reports, sources, prices, dates and resolutions are illustrative.
const worldCountries={
  IN:['India','Asia'],US:['United States','Americas'],CN:['China','Asia'],JP:['Japan','Asia'],
  GB:['United Kingdom','Europe'],FR:['France','Europe'],DE:['Germany','Europe'],UA:['Ukraine','Europe'],
  BR:['Brazil','Americas'],CA:['Canada','Americas'],EG:['Egypt','Africa'],ZA:['South Africa','Africa'],
  SA:['Saudi Arabia','Middle East'],AU:['Australia','Oceania']
}
const worldRegions=['Asia','Europe','Americas','Africa','Middle East','Oceania']
const worldTopics={trade:'Trade & sanctions',diplomacy:'Geopolitics',shipping:'Energy & shipping',economy:'Global economy',climate:'Climate & environment'}
const worldStories={}
const worldList=()=>Object.values(worldStories)
const worldState=()=>demoClock.world||{}
const worldStage=g=>worldState().steps?.[g.id]||0
const worldClosed=g=>worldStage(g)>=2
const worldStatus=g=>['Open','Updated','Closed','Reported','Under review','Settled'][worldStage(g)]
const worldPrice=g=>worldStage(g)===5?(g.won?100:0):worldStage(g)?g.late:g.prices[day]
const worldOf=g=>worldStories[g.storyId]
const worldByPlace=code=>worldList().filter(s=>s.places.includes(code))
const worldMarketTime=g=>when(closeTime(g),true)
const worldDoors=(s)=>s.markets.filter(g=>!worldClosed(g))
const worldFeatured=s=>worldDoors(s)[0]||s.markets.find(g=>!g.result)||s.markets[0]
const worldReported=s=>s.markets.filter(g=>worldStage(g)>=3).sort((a,b)=>worldDecision(b)-worldDecision(a))
const worldDecision=g=>Math.min(...worldOf(g).markets.filter(m=>g.window===m.window).map(closeTime))
function worldHeadline(s){
  const report=worldReported(s)[0]
  if(report)return (report.result?'Verified · ':'Reported · ')+report.final
  return s.markets.some(g=>worldStage(g))?s.update:s.lead
}
const worldCountriesText=s=>s.places.map(code=>worldCountries[code][0]).join(' · ')
const worldIndex=(s)=>[s.name,s.tags,worldTopics[s.topic],s.lead,s.update,...s.places.flatMap(code=>[code,...worldCountries[code]]),...s.markets.map(g=>g.question)].join(' ').toLowerCase()
function worldStory(id,name,places,topic,tags,source,marker,lead,update,prior,rows){
  const story={id,name,places,topic,tags,source,marker,lead,update,prior,markets:[]}
  worldStories[id]=story
  for(const [key,choice,question,p,move,late,volume,close,qualify,exclude,final,won,group] of rows){
    const marketId=key==='world'?'world':'w-'+key
    const g=get(marketId)||{}
    const depth=volume>4000?2600:volume>1000?860:300
    Object.assign(g,{
      id:marketId,storyId:id,topic:'World · '+worldTopics[topic],tags,choice,question,marker,source,close:close%24===12?close-1/60:close,won,final,
      rules:qualify+' '+exclude,qualify,exclude,late,volume:volume*1000,
      window:group||close,prices:[p,p],moves:[move,move],sizes:[[depth,depth],[depth,depth]]
    })
    Object.defineProperties(g,{
      liveMove:{get:()=>worldStage(g)?worldPrice(g)-p:move},
      result:{get:()=>worldStage(g)===5?(won?'Yes':'No'):null}
    })
    if(!get(marketId))catalog.push(g)
    story.markets.push(g)
  }
}
// Windows model supplied provider status changes. Known signatures can decide several deadlines.
// Other stories and later independent windows stay open until their own cutoff.
function worldAffected(g){
  return worldOf(g).markets.filter(m=>m.window===g.window||m.close<g.close)
}
function worldAdvance(g,target){
  if(!g?.storyId||!Number.isInteger(target)||target>5)return
  while(worldStage(g)<target){
    const stage=worldStage(g)+1
    const steps={...worldState().steps}
    for(const m of worldOf(g).markets){
      if(!worldStage(m))steps[m.id]=1
      if(stage>=2&&worldAffected(g).includes(m))steps[m.id]=Math.max(worldStage(m),stage)
    }
    demoClock.world={...worldState(),steps}
    saveClock()
    if(typeof checkTriggers==='function')checkTriggers()
    ledger.settle()
  }
}

worldStory('deal','US–India trade talks',['US','IN'],'trade','USA United States America India trade deal tariff agreement bilateral summit Delhi',
  'Joint trade secretariat','Draft pact',
  'Delegations agree on a draft. Both signatures are still outstanding.',
  'India signs the pact. The US signature is still pending.',
  'The delegations published a schedule for the final round of talks.',[
    ['sign','By Friday','Will the US and India sign the pact by Friday?',62,19,81,12400,132,
      'Both governments must sign by Jan 29, 23:59 UTC.','A draft, handshake or joint statement alone does not count.',
      'Both signatures were recorded on Jan 29 at 18:20 UTC.',true,'signatures'],
    ['statement','Statement','Joint statement by Friday?',89,12,95,3400,132,
      'Both governments must publish a joint statement by Jan 29, 23:59 UTC.','One government’s press release is insufficient.',
      'Both governments published the joint statement on Jan 28.',true,'signatures'],
    ['march','By March','Will both governments sign by March 31?',78,14,92,6800,1596,
      'Both governments must sign by Mar 31, 23:59 UTC.','A January signature also qualifies. An announcement alone does not.',
      'The Jan 29 signatures also met the March deadline.',true,'signatures'],
    ['enact','In effect','Will the pact take effect before June?',36,8,44,2100,3060,
      'The pact must legally enter into force before June 1 UTC.','Signing or scheduling it does not bring it into force.',
      'The effective date was July 1, after the May cutoff.',false]
  ])
worldStory('canal','Suez shipping disruption',['EG','SA','IN'],'shipping','Suez canal cargo ships oil shipping route Red Sea',
  'Canal traffic office','Advisory','Canal authority announces a limited pilot convoy.',
  'The first northbound convoy crosses with reduced capacity.','Port operators reported delays at both entrances.',[
    ['cargo','Transit','Will 40 or more ships transit Suez on Tuesday?',54,16,69,5840,60,
      'At least 40 vessels must complete transit on Jan 26 UTC.','Ships still waiting or in transit at midnight are excluded.',
      'The final traffic log listed 43 completed transits.',true],
    ['normal','Capacity','Will normal two-way service resume by Jan 31?',43,-9,59,1800,180,
      'Two-way traffic must resume without restrictions by Jan 31, 23:59 UTC.','A limited pilot convoy is insufficient.',
      'Draft restrictions remained in force at the cutoff.',false]
  ])
worldStory('talks','Black Sea negotiations',['UA','GB','FR'],'diplomacy','Ukraine UK Britain peace ceasefire talks Black Sea diplomatic summit',
  'Summit closing record','Invitation','Mediators confirm attendance at the next round of talks.',
  'Delegates arrive for a closed session. No joint text has been published.','Mediators invited the delegations to a new round.',[
    ['world','Statement','Will the summit end with a joint statement?',67,4,78,755,132,
      'The host must publish a statement signed by both delegations by Jan 29, 23:59 UTC.','A host-only summary does not qualify.',
      'The host released a summary without both signatures.',false],
    ['return','Next round','Will another meeting date be agreed by Friday?',48,11,66,2300,132,
      'Both sides must confirm a specific date by Jan 29, 23:59 UTC.','A commitment to further talks alone is insufficient.',
      'Both sides confirmed the Feb 14 meeting date.',true]
  ])
worldStory('chips','Pacific export controls',['CN','JP','US'],'trade','semiconductor chips electronics restrictions technology sanctions Tokyo',
  'Export licensing bulletin','Notice','Japan publishes a consultation on chip equipment rules.',
  'A panel recommends tighter licensing for advanced equipment.','Manufacturers requested an extension of the consultation.',[
    ['chips','Licensing','New chip export licenses required by February?',39,13,58,3510,180,
      'A binding equipment license rule must take effect before Feb 1 UTC.','Consultation notices do not count.',
      'The rule was published but took effect on Feb 8.',false],
    ['waiver','Exemption','Will existing orders receive a waiver by Feb 28?',56,-6,62,840,852,
      'A final waiver must cover existing orders before March 1 UTC.','Interim guidance alone does not qualify.',
      'A Feb 18 order exempted previously booked shipments.',true]
  ])
worldStory('power','Atlantic energy corridor',['CA','DE','GB'],'shipping','gas LNG import exports Europe Canada energy',
  'Energy terminal register','Permit','Terminal operators secure the final construction permit.',
  'A test tanker berths at the new terminal.','Canada and Germany opened a joint transport review.',[
    ['gas','Delivery','First commercial gas delivery by February 15?',71,5,84,3920,540,
      'The terminal must record a commercial delivery before Feb 16 UTC.','Test deliveries are excluded.',
      'The first commercial cargo arrived on Feb 13.',true]
  ])
worldStory('forest','Global forest fund',['BR','ZA','AU'],'climate','Amazon Brazil climate forest conservation COP funding Australia',
  'Forest fund register','Pledges','Donors announce new conservation pledges.',
  'The fund reports $870 million in signed commitments.','Trustees opened the first round of fundraising.',[
    ['forest','Funding','Will signed commitments reach $1B by March 31?',45,-8,63,1280,1596,
      'Signed funding agreements must total at least $1B by Mar 31, 23:59 UTC.','Verbal pledges do not count.',
      'The fund verified $1.03B of signed commitments.',true]
  ])
worldStory('bank','Pacific lending summit',['JP','AU','IN'],'economy','Asian development bank central banks credit lending economy',
  'Development bank board minutes','Proposal','Board publishes a proposal for a regional credit facility.',
  'Three more members endorse the proposal.','Governors opened public comment on regional credit.',[
    ['fund','Credit','Will the board approve a new credit facility on Monday?',51,7,74,970,34,
      'The board must adopt the proposal by Jan 25 at 22:00 UTC.','Statements of support do not count as approval.',
      'The board approved the facility at 19:00 UTC.',true]
  ])
