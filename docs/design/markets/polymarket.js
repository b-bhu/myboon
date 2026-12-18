(function(){
  // PolymarketDiscoverScreen.tsx. Local examples only. No account or market data requests.
  const {root, back, show, close} = window.market;
  const categories = ['Discover','Sports','Crypto','Politics','World'];
  const data = [
    ['fed','Macro','Fed cuts rates in December?',32,2350000,'Dec 9 · 7:00 PM'],
    ...predictionShortcuts.map(([id,title,price,volume])=>[id,'Crypto',title,Math.round(price),volume,'Dec 18']),
    ['senate','Politics','Will the Senate pass the spending bill this week?',43,981000,'Dec 20 · 5:00 PM'],
    ['oil','World','Will Brent crude close above $80 in December?',28,92400,'Dec 31 · 5:00 PM'],
    ['india','World','Will India’s GDP growth exceed 7% this quarter?',66,76800,'Feb 28 · 5:00 PM'],
    ['eth','Crypto','Will Ethereum reach $2,500 this month?',34,142000,'Dec 31 · 11:59 PM']
  ].map(([id,category,title,price,volume,end])=>({id,category,title,price,volume,end}));
  const games = [
    ['Cricket','Australia','New Zealand',31,330000,'Live',47],
    ['Cricket','South Africa','England',54,625000,'Live',23],
    ['Cricket','Maldives','Bahrain',38,46220,'Dec 18 · 1:00 PM'],
    ['Cricket','South Africa A','India A',43,28000,'Dec 18 · 3:00 PM'],
    ['Premier League','Liverpool','Arsenal',38,632000,'Dec 19 · 8:30 PM',24],
    ['NBA','Rockets','Warriors',46,241000,'Dec 20 · 6:00 AM'],
    ['Cricket','India','Australia',55,71000,'Dec 22 · 9:00 AM']
  ].map(([league,home,away,price,volume,end,draw])=>({
    id:home.toLowerCase(),category:'Sports',title:home+' vs '+away,league,home,away,price,volume,end,draw
  }));
  const all=[...data,...games];
  const leagues=[...new Set(games.map(g=>g.league))];
  const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
  const usd=value=>'$'+compact.format(value);
  const badge=text=>text.split(' ').map(w=>w[0]).join('').slice(0,3);
  const magnifier='<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none"><circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6"/></svg>';
  const profile=`<a class="pm-profile" aria-label="Open Polymarket profile" href="wallet.html?app=polymarket">
    <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="8" r="3.25"/><path d="M5 20v-2c0-5 14-5 14 0v2z"/></svg></a>`;
  const track=p=>`<span class="pm-track"><i style="width:${p}%"></i></span>`;
  const press=(key,selected,buttons)=>`<div class="pm-options">${buttons.map(label=>
    `<button data-pm="${key}:${label}" aria-pressed="${label===selected}">${label}</button>`).join('')}</div>`;
  const expanded=new Set();
  let category='Discover', league='', asset='BTC', duration='1 hour', side='Higher';
  let range='1H', mode='Chart', book='Yes', detailTab='Stats', current=null;
  root.classList.add('pm');
  const plot=(fast=false)=>{
    const values=fast?[41,40,35,34,35,40,48,41,43,42,45,45,43,37,35,33,24,24,15,23,32,30,32,29,34,32,29,29,26,21,16,12,8,13,10,7,8,2,4,7,12,11,14,17,24,29,26,36,35,36,46,40,41,40,37,38,39,37,34,30,32,30,26,19,23,22,24,26]:[33,32,36,29,35,38,36,40,32,28,30,27,34,25,24,20,17,20,23,27,22,17,20,15,17,12,10,15,7,9];
    const points=values.slice(fast?0:{'5M':17,'1H':7,'1D':0}[range]);
    const path=points.map((y,i)=>`${i?'L':'M'}${i*300/(points.length-1)} ${y}`).join('');
    const fill=fast?'var(--up)':'var(--primary)';
    return `<svg class="pm-plot" viewBox="0 0 300 52" preserveAspectRatio="none" role="img" aria-label="Sample ${fast?asset+' price':range+' probability'} chart">
      <path d="${path} V52 H0Z" fill="${fill}" opacity="${fast?0:.09}"/>
      <path d="${path}" stroke="${fill}" fill="none" stroke-width="2" vector-effect="non-scaling-stroke"/>
      ${fast?'<path d="M0 36H300" stroke="var(--gold)" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/><rect x="266" y="31" width="34" height="10" rx="3" fill="var(--gold)"/><text x="270" y="38" font-size="6" font-weight="900" fill="var(--card)">TARGET</text>':''}</svg>`;
  };
  function fastCard(){
    return `<button class="pm-card pm-fast" data-pm="open:fast">
      <span class="pm-line"><b class="pm-coin">₿</b><span class="pm-fill"><strong>Bitcoin</strong>
        <small><b>ONE TAP</b>　Higher or lower when the clock ends?</small></span><span class="pm-time">◷　1 hour</span></span>
      <span class="pm-line pm-prices"><span>Right now<strong>$44,917.99</strong></span><span>Price to beat<strong>$44,836.44</strong></span></span>
      ${plot(true)}
      <span class="pm-line pm-clock"><i></i><strong>05:47</strong><span class="pm-fill">LEFT</span>
        <span class="pm-green">Higher <b>92%</b></span><span class="pm-red">Lower <b>8%</b></span></span>
      <small class="pm-hint">OPEN FAST MARKETS</small></button>`;
  }
  function crest(team){
    const southern=['Australia','New Zealand'].includes(team);
    const flag=southern?`<path stroke="white" stroke-width="2" d="M0 0l18 12M18 0L0 12"/><path stroke="red" stroke-width="2" d="M9 0v12M0 6h18"/><text fill="${team==='Australia'?'white':'#f56'}" x="20" y="11" font-size="7">✦</text><text fill="white" x="25" y="21" font-size="7">✦</text>`:
      team.startsWith('South Africa')?'<path fill="#cc4638" d="M0 0h36v14H0z"/><path fill="#101010" stroke="#fff" stroke-width="2" d="M0 0l17 14L0 28"/><path stroke="#328554" stroke-width="4" fill="none" d="M0 0l17 14L0 28M17 14h19"/>':
      team==='Maldives'?'<rect x="6" y="6" width="24" height="16" fill="#458746"/><circle cx="18" cy="14" r="4" fill="white"/><circle cx="19" cy="14" r="4" fill="#458746"/>':
      team==='Bahrain'?'<path fill="white" d="M0 0h12l5 3-5 3 5 3-5 3 5 3-5 3 5 3-5 3 5 3L0 28z"/>':'';
    return flag?`<svg width="36" height="28" viewBox="0 0 36 28" style="border-radius:4px;background:${team==='South Africa'||southern?'#071b5a':'#cd3340'}">${flag}</svg>`:
      `<b class="pm-icon">${team.slice(0,3).toUpperCase()}</b>`;
  }
  function card(item){
    const {id,title,price,category,volume,end,league,home,away,draw}=item;
    const top=`<span class="pm-line pm-meta">${league||category}<b class="${end==='Live'?'pm-live':''}">${end==='Live'?'Market open':end}</b></span>`;
    if(!league) return `<button class="pm-card pm-binary" data-pm="open:${id}">${top}
      <strong>${title}</strong><span class="pm-line"><span><b>${price}%</b><small>market estimate</small></span>
      ${usd(volume)} traded</span>${track(price)}</button>`;
    const team=name=>`<span>${crest(name)}${name}</span>`;
    const odds=[[home,price],...(draw?[['Draw',draw]]:[]),[away,100-price-(draw||0)]];
    return `<button class="pm-card" data-pm="open:${id}">${top}
      <span class="pm-line pm-teams">${team(home)}<span>VS<small class="${end==='Live'?'pm-live':''}">MONEYLINE</small></span>${team(away)}</span>
      <span class="pm-line pm-odds">${odds.map(([team,p])=>`<span><em>${team}</em><b>${p}%</b></span>`).join('')}</span></button>`;
  }
  function mover({id,title,category,league,price,volume,home}){
    return `<button class="pm-line pm-mover" data-pm="open:${id}">
      <span class="pm-fill"><small>${category} · ${league||'Polymarket'}</small><strong>${title}</strong>${usd(volume)} traded</span>
      <span><b>${price}%</b>${home||'Yes'}${track(price)}</span></button>`;
  }
  function leagueButton(name){
    const count=games.filter(g=>g.league===name).length;
    return `<button class="pm-line pm-league" data-pm="league:${name}" aria-pressed="${league===name}">
      <b class="pm-icon">${name==='Premier League'?'PL':name==='Cricket'?'CR':name}</b>
      <span>${name}<small>${count} market${count===1?'':'s'}</small></span></button>`;
  }
  function shelf(name,items,limit,render){
    if(!items.length) return '';
    const isLeague=name==='Browse by league';
    const full=expanded.has(name);
    return `<div><div class="pm-line pm-heading"><span>${name==='Live now'?'<i></i>':''}${name}</span>
      <button data-pm="${isLeague?'leagues':'expand:'+name}">${isLeague?'All leagues':full?'Show less':'See all'}</button></div>
      <div class="${render===mover?'pm-movers':'pm-rail'}">${items.slice(0,full?undefined:limit).map(render).join('')}</div></div>`;
  }
  function filter(){
    const visible=all.filter(item=>(!league || item.league===league) &&
      (category==='Discover'||item.category===category||(category==='World'&&item.category==='Macro')));
    root.querySelectorAll('.pm-tabs button').forEach(el=>el.setAttribute('aria-pressed',el.textContent===category));
    root.querySelector('.pm-shelves').innerHTML=
      shelf('Live now',visible.filter(g=>g.league&&g.end==='Live'),6,card)+
      shelf('Coming up',visible.filter(g=>g.league&&g.end!=='Live'),8,card)+
      shelf('Browse by league',leagues,6,leagueButton)+
      shelf("What's moving",visible,3,mover)+
      `<p>Prices are the crowd's live estimate, not a guarantee. Choose only when the question is clear to you.<br><br>Prices run from 1¢ to 99¢. A price is also the chance of that outcome, and each share pays $1.00 if you're right.</p>`;
  }
  function discover(){
    const featured=[...all].sort((a,b)=>Number(b.end==='Live')-Number(a.end==='Live')).slice(0,3);
    root.innerHTML=`<div class="pm-home">
      <div class="pm-line pm-bar"><button data-out="Feed" aria-label="Go to Home"><img alt="MyBoon" src="ref/wordmark.png" width="86"></button>
        <span class="pm-fill">POLYMARKET</span>${profile}</div>
      <div class="pm-scroll">
        <div class="pm-tabs">${press('category',category,categories)}</div>
        <div class="pm-line pm-heading"><span>✦　Featured</span><b>Swipe</b></div>
        <div class="pm-rail pm-featured">${fastCard()}${featured.map(card).join('')}</div>
        <div class="pm-dots">${[0,1,2,3].map(i=>`<button aria-label="Featured market ${i+1}" aria-pressed="${!i}" data-pm="slide:${i}"></button>`).join('')}</div>
        <div class="pm-shelves"></div>
      </div>
      <div class="pm-search"><button class="pm-line" data-pm="search" aria-label="Search markets, teams, and leagues">
        <span class="pm-icon">${magnifier}</span><span class="pm-fill">Search Polymarket<small>Markets, teams, leagues</small></span>
        <svg width="20" height="20" viewBox="0 0 20 20"><path d="M5 12l5-5 5 5" fill="none" stroke="var(--faint)" stroke-width="2"/></svg></button></div></div>`;
    const rail=root.querySelector('.pm-featured');
    rail.onscroll=()=>{
      const selected=Math.round(rail.scrollLeft/(rail.firstElementChild.offsetWidth+10));
      root.querySelectorAll('.pm-dots button').forEach((el,i)=>el.setAttribute('aria-pressed',i===selected));
    };
    filter();
  }
  function search(leagueOnly){
    const placeholder=leagueOnly?'Search leagues':'Team, coin, person, or question';
    show(leagueOnly?'Find a league':'Search Polymarket',`<div class="pm-picker">
      <label>${magnifier}<input type="search" placeholder="${placeholder}" aria-label="${placeholder}"></label>
      <div class="pm-results"></div></div>`);
    const input=document.querySelector('.pm-picker input');
    const results=document.querySelector('.pm-results');
    const row=(mark,title,text,action)=>`<button class="pm-line" data-pm="${action}"><b class="pm-icon">${mark}</b>
      <span class="pm-fill">${title}<small>${text}</small></span>›</button>`;
    input.oninput=()=>{
      const q=input.value.toLowerCase().trim();
      const matches=leagues.filter(l=>l.toLowerCase().includes(q));
      if(leagueOnly) results.innerHTML='<small>PUBLISHED LEAGUES</small>'+(matches.map(leagueButton).join('')||'<p>No published leagues found.</p>');
      else if(q.length<2) results.innerHTML='<small>TRY SEARCHING</small>'+
        row('₿','Bitcoin','Fast markets and predictions','suggest:Bitcoin')+
        row('PL','Premier League','Live matches and season predictions','suggest:Premier League')+
        row('IN','India','Cricket, politics, and economy','suggest:India');
      else {
        const found=all.filter(item=>[item.title,item.category,item.league].join(' ').toLowerCase().includes(q));
        results.innerHTML=(found.length?'<small>MARKETS</small>':'')+
          found.map(item=>row(badge(item.title),item.title,item.league||item.category,'open:'+item.id)).join('')+
          matches.map(leagueButton).join('')||'<p>No active results found.</p>';
      }
    };
    input.oninput();
    input.focus();
  }

  function bookTable(price){
    return `<div class="pm-book"><span>Price</span><span>Shares</span><span>Total</span>
      ${[3,2,1,-1,-2,-3].map((step,i)=>{
        const size=[360,270,300,135,240,306][i];
        return `<b style="color:var(${step>0?'--down':'--up'})">${price+step}¢</b><span>${size}</span><span>$${((price+step)*size/100).toFixed(2)}</span>`;
      }).join('')}</div>`;
  }
  function fastDetail(){
    const hour=duration==='1 hour';
    const btc=asset==='BTC';
    const target=btc?(hour?44836.44:44410.61):(hour?1395.70:1380.52);
    const price=btc?44904.91:1408.52;
    const odds=btc?(hour?[89,12]:[75,26]):(hour?[72,29]:[65,36]);
    const quote=odds[Number(side==='Lower')];
    const controls=`<div class="pm-choices">${['Higher','Lower'].map((label,i)=>
      `<button data-pm="side:${label}" aria-pressed="${label===side}"><span>${label.toUpperCase()}
        <small>wins ${hour!==!!i?'at or ':''}${i?'below':'above'} target</small></span><b>${odds[i]}¢</b></button>`).join('')}</div>`;
    return `<div class="pm-line pm-bar pm-back"><button data-pm="back" aria-label="Go back">←</button>
        <div class="pm-fill"></div><span>CASH<b>--</b></span>${profile}</div>
      <div class="pm-scroll"><div class="pm-round">
        <div class="pm-assets">${press('asset',asset,['BTC','ETH'])}</div>
        <div class="pm-question"><small>${btc?'BITCOIN':'ETHEREUM'} FAST MARKET</small>
          <strong>WILL ${asset}<br><i>FINISH HIGHER?</i></strong>
          <p>Finish ${hour?'at or ':''}above <b>$${target.toLocaleString('en-US',{minimumFractionDigits:2})}</b> when the clock hits zero.</p>
          <button data-pm="duration">${duration.toUpperCase()}<b>${hour?'05:44':'07:05:44'}</b><small>TAP TO<br>CHANGE</small></button>
        </div>
        <div class="pm-line pm-spot"><span><small>RIGHT NOW</small>$${price.toLocaleString('en-US')}</span>${press('mode',mode,['Chart','Book'])}</div>
        ${mode==='Book'?bookTable(quote):`<div class="pm-cycle">
          <div class="pm-line">PREVIOUS<span>CURRENT<br>ROUND</span>SETTLES</div>
          <svg width="100%" height="200" viewBox="0 0 360 200" preserveAspectRatio="none" role="img" aria-label="Sample ${asset} price">
            <path d="M120 0V200M359 0V200M0 68H359" stroke="var(--line)"/>
            <path d="M0 134H359" stroke="var(--gold)" stroke-dasharray="6 4"/>
            <path d="M62 150l9-18h9l7 43 5-22 8 10 11-3 9-26" stroke="var(--up)" opacity=".55" stroke-width="2" fill="none"/>
            <path d="M124 125L134 68l9 58 6-8 9 13 8-16 5 5 21-76 5 13 14-35 12 37 16 11 10 43 4-9 6 32 8-3 4 20 12-5 10-10 6 8 14-34 7 9 12-39 10 18" stroke="var(--up)" stroke-linejoin="round" stroke-width="3" fill="none"/>
            <circle cx="342" cy="100" r="5" fill="var(--ground)" stroke="var(--up)" stroke-width="3"/>
          </svg>
          <span class="pm-target">Target $${target.toLocaleString('en-US',{minimumFractionDigits:2})}</span>
          <div class="pm-verdict">ABOVE<small>+$${(price-target).toFixed(2)} from target</small></div></div>`}
        ${controls}
        <button class="pm-line pm-submit" data-pm="review" style="background:var(${side==='Higher'?'--up':'--down'})">
          Back ${side} for $5 <span>Get $${(500/quote).toFixed(2)} if right</span></button>
      </div></div>`;
  }
  function marketDetail(){
    const {title,price,home,away,draw,volume,end}=current;
    const labels=home?[home,...(draw?['Draw']:[]),away]:['Yes','No'];
    const odds=[price,...(draw?[draw]:[]),100-price-(draw||0)];
    const activePrice=odds[labels.indexOf(book)]||price;
    const stat=(label,value)=>`<div><small>${label}</small>${value}</div>`;
    return `<div class="md-top"><button data-pm="back" aria-label="Go back">‹</button><b>${title}</b>
      <span>Polymarket</span><button class="md-info" data-pm="rules" aria-label="How this resolves">i</button></div>
      <div class="md-scroll"><div class="md-price"><b>${price}¢</b>${stat('Resolves',end)}</div>
        <div class="pm-details">${press('mode',mode,['Chart','Book'])}
          ${mode==='Chart'?`<div class="pm-probability"><span>100%</span><span>50%</span><span>0%</span>${current.id==='btc'&&range==='1H'?'':plot()}</div>`:press('book',book,labels)+bookTable(activePrice)}
          <div class="md-range">${['5M','1H','1D'].map(r=>`<button data-pm="range:${r}" aria-pressed="${r===range}">${r}</button>`).join('')}</div>
          ${press('tab',detailTab,['Your Picks','Stats'])}
          ${detailTab==='Your Picks'?'<p>No picks yet.</p>':`<div class="pm-stats">${stat('Volume',usd(volume))}${stat('Liquidity',usd(current.id==='btc'?32900:volume/5))}${stat('No chance',(100-price)+'%')}${stat('Resolves',end==='Live'?end:'Ends '+end)}</div>
          <button class="pm-rules" data-pm="rules">How this resolves</button>`}
        </div>
      </div><div class="md-actions"><button data-pm="review:Yes">Back YES</button><button data-pm="review:No">Back NO</button></div>`;
  }
  function renderDetail(){
    if(!current) return;
    const old=root.querySelector('.pm-detail');
    const offset=old?.querySelector('.pm-scroll, .md-scroll').scrollTop||0;
    const block=old || document.createElement('div');
    block.className='pm-detail';
    block.innerHTML=current==='fast'?fastDetail():marketDetail();
    if(!old) root.append(block);
    block.querySelector('.pm-scroll, .md-scroll').scrollTop=offset;
  }
  function open(id){
    current=id==='fast'?'fast':all.find(item=>item.id===id);
    if(!current)return;
    mode='Chart'; range='1H'; detailTab='Stats'; book=current.home||'Yes';
    asset='BTC'; duration='1 hour'; side='Higher';
    root.querySelector('.pm-home').hidden=true;
    renderDetail();
  }
  discover();
  const initial=new URLSearchParams(location.search).get('item');
  if(initial) open(initial);
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-pm]');
    if(!button) return;
    const [action,value]=button.dataset.pm.split(':');
    if(action==='suggest'){
      const input=document.querySelector('.pm-picker input');
      input.value=value;
      input.oninput();
      return;
    }
    if(button.closest('dialog')) close();
    switch(action){
      case 'back':
        if(!current || initial) return back();
        current=null;
        root.querySelector('.pm-detail').remove();
        root.querySelector('.pm-home').hidden=false;
        return;
      case 'open':return open(value);
      case 'category':category=value;league='';return filter();
      case 'league':category='Sports';league=value;filter();root.querySelector('.pm-scroll').scrollTop=0;return;
      case 'slide':{
        const rail=root.querySelector('.pm-featured');
        rail.scrollLeft=Number(value)*(rail.firstElementChild.offsetWidth+10);
        return;
      }
      case 'expand':
        if(expanded.has(value))expanded.delete(value);else expanded.add(value);
        return filter();
      case 'search':case 'leagues':return search(action==='leagues');
      case 'asset':asset=value;break;
      case 'side':side=value;break;
      case 'mode':mode=value;break;
      case 'range':range=value;break;
      case 'book':book=value;break;
      case 'tab':detailTab=value;break;
      case 'duration':return show('Choose a round',press('round',duration,['1 hour','1 day']));
      case 'round':duration=value;break;
      case 'rules':return show('How this resolves',`<strong>${current.title}</strong><p>${current.end} · Sample market</p>`);
      case 'review':return show('Sign in to Polymarket','<p>Connect an EVM wallet to trade Polymarket</p><a class="pm-rules" href="wallet-connect/index.html">Connect wallet</a>');
    }
    renderDetail();
  });
})();
