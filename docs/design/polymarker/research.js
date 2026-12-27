// Punctuation, abbreviations and betting terms should resolve to the same demo market.
function searchText(s){
  return String(s).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/\b([a-z])\.([a-z])\.?/g,'$1$2').replace(/[’']/g,'')
    .replace(/\b(vs?|versus)\.?(?=\s)/g,' ').replace(/\bbtts\b/g,'both teams to score')
    .replace(/\bmanchester (united|city)\b/g,'man $1').replace(/\b([ou])\s*(\d+\.\d+)\b/g,(_,a,n)=>(a==='o'?'over ':'under ')+n)
    .replace(/[^\p{L}\p{N}.]+/gu,' ').replace(/\.(?!\d)/g,' ').trim().replace(/\s+/g,' ')
}
const matchTerms=(txt,words)=>words.every(w=>searchText(txt).includes(w))
function secondHalf(){
  if(day||closed(get('merseyWinner')))return
  demoClock.secondHalf=true
  saveClock()
  ledger.settle()
  replace({})
}
const merseyQuotes={Winner:[78,15,7],Goals:[39,61],Scoring:[40,60],Spread:[34,66],LowGoals:[64,36],HighGoals:[15,85],Player:[10,90]}
const liveQuotes=g=>!day&&demoClock.secondHalf&&g.fixture==='mersey'?g.secondHalf||merseyQuotes[g.id.slice(6)]:null
function evidenceLink(g,label='Read source & price context'){
  return act('evidence:'+g.id,label+icon('next'),'more evidenceLink')
}
function readEvidence(g){
  const group=g.eventId?civicEvents[g.eventId]:g.seriesId?moreFor(g):g.storyId?worldOf(g):null
  const stage=g.eventId?civicStage(g):g.storyId?worldStage(g):g.seriesId?moreStage(g):0
  const news=g.eventId?group.headline:g.storyId?group.lead:g.seriesId?group.context:g.updates?.[day]?.[2]
  const newer=stage?group.update:''
  const survey=g.eventId?group.groups[0].list.filter(m=>m.poll):[]
  const index=preferredSide(g),last=chance(g,index)
  const d=g.fast?last-50:liveQuotes(g)?last-[g.prices[0],...g.others[0]][index]:
    g.eventId||g.seriesId||g.storyId?(index?-1:1)*g.liveMove:index?g.otherMoves?.[index-1]??-g.moves[day]:g.moves[day]
  const context=g.fast&&!priceAvailable(g)?'Reference price unavailable.':g.fast?`The reference moved from ${usdPrice(g.asset,refAt(g.asset,g.start))} to ${usdPrice(g.asset,currentAsset(g))}. The demo uses distance from the target and time left to price this round.`:
    g.storyId?group.prior:g.eventId&&group.id==='india'?'A two-point gap in vote share leaves the seat outcome uncertain. Constituencies decide the seat count.':
    g.seriesId&&group.trace?'The reference chart tracks the underlying measure. The odds chart tracks the probability of the chosen result.':''
  const final=closed(g)&&g.result
  show('Source file',`<div class="sourceFile"><small>Fictional report · Demo only</small><h3>${title(g)}</h3>
    ${final?stat('Verified outcome',g.result):stat(side(g,index)+' · '+(stage?'since opening':liveQuotes(g)?'since half-time':g.fast?'vs 50%':'24h'),`${Math.max(0,Math.min(100,last-d))}% → ${last}%`)}
    ${news?`<h4>Initial report</h4><p>${news}</p>`:''}
    ${newer?`<h4>Latest update</h4><p>${newer}</p>`:''}
    ${survey.length?`<h4>Voter panel · Jan 23</h4><p>1,200 respondents chose a preferred alliance. These results measure vote share, not seats.</p>${survey.map(m=>stat(m.choice,m.poll+'%')).join('')}`:''}
    ${context?`<h4>Market context</h4><p>${context}</p>`:''}
    ${!g.fast?'<p>Odds reflect simulated trading. The report alone cannot explain every price change.</p>':''}
    <h4>Resolution record</h4><b>${g.source}</b><p>${g.rules}</p>
    ${final&&g.final?`<p>${g.final}</p>`:`<p>Trading cutoff · ${when(closeTime(g),true)}</p>`}</div>`)
}
