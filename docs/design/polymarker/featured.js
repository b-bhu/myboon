// The whole preview opens a market. Outcomes are comparison data until then.
function leadOdds(g){
  const up=chance(g)
  return `<span>Up <b>${up}%</b></span><span class="chanceSplit" aria-hidden="true">
    <i style="width:${up}%"></i><i></i></span><span>Down <b>${100-up}%</b></span>`
}
function discoverLead(g){
  return `<button class="highlight discoverLead" data-lead="${g.id}" data-action="read:${g.id}">
    <span class="leadTitle">${coinIcon(g.asset)}<span>Bitcoin up or down?<small>${timeUTC(g.start)} to ${timeUTC(g.end)} UTC</small></span>
      <span class="leadTime"><small>Time left</small><b data-count="${g.id}">${timerText(g)}</b></span></span>
    ${priceAvailable(g)?`<span class="leadPrices"><span><small>Current price</small><b class="leadNow">${usdPrice(g.asset,currentAsset(g))}</b></span>
      <span><small>Price to beat</small><b>${usdPrice(g.asset,refAt(g.asset,g.start))}</b></span></span>
    <span class="leadChart">${discoverTrace(g)}</span>`:
      '<span class="leadMissing">Reference price unavailable<small>You can still view the order book.</small></span>'}
    <span class="leadOdds">${leadOdds(g)}</span>
  </button>`
}
function stadiumPreview(f){
  const g=f.markets[0]
  return act('game:'+f.id,`<span class="highlightMeta"><small>${leagues[f.league]}</small><small>${f.markets.filter(m=>!m.displayOnly).length} markets</small></span>
    ${matchHeader(f)}
    <span class="headlineChances">${g.sides.map((s,i)=>`<span><small>${s}</small><b>${chance(g,i)}%</b></span>`).join('')}</span>`,'highlight stadiumPreview')
}
function storyPreview(g){
  const yes=chance(g)
  return act('read:'+g.id,`<span class="highlightMeta"><small>${g.topic}</small><small>${deadline(g)}</small></span>
    <span class="storyIntro">${sampleImage(g.id,mediaLetters(g.topic),'storyImage')}
      <span class="storyTitle">${title(g)}</span></span>
    <span class="leadOdds"><span>Yes <b>${yes}%</b></span>
      <span class="chanceSplit" aria-hidden="true"><i style="width:${yes}%"></i><i></i></span>
      <span>No <b>${100-yes}%</b></span></span>`,'highlight storyPreview')
}
function featuredRail(btc,match,stories){
  const slides=[watchPreview(btc,discoverLead(btc)),...(match?[watchPreview(match.markets[0],stadiumPreview(match))]:[]),...stories.map(g=>watchPreview(g,storyPreview(g)))]
  return `<section class="featureArea" aria-roledescription="carousel" aria-label="Featured markets">
    <div class="featureTrack">${slides.join('')}</div>
    ${slides.length<2?'':`<div class="featurePages">${slides.map((_,i)=>`<button aria-label="Show featured market ${i+1} of ${slides.length}" aria-pressed="${i===0}"></button>`).join('')}</div>`}
  </section>`
}
function wireFeatured(){
  const rail=$('.featureTrack')
  const dots=[...document.querySelectorAll('.featurePages button')]
  if(dots.length<2)return
  const stride=()=>rail.children[1].offsetLeft-rail.children[0].offsetLeft
  const index=()=>Math.max(0,Math.min(dots.length-1,Math.round(rail.scrollLeft/stride())))
  function sync(){
    if(!rail.isConnected)return
    const active=index()
    route.feature=active
    dots.forEach((dot,i)=>{
      dot.setAttribute('aria-pressed',i===active)
      rail.children[i].tabIndex=i===active?0:-1
    })
  }
  function jump(i,animate=true){
    const target=Math.max(0,Math.min(dots.length-1,i))
    const smooth=animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches
    rail.scrollTo({left:target*stride(),behavior:smooth?'smooth':'instant'})
    if(!smooth)sync()
  }
  jump(route.feature||0,false)
  rail.onscroll=sync
  dots.forEach((dot,i)=>dot.onclick=()=>jump(i))
  rail.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault()
    jump(index()+(e.key==='ArrowRight'?1:-1),false)
    rail.children[index()].focus({preventScroll:true})
  }
  // Touch uses native snap scrolling. Support a mouse drag without firing the card click.
  let drag,swiped=false
  rail.onpointerdown=e=>{
    swiped=false
    if(e.pointerType==='mouse'&&e.button===0)drag={x:e.clientX,left:rail.scrollLeft,page:index()}
  }
  rail.onpointermove=e=>{
    if(!drag||!e.buttons)return
    const dx=drag.x-e.clientX
    if(!swiped&&Math.abs(dx)<6)return
    if(!swiped){
      swiped=true
      rail.setPointerCapture(e.pointerId)
      rail.classList.add('dragging')
    }
    rail.scrollLeft=drag.left+dx
  }
  rail.onpointerup=rail.onpointercancel=e=>{
    if(swiped&&drag){
      const dx=drag.x-e.clientX
      rail.classList.remove('dragging')
      jump(drag.page+(Math.abs(dx)>32?Math.sign(dx):0))
    }
    drag=null
  }
  rail.addEventListener('click',e=>{if(swiped&&e.detail)e.stopPropagation()},true)
  rail.ondragstart=()=>false
}
function fixturePreview(f,showLeague=false){
  const g=f.markets[0],done=over(f)
  const time=live(f)?`<small class="playing">${f.id==='mersey'?matchPhase(f):'Live'}</small>`:
    `<small>${done?'Final':dateLabel(matchDay(f))}</small>`
  const context=showLeague?`<span class="fixtureLabel">${leagues[f.league]}<small>${done?'Full time':f.markets.filter(m=>!m.displayOnly).length+' markets'}</small></span>`:''
  const odds=done?'':`<span class="fixtureOdds"><span><b>${chance(g)}%</b> to win</span>
    <span>Draw <b>${chance(g,1)}%</b></span><span><b>${chance(g,2)}%</b> to win</span></span>`
  return act('game:'+f.id,`${context}<span class="discoverTeams">${team(f.a)}<span>${time}<b>${score(f)}</b>${live(f)||done?'':'<small>UTC</small>'}</span>${team(f.b)}</span>${odds}`,'discoverGame')
}
function discover(){
  const btc=round('BTC',60)
  const epl=games.filter(f=>f.league==='epl'&&!over(f)).sort(byTime)
  const match=epl.filter(f=>!live(f)).sort((a,b)=>b.volume-a.volume)[0]
  const fixtures=epl.filter(f=>f!==match).slice(0,2)
  const stories=['launch','fed'].map(get).filter(g=>!closed(g))
  const world=worldStories.deal,m=worldFeatured(world)
  const trending=['bitcoin','cricket','tennis','snow','oil'].map(get).filter(g=>!closed(g))
  return featuredRail(btc,match,stories)+
    (fixtures.length?section(mark('epl')+'Premier League','go:epl','All matches')+
      `<div class="homeGroup">${fixtures.map(f=>watchPreview(f.markets[0],fixturePreview(f),'watchFixture')).join('')}</div>`:'')+
    section('Politics','go:politics','Explore')+watchPreview(civicPrimary(civicEvents.midterms),discoverPolitics(),'watchPolitics')+
    `<div class="homeActivity">${returnLine()}${resumeLinks(btc.id)}</div>`+
    section('World','go:world','Explore')+
    watchPreview(m,worldVisit(world,`<span class="worldIntro"><small>${worldTopics[world.topic]}</small><strong>${world.name}</strong></span>
      ${worldMini(world.places[0],world.places[1])}<span class="worldQuestion">${m.question}${worldOdds(m)}</span>`,'homeGroup homeWorld'))+
    section('Browse markets','go:more','All categories')+
    shortcuts(['epl','bitcoin','elections','atlas','cricket','ucl','tennis','economy','space'])+
    (follows.length||followedTopics().length?section('Following','following','Manage')+'<div class="homeGroup">'+directory(follows)+
      followedTopics().map(e=>act('series:'+e.id,categoryArt(e.category)+'<span>'+e.filter+'</span>'+icon('next'),'directory')).join('')+'</div>':
      act('following','Discover preferences'+icon('next'),'inFoot'))+
    (trending.length?section('Trending predictions','go:trending')+'<div class="homeGroup">'+trending.map(row).join('')+'</div>':'')
}
