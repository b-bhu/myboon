// Fictional outcomes and measurements for an offline two-day rehearsal.
const moreNames={finance:'Finance & Business',economy:'Economy',weather:'Weather & Climate',tech:'Technology & AI',culture:'Culture & Entertainment',space:'Science & Space',gaming:'Gaming',esports:'Esports',mentions:'Mentions',legal:'Legal & Courts',internet:'Social & Internet'}
const moreShort={...moreNames,finance:'Finance',weather:'Weather',tech:'Tech & AI',culture:'Culture',space:'Science',legal:'Legal',internet:'Internet'}
const moreLabels={sports:'Sports',crypto:'Crypto',politics:'Politics',world:'World',...moreNames}
const moreCategory=g=>g.category||(g.storyId?'world':g.eventId?'politics':g.fast||g.kind?'crypto':'sports')
const moreEvents={}
// Cricket trading closes at kickoff, before the Test has an official score.
Object.defineProperties(get('cricket'),{
  result:{get:()=>demoClock.resolved?.cricket?'Draw':null},
  final:{get:()=>demoClock.resolved?.cricket?'The demo Test match ended in a draw.':'Trading closed at kickoff. Awaiting the final scorecard.'}
})
const moreState=()=>demoClock.more||{}
const moreFor=g=>moreEvents[g.seriesId]
const moreByCategory=id=>Object.values(moreEvents).filter(e=>e.category===id)
const moreStage=g=>moreState().steps?.[g.seriesId]||0
const moreClosed=g=>moreStage(g)>=2||moreStage(g)===1&&(g.later===0||g.later===100)
const moreStatus=g=>moreStage(g)===1&&moreClosed(g)?'Awaiting verification':['Open','Updated','Closed','Verifying','Settled'][moreStage(g)]
const morePrice=g=>g.result?g.won?100:0:moreStage(g)?g.later:g.prices[day]
function moreAdvance(g,target){
  if(!g?.seriesId||!Number.isInteger(target)||target>4)return
  while(moreStage(g)<target){
    demoClock.more={...moreState(),steps:{...moreState().steps,[g.seriesId]:moreStage(g)+1}}
    saveClock()
    if(typeof checkTriggers==='function')checkTriggers()
    ledger.settle()
  }
}
function addSeries(category,id,name,filter,close,source,rule,context,update,final,rows,options={}){
  const e={category,id,name,filter,source,rule,context,update,final,...options,list:[]}
  moreEvents[id]=e
  const time=base+close*hours
  for(const [index,[choice,p,later,won]] of rows.entries()){
    const key=options.legacy||`more-${id}-${index}`
    const existing=get(key)
    const m=existing||{}
    const volume=existing?.volume||(Math.round(85+p*12+close%45)*1000)
    const depth=300+Math.floor(volume/1200)
    const question=existing?.question||(rows.length===1?name:`${name} · ${choice}`)
    Object.assign(m,{id:key,seriesId:id,choice,category,topic:moreNames[category],question,source,won,later,volume,
      tags:[m.tags,filter,options.tags,name,choice,moreNames[category]].join(' '),
      eventAt:options.release||options.start!=null?base+(options.start??close)*hours:null,resultAt:time+(options.delay??1)*hours,release:!!options.release,
      close,rules:typeof rule==='function'?rule(choice,index):rule,
      sizes:m.sizes||[[depth,depth],[depth,depth]],prices:m.prices||[p,p],moves:m.moves||[Math.round((later-p)/2),0]})
    Object.defineProperties(m,{
      result:{get:()=>moreStage(m)===4?(won?'Yes':'No'):null},
      liveMove:{get:()=>moreStage(m)?morePrice(m)-m.prices[day]:m.moves[day]}
    })
    if(!existing)catalog.push(m)
    e.list.push(m)
  }
}
function single(cat,id,name,filter,h,source,rule,context,update,final,p,q,won,opts={}){
  addSeries(cat,id,name,filter,h,source,rule,context,update,final,[['Yes',p,q,won]],opts)
}
function legacy(cat,id,filter,context,update,final,late,won,extra={}){
  const g=get(id)
  single(cat,id,g.question,filter,g.close,g.source,g.rules,context,update,final,g.prices[0],late,won,{legacy:id,...extra})
}
for(let d=0;d<3;d++){
  const date=25+d,hot=[32,33,31][d],high=[31.8,33.1,31.2][d]
  const rows=[
    [[12,0],[26,12],[39,62],[17,22],[6,4]],
    [[5,0],[13,0],[28,0],[37,75],[17,25]],
    [[25,0],[31,66],[24,25],[12,8],[8,1]]
  ][d].map(([p,q],i)=>[['≤ 30°C','31°C','32°C','33°C','≥ 34°C'][i],p,q,i===hot-30])
  addSeries('weather','mumbai'+date,`Mumbai high · Jan ${date}`,'Mumbai',30.5+d*24,'Santacruz station · Mumbai',
    c=>`Yes if the Jan ${date} daily high at Santacruz rounds to ${c}. Local midnight to midnight IST. Round to the nearest °C, halves up.`,
    `Forecast high ${hot}°C · Santacruz station · IST`,`The high so far is ${high-.5}°C. The daily report is pending.`,
    `Final high ${high}°C, rounded to ${hot}°C at Santacruz.`,rows,
    {tags:'Mumbai India temperature heat weather',start:15.5+d*24,delay:2,trace:[26,25,24,25,27,28,hot-2,hot,hot-1,hot-3,hot-4,27],unit:'°C',axis:'Forecast · IST',ticks:['00:00','12:00','22:00']})
}
single('weather','monsoon','Will Mumbai get 5 mm of rain on Jan 25?','Mumbai',30.5,'Santacruz station · Mumbai',
 'Yes if measured precipitation reaches at least 5.0 mm during Jan 25, midnight to midnight IST.','Forecast 3.2 mm · Chance of showers','The station has recorded 2.6 mm of rain.','The station recorded 3.8 mm, below 5 mm.',28,17,false,{start:15.5,delay:2,tags:'Mumbai India rainfall rain'})
