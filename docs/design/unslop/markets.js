// Illustrative 23 December snapshot. The venue tickets stop at a local review.
(() => {
  'use strict';

  const spot = [
    ['SOL', 'Solana', '420M', '300M', 'So11111111111111111111111111111111111111112'],
    ['JUP', 'Jupiter', '61M', '180M', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'],
    ['USDC', 'USD Coin', '73.3M', '240M', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
    ['BONK', 'Bonk', '22M', '120M', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'],
    ['WIF', 'dogwifhat', '18M', '80M'],
    ['JTO', 'Jito', '14M', '80M'],
  ].map(([symbol, name, liq, vol, mint]) => ({symbol, name, liq, vol, mint}));
  const phoenix = [
    ['SOL', 'Solana', 25, '10.4M', '24.9M'],
    ['BTC', 'Bitcoin', 40, '20.5M', '49.2M'],
    ['ETH', 'Ethereum', 25, '10.5M', '25.2M'],
  ].map(([symbol, name, max, oi, vol]) => ({symbol, name, max, oi, vol}));
  // Keep the pinned BTC key for $50k. The other strikes have their own exact routes.
  const bitcoinStrike = (symbol, strike, yes, vol) => [
    symbol, 'Crypto', 'Bitcoin above $'+strike+' on Dec 31?', yes, vol, '31 Dec, 23:59',
    'Yes if the closing BTC/USD price on Coinbase on 31 Dec is above $'+strike+'. An exact tie resolves to No.',
    undefined, strike,
  ];
  const predictions = [
    ['FED', 'Macro', 'Fed holds rates in January?', 68, '2.35M', '27 Jan, 19:00', 'Yes if the Fed leaves both ends of the target range unchanged in its January statement.'],
    bitcoinStrike('BTC-45', '45,000', 74, '202K'),
    bitcoinStrike('BTC', '50,000', 42, '628K'),
    bitcoinStrike('BTC-55', '55,000', 17, '96K'),
    ['ETH', 'Crypto', 'Will Ether reach $2,500 this month?', 34, '142K', '31 Dec, 23:59', 'Yes if ETH/USD trades at or above $2,500 on Coinbase during December.'],
    ['NBA', 'Sports', 'Rockets vs Warriors', 46, '142K', '28 Dec, 06:00', 'The winner of the scheduled NBA game, including overtime, receives the payout. A cancelled game is void.', ['Rockets', 'Warriors']],
    ['TEST', 'Sports', 'Will Australia beat New Zealand in the first Test?', 53, '83K', '25 Dec, 00:00', 'Yes if Australia wins the first cricket Test. A draw or tie resolves to No. A cancelled match is void.'],
    ['BUDGET', 'Politics', 'Will France pass its budget by Dec 31?', 61, '812K', '31 Dec, 22:59', 'Yes if the French parliament passes a national budget by the end of 31 Dec in Paris.'],
    ['SOL', 'Crypto', 'Solana above $60 on Dec 30?', 58, '21.4K', '30 Dec, 23:59', 'Yes if SOL/USD closes above $60 on Coinbase on 30 Dec.'],
    ['OIL', 'Macro', 'Will Brent crude close above $80 in December?', 28, '92.4K', '31 Dec, 17:00', 'Yes if the front month ICE Brent contract settles above $80 on any trading day in December.'],
  ].map(([symbol, category, name, yes, vol, end, rules, outcomes = ['Yes','No'], strike]) =>
    ({symbol, category, name, yes, vol, end, rules, outcomes, strike}));
  const pool = ([symbol, quote, fee, liq, vol, spacing, id]) => ({symbol, quote, name:symbol+' / '+quote, fee, liq, vol, spacing, id});
  const lists = {
    Spot:spot, Phoenix:phoenix, Polymarket:predictions,
    Meteora:[
      ['SOL','USDC',.04,'2.0M','8.2M',4,'5rCf…AS6'],
      ['USDT','USDC',.01,'4.3M','6.1M',1,'6VfK…9mZ'],
      ['JUP','USDC',.1,'625K','1.09M',10,'Bk8s…YvT'],
      ['BONK','USDC',.25,'460K','568K',25,'AgQi…n43'],
    ].map(pool),
    Orca:[
      ['SOL','USDC',.04,'13.8M','60.8M',4,'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'],
      ['USDC','USDT',.01,'615K','694K',1,'4fuUiYxTQ6QCrdSq9ouBYcTM7bqSwYTSyLueGZLTy4T4'],
      ['SOL','USDT',.02,'260K','39K',2,'FwewVm8u6tFPGewAyHmWAqad9hmF7mvqxK4mJ7iNqqGC'],
    ].map(pool),
    Raydium:[
      ['SOL','USDC',.04,'5.13M','15.29M',1,'3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv'],
      ['USDC','USDT',.01,'1.9M','3.25M',1,'BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU'],
    ].map(pool),
    Kamino:[
      ['USDC',4.69186,86312400,80893500,'D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59'],
      ['SOL',3.08978,2644300,2198210,'d4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q'],
      ['USDT',3.52583,7635350,6219940,'H3t6qZ1JkguCNTi9uzVKqQ7dvt2cum4XiXWom6Gn5e5S'],
    ].map(([symbol, apy, supplied, borrowed, id]) => ({symbol, apy, supplied, borrowed, id, usage:100*borrowed/supplied})),
  };
  const descriptions = {
    Spot:'Solana tokens', Phoenix:'Perpetual futures', Polymarket:'Prediction markets',
    Meteora:'Liquidity pools', Orca:'Whirlpools', Raydium:'Concentrated liquidity', Kamino:'Lending reserves'
  };
  // Search the same catalog as the venue directories, including unpinned markets.
  const tokenNames={USDT:'Tether',...Object.fromEntries([...spot,...phoenix].map(it=>[it.symbol,it.name]))};
  function marketMatch(v,it,q){
    const terms=[v,v==='Spot'?'token':descriptions[v],it.name,it.symbol,tokenNames[it.symbol],it.quote,
      tokenNames[it.quote],it.category,it.id,it.mint,v==='Phoenix'?'perp perps':'',
      it.symbol==='ETH'?'ether':''];
    if(v==='Polymarket')terms.push(it.category==='Macro'?'World':'',it.symbol==='TEST'?'Cricket':'',it.symbol==='NBA'?'Basketball':'');
    const words=str=>(v==='Polymarket'?str.replaceAll(',',''):str).toLowerCase().trim().split(/[\s\-/$]+/);
    const index=words(terms.join(' '));
    return words(q).every(term=>index.some(word=>word.startsWith(term)));
  }
  window.marketDirectory=Object.entries(lists).flatMap(([venue,items])=>items.map(it=>{
    const label=venue==='Phoenix'?it.symbol+'-PERP':venue==='Spot'?it.name+' ('+it.symbol+')':it.name||it.symbol;
    return {venue,label,symbol:it.symbol,quote:it.quote,matches:q=>marketMatch(venue,it,q)};
  }));
  const browse = v => ['Orca','Raydium','Kamino'].includes(v);
  const available = (a, sym) => a.data.balances[sym] || 0;
  const mark = item => item.quote
    ? `<span class="m-pair">${C(item.symbol,29)}${C(item.quote,29)}</span>`
    : C(item.symbol,34);
  const dim = text => `<span class="dim small">${text}</span>`;
  const track = (value, label) => `<span class="m-track" aria-label="${label}"><i style="width:${value}%"></i></span>`;
  const facts = rows => `<dl class="m-facts">${rows.map(([key,val])=>`<div><dt>${key}</dt><dd>${val}</dd></div>`).join('')}</dl>`;
  const identity = (label, id) => `<details class="m-address"><summary>${label}</summary><p>${id}</p></details>`;
  const snapshot = () => '<p class="small dim m-stamp">Sample prices from 23 Dec, 16:00 UTC</p>';
  const ts = p => new Date(p).toLocaleString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' UTC';
  const end = DEMO_NOW;
  const money = n => n < 2 ? '$'+N(n,9) : USD(n);
  const button = (key,label,disabled=false,cls='primary') =>
    `<button class="${cls}" data-do="${key}" ${disabled?'disabled':''}>${label}</button>`;
  const header = v => H(v,`<span class="m-vmark">${C(v,28)}</span>`);

  function loading(s,a,title){
    a.on('reload-market',()=>{
      s.scenario='loading';
      a.render();
    });
    if(s.scenario==='loading'){
      a.after(()=>{
        const timer=setTimeout(()=>{s.scenario=null;a.render()},850);
        return ()=>clearTimeout(timer);
      });
      return header(title)+`<div class="scroll pad" role="status" aria-label="Loading markets">
        ${'<div class="m-skeleton"><i></i><b></b><b></b></div>'.repeat(6)}</div>`;
    }
    if(['empty','error'].includes(s.scenario)){
      const empty=s.scenario==='empty';
      return header(title)+`<section class="m-notice">${I(empty?'search':'alert',32)}
        <h2>${empty?'No markets available':'Market data unavailable'}</h2>
        <p>${empty?'There are no listings to show right now.':'The latest prices didn’t load. Check your connection and try again.'}</p>
        ${B('reload-market',empty?'Refresh':'Try again','secondary')}</section>`;
    }
  }

  function listing(v,it){
    const {symbol,name} = it;
    if(it.quote){
      return `${mark(it)}<span class="grow m-label"><b>${name}</b>${dim('$'+it.liq+' liquidity')}</span>
        <span class="m-number"><b>${it.fee}% fee</b>${dim('$'+it.vol+' volume')}</span>`;
    }
    if(v==='Kamino'){
      return `${mark(it)}<span class="grow m-label"><b>${symbol}</b>${dim(N(it.usage,1)+'% in use')}</span>
        <span class="m-estimate"><b class="mono">${N(it.apy)}%</b>${track(it.usage,'Utilization')}</span>`;
    }
    const values=symbol==='USDC'?[1,1]:series(symbol);
    return `${mark(it)}<span class="grow m-label"><b>${symbol}${v==='Phoenix'?'-PERP':''}</b>
      ${dim(v==='Phoenix'?'$'+it.oi+' open interest':name)}</span>
      <span class="m-spark">${spark(values,68,30)}</span>
      <span class="m-number"><b class="mono">${USD(prices[symbol])}</b>${symbol==='USDC'?dim('0.00%'):delta(change(values))}</span>`;
  }

  function venue(s,a){
    const v=Object.hasOwn(lists,s.venue)?s.venue:'Spot';
    const status=loading(s,a,v);
    if(status)return status;
    if(v==='Polymarket')return discover(s,a);
    const categories=v==='Spot'?['All tokens','My tokens']:null;
    const what=v==='Kamino'?'Reserve':v==='Phoenix'?'Contract':v==='Spot'?'Token':'Pair';
    const rank=v==='Kamino'?'Supply APY':what==='Pair'?'Fee and 24h volume':'Price and 24h change';
    const state=()=>{
      const q=(s.query||'').trim().toLowerCase();
      const mine=s.filter==='My tokens';
      if(mine&&!a.data.connected)return `<div class="m-notice"><h3>See your Solana tokens</h3>${B('go','Connect wallet','primary','connect')}</div>`;
      const rows=lists[v].map((it,i)=>{
        if(mine&&!available(a,it.symbol))return '';
        if(!marketMatch(v,it,q))return '';
        return B('open-market',listing(v,it),'line m-listing',String(i));
      }).join('');
      return rows?`<div class="between small dim m-labels"><span>${what}</span><span>${rank}</span></div>`+rows
        :`<div class="m-notice">${I('search',32)}<h3>${!q&&mine?'No tokens held':'No matches'}</h3>${B('clear-market','Show all markets','link')}</div>`;
    };
    a.on('open-market',idx=>{
      const item=lists[v][idx];
      a.go('instrument',{venue:v,symbol:item.symbol,quote:item.quote,scenario:s.scenario});
    });
    a.on('market-filter',val=>{s.filter=val;a.render();a.$('.scroll').scrollTop=0});
    a.on('clear-market',()=>{s.query='';s.filter=null;a.render()});
    a.after(()=>{
      const input=a.$('.m-search input');
      input.oninput=()=>{
        s.query=input.value;
        a.$('.m-results').innerHTML=state();
        a.$('.scroll').scrollTop=0;
      };
    });
    const prompt=v==='Spot'?'Search token or paste mint':'Search '+v;
    const partner=v==='Phoenix';
    const account=N(a.data.phoenix)+' USDC';
    a.on('fund-market',()=>a.go('move',{to:v}));
    return header(v)+`<div class="m-tools">
      <div class="between"><h2>${descriptions[v]}</h2>${browse(v)?dim('Browse only'):''}</div>
      <label class="m-search">${I('search',19)}<input type="search" placeholder="${prompt}" aria-label="${prompt}" value="${E(s.query||'')}"></label>
      ${categories?seg(categories,s.filter||categories[0],'market-filter'):''}
    </div>
    <div class="scroll pad">
      ${s.scenario==='stale'?stale():''}
      <div class="m-results">${state()}</div>
      ${partner&&a.data.connected?`<div class="m-position between"><span>Available<b class="mono">${a.data.hidden?'••••':account}</b></span>${B('fund-market','Move funds','link')}</div>`:''}
      ${snapshot()}
    </div>`;
  }

  const probability=(it,index)=>index===0?it.yes:100-it.yes;
  const featured=['FED','NBA','BUDGET'].map(symbol=>predictions.find(it=>it.symbol===symbol));
  const polyHeader=(a,s,search=false)=>{
    a.on('poly-search',()=>a.go('venue',{venue:'Polymarket',searching:true,scenario:s.scenario}));
    return H('Polymarket',
      (search?B('poly-search',I('search'),'ico','','Search markets, teams and leagues'):'')+
      B('go',a.data.connected?avatar():I('profile'),'ico','polyProfile','Open Polymarket profile'));
  };
  function eventMark(it){
    const media={FED:'fed.png',BUDGET:'budget.jpg',TEST:'cricket.png'}[it.symbol];
    if(media)return '<img class="pm-photo" src="../polymarker/media/'+media+'" alt="">';
    if(it.symbol==='NBA')return `<svg aria-hidden="true" viewBox="0 0 32 32" width="34" height="34" fill="var(--gold)" stroke="var(--ground)" stroke-width="1.7">
      <circle cx="16" cy="16" r="15"/><path d="M1 16h30M16 1v30M5 5q16 11 0 22M27 5q-16 11 0 22" fill="none" transform="rotate(-30 16 16)"/></svg>`;
    return C(it.strike?'BTC':it.symbol,34);
  }
  function predictionRow(it,hero=false){
    const link=(content,index,cls)=>B('pm-open',content,cls,it.symbol+'|'+index,
      index===''?it.name:it.name+' '+it.outcomes[index]+' at '+probability(it,index)+'%');
    const meta=dim('Closes '+it.end.split(',')[0]);
    const title=it.strike?'Above $'+it.strike:it.name;
    const heading=`${it.strike?'':eventMark(it)}<span class="grow"><b>${title}</b>${it.strike?'':meta}</span>`;
    const sides=it.outcomes.map((label,i)=>link(`<span>${label}</span> <b class="mono">${probability(it,i)}%</b>`,i,i?'pm-no':'pm-yes')).join('');
    return `<article class="pm-question ${hero?'pm-feature':it.strike?'pm-strike':''}">
      ${link(heading,'','pm-title row')}
      <div class="pm-prices">${sides}</div>
      ${hero?`<span class="pm-bar" style="--split:${it.yes}%" aria-hidden="true"></span>`:''}
    </article>`;
  }
  function predictionRows(items){
    const strikes=items.filter(it=>it.strike);
    const rest=items.filter(it=>!it.strike);
    return (strikes.length?`<section class="pm-group">
      <div class="row">${eventMark(strikes[0])}<div><h3>Bitcoin on 31 Dec</h3>${dim('Coinbase close at 23:59 UTC')}</div></div>
      ${strikes.map(it=>predictionRow(it)).join('')}</section>`:'')+
      rest.map(it=>predictionRow(it)).join('');
  }
  function discover(s,a){
    const venue='Polymarket';
    a.on('pm-open',key=>{
      const [symbol,side]=key.split('|');
      const it=predictions.find(item=>item.symbol===symbol);
      a.go('instrument',{venue,symbol,outcome:side===''?undefined:it.outcomes[side],scenario:s.scenario});
    });
    if(s.searching){
      const results=()=>{
        const items=predictions.filter(it=>marketMatch(venue,it,s.query||''));
        return items.length?predictionRows(items):`<div class="m-notice" role="status"><h3>No markets found</h3>
          ${B('clear-market','Clear search','link')}</div>`;
      };
      a.after(()=>{
        const field=a.$('.m-search input');
        field.oninput=()=>{
          s.query=field.value;
          a.$('.m-results').innerHTML=results();
          a.$('.scroll').scrollTop=0;
        };
        if(!s.query)field.focus({preventScroll:true});
        a.on('clear-market',()=>{field.value='';field.oninput();field.focus()});
      });
      return H('Search Polymarket')+`<div class="m-tools"><label class="m-search">${I('search',19)}
        <input type="search" placeholder="Market, team or league" aria-label="Search events" value="${E(s.query||'')}"></label></div>
        <div class="scroll pad">${s.scenario==='stale'?stale():''}<div class="m-results">${results()}</div>${snapshot()}</div>`;
    }
    const tabs=['Discover','Sports','Crypto','Politics','World'], active=s.filter||'Discover';
    const home=active==='Discover';
    const select=next=>{
      if(active===next)return a.$('.scroll').scrollTop=0;
      (s.offsets??={})[active]=a.$('.scroll').scrollTop;
      s.filter=next;
      a.render();
      a.$('.scroll').scrollTop=s.offsets[next]||0;
    };
    a.on('market-filter',select);
    if(!home)a.on('back',()=>select('Discover'));
    if(home)a.after(()=>{
      const rail=a.$('.pm-rail'), dots=a.el.querySelectorAll('.pm-dots button');
      const stride=()=>rail.children[1].offsetLeft-rail.children[0].offsetLeft;
      const show=i=>rail.scrollLeft=i*stride();
      rail.onscroll=()=>{
        s.slide=Math.round(rail.scrollLeft/stride());
        dots.forEach((b,i)=>b.setAttribute('aria-pressed',s.slide===i));
      };
      a.on('pm-slide',i=>show(+i));
      if(s.slide)show(s.slide);
    });
    const items=predictions.filter(it=>home?!featured.includes(it):active===(it.category==='Macro'?'World':it.category));
    const carousel=home?`<section aria-label="Featured markets">
      <div class="pm-rail">${featured.map(it=>predictionRow(it,true)).join('')}</div>
      <div class="pm-dots">${featured.map((it,i)=>`<button data-do="pm-slide" data-val="${i}" aria-label="Show ${it.name}" aria-pressed="${(s.slide||0)===i}"></button>`).join('')}</div>
    </section>`:'';
    return polyHeader(a,s,true)+`<div class="pm-tabs">${tabs.map(name=>`<button data-do="market-filter" data-val="${name}" aria-pressed="${name===active}">${name}</button>`).join('')}</div>
      <div class="scroll pad pm-discover">
        ${s.scenario==='stale'?stale():''}${carousel}${predictionRows(items)}
        ${a.data.connected?`<div class="m-position between"><span>Available<b class="mono">${a.data.hidden?'••••':N(a.data.poly,6)+' pUSD'}</b></span>${B('go','View profile','link','polyProfile')}</div>`:''}
        ${snapshot()}
      </div>`;
  }

  // The shared wallet fixture contains cash and no outstanding buys or positions.
  function polyProfile(s,a){
    const {connected,hidden,poly}=a.data;
    if(!connected)return H('Polymarket profile')+`<div class="scroll quiet">
      ${C('Polymarket',48)}<h2>Connect your EVM wallet</h2><p>See your Polymarket balance, positions and open orders.</p>
      ${B('go','Connect wallet','primary','connect')}</div>`;
    const page=s.filter||'Positions',positions=page==='Positions';
    a.on('pm-eye',()=>{a.data.hidden=!hidden;a.refresh()});
    a.on('pm-view',filter=>{s.filter=filter;a.render()});
    a.on('pm-deposit',()=>a.go('move',{to:'Polymarket'}));
    a.on('pm-withdraw',()=>a.go('move',{from:'Polymarket',to:'USDC'}));
    a.on('pm-browse',()=>a.go('venue',{venue:'Polymarket'}));
    return H('Polymarket profile',B('pm-eye',I(hidden?'hidden':'eye'),'ico','',hidden?'Show balances':'Hide balances'))+
      `<div class="scroll pad pm-profile">
        <div class="row">${C('Polymarket',40)}<div>${dim('Available')}<h1 class="mono">${hidden?'••••':N(poly,6)+' pUSD'}</h1></div></div>
        ${facts([['Reserved for orders',hidden?'••••':'0 pUSD'],['Position value',hidden?'••••':'$0.00']])}
        <div class="row">${B('pm-deposit','Deposit','primary')}${button('pm-withdraw','Withdraw',!hidden&&!poly,'secondary')}</div>
        ${seg(['Positions','Open orders'],page,'pm-view')}
        <div class="m-notice"><h3>${positions?'No open positions':'No open orders'}</h3>
          <p>In this preview, you can review a purchase without placing an order.</p>
          ${B('pm-browse','Browse markets','link')}</div>
      </div>`;
  }

  function stale(){
    return `<div class="between m-warn" role="status"><span>Prices are out of date.</span>${B('reload-market','Refresh','link')}</div>`;
  }

  // Anchor each synthetic hour to the same closing series used in Apps and Wallet.
  function chartData(it,poly,side){
    const quotes=poly?null:series(it.symbol);
    const count=12*72;
    let seed=12345;
    const noise=()=>((seed=seed*16807%2147483647)/2147483647)-.5;
    const anchor=h=>poly?it.yes+6*Math.sin(h*.19)+3*Math.sin(h*.64)
      :quotes.at(h*((quotes.length-1)/24)-1)??quotes[0]*(1+.024*Math.sin((h+24)*.35));
    let prev=anchor(-72);
    return Array.from({length:count},(_,i)=>{
      const h=(i+1-count)/12, hour=Math.floor(h), f=h-hour;
      const base=anchor(hour)*(1-f)+anchor(hour+1)*f;
      const close=base*(1+noise()*.009*Math.sin(f*Math.PI)), open=prev;
      prev=close;
      const timeMs=end+(i-count)*300000;
      if(poly)return {timeMs,value:side===1?100-close:close};
      return {timeMs,open,close,high:Math.max(open,close)+base*.0015*(.5+noise()),
        low:Math.min(open,close)-base*.0015*(.5+noise()),volume:100*(1+noise())+15000*Math.abs(close-open)/base};
    });
  }
  function terminal(a,it,side){
    const poly=side!==undefined;
    const initial=poly?it.outcomes[side]+' probability':it.symbol+'-PERP';
    a.after(()=>{
      const host=a.$('.m-chart');
      const info=a.$('.m-quote');
      const normal=info.innerHTML;
      const price=n=>poly?N(n,1)+'%':n.toFixed(2);
      const chart=MarketChart.mount(host,{
        candles:chartData(it,poly,side), label:initial, mode:poly?'line':'candles',
        formatPrice:price, intervals:[5,15,30,60], initialInterval:30,
        onInspect:bar=>{
          info.innerHTML=bar?`<div class="m-inspect">${dim(ts(bar.timeMs))}
            <div class="mono">${poly?it.outcomes[side]+' '+price(bar.close):'O '+price(bar.open)+' &nbsp; H '+price(bar.high)+'<br>L '+price(bar.low)+' &nbsp; C '+price(bar.close)}</div></div>`:normal;
        }
      });
      // The chart owns a native dialog. Anchor its tool picker to the opening phone.
      const menu=host.shadowRoot.querySelector('dialog');
      const align=()=>{
        const box=a.el.getBoundingClientRect();
        Object.assign(menu.style,{position:'fixed',left:box.x+'px',bottom:(innerHeight-box.bottom)+'px',
          width:box.width+'px',maxHeight:(box.height*.86)+'px',margin:'0',right:'auto'});
      };
      const escape=e=>{if(e.key==='Escape'&&menu.open)e.stopPropagation()};
      menu.addEventListener('beforetoggle',align);
      host.addEventListener('keydown',escape);
      const resize=new ResizeObserver(align);
      resize.observe(a.el);
      return ()=>{resize.disconnect();host.removeEventListener('keydown',escape);chart.destroy()};
    });
    if(poly)return `<div class="m-quote between pm-quote">${dim(initial)}<b class="mono">${probability(it,side)}%</b></div><div class="m-chart"></div>`;
    return `<div class="m-quote between">
      <div>${dim(initial)}<h1 class="mono">${USD(prices[it.symbol])}</h1></div>
      <div class="m-number">${dim(delta(change(series(it.symbol)))+' over 24h')}${dim('23 Dec at 16:00 UTC')}</div>
    </div><div class="m-chart"></div>`;
  }

  function spotDetail(s,a,it){
    const {symbol,name,mint}=it;
    const held=available(a,symbol);
    const other=symbol==='USDC'?'SOL':'USDC';
    const period=s.range||'1D';
    const values=symbol==='USDC'?Array(25).fill(1):series(symbol,period);
    const value=values.at(-1);
    const span=Math.max(...values)-Math.min(...values);
    const y=n=>span?100*(32-30*(n-Math.min(...values))/span)/34:50;
    const windowMs={'1D':1,'1W':7,'1M':30}[period]*86400000;
    const day=ms=>new Date(ms).toLocaleString('en-GB',{timeZone:'UTC',day:'numeric',month:'short'});
    a.on('spot-range',p=>{s.range=p;a.render()});
    a.on('buy-token',()=>a.go('swap',{pay:other,receive:symbol}));
    a.on('sell-token',()=>a.go('swap',{pay:symbol,receive:other}));
    a.after(()=>{
      const scrub=a.$('.m-scrub input'), cursor=a.$('.m-cursor');
      const label=a.$('.m-scrub-label'), price=a.$('.m-spot-price');
      scrub.oninput=()=>{
        const index=Number(scrub.value), t=index/(values.length-1);
        price.textContent=USD(values[index]);
        cursor.style.left=t*100+'%';
        cursor.style.setProperty('--at',y(values[index])+'%');
        cursor.hidden=false;
        label.textContent=ts(end-(1-t)*windowMs);
        scrub.setAttribute('aria-valuetext',price.textContent+' at '+label.textContent);
      };
      scrub.onpointerup=scrub.onpointercancel=scrub.onblur=()=>{
        cursor.hidden=true;
        price.textContent=USD(value);
        scrub.value=values.length-1;
        label.textContent=ts(end);
        scrub.removeAttribute('aria-valuetext');
      };
    });
    return `<div class="row m-item">${C(symbol,42)}<div><h2>${name}</h2>${dim(symbol+' on Solana')}</div></div>
      <div class="between m-price-top"><h1 class="mono m-spot-price">${USD(value)}</h1>
      <span>${delta(change(values))} ${dim(period)}</span></div>
      <p class="small dim m-scrub-label">${ts(end)}</p>
      <div class="m-scrub">
      <span class="m-baseline" style="top:${y(values[0])}%"></span>
      ${symbol==='USDC'?'<hr>':spark(values,345,136)}<i class="m-cursor" hidden></i>
      <input type="range" min="0" max="${values.length-1}" value="${values.length-1}" aria-label="Inspect ${symbol} price"></div>
      <div class="between small dim m-axis"><span>${day(end-windowMs)}</span><span>${day(end)}</span></div>
      ${seg(['1D','1W','1M'],period,'spot-range')}
      ${a.data.connected?`<div class="between m-position"><span>Your balance</span>
        <b class="mono">${a.data.hidden?'••••':N(held,6)+' '+symbol}</b></div>`:''}
      ${facts([['Liquidity','$'+it.liq],['24h volume','$'+it.vol]])}
      ${mint?identity('Solana mint',mint):'<p class="small dim">Mint verification is unavailable for this sample.</p>'}`;
  }

  function reserve(it){
    return `<div class="row m-item">${mark(it)}<div><h2>${it.symbol} reserve</h2>${dim('Kamino primary market')}</div></div>
      <div class="m-rate"><h1 class="mono">${N(it.apy)}%</h1>${dim('Supply APY')}</div>
      <section class="m-util panel">
        <div class="between"><h3>Utilization</h3><b class="mono">${N(it.usage)}%</b></div>
        ${track(it.usage,'Share borrowed')}
        ${facts([['Supplied',N(it.supplied)],['Borrowed',N(it.borrowed)],['Available',N(it.supplied-it.borrowed)+' '+it.symbol]])}
      </section>
      <p class="dim m-copy">The rate changes as people borrow and repay. Withdrawals depend on available liquidity and account limits.</p>
      ${identity('Reserve address',it.id)}`;
  }
  function rangeInfo(s,it){
    const mid=prices[it.symbol]/prices[it.quote];
    if(s.venue==='Meteora'){
      const bins=Number(s.width||35), step=1+it.spacing/10000;
      return {mid,lo:mid/step**bins,hi:mid*step**bins,span:bins/70};
    }
    const width=Number(s.width||10)/100;
    const tick=price=>Math.log(price)/Math.log(1.0001)/it.spacing;
    return {mid,lo:1.0001**(Math.floor(tick(mid*(1-width)))*it.spacing),
      hi:1.0001**(Math.ceil(tick(mid*(1+width)))*it.spacing),span:width/.2};
  }
  function depth(s,it){
    const meteora=s.venue==='Meteora';
    const {lo,hi,span}=rangeInfo(s,it);
    const options=meteora?['20 bins','70 bins','140 bins']:['±5%','±10%','±20%'];
    const picked=meteora?2*Number(s.width||35)+' bins':'±'+(s.width||10)+'%';
    const dist=Array.from({length:49},(_,i)=>{
      const x=i-24, near=Math.abs(x)/24;
      const high=1/(1+x*x/56);
      const h=8+(89*high+29*Math.exp(-((x+13)**2)/22))*(.78+.19*Math.cos(x*4.12));
      const color=i===24?'var(--gold)':near<=span?'var(--dim)':'var(--border)';
      return `<rect x="${i*7+1}" y="${102-h}" width="5" height="${h}" rx="1.5" fill="${color}"/>`;
    }).join('');
    const sample=meteora?it.spacing+' bps per bin':'Tick spacing '+it.spacing;
    return `<section class="m-liquidity">
      <div class="between"><h3>Liquidity by price</h3>${dim(sample)}</div>
      <svg viewBox="0 0 343 111" class="m-depth" preserveAspectRatio="none" role="img" aria-label="Pool liquidity concentrated around the current price">
        <rect x="${171.5*(1-span)}" width="${343*span}" y="1" height="106" fill="var(--lift)" opacity=".36" rx="5"/>
        ${dist}<path d="M171.5 0V107" stroke="var(--gold)" stroke-dasharray="3 4"/></svg>
      ${seg(options,picked,'range-width')}
      <div class="between m-bounds">
        <span>${dim('Lower price')}<b>${money(lo)}</b></span>
        <span>${dim('Upper price')}<b>${money(hi)}</b></span>
      </div>
    </section>`;
  }
  function poolDetail(s,it){
    return `<div class="row m-item">${mark(it)}<div><h2>${it.name}</h2>${dim(it.fee+'% base fee')}</div></div>
      <div class="m-rate"><h1 class="mono">${money(prices[it.symbol])}</h1>${dim('per '+it.symbol)}</div>
      <div class="m-depth-box">${depth(s,it)}</div>
      <div class="m-pool-stats">${facts([['Pool liquidity','$'+it.liq],['24h volume','$'+it.vol]])}</div>
      ${identity('Pool ID',it.id)}`;
  }
  // Preview quotes and the order book use the same levels, in cents per share.
  function bookSide(it,side,asks){
    const mid=probability(it,side), sign=asks?1:-1;
    const sizes=(side===0)===asks?[120,380,840]:[164,520,720];
    return sizes.map((size,i)=>({price:mid+sign*(i+1),size}));
  }
  function orderBook(it,side,scenario){
    if(['closed','stale'].includes(scenario))return '<p class="m-notice">No current orders to show.</p>';
    const rows=asks=>bookSide(it,side,asks).map(({price,size})=>
      `<div class="pm-depth" style="--depth:${size/8.4}%"><span class="mono">${price}¢</span><span class="mono">${size}</span></div>`).join('');
    return `<div class="pm-book">
      <div class="between"><b>Order book for ${it.outcomes[side]}</b>${dim('Shares at each price')}</div>
      <div class="row">${['Bids','Asks'].map((label,i)=>`<div class="grow"><p class="small dim">${label}</p>${rows(i===1)}</div>`).join('')}</div>
    </div>`;
  }
  function predictionDetail(s,a,it){
    const side=it.outcomes.indexOf(s.outcome);
    const book=s.panel==='Order book'&&!s.edit;
    a.on('pm-panel',panel=>{s.panel=panel;a.render()});
    a.on('pm-inspect',outcome=>{s.outcome=outcome;a.render()});
    return `<h1 class="m-question">${it.name}</h1>
      <div class="row small dim m-end">${I('clock',16)}${s.scenario==='closed'?'Closed':'Closes '+it.end+' UTC'}</div>
      <div class="pm-controls">
        <div class="pm-prices">${it.outcomes.map((name,i)=>`<button class="${i?'pm-no':'pm-yes'}" data-do="pm-inspect" data-val="${name}"
          aria-pressed="${side===i}" aria-label="Inspect ${name}, ${probability(it,i)}%">${name} <b class="mono">${probability(it,i)}%</b></button>`).join('')}</div>
        <div class="pm-tabs">${['Chart','Order book'].map(name=>`<button data-do="pm-panel" data-val="${name}" aria-pressed="${name===(s.panel||'Chart')}">${name}</button>`).join('')}</div>
      </div>
      ${book?orderBook(it,side,s.scenario):terminal(a,it,side)}
      ${facts([['Volume traded','$'+it.vol]])}
      <details class="m-address m-rules"><summary>Resolution rules</summary><p>${it.rules}</p></details>`;
  }
  function phoenixDetail(a,it){
    return `<div class="row m-item">${mark(it)}<h2>${it.name}</h2></div>
      ${terminal(a,it)}
      ${facts([['24h volume','$'+it.vol],['Open interest','$'+it.oi],['Max leverage',it.max+'×']])}`;
  }

  // Keep partner entry, direction changes and review in the same chart view.
  const decimal=(key,label,value,unit)=>`<label class="m-amount">
    ${dim(label)}<span class="between">
      <input inputmode="decimal" autocomplete="off" data-order="${key}" value="${E(value)}" maxlength="15" placeholder="0" aria-label="${label}"><b>${unit}</b>
    </span></label>`;
  const clean=n=>/^\d*\.?\d+$/.test(n)&&Number(n)>0;
  const pretty=(n,symbol)=>N(n,symbol==='BONK'?2:6)+' '+symbol;
  const fixed=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'});
  const options=(key,items,selected,cls='')=>`<div class="m-options ${cls}">${items.map(item=>
    `<button data-do="m-select" data-key="${key}" data-val="${E(item)}" aria-pressed="${item===selected}">${item}</button>`
  ).join('')}</div>`;

  function phoenixTicket(it,t,a){
    const limit=t.type==='Limit', quote=prices[it.symbol];
    const price=limit?Number(t.price):quote;
    const margin=Number(t.amount), size=margin*t.leverage;
    const form=`
      ${options('side',['Long','Short'],t.side,'m-side')}
      <div class="m-split">
        ${options('type',['Market','Limit'],t.type)}
        ${options('margin',['Isolated','Cross'],t.margin)}
      </div>
      ${limit?decimal('price','Limit price',t.price,'USD'):''}
      ${decimal('amount','Margin',t.amount,'USDC')}
      <label class="m-leverage">
        <span class="between small dim"><span>Leverage</span><span>Max ${it.max}×</span></span>
        <span class="w-scale" style="--share:${(t.leverage-1)/(it.max-1)}">
          <input class="w-slider" aria-label="Leverage" type="range" data-order="leverage" min="1" max="${it.max}" step="1" value="${t.leverage}">
          <b class="w-thumb mono">${t.leverage}×</b>
        </span>
      </label>`;
    const error=limit&&!clean(t.price)?'Enter a limit price above zero.'
      :!clean(t.amount)||margin<.01?'Enter at least $0.01 of margin.'
      :margin>a.data.phoenix?'Margin exceeds the USDC available on Phoenix.':'';
    const risk=t.margin==='Cross'?'All collateral in this account can cover losses.':'Only the margin set aside for this position can cover losses.';
    const summary=error?'':facts([['Position size',fixed(size)],['Estimated amount',pretty(size/price,it.symbol)]]);
    const review=error?'':facts([['Direction',t.side+' '+t.leverage+'×'],['Margin mode',t.margin],
      [limit?'Limit price':'Market estimate',USD(price)],['Margin',N(margin)+' USDC']]);
    return {form,error,risk,summary,review,available:N(a.data.phoenix)+' USDC'};
  }
  function predictionTicket(it,t,a){
    const limit=t.type==='Limit';
    const index=it.outcomes.indexOf(t.outcome);
    const amount=Number(t.amount);
    const asks=bookSide(it,index,true);
    let remaining=amount*100, shares=0;
    if(!limit)for(const {size,price} of asks){
      const spend=Math.min(remaining,size*price);
      shares+=spend/price;
      remaining-=spend;
    }
    const price=limit?Number(t.price):amount*100/shares;
    shares=Math.floor((limit?amount*100/price:shares)*100+1e-8)/100;
    const form=`${options('outcome',it.outcomes,t.outcome)}
      ${options('type',['Market','Limit'],t.type)}
      ${limit?decimal('price','Limit per share',t.price,'¢'):''}
      ${decimal('amount','Spend',t.amount,'pUSD')}`;
    const error=limit&&(!clean(t.price)||price>99||!Number.isInteger(price))?'Use a whole number from 1 to 99 cents.'
      :!clean(t.amount)||shares<1?'Enter enough to buy at least one share.'
      :amount>a.data.poly?'Amount exceeds the pUSD available on Polymarket.'
      :!limit&&remaining>0?'Not enough shares offered. Try a smaller amount.':'';
    const summary=error?'':facts([[limit?'Limit per share':'Estimated average price',N(price)+'¢'],['Shares',N(shares)],
      ['Payout if correct',fixed(shares)],['Maximum loss',fixed(amount)]]);
    const review=error?'':facts([['Outcome',t.outcome],['Order',t.type],['Cost',N(amount)+' pUSD']]);
    return {form,error,summary,review,available:N(a.data.poly,6)+' pUSD',
      risk:(limit?'A limit order may not fill. ':'')+'Each winning share pays $1. Payout includes your original stake.'};
  }
  function liquidityTicket(it,t,a,s){
    const {lo,hi}=rangeInfo(s,it);
    const amount=Number(t.amount), base=amount/2/prices[it.symbol], quote=amount/2;
    const fees=.0212386+.00001+.001;
    const form=`${decimal('amount','Total deposit',t.amount,'USD')}
      ${options('shape',['Spot','Curve','Bid ask'],t.shape)}`;
    const error=!clean(t.amount)||amount<.02?'Enter at least $0.02.'
      :!available(a,it.symbol)||base>available(a,it.symbol)?'You need more '+it.symbol+' in Solana for this deposit.'
      :quote>available(a,it.quote)?'You need more '+it.quote+' in Solana for this deposit.'
      :available(a,'SOL')-(it.symbol==='SOL'?base:0)<fees?'Reserve SOL for rent, setup and the network fee.':'';
    const allocation=t.shape==='Spot'?'Equal value in every bin.':t.shape==='Curve'?'Most of the deposit goes near the current price.':'Most of the deposit goes near the range edges.';
    const summary=error?'':facts([['Deposit '+it.symbol,pretty(base,it.symbol)],['Deposit '+it.quote,pretty(quote,it.quote)],
      ['Max network fee','0.00001 SOL'],['Setup cost','0.001 SOL'],['Rent back at close','0.0212386 SOL']]);
    const review=error?'':facts([['Price range',money(lo)+' – '+money(hi)],['Distribution',t.shape],['Total deposit',fixed(amount)]]);
    const missing=base>available(a,it.symbol)?it.symbol:quote>available(a,it.quote)?it.quote:'SOL';
    return {form,error,summary,review,missing,available:pretty(available(a,it.symbol),it.symbol)+' and '+N(available(a,it.quote))+' '+it.quote,
      risk:allocation+' Setup costs are nonrefundable. Positions outside the range earn no swap fees.'};
  }

  function tradePanel(s,a,it){
    const v=s.venue, perp=v==='Phoenix', poly=v==='Polymarket', pool=v==='Meteora', spot=v==='Spot';
    const partner=perp||poly;
    const label=perp?'Review order':poly?'Review purchase':'Review deposit';
    const t=s.ticket ||= {type:'Market',margin:'Isolated',leverage:3,side:'Long',price:prices[it.symbol]||it.yes,
      outcome:poly?s.outcome:'',amount:pool?'50':'25',shape:'Spot'};
    const ticket=()=>perp?phoenixTicket(it,t,a):poly?predictionTicket(it,t,a):liquidityTicket(it,t,a,s);
    const gated=()=>{
      if(s.scenario==='stale')return B('reload-market','Refresh prices','primary');
      if(s.scenario==='closed')return '<p class="small dim">This market is closed.</p>';
      if(s.scenario==='restricted')return '<p class="small dim">Trading is restricted for this account.</p>';
      if(!a.data.connected)return B('go',poly?'Connect EVM wallet':'Connect Solana wallet','primary','connect');
      if(s.scenario==='setup')return B('market-setup',perp?'Open Phoenix account':poly?'Set up EVM account':'Set up Solana account','primary');
      if(s.scenario==='pending')return B('reload-market','Check registration status','primary');
      if(partner&&(poly?a.data.poly:a.data.phoenix)<=0)return B('partner-move','Move funds to '+v,'primary');
      if(a.data.hidden&&!spot)return B('market-reveal','Show balances to continue','secondary');
    };
    const actions=()=>{
      const locked=gated();
      if(locked)return locked;
      if(spot)return `<div class="row">${button('sell-token','Sell '+it.symbol,!available(a,it.symbol),'secondary')}${B('buy-token','Buy '+it.symbol,'primary')}</div>`;
      if(s.review)return `<div class="row">${B('ticket-edit','Edit','secondary')}${B('ticket-close','Done','primary')}</div>`;
      if(s.edit)return button('ticket-review',label,!!ticket().error);
      if(pool)return B('ticket-open','Add liquidity','primary');
      if(perp)return B('ticket-open','Trade '+it.symbol+'-PERP','primary');
      const ask=bookSide(it,it.outcomes.indexOf(s.outcome),true)[0].price;
      return B('ticket-open','Buy '+s.outcome+' at '+ask+'¢ per share','primary',s.outcome);
    };
    const summary=data=>data.error
      ?`<div role="alert" class="m-error">${I('alert',18)}<p>${data.error}</p></div>
        ${partner&&data.error.includes('exceeds')?B('partner-move','Move funds to '+v,'link'):''}
        ${pool&&clean(t.amount)&&Number(t.amount)>=.02?B('fund-token','Swap for '+data.missing,'link',data.missing):''}`
      :data.summary+`<p class="small dim m-copy">${data.risk}</p>`;
    const panel=()=>{
      if(!s.edit||gated())return '';
      const data=ticket();
      const name=perp?it.symbol+'-PERP':it.name;
      return `<section class="m-ticket">
        <div class="between"><h3>${name}</h3>${B('ticket-close',I('close',19),'ico','','Close ticket')}</div>
        ${s.review?
          `<p class="gold small">Review only. Nothing will be submitted.</p>${data.review}`:
          `<p class="small dim">Available ${data.available}</p>${data.form}`}
        <div class="m-ticket-summary" aria-live="polite">${summary(data)}</div>
      </section>`;
    };
    function update(){
      const form=a.$('.m-ticket');
      if(!form)return;
      form.querySelectorAll('[data-order]').forEach(input=>{
        input.oninput=()=>{
          const key=input.dataset.order;
          t[key]=input.value;
          if(key==='leverage'){
            form.querySelector('.w-thumb').textContent=t.leverage+'×';
            input.parentElement.style.setProperty('--share',(t.leverage-1)/(it.max-1));
          }
          form.querySelector('.m-ticket-summary').innerHTML=summary(ticket());
          a.$('.m-actions').innerHTML=actions();
        };
      });
    }
    function redraw(scroll=false,rebuild=false){
      if(rebuild)a.render();
      else{
        a.$('.m-order').innerHTML=panel();
        a.$('.m-actions').innerHTML=actions();
        update();
      }
      if(scroll){
        const body=a.$('.scroll'), form=a.$('.m-ticket');
        if(form){
          const offset=form.getBoundingClientRect().top-body.getBoundingClientRect().top;
          body.scrollTop+=Math.min(offset-8,offset+form.offsetHeight+12-body.clientHeight);
        }else body.scrollTop=0;
      }
    }
    a.on('partner-move',()=>a.go('move',{to:v}));
    a.on('fund-token',receive=>a.go('swap',{pay:receive==='USDC'?'SOL':'USDC',receive}));
    a.on('market-reveal',()=>{a.data.hidden=false;a.refresh()});
    a.on('market-setup',()=>{s.scenario='pending';a.render()});
    a.on('range-width',val=>{
      s.width=pool?parseInt(val)/2:parseInt(val.slice(1));
      a.$('.m-depth-box').innerHTML=depth(s,it);
      s.review=false;
      redraw();
    });
    a.on('ticket-open',name=>{
      s.edit=true;
      if(poly){ t.outcome=name;t.price=probability(it,it.outcomes.indexOf(name)) }
      redraw(true,poly&&s.panel==='Order book');
    });
    a.on('m-select',(val,b)=>{
      const key=b.dataset.key;
      t[key]=val;
      if(key==='outcome'){
        s.outcome=val;
        t.price=probability(it,it.outcomes.indexOf(val));
      }
      redraw(false,key==='outcome');
      a.$('.m-ticket [data-key="'+key+'"][aria-pressed=true]')?.focus({preventScroll:true});
    });
    a.on('ticket-close',()=>{s.edit=false;s.review=false;redraw(true,poly&&s.panel==='Order book')});
    a.on('ticket-edit',()=>{s.review=false;redraw(true)});
    a.on('ticket-review',()=>{if(!gated()&&!ticket().error){s.review=true;redraw(true)}});
    a.after(update);
    return {body:`<div class="m-order">${panel()}</div>`,dock:`<div class="dock m-actions">${actions()}</div>`};
  }
  function instrument(s,a){
    const v=s.venue=Object.hasOwn(lists,s.venue)?s.venue:'Spot';
    const status=loading(s,a,v);
    if(status)return status;
    const list=lists[v],sym=String(s.symbol||'').toUpperCase();
    const it=sym?list.find(i=>i.symbol===sym&&(!s.quote||s.quote===i.quote)):list[0];
    const poly=v==='Polymarket';
    if(poly&&it)s.outcome=s.outcome==null?it.outcomes[0]:
      it.outcomes.find(name=>name.toLowerCase()===String(s.outcome).toLowerCase())||s.outcome;
    if(!it||(poly&&!it.outcomes.includes(s.outcome))){
      a.on('browse-venue',()=>a.go('venue',{venue:v}));
      return header(v)+`<div class="m-notice">${I('alert',32)}<h3>This market isn’t available</h3>
        ${B('browse-venue','Browse '+v,'primary')}</div>`;
    }
    const body=v==='Phoenix'?phoenixDetail(a,it)
      :v==='Polymarket'?predictionDetail(s,a,it)
      :v==='Spot'?spotDetail(s,a,it):v==='Kamino'?reserve(it):poolDetail(s,it);
    const trade=browse(v)?{body:'',dock:'<div class="dock m-actions dim small">Browse only. Manage your position in '+v+'.</div>'}:tradePanel(s,a,it);
    return (poly?polyHeader(a,s):header(v))+`<div class="scroll pad m-detail${poly?' pm-detail':''}">
      ${s.scenario==='stale'?stale():''}<div class="m-context">${body}</div>${trade.body}${v==='Spot'?'':snapshot()}
    </div>${trade.dock}`;
  }
  window.marketViews={venue,instrument,polyProfile};
})();
