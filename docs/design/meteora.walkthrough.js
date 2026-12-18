/* In-memory design demo only. No wallet, RPC or persisted balances. */
(() => {
  'use strict';
  const root = document.getElementById('dlmm-study');
  const steps = [
    ['discover','Discover','pools-cell-a-tier-count-on-the-name-line','Compare at a glance','Each row is one pool. The pair stays pinned as you scroll through fees, volume, liquidity and price.','Tap a row for details or the stacked number for other tiers.'],
    ['compare','Compare pools','pools-same-pair','Make the tradeoff visible','Keep the discovery filter when comparing fees. Show liquidity, activity and bin spacing together before someone picks a pool.','Choose All sizes to see why a high fee ratio can be misleading.'],
    ['pool','Pool details','pool-detail-top','See who’s moving liquidity','Recent trades shows swaps. Liquidity activity shows which wallets entered, exited or changed their deposits.','An entry is a wallet’s first deposit in the pool. An exit means it withdrew all its liquidity.'],
    ['create','Create position','create-position-auto-fill-on','From amounts to confirmation','Enter either token, choose a distribution and adjust the range. Rent and network costs stay beside the final swipe.','Drag a range handle or try a preset. Open the simulation below to see both edges.'],
    ['position','Your position','your-meteora-with-positions','Give the position the screen','The current price, distance to each edge and tokens held come first. Swap no longer pushes Manage below the fold.','Explore an out-of-range example or turn on range alerts.'],
    ['manage','Manage','manage-claim-and-close','Show exactly what changes','Preview token amounts for this position. Separate fee income, returned rent and transaction cost before confirming.','Compare removing half with closing the position.'],
    ['history','Performance','your-meteora-empty','Keep the story after closing','Track the position against holding the original tokens. Exclude rent from earnings and keep the action history after exit.','Close a sample position and check the realized result.'],
  ];
  const pairs = [
    {name:'SOL',quote:'USDC',price:56.08,volatility:'2.4%',owned:true,change:1.24,
      tiers:[['5rCf…AS6',.04,4,2100000,3100,7700000],['GZ2p…u8A',.1,10,1640000,2600,2800000],['9iQe…r3T',.2,20,1170000,1100,615000],['7gVj…H1e',.02,5,13.57,.11,484]]},
    {name:'USDT',quote:'USDC',price:1.0001,volatility:'0.04%',owned:true,change:.01,
      tiers:[['6VfK…9mZ',.01,1,4900000,890,8600000],['E5Ha…r9U',.02,2,830000,210,1020000]]},
    {name:'JUP',quote:'USDC',price:.3184,volatility:'4.8%',owned:false,change:-2.18,
      tiers:[['Bk8s…YvT',.1,10,625000,1350,1090000],['F45b…Af6',.2,20,242000,455,208000]]},
    {name:'BONK',quote:'USDC',price:.00001852,volatility:'6.3%',owned:false,change:3.45,
      tiers:[['AgQi…n43',.25,25,460000,1420,568000],['78xB…8L7',.3,30,134000,480,152000]]},
  ];
  const marks = steps.map(step=>step[0]);
  const sol = pairs[0].price, rent = .0212386, openFee = .00001, txFee = .000005;
  const fresh = () => ({
    stage:0,pair:0,tier:0,filter:'All pairs',floor:100000,favorites:new Set([pairs[0].tiers[0][0]]),search:'',chart:'Price',
    window:'24h',sort:3,order:1,mode:'candles',tf:'1h',menu:false,low:35,high:35,activity:'Recent trades',
    amounts:[.1,5.608],anchor:0,auto:true,budget:11.216,shape:'Spot',width:'Balanced',bins:70,move:0,action:'Close',percent:50,add:25,
    alert:false,position:null,exit:null,message:'',compare:false,out:false
  });
  let s = fresh();
  const pair = () => pairs[s.pair], tier = () => pair().tiers[s.tier];
  const title = p => p.name+' / '+p.quote;
  const money = n => n.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
  const change = n => n===0?'$0.00':(n<0?'−':'+')+(Math.abs(n)<.005?'$'+Math.abs(n).toFixed(4):money(Math.abs(n)));
  const short = n => n>=1e6?'$'+Number((n/1e6).toFixed(2))+'M':n>=1e3?'$'+Number((n/1e3).toFixed(2))+'K':money(n);
  const fmt = n => Number(n.toFixed(8)).toLocaleString('en-US',{maximumFractionDigits:8});
  const px = n => n.toFixed(n>10?2:n>.01?4:8);
  const pct = n => (100*n).toFixed(2)+'%';
  const ratio = t => pct(t[4]/t[3]);
  const ticker = (p=pair(),t=tier()) => t[1]+'% · Bin '+t[2]+' · '+t[0];
  const sum = (value,share=s.position?.share??.5) => `${fmt(value*share/pair().price)} ${pair().name} + ${fmt(value*(1-share))} USDC`;
  const esc = v => String(v).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
  const icon = (key,label,svg,extra='') => `<button class="dl-ico" data-do="${key}" aria-label="${label}" ${extra}>${svg}</button>`;
  const btn = (key,text,style='dl-link',extra='') => `<button class="${style}" data-do="${key}" ${extra}>${text}</button>`;
  const tabs = (key,items,current) => `<div class="dl-tabs">${items.map(x=>btn(key+'='+x,x,'',`aria-pressed="${current===x}"`)).join('')}</div>`;
  const grid = (list,three=false) => `<div class="dl-grid${three?' dl-three':''}">${list.map(([k,v])=>`<div><span class="dl-small">${k}</span><b>${v}</b></div>`).join('')}</div>`;
  const bill = (k,v) => `<div class="dl-bill"><span>${k}</span><b>${v}</b></div>`;
  const note = text => `<p class="dl-notice">${text}</p>`;
  const status = (ok,text) => `<b class="${ok?'up':'down'}">${text}</b>`;
  const amount = (k,label,val) => `<label class="dl-input"><span class="dl-caption">${label}</span><input type="number" min="1" max="10000" step="0.01" inputmode="decimal" data-field="${k}" value="${val}"><span>USD</span></label>`;
  const toggle = (label,key,on) => `<label class="dl-toggle">${label}<input type="checkbox" data-field="${key}" ${on?'checked':''}></label>`;
  const star = (i,j=0) => icon('star='+i+':'+j,'Save '+pairs[i].name+' pool',ICO.star,`aria-pressed="${s.favorites.has(tokenKey(i,j))}"`);
  const logo = name => {
    const mark={
      SOL:'<circle cx="16" cy="16" r="16" fill="var(--walletCore)"/><path fill="var(--up)" d="M10 8h16l-4 4H6zm-4 6h16l4 4H10zm4 6h16l-4 4H6z"/>',
      USDC:'<circle cx="16" cy="16" r="16" fill="var(--sel)"/><path d="M11 7a10 10 0 0 0 0 18M21 7a10 10 0 0 1 0 18" fill="none" stroke="var(--ink)" stroke-width="1.5"/><text x="16" y="21.5" font-size="16" font-weight="700" text-anchor="middle" fill="var(--ink)">$</text>',
      USDT:'<circle cx="16" cy="16" r="16" fill="var(--up)"/><path d="M7 8h18v4h-7v13h-4V12H7z" fill="var(--walletCore)"/><ellipse cx="16" cy="16" rx="11" ry="2" fill="none" stroke="var(--walletCore)"/>',
      JUP:'<circle cx="16" cy="16" r="16" fill="var(--walletCore)"/><path d="M5 15q10-11 23 0M6 20q12-11 20 1M10 24q8-6 12 1" stroke="var(--dim)" stroke-width="3" fill="none"/>',
      BONK:'<circle cx="16" cy="16" r="16" fill="var(--lift)"/><text x="16" y="22" text-anchor="middle" fill="var(--ink)" font-size="18" font-weight="700">B</text>'
    };
    return `<svg viewBox="0 0 32 32" aria-hidden="true">${mark[name]}</svg>`;
  };
  const coins = p => `<span class="dl-tokens">${logo(p.name)}${logo(p.quote)}</span>`;
  const path = (p,count,seed) => Array.from({length:count},(_,i)=>{
    const t=i/(count-1);
    return 1+(t-1)*p.change/100+Math.sin(Math.PI*t)*parseFloat(p.volatility)/100*(.28*Math.sin(i*.52+seed)+.22*Math.cos(i*.21)+.1*Math.sin(i*2.3));
  });
  function series(p,width=78,height=32,key='Price') {
    const small=width<100, count=small?32:64;
    const points=path(p,count,pairs.indexOf(p));
    const bar=key!=='Price';
    const data=points.map((v,i)=>key==='Liquidity'?Math.exp(-Math.pow((i-30)/15,2))*(1+.25*Math.cos(i*1.9)):
      bar ? .4+.24*Math.sin(i/5)+.20*Math.cos(i*(key==='Fees'?1.6:2.4))+.15*i/count : v);
    const lo=bar?0:Math.min(...data),hi=Math.max(...data);
    const coords=data.map((v,i)=>[i*(width-4)/(count-1)+2,4+(height-10)*(1-(v-lo)/(hi-lo))]);
    const tone=bar?'var(--dim)':p.change>=0?'var(--up)':'var(--down)';
    const line=coords.map(x=>x.join(',')).join(' ');
    return `<svg role="img" aria-label="${p.name} ${key} over 24 hours" width="${small?78:'100%'}" viewBox="0 0 ${width} ${height}" style="display:block">
      ${small?'':[.15,.5,.85].map(y=>`<path d="M0 ${height*y}h${width}" stroke="var(--edge)" stroke-dasharray="3 4"/>`).join('')}
      ${bar?coords.map(([x,y],i)=>`<rect x="${x-1.8}" y="${y}" width="3.6" height="${height-y}" rx="1" fill="${key==='Liquidity'&&i===31?'var(--appHint)':tone}" opacity=".82"/>`).join(''):
      `<polygon points="0,${height} ${line} ${width},${height}" fill="${tone}" opacity=".08"/><polyline fill="none" points="${line}" stroke="${tone}" stroke-width="${small?1.5:2}" stroke-linejoin="round"/><circle cx="${coords.at(-1)[0]}" cy="${coords.at(-1)[1]}" r="2" fill="${tone}"/>`}
    </svg>`;
  }
  const floorTabs = () => tabs('floor',['$100K+','$1M+','All sizes'],s.floor===0?'All sizes':s.floor===1e6?'$1M+':'$100K+');
  const visible = p => p.tiers.filter(t=>t[3]>=s.floor);
  const hours = () => parseInt(s.window,10)/24;
  const tokenKey = (i,j) => pairs[i].tiers[j][0];
  function results() {
    const columns=['Fees','Fee/TVL','Vol','TVL','Price','Base fee','Dyn. fee','Volatility'];
    const rows=[];
    pairs.forEach((p,i)=>{
      if((s.filter==='My tokens'&&!p.owned)||!(p.name+p.quote).includes(s.search.toUpperCase().replace(/[\s/\-]/g,'')))return;
      p.tiers.forEach((t,j)=>{
        const fav=s.favorites.has(tokenKey(i,j));
        if(t[3]<s.floor||(s.filter==='Saved'&&!fav))return;
        const vals=[t[4]*hours(),t[4]*hours()/t[3],t[5]*hours(),t[3],p.price,t[1],.01,parseFloat(p.volatility)];
        rows.push({p,t,i,j,vals,fav});
      });
    });
    if(!rows.length)return `<div class="dl-sec">No matching pools. ${btn('clear','Clear filters')}</div>`;
    rows.sort((a,b)=>(b.vals[s.sort]-a.vals[s.sort])*s.order);
    const head=columns.map((name,i)=>btn('sort='+i,`<b>${name}</b><i>${i===s.sort?(s.order===1?'↓ ':'↑ '):''}${i<3?s.window:i===7?'24h':i===5?'fixed':'now'}</i>`,'h'+(s.sort===i?' on':''))).join('');
    return `<div class="slidew opt dl-table"><div class="slide"><div class="tw">
      <div class="shead"><div class="pin"><b>Pool</b></div>${head}</div>
      ${rows.map(({p,t,i,j,vals,fav})=>{
        const values=[short(vals[0]),pct(vals[1]),short(vals[2]),short(vals[3]),px(p.price),t[1]+'%','0.01%',p.volatility];
        const mine=s.position?.pair===i&&s.position.tier===j;
        const n=visible(p).length;
        return `<div class="srow o">
          <div class="pin">
            ${icon('star='+i+':'+j,'Save '+p.name+' '+t[1]+'% pool',ICO.star,`aria-pressed="${fav}"`)}
            <button class="dl-row dl-grow" data-do="pool=${i}:${j}">${coins(p)}
              <span class="nm dl-grow"><b>${p.name}/USDC${mine?'<i class="yd"></i>':''}</b><small>${t[1]}% · bin ${t[2]}</small></span>
            </button>
            ${n>1?btn('pair='+i,`<span class="tch">${LAYERS}${n}</span>`,'dl-count',`aria-label="Compare ${n} ${p.name} pools"`):''}
          </div>
          ${values.map((x,k)=>btn('pool='+i+':'+j,x,'v'+(k<2?' k':''))).join('')}
        </div>`;
      }).join('')}
    </div></div><div class="fade"></div></div>`;
  }
  function discover(){
    return ['Meteora',`<div class="dl-row"><div class="dl-grow">${tabs('filter',['All pairs','My tokens','Saved'],s.filter)}</div>
      <select class="dl-window" aria-label="Metric window" data-field="window">${['1h','2h','4h','24h'].map(x=>`<option ${s.window===x?'selected':''}>${x}</option>`).join('')}</select>
      ${icon('filters','Filter by liquidity',ICO.filter,`aria-expanded="${!!s.filters}"`)}</div>
      <label class="dl-search dl-gap">${ICO.search}<input type="search" data-field="search" aria-label="Search pairs" placeholder="Search pools or tokens" value="${esc(s.search)}"></label>
      ${s.filters?`<div class="dl-filter"><p class="dl-small">Minimum liquidity</p>${floorTabs()}</div>`:''}
      <div class="dl-row dl-small"><span>${s.floor?short(s.floor)+'+ liquidity':'All sizes'}</span><span>More columns →</span></div>
      <div id="dl-results">${results()}</div>`,'',btn('account',s.position?'My position · 1':'My activity')];
  }
  function compare() {
    const p=pair();
    return ['Compare pools',`<div class="dl-row">${coins(p)}<h2 class="dl-grow">${title(p)}</h2>${star(s.pair)}</div>
      <div class="dl-row dl-gap"><span class="dl-small">Minimum liquidity</span><span class="dl-small">${visible(p).length} of ${p.tiers.length} pools</span></div>
      <div class="dl-sub">${floorTabs()}</div>
      <p class="dl-caption dl-gap">Sorted by liquidity. Fees / TVL compares pool fees over the last 24h with current liquidity. Individual returns vary.</p>
      ${visible(p).map(t=>btn('tier='+p.tiers.indexOf(t),`<div class="dl-row"><b>${t[1]}% base · Bin ${t[2]}</b><span class="dl-small">${t[0]} ↗</span></div>
        ${grid([['TVL',short(t[3])],['Fees / TVL',ratio(t)],['Volume · 24h',short(t[5])]],true)}
        <div class="dl-row dl-gap"><span class="dl-small">${short(t[4])} fees · 24h</span><span class="gold">View pool →</span></div>
        ${t[3]<100000?note('Thin liquidity. Even a few cents of fees can make this ratio look high.'):''}`,'dl-option')).join('')||note('No pools at this size. Lower the minimum to compare.')}
      <details><summary>What does bin step mean?</summary><p class="dl-caption">It sets the price gap between neighboring bins. A step of 4 means 0.04% per bin. Smaller steps give finer control over a narrower range.</p></details>`];
  }
  function priceChart(p){
    const formatPrice=value=>{
      const price=p.price*(1+(value/59.88-1)*(p.name==='USDT' ? .01 : 1));
      return p.name==='BONK'?Number((price*1e6).toFixed(2))+'µ':px(price);
    };
    const step={'5m':5,'1h':60,'4h':240}[s.tf];
    const formatTime=i=>new Date(Date.UTC(2026,11,13,11)-(44-i)*step*60000).toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
    const panel=marketChart.panel(marketChart.chart({h:252,mode:s.mode,formatPrice,formatTime}),{mode:s.mode,price:px(p.price),tf:s.tf,menu:s.menu});
    return `<div class="dl-price">${panel}</div>`;
  }
  function tradeList(p){
    return TRD.slice(0,6).map(([side,,price,total,age,id])=>{
      const rate=p.price*Number(price)/59.88;
      const value=Number(total.slice(1));
      const base=Number((value/rate).toPrecision(5)).toLocaleString('en-US',{maximumFractionDigits:6})+' '+p.name;
      const quote=value+' '+p.quote;
      const [paid,received]=side==='Buy'?[quote,base]:[base,quote];
      return `<div class="dl-trade">
        <div class="dl-row"><b>${paid} <span class="dim">→</span> ${received}</b><span class="dl-small">${age} ago</span></div>
        <div class="dl-row dl-small"><span>At $${px(rate)} · ${id}</span><span>${money(value)}</span></div>
      </div>`;
    }).join('');
  }
  function liquidityList(p,t){
    // Sample wallet-level activity. A partial withdrawal leaves the wallet in the pool.
    const events=[
      ['Entered','7Hk2…Qp4n',1250,.52,'18s'],
      ['Exited','Fr5g…u1Xb',438,.31,'46s'],
      ['Added','Bq1v…Zr24',200,1,'2m'],
      ['Reduced','9aXc…m4Kw',86.5,.45,'4m'],
      ['Entered','3dLw…8eYp',675,0,'7m'],
      ['Exited','Tn6y…c2Re',112.4,.68,'9m']
    ];
    return events.map(([action,wallet,usd,share,age])=>{
      const inflow=action==='Entered'||action==='Added';
      const total=usd*Math.min(1,t[3]/10000);
      const amounts=[
        share && fmt(Number((total*share/p.price).toPrecision(5)))+' '+p.name,
        share<1 && fmt(Number((total*(1-share)).toFixed(4)))+' '+p.quote
      ].filter(Boolean).join(' + ');
      return `<div class="dl-trade">
        <div class="dl-row"><span class="dl-wallet"><b class="${inflow?'up':'down'}">${action}</b><span class="dl-num">${wallet}</span></span><b>${change(inflow?total:-total)}</b></div>
        <div class="dl-row dl-small"><span>${amounts}</span><span>${age} ago</span></div>
      </div>`;
    }).join('');
  }
  function pool(){
    const p=pair(),t=tier(),i=['Price','Liquidity','Fees','Volume'].indexOf(s.chart);
    const same=s.position?.pair===s.pair&&s.position.tier===s.tier;
    const h=hours(),w=s.window;
    const summary=[['Fees '+w,short(t[4]*h)],['Fee/TVL '+w,pct(t[4]*h/t[3])],['Volume '+w,short(t[5]*h)],['TVL now',short(t[3])]];
    const head=tallHdr(hdr(pTitle(title(p),t[1]+'%',t[2],visible(p).length),star(s.pair,s.tier)+profile(s.position?1:0)));
    return [title(p),`<div class="four">${summary.map(([label,v])=>`<div><small>${label}</small><b>${v}</b></div>`).join('')}</div>
      <div class="dl-gap">${tabs('chart',['Price','Liquidity','Fees','Volume'],s.chart)}</div>
      ${i===0?priceChart(p):`<div class="dl-row dl-gap"><b class="dl-big">${[null,short(t[3]),short(t[4]),short(t[5])][i]}</b>
        <span class="dl-small">${i===1?'Across bins':'24h total'}</span></div>
        ${series(p,350,194,s.chart)}
        <div class="dl-row dl-small dl-sub">${i===1?`<span>Lower</span><span>Active bin · ${px(p.price)}</span><span>Higher</span>`:'<span>24h ago</span><span>12h ago</span><span>Now</span>'}</div>`}
      ${same?btn('account','View your open position →','dl-option gold'):''}
      ${t[3]<100000?note('Very little liquidity. Review the pool size before depositing.'):''}
      <div class="dl-sec">${grid([['Active liquidity',short(t[3]*.76)],['Volatility · 24h',p.volatility],['Volume · 24h',short(t[5])],['Fees / active TVL',pct(t[4]/(t[3]*.76))]])}</div>
      <section class="dl-trades" aria-label="Pool activity">
        ${tabs('activity',['Recent trades','Liquidity activity'],s.activity)}
        <div aria-live="polite">${s.activity==='Recent trades'?tradeList(p):liquidityList(p,t)}</div>
      </section>`,
      btn(s.position?'account':'go=3',same?'Manage your position':s.position?'View existing demo position':'Create position','dl-btn'),'',head];
  }
  function bounds(a=s) {
    const step=Math.log1p(tier()[2]/10000);
    return [pair().price*Math.exp(-step*a.low),pair().price*Math.exp(step*a.high)];
  }
  const ranges = () => bounds().map(px).join(' – ');
  function distribution(pointer,height=90) {
    const [lo,hi]=bounds(), mid=pair().price, marker=175+pointer*108;
    const bars=Array.from({length:54},(_,i)=>{
      const r=Math.abs((i-26.5)/17.5), x=i*6.4+3, inside=r<1;
      const y=(height-22)*(inside?(s.shape==='Curve'?1-.84*r:s.shape==='Bid Ask'?.2+.8*r:.75):.08+.12*Math.abs(Math.sin(i*3.6)));
      return `<rect x="${x}" y="${height-y}" width="4.9" height="${y}" rx="1" fill="var(--${inside?(x<marker?'ink':'dim'):'edge'})"/>`;
    }).join('');
    return `<svg class="dl-chart" role="img" aria-label="${s.shape} distribution from ${px(lo)} to ${px(hi)}. ${Math.abs(pointer)>1?'Outside':'Inside'} the range." viewBox="0 0 350 ${height+22}">
      ${bars}<path d="M66 ${height+3}h218" stroke="var(--appHint)" stroke-width="3"/>
      <path d="M${marker} 9V${height+5}" stroke="var(--${Math.abs(pointer)>1?'down':'up'})" stroke-width="2"/>
      <circle cx="${marker}" cy="9" r="4" fill="var(--${Math.abs(pointer)>1?'down':'up'})"/>
      <text x="66" y="${height+19}" text-anchor="middle">${px(lo)}</text><text x="175" y="${height+19}" text-anchor="middle">${px(mid)}</text><text x="284" y="${height+19}" text-anchor="middle">${px(hi)}</text>
    </svg>`;
  }
  function scenario() {
    const v=s.move/100, p=pair(), [lo,hi]=bounds();
    const price=v<0?p.price+v*(p.price-lo):p.price+v*(hi-p.price);
    return `<div class="dl-row"><b>What if ${p.name} hits $${px(price)}?</b>${status(Math.abs(v)<=1,Math.abs(v)<=1?'In range':'Out of range')}</div>
      ${distribution(v)}<div class="dl-caption">${Math.abs(v)>1?`Mostly ${v<0?p.name:'USDC'}. Trading fees pause until price returns to your range.`:
      `${v===0?'Both tokens':v<0?'More '+p.name:'More USDC'} in the position. Swaps through your active bins can earn fees.`}</div>`;
  }
  const valid = n => Number.isFinite(n)&&n>=1&&n<=10000;
  const shapes={'Spot':'spot','Curve':'curve','Bid Ask':'bid'};
  const balances=()=>[pair().name==='SOL'?2:Number((100/pair().price).toFixed(6)),100];
  const tokens=()=>[pair().name,'USDC'];
  const units=n=>Number(n.toFixed(8));
  function editAmount(i,n){
    s.anchor=i;
    s.amounts[i]=Math.max(0,n);
    if(s.auto)s.amounts[1-i]=units(s.amounts[i]*(i===0?pair().price:1/pair().price));
    s.budget=s.amounts[0]*pair().price+s.amounts[1];
  }
  function entryError(){
    if(!s.budget)return 'Enter an amount';
    if(s.budget<1)return 'Minimum demo deposit is $1';
    const i=s.amounts.findIndex((n,j)=>n>balances()[j]+1e-8);
    if(i>=0)return 'Not enough '+tokens()[i];
    if(!s.amounts.every(n=>n>0))return 'Both tokens are needed for this range';
    return '';
  }
  function tokenRow(i){
    const name=tokens()[i],n=s.amounts[i],auto=s.auto&&s.anchor!==i;
    return `<div class="row2">
      <div class="r1"><div class="tk"><span class="dl-tokens">${logo(name)}</span>${name}<span class="tg2" data-auto="${i}" ${auto?'':'hidden'}>auto</span></div>
      <input class="val ${auto?'dim':''}" type="number" min="0" step="any" aria-label="${name} amount" inputmode="decimal" placeholder="0.00" data-field="token${i}" value="${n||''}"></div>
      <div class="r2"><span class="bal">${WAL}${fmt(balances()[i])}</span>
      ${[100,50,25].map(v=>btn('amount='+i+':'+v,v===100?'MAX':v+'%','pc')).join('')}
      <span class="sp"></span><small data-usd="${i}">${money(n*(i?1:pair().price))}</small></div></div>`;
  }
  function rangeControls(){
    const [lo,hi]=bounds(),price=pair().price;
    const spread=viewport(),left=24-24*s.low/spread,right=24+24*s.high/spread;
    const preview=rangeChart(Math.round(left),Math.round(right)-1,24,shapes[s.shape],s.auto?1:Math.min(2,s.amounts[1]/(s.amounts[0]*price||1))).replace('59.88',px(price));
    return `<div class="dl-range-art">${preview}</div><div class="fields2">${[lo,hi].map((v,i)=>{
      const key=i?'high':'low',label=i?'Max':'Min';
      return `<div class="fld2"><small>${label} · ${i?'+':'−'}${pct(Math.abs(v/price-1))}</small>
        <input aria-label="${label} price" type="number" min="0" step="any" inputmode="decimal" data-edge="${key}" value="${px(v)}">
        <span class="stp">${[-1,1].map(dir=>btn('step='+key+':'+dir,dir===1?'+':'−','',`aria-label="${dir===1?'Increase':'Decrease'} ${label} price"`)).join('')}</span></div>`;
    }).join('')}</div>`;
  }
  function viewport(){
    return Math.max(48,Math.ceil(Math.max(s.low,s.high)*1.16));
  }
  function changeEdge(key,value){
    const other=key==='low'?'high':'low';
    s[key]=Math.max(1,Math.min(1400-s[other],Math.round(value)));
    s.width='Custom';s.bins=s.low+s.high;s.move=0;
  }
  function bottomLine(){
    const problem=entryError();
    return `<div class="dl-row dl-small"><span>Deposit <b>${money(s.budget)}</b></span><span>Network fee <b>${fmt(openFee)} SOL</b></span></div>
      <div class="dl-small">Refundable rent · ${fmt(rent)} SOL back when you close</div>
      <button class="dl-swipe" data-do="open" ${problem?'disabled':''}><span>${ICO.arrow}</span>${problem||'Swipe to open sample position'}</button>`;
  }
  function create(){
    const p=pair();
    return ['Create position',`<div class="dl-form">
      <div class="lbl2"><span>Amount</span>${btn('auto',`Auto-Fill<span class="toggle ${s.auto?'on':''}"></span>`,'lk',`role="switch" aria-checked="${s.auto}"`)}</div>
      <div class="amt">${tokenRow(0)}${tokenRow(1)}</div>
      <div class="lbl2">Distribution</div>
      <div class="shapes">${Object.entries(shapes).map(([name,key])=>btn('shape='+name,glyph(key)+'<b>'+name+'</b>','shape'+(s.shape===name?' on':''),`aria-pressed="${s.shape===name}"`)).join('')}</div>
      <div class="lbl2"><span>Your range</span><span class="lk"><span id="dl-bin-count">${s.bins} bins</span>${btn('width=Balanced','Reset')}</span></div>
      ${tabs('width',['Narrow','Balanced','Wide','Custom'],s.width)}
      <div id="dl-controls">${rangeControls()}</div>
      <details ${s.testing?'open':''} id="dl-test"><summary>What if the price moves?</summary>
        <div id="dl-scenario" aria-live="polite">${scenario()}</div>
        <input type="range" aria-label="Simulated market price" class="dl-range" data-field="move" min="-145" max="145" step="1" value="${s.move}">
        <div class="dl-row"><span class="dl-small">Simulation only · Deposit unchanged</span>${btn('reset-price','Reset')}</div>
      </details></div>`,
      bottomLine(),`<span class="dl-small">${tier()[1]}% · bin ${tier()[2]}</span>`];
  }
  // Sample ledger at a fixed spot price. Market scenarios never write to the ledger.
  function openPosition(aged=false) {
    s.position={pair:s.pair,tier:s.tier,shape:s.shape,bins:s.bins,width:s.width,low:s.low,high:s.high,share:s.amounts[0]*pair().price/s.budget,capital:s.budget,liquidity:s.budget,fees:0,
      paid:0,cost:openFee,events:[['Opened position',sum(s.budget,s.amounts[0]*pair().price/s.budget)]],aged:false};
    s.exit=null;s.alert=false;s.out=false;s.action='Close';s.percent=50;
    if(aged) advance();
  }
  function advance() {
    const a=s.position;
    if(a.aged)return;
    a.aged=true;
    a.fees=a.liquidity*.0042;
    a.events.unshift(['7 days of sample fees',money(a.fees)+' unclaimed']);
  }
  function restore(a) {
    for(const k of ['pair','tier','shape','bins','width','low','high'])s[k]=a[k];
  }
  const result = a => a.paid+a.liquidity+a.fees-a.capital-a.cost*sol;
  function position() {
    const a=s.position;
    if(!a) return ['Your positions',`<h2 class="dl-gap">No open positions</h2><p class="dl-caption dl-gap">Your closed position is in Performance.</p>`,
      btn('go=6','View performance','dl-btn')];
    const p=pair(), [lo,hi]=bounds();
    return ['Your position',`${s.message?note(s.message):''}
      <div class="dl-row">${coins(p)}<div class="dl-grow"><h2>${title(p)}</h2><div class="dl-small">${ticker()}</div></div>${status(true,'In range')}</div>
      <div class="dl-row dl-gap"><div><p class="dl-small">Liquidity</p><div class="dl-big">${money(a.liquidity)}</div></div>
      <div style="text-align:right"><div class="dl-small">Unclaimed fees</div><h2>${money(a.fees)}</h2></div></div>
      <div class="dl-row dl-gap"><span class="dl-caption">${a.shape} · ${a.bins} bins</span><b>$${px(p.price)} now</b></div>
      ${distribution(0,98)}
      <div class="dl-row dl-small"><span>${pct(1-lo/p.price)} to lower edge</span><span>${pct(hi/p.price-1)} to upper edge</span></div>
      <div class="dl-slab dl-gap"><div class="dl-kicker">Your tokens</div>
        ${[p.name,'USDC'].map((symbol,i)=>`<div class="dl-token-row">
          <span class="dl-tokens">${logo(symbol)}</span>
          <b class="dl-grow">${fmt(a.liquidity*(i?1-a.share:a.share)/ (i?1:p.price))} ${symbol}</b>
          <span class="dl-caption">${money(a.liquidity*(i?1-a.share:a.share))}</span></div>`).join('')}
        <div class="dl-row dl-total"><span class="dl-small">Net vs holding</span>
          <b>${change(result(a))}</b></div>
        ${btn('go=6','Performance & activity →')}</div>
      ${!a.aged?btn('week','Simulate 7 days of fees →','dl-option gold'):''}
      <div class="dl-gap">${toggle('Alert me near a range edge','alert',s.alert)}
      ${s.alert?'<p class="dl-small">Demo alert saved for the outer 10% of your range. No notifications will be sent.</p>':''}</div>
      ${btn('scenario',s.out?'Hide price scenario ↑':'What if the price drops below range? ↓')}
      ${s.out?`<div class="dl-slab"><div class="dl-row"><b>$${px(lo*.997)} simulated</b>${status(false,'Out of range')}</div>
        ${distribution(-1.3,58)}<p class="dl-caption">Mostly ${p.name}. Fees pause. Wait for the price to return, preview a new range or close.</p>
        ${btn('manage=Rebalance','Preview rebalance at current price →')}</div>`:''}
      `,`<div class="dl-actions">${btn('manage=Add','Add funds','dl-btn dl-outline')}${btn('manage=Close','Manage position','dl-btn')}</div>`,
      btn('go=6','Activity')];
  }

  function quote() {
    const a=s.position, k=s.action;
    const principal=k==='Close'?a.liquidity:k==='Remove'?a.liquidity*s.percent/100:k==='Add'?-s.add:0;
    const fees=['Close','Claim','Reinvest'].includes(k)?a.fees:0;
    const net=principal+(k==='Reinvest'?0:fees);
    const next=a.liquidity-principal+(k==='Reinvest'?fees:0);
    const ok=k==='Add'?valid(s.add):!['Claim','Reinvest'].includes(k)||fees>0;
    return {principal,fees,net,next,ok};
  }
  function preview() {
    const k=s.action, q=quote(), p=pair();
    const help={
      Close:'Withdraw all liquidity, collect fees and return account rent. The position closes.',
      Remove:'The remaining liquidity stays in your range. Your fees stay unclaimed.',
      Claim:'Transfer both fee tokens to your wallet. Your liquidity stays in place.',
      Reinvest:'Add both fee tokens back to this position. Your range stays the same.',
      Add:'Add tokens to this position at its existing range and distribution.',
      Rebalance:'Recenter at the current price and change the range width. This example assumes no swap or extra rent.'
    };
    const wallet=(q.net<0?'−':'+')+sum(Math.abs(q.net)).replace(' + ',q.net<0?' − ':' + ');
    return `<p class="dl-caption dl-gap">${help[k]}</p>
      ${!q.ok?note(k==='Add'?'Enter $1 to $10,000.':'No fees yet. Simulate a week from Your position to try this action.'):''}
      <div class="dl-slab dl-gap">
        ${q.principal?bill(k==='Add'?'Added liquidity':'Withdrawal',money(Math.abs(q.principal))):''}
        ${q.fees?bill(k==='Reinvest'?'Fees reinvested':'Fees claimed',money(q.fees)):''}
        ${k==='Rebalance'?bill('New range',ranges()):''}
        ${q.net?bill('Token change',wallet):''}
        ${k==='Close'?bill('Rent returned','+'+fmt(rent)+' SOL'):''}
        ${bill('Network fee','−'+fmt(txFee)+' SOL')}
        <div class="dl-sec" style="padding-bottom:0"><div class="dl-small">Estimated net wallet change</div>
        <h2 class="dl-sub">${change(q.net+((k==='Close'?rent:0)-txFee)*sol)}</h2>
        ${k==='Close'?'<span class="dl-small">Includes returned rent, which is not income.</span>':''}</div>
      </div>
      <div class="dl-gap">${bill('Remaining liquidity',money(q.next))}${bill('Position after',k==='Close'?'Closed':'Open · '+p.name+'/USDC')}</div>`;
  }
  function manage() {
    if(!s.position)return position();
    const a=s.position,k=s.action;
    return ['Manage position',`<div class="dl-row">${coins(pair())}<div class="dl-grow"><h2>${title(pair())}</h2><span class="dl-small">${ticker()}</span></div><h2>${money(a.liquidity)}</h2></div>
      <div class="dl-sec">${tabs('action',['Claim','Remove','Close'],k)}<div class="dl-sub">${tabs('action',['Add','Reinvest','Rebalance'],k)}</div></div>
      ${k==='Remove'?tabs('percent',['25%','50%','75%'],s.percent+'%'):''}
      ${k==='Add'?amount('add','Add',s.add):''}
      ${k==='Rebalance'?`${bill('Current range',boundsFor(a))}${tabs('rewidth',['Narrow','Balanced','Wide'],s.width)}`:''}
      <div id="dl-preview" aria-live="polite">${preview()}</div>`,
      btn('apply',k==='Close'?'Claim and close sample position':'Confirm '+(k==='Remove'?s.percent+'% removal':k.toLowerCase())+' · Demo','dl-btn',quote().ok?'':'disabled')];
  }
  function boundsFor(a){
    return bounds(a).map(px).join(' – ');
  }
  function apply() {
    const a=s.position,k=s.action,q=quote();
    if(!q.ok)return;
    a.liquidity=q.next;a.fees-=q.fees;a.cost+=txFee;
    if(k==='Add')a.capital+=s.add;
    else a.paid+=q.net;
    if(k==='Rebalance'){a.bins=s.bins;a.width=s.width;a.low=s.low;a.high=s.high}
    const label={Close:'Claimed and closed',Remove:'Removed '+s.percent+'%',Claim:'Claimed fees',Add:'Added liquidity',Reinvest:'Reinvested fees',Rebalance:'Updated range'}[k];
    a.events.unshift([label,k==='Rebalance'?ranges():k==='Reinvest'?money(q.fees):
      sum(Math.abs(q.net))+(k==='Close'?' · '+fmt(rent)+' SOL rent returned':'')]);
    if(k==='Close'){s.exit=a;s.position=null;s.alert=false}
    go(k==='Close'?6:4,label+'.');
  }
  function performance() {
    const a=s.position||s.exit;
    const net=result(a);
    return ['Performance',`${s.message?note(s.message):''}
      <div class="dl-row">${coins(pair())}<div class="dl-grow"><h2>${title(pair())}</h2><div class="dl-small">${ticker()}</div></div>
      <span class="dl-small">${s.exit?'Closed':'Open'}</span></div>
      <div class="dl-sec"><div class="dl-small">${s.exit?'Realized result':'Net result'} · ${a.aged?'7 sample days':'Today'}</div>
        <div class="dl-big ${net>=0?'up':'down'}">${change(net)}</div>
        <div class="dl-caption">After network fees · Refundable rent excluded</div>
      </div>
      <div class="dl-slab"><h3>Liquidity vs holding</h3>
        ${bill('LP result',change(net))}${bill('Holding the same tokens','$0.00')}
        <p class="dl-small">This sample keeps prices flat to isolate fees. In a moving market, a changing token mix also affects returns.</p>
      </div>
      <div class="dl-gap">${bill('Total deposits',money(a.capital))}${bill('Returned tokens incl. claims',money(a.paid))}
      ${bill('Remaining liquidity + fees',money(a.liquidity+a.fees))}${bill('Network cost',fmt(a.cost)+' SOL')}</div>
      <div class="dl-sec"><h2>Position history</h2>
      ${a.events.map(([label,detail])=>`<div class="dl-event"><i></i><div><b>${label}</b><div class="dl-small">${detail}</div></div></div>`).join('')}</div>`,
      s.exit?btn('restart','Explore another example','dl-btn'):btn('go=4','Back to position','dl-btn')];
  }

  const views=[discover,compare,pool,create,position,manage,performance];
  const presets={Narrow:34,Balanced:70,Wide:140};
  function setWidth(w){s.width=w;s.move=0;if(presets[w]){s.bins=presets[w];s.low=s.high=s.bins/2}}
  function go(i,message='') {
    if(i===3&&s.stage!==3){
      if(s.draftPair!==s.pair){s.amounts=[0,0];s.auto=true;editAmount(1,5);s.draftPair=s.pair}
      s.testing=false;
    }
    if(i>=4){
      if(!s.position&&!s.exit){
        s.amounts=[0,0];s.auto=true;editAmount(1,50);
        openPosition(true);
      }
      restore(s.position||s.exit);
    }
    s.stage=i;s.message=message;s.out=false;
    const hash='#dlmm-'+marks[i];
    if(location.hash!==hash)history.pushState(null,'',hash);
    render();
  }
  function route() {
    const hash=location.hash.slice(1), i=hash==='dlmm-review'?3:marks.findIndex(key=>hash==='dlmm-'+key);
    const gallery=hash&&i===-1;
    document.body.classList.toggle('dl-live',!gallery);
    document.body.classList.toggle('dl-gallery',!!gallery);
    root.hidden=!!gallery;
    if(gallery) {
      const target=document.getElementById(hash);
      if(target)target.scrollIntoView({block:'start',inline:'center'});
      else window.scrollTo(0,0);
      return;
    }
    window.scrollTo(0,0);
    go(i<0?0:i);
  }
  function render(preserve=false){
    const scroll=preserve?root.querySelector('.dl-scroll')?.scrollTop:0;
    const idx=s.stage, [key,name,ref,heading,why,tip]=steps[idx];
    const [titleText,content,bottom='',right='',head='']=views[idx]();
    const backTo=[0,0,0,2,2,4,4][idx];
    const split=s.compare&&window.matchMedia('(min-width:1100px)').matches;
    const reference=idx===5?({Remove:'manage-remove',Claim:'manage-claim'}[s.action]||ref):ref;
    const original=btn('split',split?'Show design notes':'Compare original ⇄','dl-link dl-pair-compare');
    const bar=idx===0?MK:icon('go='+backTo,'Back',ICO.back);
    root.classList.toggle('dl-split',split);
    root.innerHTML=`<nav class="dl-rail" aria-label="Walkthrough">
        <div class="dl-brand">${MK} Meteora</div><p class="dl-kicker">MyBoon / DLMM proposal</p>
        <div class="dl-nav">${steps.map((v,i)=>btn('go='+i,`<span>0${i+1}</span>${v[1]}`,'',idx===i?'aria-current="step"':'')).join('')}</div>
        <div class="dl-links">${original}<a href="#${reference}">Original frames ↗</a>${btn('restart','Reset demo')}</div>
      </nav>
      <div class="dl-mini"><select aria-label="Walkthrough step" data-field="step">${steps.map((v,i)=>`<option value="${i}" ${idx===i?'selected':''}>0${i+1} · ${v[1]}</option>`).join('')}</select>
        ${btn('restart','Reset')}<a href="#${reference}">Original</a></div>
      <div class="dl-pane">
      ${split?'<div class="dl-label dl-kicker">Proposed · Interactive</div>':''}
      <section class="dl-device" aria-label="Interactive Meteora proposal">
        <div class="dl-status">9:41 <span>SAMPLE DATA</span> DLMM</div>
        ${head||`<div class="dl-bar">${bar}<h1 class="dl-grow">${titleText}</h1>${right}</div>`}
        <div class="dl-scroll dl-${key}">${content}</div>${bottom?`<div class="dl-bottom">${bottom}</div>`:''}
      </section></div>
      ${split?`<aside class="dl-compare"><div class="dl-label dl-kicker">Original · Reference</div><div class="dl-original"></div></aside>`:
      `<aside class="dl-note"><div class="dl-kicker">0${idx+1} / 07 &nbsp;·&nbsp; ${name}</div>
        <h2>${heading}</h2><p>${why}</p><p class="dl-try">${tip}</p>
        ${idx<6?btn('go='+(idx+1),'Next · '+steps[idx+1][1]+' →'):btn('restart','Start again ↺')}</aside>`}
    `;
    if(idx===2)wirePool();
    if(split){
      const clone=document.getElementById(reference).querySelector('.phone').cloneNode(true);
      clone.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
      clone.inert=true;
      root.querySelector('.dl-original').append(clone);
    }
    root.querySelector('.dl-scroll').scrollTop=scroll||0;
    document.querySelector('.dl-return').href='#dlmm-'+key;
  }
  // Use the same header and chart markup as the reference frames.
  function wirePool(){
    const device=root.querySelector('.dl-device');
    const bind=(selector,action,label)=>{
      const el=device.querySelector(selector);
      if(!el)return;
      el.dataset.do=action;
      el.setAttribute('aria-label',label);
      if(el.tagName!=='BUTTON'){
        el.setAttribute('role','button');el.tabIndex=0;
        el.addEventListener('keydown',e=>{
          if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click()}
        });
      }
    };
    bind('.hdr .ib','go=0','Back to pools');
    bind('.hdr .tch','pair='+s.pair,'Compare pools');
    bind('.hdr .pfb','account','Position activity');
    if(!s.position)device.querySelector('.pfb .bdg')?.remove();
    bind('.tfb','menu','Chart interval');
    bind('.mt span:first-child','mode=candles','Candlestick chart');
    bind('.mt span:last-child','mode=line','Line chart');
    device.querySelectorAll('.menu div').forEach((el,i)=>{
      const t=el.textContent.trim();
      bind('.menu div:nth-child('+(i+1)+')','tf='+t,t);
    });
  }
  function refreshAmounts(){
    for(const [i,n] of s.amounts.entries()){
      const field=root.querySelector('[data-field="token'+i+'"]');
      if(field!==document.activeElement)field.value=n||'';
      field.classList.toggle('dim',s.auto&&s.anchor!==i);
      root.querySelector('[data-auto="'+i+'"]').hidden=!s.auto||s.anchor===i;
      root.querySelector('[data-usd="'+i+'"]').textContent=money(n*(i?1:pair().price));
    }
    root.querySelector('.dl-bottom').innerHTML=bottomLine();
    root.querySelector('#dl-controls').innerHTML=rangeControls();
  }
  let drag=null;
  root.addEventListener('pointerdown',e=>{
    const swipe=e.target.closest('.dl-swipe:not(:disabled)');
    const handle=e.target.closest('.dl-range-art circle');
    if(!handle&&!swipe)return;
    const el=swipe||handle.closest('svg');
    el.setPointerCapture(e.pointerId);
    drag={el,start:e.clientX,rect:el.getBoundingClientRect(),progress:0,span:viewport(),
      edge:handle?(+handle.getAttribute('cx')<183?'low':'high'):null};
  });
  root.addEventListener('pointermove',e=>{
    if(!drag||!drag.el.hasPointerCapture(e.pointerId))return;
    const {edge,el,rect,span}=drag;
    if(edge){
      const pct=(e.clientX-rect.left)/rect.width;
      const offset=Math.max(.04,Math.min(.94,(pct-.5)*(edge==='low'?-2:2)));
      changeEdge(edge,offset*span);
      const x=366*(.5+(edge==='low'?-.5:.5)*offset);
      const circles=el.querySelectorAll('circle');
      circles[edge==='low'?0:1].setAttribute('cx',x);
      const bar=el.querySelector(':scope > rect[height="6"]');
      bar.setAttribute('x',circles[0].getAttribute('cx'));
      bar.setAttribute('width',circles[1].getAttribute('cx')-circles[0].getAttribute('cx'));
      root.querySelector('#dl-bin-count').textContent=s.bins+' bins';
      root.querySelectorAll('[data-edge]').forEach((field,j)=>field.value=px(bounds()[j]));
    }else{
      const travel=rect.width-54;
      drag.progress=Math.max(0,Math.min(1,(e.clientX-drag.start)/travel));
      el.firstElementChild.style.transform='translateX('+drag.progress*travel+'px)';
    }
  });
  function endDrag(e){
    if(!drag)return;
    const {edge,el,progress}=drag;
    drag=null;
    if(edge){render(true);return}
    el.firstElementChild.style.transform='';
    if(e.type==='pointerup'&&progress>.87)el.click();
  }
  root.addEventListener('pointerup',endDrag);
  root.addEventListener('pointercancel',endDrag);
  root.addEventListener('change',({target})=>{
    const key=target.dataset.edge;
    if(!key)return;
    const price=Number(target.value);
    if(price>0)changeEdge(key,(key==='low'?-1:1)*Math.log(price/pair().price)/Math.log1p(tier()[2]/10000));
    render(true);
  });
  root.addEventListener('toggle',({target})=>{
    if(target.id==='dl-test')s.testing=target.open;
  },true);
  root.addEventListener('click',event=>{
    const target=event.target.closest('[data-do]');
    if(!target||target.disabled)return;
    const [cmd,v]=target.dataset.do.split('=');
    switch(cmd){
      case 'go':return go(+v);
      case 'restart':s=fresh();return go(0);
      case 'account':return go(s.position?4:6);
      case 'split':s.compare=!s.compare;break;
      case 'star':{
        const id=tokenKey(...v.split(':').map(Number));
        s.favorites.has(id)?s.favorites.delete(id):s.favorites.add(id);break;
      }
      case 'sort':s.order=s.sort===+v?-s.order:1;s.sort=+v;break;
      case 'pool':[s.pair,s.tier]=v.split(':').map(Number);s.chart='Price';s.menu=false;return go(2);
      case 'menu':s.menu=!s.menu;break;
      case 'mode':case 'tf':s[cmd]=v;s.menu=false;break;
      case 'auto':s.auto=!s.auto;editAmount(s.anchor,s.amounts[s.anchor]);break;
      case 'amount':{
        const [i,pct]=v.split(':').map(Number);
        editAmount(i,balances()[i]*pct/100);break;
      }
      case 'step':{
        const [key,dir]=v.split(':');
        changeEdge(key,s[key]+Number(dir)*(key==='low'?-1:1));break;
      }
      case 'filter':s.filter=v;break;
      case 'filters':s.filters=!s.filters;break;
      case 'floor':s.floor={'$100K+':100000,'$1M+':1000000,'All sizes':0}[v];break;
      case 'clear':s.search='';s.floor=100000;s.filter='All pairs';break;
      case 'pair':s.pair=+v;s.tier=0;return go(1);
      case 'tier':s.tier=+v;s.chart='Price';return go(2);
      case 'chart':s.chart=v;s.menu=false;break;
      case 'activity':s.activity=v;break;
      case 'shape':s.shape=v;break;
      case 'width':case 'rewidth':setWidth(v);break;
      case 'reset-price':s.move=0;break;
      case 'open':if(event.detail||entryError())return;openPosition();return go(4,'Position opened in the demo.');
      case 'week':advance();return go(4,'Seven sample days have passed.');
      case 'scenario':s.out=!s.out;render(true);if(s.out)root.querySelector('.dl-scroll').scrollTop=9999;return;
      case 'manage':s.action=v;return go(5);
      case 'action':restore(s.position);s.action=v;break;
      case 'percent':s.percent=parseInt(v,10);break;
      case 'apply':return apply();
    }
    const offset=root.querySelector('.dl-table .slide')?.scrollLeft;
    render(cmd!=='filter');
    if(offset)root.querySelector('.dl-table .slide')?.scrollTo(offset,0);
    if(event.detail===0)root.querySelector('[data-do="'+target.dataset.do+'"]')?.focus({preventScroll:true});
  });
  root.addEventListener('input',({target})=>{
    const key=target.dataset.field;
    if(!key)return;
    if(key==='step')return go(+target.value);
    if(key==='search'){
      s.search=target.value;root.querySelector('#dl-results').innerHTML=results();return;
    }
    if(key==='alert'){s.alert=target.checked;render(true);root.querySelector('[data-field=alert]').focus({preventScroll:true});return}
    if(key==='window'){s.window=target.value;render(true);return}
    if(key.startsWith('token')){
      editAmount(+key.at(-1),Number(target.value));refreshAmounts();return;
    }
    s[key]=+target.value;
    if(key==='move')root.querySelector('#dl-scenario').innerHTML=scenario();
    if(key==='add'){
      root.querySelector('#dl-preview').innerHTML=preview();
      root.querySelector('.dl-bottom button').disabled=!valid(s.add);
    }
  });
  window.addEventListener('hashchange',route);
  window.matchMedia('(min-width:1100px)').addEventListener('change',()=>{if(!root.hidden)render(true)});
  route();
})();