legacy('weather','snow','New York','Weekly forecast · 3.5 inches','Central Park reports 3.1 inches so far.','The seven daily reports total 4.3 inches.',58,true,{start:17})
single('weather','london','London high above 10°C on Jan 26?','London',60,'Heathrow station · London','Yes if the Jan 26 high in London local time is strictly above 10.0°C, using the unrounded official reading.','Forecast high 9°C · Cloudy','The observed high rises to 9.8°C.','Heathrow reached 10.0°C, which does not exceed 10°C.',41,49,false,{start:36,tags:'UK temperature'})
legacy('finance','oil','Commodities','Brent · $83.20 per barrel','Brent trades at $85.20 before settlement.','The official settlement was $84.80, below $85.',57,false,{trace:[82,82.6,83,83.6,83.2,82.8,83.2],unit:'$',axis:'Brent · USD',target:85})
single('finance','nvda','NVIDIA above $150 at Monday’s close?','Stocks',33,'Nasdaq · official closing price',
 'Yes if NVDA closes above $150 on Jan 25 at 16:00 New York time. After-hours prices are excluded.',
 'NVDA · $148.20 · Target $150','NVDA trades at $151.05 in the last hour.','The official closing price was $151.42.',43,72,true,
 {tags:'NVDA NVIDIA stocks price',trace:[145,147,146,148,144,147,148.2],unit:'$',axis:'NVDA · USD',target:150})
single('finance','earn','Will NVIDIA beat the $1.20 EPS estimate?','Earnings',251,'NVIDIA · earnings release',
 'Yes if first-reported adjusted diluted EPS exceeds $1.20. GAAP EPS and revisions are excluded.','Adjusted EPS · Prior $1.12 · Estimate $1.20','Analysts maintain the $1.20 reference.','Adjusted diluted EPS was $1.24.',61,69,true,{tags:'NVDA earnings NVIDIA',release:true})
