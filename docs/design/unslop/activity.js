// Public activity is independent of the connected account and Wallet history.
(() => {
  const intervals = ['5m', '1h', '6h', '24h'];
  // Volume in millions, 5-minute change, and a separate spot liquidity snapshot.
  const tokens = [
    ['SOL', 'Solana', [1.17, 12.3, 69, 300], -.32, 420, 14],
    ['JUP', 'Jupiter', [.84, 8.6, 43, 180], .91, 61, 9],
    ['BONK', 'Bonk', [1.31, 6.1, 35, 120], 1.84, 22],
    ['WIF', 'dogwifhat', [.46, 4.6, 22, 80], -.45, 18],
    ['JTO', 'Jito', [.65, 3.4, 24, 80], .72, 14]
  ].map(([symbol, name, volumes, tick, liquidity, story]) => ({symbol,name,volumes,tick,liquidity,story}));
  const usdM = m => m < 1 ? '$'+N(m*1000)+'K' : '$'+N(m)+'M';
  function sample(t, period) {
    const day=series(t.symbol);
    const hours = parseInt(period);
    const move = period==='5m' ? t.tick : change(day.slice(-1-hours*(day.length-1)/24));
    return {...t,day,move,volume:t.volumes[intervals.indexOf(period)]};
  }
  const events=[
    {symbol:'SOL',kind:'Trades',time:'15:56',headline:'Sellers account for 63% of SOL volume on Orca',
      subtitle:'Orca SOL / USDC',summary:'Sellers traded $2.8M in the last hour. The same pool was close to evenly split in the hour before.',
      facts:[['Buy volume','$1.64M'],['Sell volume','$2.80M'],['Trades','1,482']],venue:'Orca',share:37},
    {symbol:'JUP',kind:'Wallets',time:'15:49',headline:'Three wallets bought $420K of JUP',
      subtitle:'Net purchases over one hour',summary:'All three wallets bought more than they sold. One also sent 12,000 JUP to another address.',
      facts:[['7xQk…3JTn','+$215K'],['B73e…paW6','+$130K'],['9aXZ…21Xk','+$75K']]},
    {symbol:'BONK',kind:'Discovery',time:'15:44',headline:'BONK leads pool searches',
      subtitle:'Raydium BONK / SOL',summary:'The most searched pool in this sample traded $8.4M in a day. That total includes buys and sells.',
      facts:[['Search rank','1'],['24h volume','$8.4M'],['Pool liquidity','$2.1M']]},
    {symbol:'SOL',kind:'Liquidity',time:'15:37',headline:'Meteora’s SOL pool adds $1.2M in liquidity',
      subtitle:'Meteora SOL / USDC',summary:'Over 30 minutes, deposits outpaced withdrawals. The figures below track just this pool.',
      facts:[['Added','$1.86M'],['Removed','$660K'],['Net deposits','+$1.2M']],venue:'Meteora'},
    {symbol:'JTO',kind:'Discovery',time:'15:08',headline:'A new JTO pool opens on Orca',
      subtitle:'Orca JTO / USDC',summary:'JTO was already trading elsewhere on Solana. This pool opened 52 minutes ago.',
      facts:[['Liquidity','$340K'],['Volume since opening','$76K']]},
    {symbol:'SOL',kind:'Wallets',time:'15:00',headline:'Two wallets sold $680K of SOL',
      subtitle:'Net sales over one hour',summary:'These swaps only show activity in the two observed wallets. Their owners may hold SOL elsewhere.',
      facts:[['Pr1t…82bz','−$390K'],['6xDA…Fqp2','−$290K']]},
    {symbol:'JUP',kind:'Trades',time:'13:40',headline:'Buyers lead trading in JUP',
      subtitle:'Orca JUP / USDC',summary:'Buyers made up 72% of this pool’s dollar volume over the hour, up from 49% in the previous hour.',
      facts:[['Buy volume','$1.60M'],['Sell volume','$622K'],['Trades','853']],share:72},
    {symbol:'SOL',kind:'Liquidity',time:'13:00',headline:'SOL deposits exceed withdrawals by $920K',
      subtitle:'Orca SOL / USDC',summary:'Liquidity rose over one hour as providers deposited $1.2M and removed $280K.',
      facts:[['Added','$1.2M'],['Removed','$280K'],['Net deposits','+$920K']],venue:'Orca'}
  ];
  const stamp='<p class="small dim ac-source">Sample from 23 Dec, 16:00 UTC. Market data powered by CoinGecko.</p>';
  function summary(rows){
    return '<dl class="ac-summary">'+rows.map(([k,v])=>'<div class="between"><dt class="dim">'+k+'</dt><dd class="mono">'+v+'</dd></div>').join('')+'</dl>';
  }
  function heatmap(rows,period){
    // The height of each row and width of each cell both follow volume.
    return `<div class="ac-map">${[rows.slice(0,2),rows.slice(2)].map(group=>{
      const weight=group.reduce((n,t)=>n+t.volume,0);
      return `<div style="flex:${weight}">${group.map(t=>{
        const label=`${t.name}, ${period} change ${pct(t.move)}, volume ${usdM(t.volume)}`;
        return `<button data-do="ac-token" data-val="${t.symbol}" style="flex:${t.volume};--tone:var(--${t.move<0?'vermillion':'viridian'})" aria-label="${label}">
          <strong>${t.symbol}</strong><span class="mono">${pct(t.move)}</span><small>${usdM(t.volume)}</small>
        </button>`;
      }).join('')}</div>`;
    }).join('')}</div>`;
  }
  function table(rows,period){
    return `<div class="ac-table"><div class="dim small ac-cols"><span>Token</span><span>${period} change</span><span>Volume</span></div>
      ${rows.map(t=>B('ac-token',`<span class="row">${C(t.symbol,24)}<b>${t.symbol}</b></span>${delta(t.move)}<span class="mono">${usdM(t.volume)}</span>`,'line ac-cols',t.symbol)).join('')}</div>`;
  }
  const reading=`<svg aria-hidden="true" width="49" height="32" viewBox="0 0 50 32">
    <path d="M4 27a21 21 0 0 1 42 0" pathLength="100" fill="none" stroke="var(--border)" stroke-width="6"/>
    <path d="M4 27a21 21 0 0 1 42 0" pathLength="100" fill="none" stroke="var(--vermillion)" stroke-width="6" stroke-dasharray="15 100"/>
    <path d="M24 29 8 18 26 25Z" fill="currentColor"/><circle cx="25" cy="27" r="3" fill="currentColor"/></svg>`;
  function flow(item){
    return B('ac-item',`${C(item.symbol,32)}<span class="grow"><span class="between dim ac-meta"><span>${item.kind}</span><time>${item.time} UTC</time></span>
      <strong>${item.headline}</strong></span>`,'line ac-flow',events.indexOf(item));
  }
  function routes(a,period){
    a.on('ac-token',symbol=>a.go('activityToken',{symbol,period}));
    a.on('ac-item',idx=>a.go('activityEvent',{idx:+idx,period}));
  }
  function activityPanel(s,a){
    const period=s.period??='24h';
    const filter=s.flow??='All';
    const rows=tokens.map(t=>sample(t,period)).sort((l,r)=>r.volume-l.volume);
    a.on('ac-period',p=>{s.period=p;a.render()});
    a.on('ac-view',()=>{s.list=!s.list;a.render()});
    a.on('ac-filter',f=>{s.flow=f;a.render()});
    routes(a,period);
    if(['error','empty','loading'].includes(s.scenario)){
      if(s.scenario==='loading'){
        a.after(()=>{const timer=setTimeout(()=>{s.scenario=null;a.render()},1000);return ()=>clearTimeout(timer)});
        return '<div class="ac-pending" role="status" aria-label="Loading Solana activity"><div class="panel"></div><div class="panel"></div><div class="panel"></div></div>';
      }
      a.on('ac-retry',()=>{s.scenario='loading';a.render()});
      return `<div class="quiet">${I('chart',32)}<h2>${s.scenario==='empty'?'No activity yet':'Activity unavailable'}</h2>
        <p>${s.scenario==='empty'?'No pool activity was reported for this window.':'We couldn’t load the Solana markets. Check your connection and try again.'}</p>
        ${B('ac-retry',s.scenario==='empty'?'Refresh':'Try again','secondary')}</div>`;
    }
    return `<section class="ac-main"><div class="between ac-head"><h2>Solana ${s.list?'volume':'heatmap'}</h2>
      ${B('ac-view',I(s.list?'grid':'list',17)+(s.list?'Map':'List'),'link row')}</div>
      ${seg(intervals,period,'ac-period')}
      ${s.list?table(rows,period):heatmap(rows,period)}
      <div class="small dim ac-note">${s.list?'Ranked by '+period+' trading volume':'Size shows volume. Color shows '+period+' price change.'}</div>
      <h2>Recent activity</h2>
      ${seg(['All','Trades','Wallets','Liquidity','Discovery'],filter,'ac-filter')}
      <div>${events.filter(t=>filter==='All'||t.kind===filter).map(flow).join('')}</div>
      ${B('go',reading+'<span class="grow">Fear &amp; Greed</span><b>15</b> Extreme fear'+I('next',16),'line ac-sentiment','sentiment')}
      ${stamp}</section>`;
  }
  function sentiment(){
    return H('Fear &amp; Greed')+`<div class="scroll pad stack"><div class="row ac-reading">${reading}<h2>15 out of 100</h2></div>
      <h1>Extreme fear</h1><p>This daily index measures sentiment across crypto markets. A low score indicates fear across the market.</p>
      ${summary([['Scale','0 fear to 100 greed'],['Sample date','23 Dec 2026']])}
      <p class="small dim">The heatmap interval doesn’t change this daily reading.</p></div>`;
  }
  function context(t,a){
    if(t.story===undefined)return '';
    a.on('ac-story',()=>a.go('story',{id:t.story}));
    return B('ac-story',`${I('feed')}<span class="grow"><span class="small block dim">Story from 22 Dec</span><b>${t.name}</b></span>${I('next',17)}`,'line');
  }
  function activityToken(s,a){
    const period=s.period||'24h';
    const t=sample(tokens.find(item=>item.symbol===s.symbol)||tokens[0],period);
    routes(a,period);
    a.on('ac-spot',()=>a.go('instrument',{venue:'Spot',symbol:t.symbol}));
    return H(t.name)+`<div class="scroll pad ac-detail"><div class="between"><div class="row">${C(t.symbol)}<h1 class="mono">${USD(prices[t.symbol])}</h1></div>${delta(change(t.day))}</div>
      ${spark(t.day,'100%',112)}<div class="between dim small"><span>24h price in USD</span><span>23 Dec, 16:00 UTC</span></div>
      ${summary([...(period==='24h'?[]:[[period+' price change',delta(t.move)]]),[period+' volume',usdM(t.volume)],['Liquidity',usdM(t.liquidity)],['24h turnover',N(t.volumes[3]/t.liquidity)+'×']])}
      <p class="small dim">Turnover compares a day’s trading volume with current liquidity.</p>
      ${context(t,a)}${events.filter(e=>e.symbol===t.symbol).slice(0,2).map(flow).join('')}${stamp}
      </div><div class="dock">${B('ac-spot','Open '+t.symbol+' on Spot','primary')}</div>`;
  }
  function activityEvent(s,a){
    const item=events[s.idx]||events[0],t=tokens.find(x=>x.symbol===item.symbol);
    routes(a,s.period||'24h');
    a.on('ac-pool',()=>a.go('instrument',{venue:item.venue,symbol:item.symbol,quote:'USDC'}));
    return H(item.kind)+`<div class="scroll pad ac-detail"><div class="between dim small"><b>${item.subtitle}</b><time>23 Dec, ${item.time} UTC</time></div>
      <h1>${item.headline}</h1><p>${item.summary}</p>
      ${item.share?`<div class="between"><b class="up">Buy ${item.share}%</b><b class="down">Sell ${100-item.share}%</b></div><div class="ac-pressure"><i style="width:${item.share}%"></i></div>`:''}
      ${summary(item.facts)}
      ${B('ac-token',C(item.symbol)+'<span class="grow">'+t.name+' activity</span>'+I('next',17),'line',item.symbol)}
      ${context(t,a)}${stamp}</div>${item.venue?'<div class="dock">'+B('ac-pool','View pool on '+item.venue,'primary')+'</div>':''}`;
  }
  window.activityPanel=activityPanel;
  Object.assign(window.feedViews,{activityToken,activityEvent,sentiment});
})();
