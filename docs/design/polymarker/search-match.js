// Search the contract, not just the event title. Keep signs and score order
// until after parsing because searchText intentionally strips punctuation.
const marketMatcher=(()=>{
  const cache=new WeakMap()
  const aliases={
    btc:'bitcoin',xbt:'bitcoin',eth:'ethereum',ether:'ethereum',sol:'solana',ripple:'xrp',cryptocurrency:'crypto',
    lfc:'liverpool',liv:'liverpool',efc:'everton',eve:'everton',spurs:'tottenham',utd:'united',soccer:'football',spread:'handicap',spreads:'handicap',
    wins:'win',winner:'win',draws:'draw',totals:'total',ht:'halftime',goal:'goals',props:'prop',
    nz:'zealand',nzl:'zealand',aus:'australia',ind:'india',rsa:'southafrica',
    usa:'us',america:'us',american:'us',britain:'uk',gb:'uk',french:'france',indian:'india',elections:'election',
    democrat:'democrats',dem:'democrats',dems:'democrats',gop:'republicans',republican:'republicans',
    seat:'seats',markets:'market',ranges:'range',targets:'target',temp:'temperature',rates:'rate',above:'over',below:'under',
    nvda:'nvidia',oscar:'oscars',stocks:'stock',films:'film',movies:'film'
  }
  const ignored=new Set('a an the will is does do on of in at by to for and or fc'.split(' '))
  function terms(text){
    const raw=String(text)
      .replace(/\bU\.S\.A\.?/gi,'usa ')
      .replace(/\bUS\$/g,'$')
      .replace(/\bS\s*&?\s*P\s*500\b/gi,'sp500')
      .replace(/\bGTA\s*(?:6|VI)\b/gi,'gta6')
      .replace(/\b(\d+)\s*[-–]\s*(\d+)k\b/gi,'$1k $2k')
      .replace(/(\d),(?=\d{3}\b)/g,'$1')
      .replace(/\$(\d+(?:\.\d+)?)M\b/g,(_,n)=>String(n*1e6))
      .replace(/\b(\d+(?:\.\d+)?)k\b/gi,(_,n)=>String(n*1000))
      .replace(/(\d+)\s*°?\s*c\b/gi,'$1')
      .replace(/≤/g,' under ').replace(/≥/g,' over ')
      .replace(/\b(\d+)[\s-]*(minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/gi,(_,n,u)=>
        n*({h:60,d:1440}[u[0].toLowerCase()]||1)+'min')
    const normalized=searchText(raw)
      .replace(/\bunited states(?: of america)?\b/g,'us')
      .replace(/\b(?:united kingdom|great britain)\b/g,'uk')
      .replace(/\bsouth africa\b/g,'southafrica')
      .replace(/\b(?:english )?premier league\b/g,'epl')
      .replace(/\bchampions league\b/g,'ucl')
      .replace(/\bmanchester (utd|u)\b/g,'man united')
      .replace(/\b(?:1st|first) half\b/g,'halftime')
      .replace(/\bhalf time\b/g,'halftime')
      .replace(/\b(?:goal scorer|goalscorers)\b/g,'goalscorer')
      .replace(/\b2nd half\b/g,'second half')
      .replace(/\b(?:over and under|over under)\b/g,'total')
      .replace(/\b(?:moneyline|match winner)\b/g,'win')
      .replace(/\b(?:fed(?:eral)? reserve)\b/g,'fed')
      .replace(/\bno change\b/g,'unchanged')
    return normalized.split(' ').filter(w=>w&&!ignored.has(w))
      .map(w=>Object.hasOwn(aliases,w)?aliases[w]:/^\d+\.\d+$/.test(w)?String(Number(w)):w)
  }
  function describe(g){
    if(cache.has(g))return cache.get(g)
    const f=g.fixture&&gameById(g.fixture)
    const story=g.storyId&&worldOf(g)
    const category=moreCategory(g)
    const tags=[moreLabels[category],g.topic,g.tags,g.label,g.asset,g.kind,g.sport,g.party,g.player]
    if(f)tags.push(f.name,f.league,f.venue,'game match football',f.league==='epl'?'England':'')
    if(g.group==='winner'||g.group==='halfWinner')tags.push('match winner')
    if(g.group==='teamTotals'||g.group==='halfTeamTotals')tags.push('team total')
    if(g.group==='secondTotals'||g.group==='halfTotals')tags.push('total')
    if(g.player)tags.push('player prop')
    if(g.fast)tags.push('fast market price up down',g.mins+'min')
    if(g.asset)tags.push(coins[g.asset]?.name)
    if(story)tags.push(story.name,worldTopics[story.topic],...story.places.flatMap(code=>[code,...worldCountries[code]]))
    if(g.eventId)tags.push(civicName(g),civicGroup(g).name,g.group==='control'?'win':'')
    if(g.seriesId)tags.push(moreFor(g).filter,moreFor(g).name)
    const sides=outcomes(g).map(terms)
    const primary=terms([g.fast?g.asset:g.question,g.choice,g.label].filter(Boolean).join(' '))
    const words=new Set([...terms(tags.filter(Boolean).join(' ')),...primary,...sides.flat()])
    const choice=terms(g.choice||'')
    // A bare seat count or temperature should land on its containing bucket.
    let contains
    if(g.group==='seats'||(g.category==='weather'&&g.choice?.includes('°'))){
      const [lo,hi]=choice.filter(w=>/^\d+$/.test(w)).map(Number)
      if(hi!=null)contains=n=>n>=lo&&n<=hi
      else if(g.choice.startsWith('Under'))contains=n=>n<lo
      else if(g.choice.startsWith('≤'))contains=n=>n<=lo
      else if(g.choice.startsWith('≥')||choice.includes('more'))contains=n=>n>=lo
      else contains=n=>n===lo
    }
    const entry={words,sides,primary,choice,contains,team:terms(g.team||'')}
    cache.set(g,entry)
    return entry
  }
  return function marketMatcher(q){
    const raw=String(q??'').trim()
    const words=terms(raw==='IN'?'india':raw)
    if(!words.length)return ()=>({index:0,score:0})
    const scoreline=raw.match(/(?:^|\s)(\d)\s*[-:–−]\s*(\d)(?![.\d])/)
    const handicap=!scoreline&&raw.match(/(?<!\d)([+−-])\s*(\d+\.\d+)\b/)
    const sideWords=handicap?terms(raw.slice(0,handicap.index)):[]
    const interval=words.find(w=>/^\d+min$/.test(w))
    const count=words.filter(w=>/^\d+$/.test(w))
    const bucket=count.length===1&&(words.length>1||/°|\dC\b/i.test(raw))&&
      !words.some(w=>['under','over','more'].includes(w))
    const direction=words.find(w=>['yes','no'].includes(w))||words.find(w=>['over','under','up','down','draw'].includes(w))
    const totals=direction==='over'||direction==='under'
    return g=>{
      if(!g||g.displayOnly)return null
      if(interval&&g.fast&&g.mins!==parseInt(interval,10))return null
      if(scoreline&&(g.group!=='exact'||g.choice!==scoreline[1]+'–'+scoreline[2]))return null
      if(handicap&&!g.label?.toLowerCase().includes('handicap'))return null
      const {words:all,sides,primary,choice,contains,team}=describe(g)
      let score=1
      for(const [j,w] of words.entries()){
        if(contains&&bucket&&w===count[0]){
          if(!contains(+w))return null
          score+=12
        }else if(all.has(w))score+=primary.includes(w)?10:4
        else if(j===words.length-1&&/^[a-z]{3,}$/.test(w)&&[...all].some(t=>t.startsWith(w)))score++
        else return null
      }
      let index=0
      if(handicap){
        const sign=handicap[1]==='+'?'+':'-'
        index=outcomes(g).findIndex(s=>s.replace('−','-').includes(sign+Number(handicap[2])))
        if(index===-1)return null
        const named=sideWords.length?sideWords:words
        const team=named.slice().reverse().find(w=>sides.some(s=>s.includes(w))&&!/^\d/.test(w))
        if(team&&!sides[index].includes(team))return null
      }else{
        // Prefer an explicit side. Without one, use a uniquely named team
        // or player, preserving the home/default side for a full fixture.
        const explicit=direction?sides.findIndex(s=>s.includes(direction)):-1
        const hits=sides.map(s=>s.some(w=>words.includes(w)&&!sides.every(t=>t.includes(w))))
        if(explicit!==-1)index=explicit
        else if(hits.filter(Boolean).length===1)index=hits.indexOf(true)
        if(explicit!==-1)score+=12
      }
      if(choice.length&&choice[0]!=='yes'&&choice.every(w=>words.includes(w)))score+=14
      if(primary.join(' ')===words.join(' '))score+=20
      if(g.fast)score+=interval?24:g.mins===5?14:8
      if(g.fixture){
        if(g.group==='winner'||g.label==='Match winner')score+=24
        if(g.group==='totals'||g.id.endsWith('Goals'))score+=totals?24:5
        if(g.group==='scoring'||g.group==='spreads')score+=10
        if(team.length&&team.every(w=>words.includes(w)))score+=3
      }
      return {index,score}
    }
  }
})()