single('finance','index','S&P 500 up on Monday?','Indices',33,'S&P 500 · official close','Yes if Monday’s regular close exceeds the prior close of 6,100.','Prior close · 6,100','The index reaches 6,098 before close.','Monday closed at 6,090.',52,44,false)
single('finance','fx','EUR/USD above 1.10 on Friday?','Forex',124,'Daily EUR/USD fixing','Yes if the Jan 29 16:00 UTC fixing is greater than 1.1000.','Last fixing · 1.0980','Indicative rate reaches 1.1031.','The published fixing was 1.1012.',38,63,true)
single('finance','ipo','Will Orbit list shares by June?','IPOs',3060,'Exchange listing record','Yes if public trading begins before June 1 UTC. Filing alone does not qualify.','Orbit filed a draft prospectus.','The exchange reviews the listing.','Orbit began trading on May 17.',53,68,true)
legacy('economy','fed','Rates','Fed funds upper bound · 4.50%','Officials signal a possible cut.','The upper bound dropped from 4.50% to 4.25%.',56,true,{release:true})
addSeries('economy','fedmarch','Fed decision · March','Rates',1279,'Federal Reserve · March statement',
 c=>`Yes if the upper bound changes by the selected amount at the March meeting (${c}). A basis point is 0.01 percentage points.`,
 'Prior upper bound · 4.25%','Traders increase expectations of a quarter-point cut.','The upper bound moved from 4.25% to 4.00%, a 25 bp cut.',
 [['Hike',8,4,false],['No change',36,23,false],['Cut 25 bp',44,61,true],['Larger cut',12,12,false]],{release:true,tags:'Fed Federal Reserve FOMC interest rates'})
single('economy','cpi','US inflation above 3% in January?','Inflation',457.5,'BLS · CPI release','Yes if the first January headline CPI annual change exceeds 3.0%. Revisions do not count.','Annual CPI · Prior 2.9% · Consensus 3.0%','Consensus rises to 3.1%.','The first headline reading was 3.0%.',47,58,false,{release:true,tags:'CPI USA inflation'})
single('economy','jobs','US payrolls up by at least 150k?','Jobs',289.5,'BLS · jobs report','Use the first January nonfarm payroll change. At least 150,000 jobs pays Yes.','Prior change · +112,000','Survey median rises to +160,000.','First release showed +163,000.',54,62,true,{release:true,tags:'employment labor'})
addSeries('tech','models','Top AI lab at month end','AI',180,'Model Arena · Jan 31 snapshot',
 c=>`Yes if ${c} leads the published text benchmark at 23:59 UTC. Ties use the higher unrounded score.`,
 'Text leaderboard · Northstar leads by 3 points','Atlas moves into first place by one point.','Atlas scored 1,442, ahead of Northstar at 1,438.',
 [['Northstar',52,36,false],['Atlas',34,55,true],['Other',14,9,false]],{tags:'AI models benchmark ranking'})
single('tech','model','Will OpenAI release a new model in February?','AI',852,'Official model release notes','Yes if a new general-purpose model becomes publicly available via API in February UTC. A preview does not count.','No general release yet','A preview opens for testers.','The public API was released on Feb 26.',47,66,true)
single('tech','phone','Next iPhone starts above $1,000?','Devices',1970,'Apple · US store','Yes if the base model’s US launch price before taxes exceeds $1,000.','Last base price · $899','A launch event is announced.','The entry model launched at $999.',38,34,false,{tags:'Apple price iPhone'})
single('tech','compute','H100 rental below $2 per hour?','Compute',180,'Compute index · final observation','Yes if the Jan 31 UTC final H100 index is below $2 per GPU-hour.','GPU rental · $2.14 per hour','The rental index drops to $2.03.','The index closed at $1.98.',23,48,true)
legacy('culture','awards','Awards','Oscars · Best Picture','An animated feature wins the critics’ prize.','No Animated Feature nominee won Best Picture.',21,false,{delay:4})
addSeries('culture','film','Best Picture · Silver Screen Awards','Awards',352,'Awards committee · winner list',
 c=>`Yes if ${c} wins Best Picture. Use the first announced winner if tied.`,
 'Three nominees · Film awards','The jury confirms voting has closed.','The jury named Night Ferry Best Picture.',
 [['Night Ferry',44,56,true],['Marigold',35,28,false],['Horizon',21,16,false]],{delay:3,tags:'movies cinema best film awards'})
