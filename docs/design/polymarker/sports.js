// Illustrative two-day schedule. Every row opens the same catalog item used by
// search, saved outcomes, the order book and portfolio settlement.
const {sports, sportsAction, sportIcon} = (() => {
  const names={
    football:'Football',cricket:'Cricket',tennis:'Tennis',basketball:'Basketball',
    baseball:'Baseball',mma:'MMA',hockey:'Hockey',more:'More sports',
    rugby:'Rugby',badminton:'Badminton',esports:'Esports'
  }
  const icons={
    football:'<circle cx="12" cy="12" r="10"/><path d="m12 7 4.8 3.5-1.9 5.5H9.1l-1.9-5.5zM12 7V3m4.8 7.5 4.5-1.6m-14.1 1.6L3 9m6.1 7-2.4 3.9m8.2-3.9 2.4 4"/>',
    cricket:'<path d="m3 17 10-10 4 4L7 21l-2-1-2-1zM15 9l6-6M6 14l4 4"/><circle cx="18.5" cy="18.5" r="3.5"/><path d="m17 21 4-4"/>',
    tennis:'<circle cx="12" cy="12" r="10"/><path d="M10 2a8 8 0 0 1-8 8m12 12a8 8 0 0 1 8-8"/>',
    basketball:'<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2v20M5 5q8 7 0 14M19 5q-8 7 0 14"/>',
    baseball:'<circle cx="12" cy="12" r="10"/><path d="M2 11q9 0 9-9m2 20q0-9 9-9M5 9l1 3m1-5 3 2m-2-5 4 1m0 14 4 1m-2-5 3 2m1-5 1 3"/>',
    mma:'<path d="M5 15c-3-2-4-8 0-8l2 4V5c0-3 4-3 4 0v4-5c0-3 4-3 4 0v5-4c0-3 4-3 4 1v4-3c0-2 3-1 3 1v4l-4 5H7zM7 17v5h11v-5"/>',
    hockey:'<path d="M15 2 9 17H3a2 2 0 0 0 0 4h6q2 0 3-2l6-16m-3 3 1 .5"/><ellipse cx="19" cy="17" rx="3.4" ry="1.4"/><path d="M15.6 17v3c0 2 6.8 2 6.8 0v-3"/>',
    more:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
    rugby:'<path d="M3 21Q-1 2 21 3q1 21-18 18ZM8 16l8-8M9 12l3 3m0-6 3 3"/>',
    badminton:'<path d="M3 17 8 22M5 14l5 5 12-7-10-10zM5 14q-6 7 0 8 3 0 5-3M7 16L17 7"/>',
    esports:'<path d="M7 5h10q4 0 5 12 0 5-6-1H8q-6 6-6 1Q3 5 7 5ZM6 10h4m-2-2v4m8-3h1m1 3h1"/>'
  }
  const sportIcon=(id,cls='')=>`<svg class="sportGlyph ${cls}" aria-hidden="true" viewBox="0 0 24 24">${icons[id]}</svg>`
  const fixtures=[
    {sport:'cricket',league:'T20 World Cup',sides:['India','South Africa'],p:58,start:-3,close:1,volume:1240,
      status:'16.2 overs',score:['168/6','139/4'],winner:0,rule:'A super over counts.'},
    {sport:'tennis',league:'Australian Open',sides:['Carlos Alcaraz','Jannik Sinner'],p:62,start:-2,close:2,volume:790,
      status:'Set 3',score:['6 4 3','4 6 2'],winner:0,rule:'This market is for this match only, not the tournament title.'},
    {sport:'basketball',league:'Liga ACB',sides:['Madrid','Barcelona'],p:51,start:-1,close:1,volume:550,
      status:'3rd quarter',score:['56','54'],winner:1,rule:'Includes overtime.'},
    {sport:'baseball',league:'Winter League',sides:['Caracas','Lara'],p:48,start:7,close:11,volume:410,winner:0,rule:'Includes extra innings.'},
    {sport:'hockey',league:'NHL',sides:['Toronto','Boston'],p:53,start:10,close:13,volume:895,winner:1,rule:'Includes overtime and shootouts.'},
    {sport:'mma',league:'Fight Night',sides:['J. Park','A. Cruz'],p:55,start:15,close:16,volume:310,winner:0,rule:'The official judges’ decision counts.'},
    {sport:'rugby',league:'Champions Cup',sides:['Leinster','Toulouse'],p:49,start:29,close:31,volume:240,winner:1,rule:'Knockout match. Includes extra time.'},
    {sport:'badminton',league:'Indonesia Masters',sides:['P. Singh','T. Wang'],p:64,start:40,close:42,volume:185,winner:1}
  ]
  for(const f of fixtures){
    const {sport,league,sides,p,close,volume,winner,rule}=f
    const question=sides.join(' vs ')
    const g={
      id:'match-'+sport,sport,eventAt:base+f.start*hours,sides,question,topic:league,label:'Winner',tags:'sports '+names[sport]+' '+league,
      volume:volume*1000,close,prices:[p,p+2],moves:[3,2],otherMoves:[-3],sizes:[[640,520],[410,390]],
      source:league+' match report',rules:`The official winner of ${question} wins. ${rule||''} A draw or no contest voids this market.`,
      result:sides[winner],final:sides[winner]+' won the simulated match.'
    }
    if(sport==='cricket'){
      const {result,final}=g
      const split=()=>demoClock.split?.[g.id]===50
      Object.defineProperties(g,{
        result:{get:()=>split()?'50/50 split':result},
        final:{get:()=>split()?'Match abandoned. Each share pays 50¢.':final}
      })
      g.rules=`The official winner of ${question} wins. ${rule} In this simulation an abandoned match with no result pays 50¢ per share on each side.`
    }
    if(f.score){
      g.scoreboard={status:f.status,scores:f.score}
      const score=sides.map((s,i)=>s+' '+f.score[i]).join(', ')
      g.updates=[[score,12,f.status+'. '+score+'.']]
    }
    catalog.push(g)
    f.market=g
  }


  const sportButton=(id,label,cls)=>act('sport:'+id,label,cls)
  const directoryRow=(id,label,graphic)=>sportButton(id,graphic+'<span>'+label+'</span>'+icon('next'),'sportsLink')
  const footballLeagues=()=>['epl','ucl'].map(id=>link(id,mark(id)+'<span>'+leagues[id]+'</span>'+icon('next'),'sportsLink')).join('')
  function directory(){
    return '<div class="sportsGrid">'+Object.keys(names).slice(0,8).map(id=>
      sportButton(id,sportIcon(id)+'<span>'+names[id]+'</span>','sportTile')).join('')+'</div>'
  }
  function scoreLine(symbol,name,score,g,i){
    return `<span class="sportLine"><span>${symbol}${name}</span><span>${score}</span><b>${chance(g,i)}%</b></span>`
  }
  function fixtureCard(f){
    const g=f.market||f.markets[0]
    if(closed(g)){
      return act('read:'+g.id,`<span>${g.question}</span><strong>${g.result||'Pending'}</strong>`,'sportsLink')
    }
    const playing=f.start<=day*24
    const sport=f.market?f.sport:'football'
    const competition=f.market?f.league:leagues[f.league]
    const status=playing?f.status||matchPhase(f):dateLabel(matchDay(f))+' '+startTime(f)+' UTC'
    const label=`<span class="sportMeta"><span>${names[sport]}</span><span>${competition}</span><span class="${playing?'inPlay':''}">${status}</span></span>`
    const scores=f.market?f.score:score(f).split(' – ')
    const lines=(f.market?[0,1]:[0,2]).map((i,j)=>{
      const symbol=f.market?participantImage(g,g.sides[i]):crest(j?f.b:f.a)
      return scoreLine(symbol,g.sides[i],playing?scores?.[j]||'':'',g,i)
    }).join('')
    const draw=f.market?'':`<span class="sportDraw">Draw <b>${chance(g,1)}%</b></span>`
    return act(f.market?'read:'+g.id:'game:'+f.id,label+lines+draw,'sportBoard')
  }
  function sportList(id){
    const matches=[...games,...fixtures].filter(f=>!id||(f.sport||'football')===id)
    const open=matches.filter(f=>!closed(f.market||f.markets[0]))
    const current=open.filter(f=>f.start<=day*24).sort(byTime)
    const later=open.filter(f=>f.start>day*24).sort(byTime)
    const past=matches.filter(f=>closed(f.market||f.markets[0])).sort((a,b)=>b.start-a.start)
    const boards=arr=>arr.map(fixtureCard).join('')
    const liveList=current.length?section('Live now',current.length>3?'sport:live':'','All live events')+boards(current.slice(0,3)):''
    const soon=later.length?section('Starting soon',!id&&later.length>3?'sport:schedule':'','Schedule')+boards(id?later:later.slice(0,3)):''
    const results=past.length?section('Results')+boards(past):''
    const extra=id==='cricket'||id==='tennis'?section(id==='tennis'?'Tournament winner':'Test match')+marketLink(get(id)):''
    const leaguesBlock=id==='football'?section('Leagues')+footballLeagues():''
    if(!id){
      if(route.sport==='live')return section('All live events')+(boards(current)||'<p>No events live right now.</p>')
      if(route.sport==='schedule')return section('Schedule')+(boards(later)||'<p>No upcoming matches.</p>')
      return section('All sports','sport:leagues','Browse leagues')+directory()+liveList+soon+results
    }
    return section(names[id],'go:sports','All sports')+leaguesBlock+liveList+soon+extra+results
  }
  function marketLink(g){
    if(g.id==='cricket'&&!closed(g)){
      const teams=[0,2].map(i=>scoreLine(participantImage(g,g.sides[i]),g.sides[i],'',g,i)).join('')
      return act('read:'+g.id,`<span class="sportMeta">${deadline(g)}</span>${teams}<span class="sportDraw">Draw <b>${chance(g,1)}%</b></span>`,'sportBoard')
    }
    const status=closed(g)?g.result||'Pending':side(g)+' '+chance(g)+'%'
    return act('read:'+g.id,img(g)+`<span>${title(g)}</span><strong>${status}</strong>`+icon('next'),'sportsLink')
  }
  function sports(){
    const id=route.id==='sports'?route.sport:route.id
    let body
    if(route.competition){
      const selected=fixtures.filter(f=>f.league===route.competition)
      body=section(route.competition,'sport:leagues','All leagues')+
        (selected.map(fixtureCard).join('')||'<p>No fixtures available in this competition.</p>')+
        (route.competition==='Australian Open'?section('Tournament winner')+marketLink(get('tennis')):'')
    }else if(id==='more'){
      body=section('Browse sports','sport:leagues','Browse leagues')+Object.keys(names).filter(s=>s!=='more').map(s=>directoryRow(s,names[s],sportIcon(s))).join('')
    }else if(id==='leagues'){
      body=section('Leagues and tournaments','go:sports','All sports')+footballLeagues()+
        fixtures.map(f=>act('competition:'+f.market.id,sportIcon(f.sport)+'<span>'+f.league+'</span>'+icon('next'),'sportsLink')).join('')+
        directoryRow('esports','Esports tournaments',sportIcon('esports'))
    }else body=sportList(names[id]?id:null)
    return '<div class="sportsHub">'+body+'</div>'
  }
  function sportsAction(action,id){
    if(action==='competition'){
      const f=fixtures.find(row=>row.market.id===id)
      if(f)go('sports',null,{sport:f.sport,competition:f.league})
      return true
    }
    if(action!=='sport')return false
    if(['cricket','tennis','football','esports'].includes(id))go(id)
    else go('sports',null,{sport:id})
    return true
  }
  return {sports,sportsAction,sportIcon}
})()
