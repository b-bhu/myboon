(() => {
  const tabs=['Stories','Calendar','Activity'];
  // Keep the order and compact spans of the 22 December V5 edition.
  const spans=[-7,-5,7,5,4,4,4,-7,5,5,6,6,8,4,4,4,4,7,5,5,7,4,4,4,6,6,4,4,4,12];
  const names={5:'Canton',6:'Ondo',12:'CFTC',16:'DATA',17:'BitMine',18:'US BTC ETFs',19:'Zhipu',22:'Intel'};
  // Short editorial lines fit the existing ranks. Each tile opens its selected report.
  const headlines=[
    'ZEC rallies after Anthropic’s research','Vote on mining with Bitcoin',
    'Exposed keys linked to nearly 130,000 BTC','28% below 2024 halving price',
    'Emergency fix approved','DWS fund approved','USDY lands on Solana',
    '75,000 validators to test quantum security','Duma backs jail for illegal mining','Vote to cut or end staking rewards',
    'Market cap down $300B','$1B in weekly tokenized stock trades',
    'US crypto plan through 2030','USDC volume tops $115T',
    'Targets $50B in real assets','USDe minting on Binance','Buybacks proposed',
    'Joins ETH security alliance','40% paper loss on average',
    'HK shares fall 14%','Joins the Nasdaq-100',
    'House backs chip curbs','Chip deal up to $22B','Firms may face liability',
    'CFTC sues over trading ban','Chip curbs hit shares',
    'Worst streak in 85 years','20-year nuclear deal','Top model by invite only',
    'Funds prepare to buy after 13 days of foreign selling'
  ];
  const ticker=r=>r.perp?.split(':').pop();
  const count=r=>r.more.length?r.more.length+1+' updates':'1 update';
  function movement(v){
    const number=pct(v);
    return `<span class="mono f-move"><b class="${v<0?'down':'up'}">${number.slice(0,1)}</b>${number.slice(1)}</span>`;
  }
  function tileTrend(r){
    const [h,m]=r.time.split(':').map(Number);
    // Report time on a separate baseline, never an interpolated price.
    const position=100*(1+h+m/60)/24;
    return `<span class="f-trend" style="--published:${position}%">${spark(r.closes,'100%',26)}</span>`;
  }
  function mosaic(s,a){
    if(['empty','error','loading'].includes(s.scenario)){
      a.on('retry',()=>{s.scenario='loading';a.render()});
      if(s.scenario==='loading'){
        a.after(()=>{const timer=setTimeout(()=>{s.scenario=null;a.render()},1500);return ()=>clearTimeout(timer)});
        return `<div class="mosaic" role="status" aria-label="Loading stories">${spans.slice(0,14).map(n=>`<div class="f-skeleton" style="grid-column:span ${Math.abs(n)};grid-row:span ${n<0?2:1}"></div>`).join('')}</div>`;
      }
      const empty=s.scenario==='empty';
      return `<section class="quiet">${I(empty?'feed':'alert',32)}<h2>${empty?'No stories yet':'Stories unavailable'}</h2><p>${empty?'New reports will appear here.':'We couldn’t load this edition. Check your connection.'}</p>${B('retry',empty?'Refresh':'Try again','secondary')}</section>`;
    }
    a.on('read',id=>a.go('story',{id:+id}));
    const cards=feedDec22.map((r,i)=>{
      const cols=Math.abs(spans[i]),tall=spans[i]<0;
      const sym=ticker(r),v=r.closes&&change(r.closes);
      const depth=count(r);
      const summary=(r.closes?sym+' perpetual '+pct(v)+' over 24 hours, ':'')+depth;
      const plot=tall&&r.closes&&!navigator.connection?.saveData;
      const detail=r.closes?movement(v):`<time>${r.time} UTC</time>`;
      const depthLabel=cols===4?I('layers',13)+(r.more.length+1):depth;
      return `<button data-do="read" data-val="${i}" class="tile ${tall?'tall':''} ${cols===4?'thin':''}" style="--cols:${cols}" aria-label="${E('Rank '+(i+1)+', '+r.name+', '+r.title+', '+summary+', 22 December at '+r.time+' UTC')}">
        <strong>${tall?C(sym,22):''}${E(names[i]||r.name)}<small>#${i+1}</small></strong>
        <span class="${tall?'f-lead':'f-cue'}">${headlines[i]}</span>
        <span class="f-val">${plot?tileTrend(r):''}${detail}${r.more.length?`<span class="f-count">${depthLabel}</span>`:''}</span></button>`;
    }).join('');
    return `<div class="mosaic">${cards}</div>`;
  }
  function feed(s,a){
    const active=tabs.find(t=>t.toLowerCase()===s.tab)||tabs[0];
    s.offset??={};
    a.on('feed-tab',label=>{
      s.offset[active]=a.$('.scroll').scrollTop;s.tab=label.toLowerCase();a.render();
      a.$('.scroll').scrollTop=s.offset[label]||0;
    });
    return mainHeader(s,a,B('go',I('book'),'ico','saved','Saved reports'))+
      `<nav class="f-tabs" aria-label="Feed">${tabs.map(label=>`<button data-do="feed-tab" data-val="${label}" ${label===active?'aria-current="page"':''}>${label}</button>`).join('')}</nav>
      <div class="scroll pad">${active==='Activity'?window.activityPanel(s,a):active==='Calendar'?window.calendarPanel(s,a):mosaic(s,a)}</div>`;
  }
  window.feedViews={feed};
})();