single('culture','box','Will Horizon open above $50M?','Movies',204,'Box office · US final weekend','Yes if the final domestic opening weekend exceeds $50 million. Previews included.','Opening estimate · $49M','The distributor estimates $52M.','Final opening weekend totaled $51.2M.',47,62,true)
single('culture','album','Will North Pier debut at number one?','Music',156,'Weekly album chart','Yes if North Pier ranks first on the first weekly album chart after release.','Preorders rank second.','Streams rise on release day.','The album debuted at number two.',42,55,false,{release:true})
legacy('space','launch','Launches','Starbase · Target Jan 29','Mission control clears the vehicle for launch.','Liftoff was confirmed on Jan 29.',86,true,{start:126})
single('space','orbit','Will the lunar orbiter reach orbit?','Missions',540,'Mission control log','Yes if mission control confirms stable lunar orbit by Feb 15 UTC. A flyby is insufficient.','Cruise phase · Navigation nominal','The insertion burn begins.','Mission control confirmed a stable orbit.',76,83,true)
single('space','science','New exoplanet confirmed in January?','Research',180,'Demo observatory catalog','Yes if the observatory publishes a confirmed entry before Feb 1 UTC. Candidates are excluded.','Two candidates await review.','The team publishes preliminary spectra.','Neither candidate reached confirmed status.',36,22,false)
single('gaming','release','Will GTA VI launch before July?','Releases',3780,'Publisher release log','Yes if a full retail version is playable before July 1 UTC. Early beta access does not count.','Retail release pending','The publisher confirms a summer launch window.','The full release was in August.',57,34,false,{tags:'GTA 6 video games Rockstar'})
single('gaming','sales','Will Rift Run sell 1M copies by Friday?','Sales',132,'Publisher sales report','Yes if paid copies reach one million by Jan 29 UTC. Exclude free downloads.','Reported sales · 820K','The publisher reports another 120K copies.','The final tally reached 1.02M.',64,81,true)
addSeries('esports','arena','Nova vs Pulse · Counter-Strike','Counter-Strike',35,'Arena league · official score',
 c=>`Yes if ${c} wins the best-of-three match. Overtime counts.`,'Arena League · Best of 3','Nova wins map one, 13–9.','Pulse won the series 2–1.',[['Nova',55,73,false],['Pulse',45,27,true]],{start:32,delay:.5,tags:'CS2 esports tournament maps'})
single('esports','dota','Will Ember win the Dota 2 final?','Dota 2',153,'Tournament final score','Yes if Ember wins the best-of-five final against Harbor.','Ember vs Harbor · Best of 5','The series is tied 2–2.','Ember won the deciding game.',53,51,true,{start:149})
addSeries('mentions','call','NVIDIA earnings call','Earnings',252,'Investor relations · call recording',
 c=>`Yes if the CEO says “${c}” during remarks or Q&A. Exact words only, ignoring case. Analysts and other speakers are excluded.`,
 'CEO · Prepared remarks and Q&A','Prepared remarks complete. The CEO mentioned China. Q&A remains.','Recording verified. The CEO said AI and China. Only an analyst said tariffs.',
 [['AI',89,92,true],['China',64,100,true],['Tariffs',41,29,false]],{start:251,independent:true,tags:'NVDA CEO NVIDIA speech earnings words'})
addSeries('mentions','presser','Central bank press conference','Speeches',80,'Central bank recording',
 c=>`Yes if the chair says “${c}” during the press conference. Exact words only, including Q&A. Reporters do not count.`,
 'Chair · Live Q&A included','The opening statement is complete.','The chair said inflation but never said recession.',
 [['Inflation',88,94,true],['Recession',38,24,false]],{start:79.5,independent:true,tags:'Fed speeches words'})
single('legal','appeal','Will the patent appeal be granted?','Courts',300,'Court docket · order','Yes if the court grants the appeal before Feb 6 UTC. A hearing date alone does not count.','Case 27-14 · Decision pending','A hearing appears on the docket.','The appeal was denied.',44,61,false)
single('legal','ruling','Merger cleared by March 31?','Regulation',1596,'Competition authority register','Yes if unconditional approval appears by March 31 UTC.','Review phase two','The authority closes its consultation.','Clearance was granted without conditions.',58,73,true)
single('internet','video','Will the trailer reach 10M views in 24 hours?','Creators',29,'Official channel · public view counter','Yes if the original upload records at least 10 million public views in its first 24 hours. Reposts are excluded.','Official upload · First day','The video passes 8.5 million views.','The counter showed 10.8 million views at cutoff.',58,76,true,{start:5,tags:'YouTube social video'})
single('internet','apps','Will Loop top the US App Store on Friday?','Rankings',132,'US free apps chart','Yes if Loop ranks first in the US free app chart at the Friday UTC close.','Current rank · #4','Loop reaches second place.','Loop finished second.',20,39,false)
