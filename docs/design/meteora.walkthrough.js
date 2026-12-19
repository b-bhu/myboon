/* In-memory design demo only. No wallet, RPC or persisted balances. */
(() => {
  'use strict';
  const root = document.getElementById('dlmm-study');
  const steps = [
    ['discover','Discover','pools-cell-a-tier-count-on-the-name-line','Compare at a glance','Each row is one pool. The pair stays pinned as you scroll through fees, volume, liquidity and price.','Tap a row for details or the stacked number for other tiers.'],
    ['compare','Compare pools','pools-same-pair','Make the tradeoff visible','Keep the discovery filter when comparing fees. Show liquidity, activity and bin spacing together before someone picks a pool.','Choose All sizes to see why a high fee ratio can be misleading.'],
    ['pool','Pool details','pool-detail-top','Where is liquidity concentrated?','Compare liquidity at the current price with nearby prices. The split shows the value of both reserves across the whole pool. Liquidity loads in the background when you open the pool.','Choose Liquidity and drag across the bars. Try Fees or Volume to find the busiest hour.'],
    ['create','Create position','create-position-auto-fill-on','Set the range, then swipe','The top bars show your allocation. The smaller bars show pool liquidity at the same prices. Drag either edge or move the whole range.','Try Curve or Bid Ask. Change the amount and watch the slider update in place.'],
    ['positions','Your positions','your-meteora-with-positions','All your Meteora positions','Compare ranges and unclaimed fees across pools. Expand any position to see its tokens and allocation.','Select another range, then choose Manage position. Back returns to your selection.'],
    ['manage','Manage','manage-claim-and-close','What comes back to you?','Closing returns the position and earned fees, plus the SOL you paid to open the account. The rent refund is your own money.','Swipe to close. Follow the confirmation, then tap the result to return to your updated positions.'],
  ];
  const pairs = [
    {name:'SOL',quote:'USDC',price:59.33,volatility:'2.4%',owned:true,change:7.21,
      tiers:[['5rCf…AS6',.04,4,2100000,3100,7700000],['BGm1…KD5Y',.1,10,1756142,3024,3216505],['9iQe…r3T',.2,20,1170000,1100,615000],['7gVj…H1e',.02,5,13.57,.11,484]]},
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
    window:'24h',sort:3,order:1,mode:'candles',tf:'1h',menu:false,low:35,high:34,
    amounts:[.1,sol/10],anchor:0,auto:true,budget:sol/5,shape:'Spot',width:'Balanced',bins:70,phase:'ready',setup:0,action:'Close',percent:50,addX:0,addY:0,
    position:null,book:[],nextId:1,collapsed:false,message:'',compare:false
  });
  let s = fresh();
  const pair = () => pairs[s.pair], tier = () => pair().tiers[s.tier];
  const title = p => p.name+' / '+p.quote;
  const money = n => n.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
  const short = n => n>=1e6?'$'+Number((n/1e6).toFixed(2))+'M':n>=1e3?'$'+Number((n/1e3).toFixed(2))+'K':money(n);
  const fmt = n => Number(n.toFixed(8)).toLocaleString('en-US',{maximumFractionDigits:8});
  const px = n => n.toFixed(n>10?2:n>.01?4:9);
  const pct = n => (100*n).toFixed(2)+'%';
  const ratio = t => pct(t[4]/t[3]);
  const ticker = (p=pair(),t=tier()) => t[1]+'% · Bin '+t[2]+' · '+t[0];
  const esc = v => String(v).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
  const icon = (key,label,svg,extra='') => `<button class="dl-ico" data-do="${key}" aria-label="${label}" ${extra}>${svg}</button>`;
  const btn = (key,text,style='dl-link',extra='') => `<button class="${style}" data-do="${key}" ${extra}>${text}</button>`;
  const tabs = (key,items,current) => `<div class="dl-tabs">${items.map(x=>btn(key+'='+x,x,'',`aria-pressed="${current===x}"`)).join('')}</div>`;
  const grid = (list,three=false) => `<div class="dl-grid${three?' dl-three':''}">${list.map(([k,v])=>`<div><span class="dl-small">${k}</span><b>${v}</b></div>`).join('')}</div>`;
  const bill = (k,v) => `<div class="dl-bill"><span>${k}</span><b>${v}</b></div>`;
  const note = text => `<p class="dl-notice">${text}</p>`;
  const status = (ok,text) => `<b class="${ok?'up':'down'}">${text}</b>`;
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
        const mine=s.book.some(a=>a.pair===i&&a.tier===j);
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
      <div id="dl-results">${results()}</div>`,'',profile(s.book.length)];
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
      <details><summary>What does bin step mean?</summary><p class="dl-caption">It sets the price gap between neighboring bins. A step of 4 means 0.04% per bin. Smaller steps give finer control over a narrower range.</p></details>`,'',profile(s.book.length)];
  }
  // Fixed examples for the offline walkthrough. The reference tier is SOL / USDC, step 10.
  const isReference = () => s.pair===0 && s.tier===1;
  const quotePrice = n => '$'+px(n);
  const dayRange = p => {
    if(p.name==='SOL')return [54.66,59.87];
    const start=p.price/(1+p.change/100), pad=p.price*parseFloat(p.volatility)/300;
    return [Math.min(start,p.price)-pad,Math.max(start,p.price)+pad];
  };
  function priceChart(p){
    const [low,high]=dayRange(p);
    const at=(p.price-low)/(high-low);
    const step={'5m':5,'1h':60,'4h':240}[s.tf];
    const formatTime=i=>new Date(Date.UTC(2026,11,19,3)-(44-i)*step*60000).toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
    const formatPrice=v=>p.name==='BONK'?Number((v*1e6).toFixed(2))+'µ':px(v);
    // Use the same day's low, high and close for the chart and range indicator.
    const day=[.13,.19,.12,.08,.16,.24,.23,.29,.26,.45,.52,.44,.51,.65,.57,.55,.63,.7,.68,.81,.83,.77,.94,.85,at];
    if(p.change<0)day.forEach((f,i)=>{day[i]=1-f});
    day[0]=(p.price/(1+p.change/100)-low)/(high-low);
    day[24]=at;
    const point=i=>{
      if(i===44)return p.price;
      const pos=24-(44-i)*step/60, idx=Math.floor(pos);
      const f=pos<0 ? day[0]+.16*Math.sin(pos*.4)+.08*Math.sin(i*1.7)
        : day[idx]+(day[idx+1]-day[idx])*(pos-idx)+(step<60 ? .018*Math.sin(i*2):0);
      return low+(high-low)*f;
    };
    const candles=Array.from({length:45},(_,i)=>{
      const o=point(i-1), c=point(i), wick=(high-low)*(.018+.024*Math.abs(Math.cos(i)))*(step<60 ? .28:1);
      return {o,c,h:step===60&&i===(p.change<0?23:42)?high:Math.max(o,c)+wick,
        l:step===60&&i===(p.change<0?42:23)?low:Math.min(o,c)-wick,v:260+860*Math.pow(Math.cos(i*1.65),2)+Math.abs(c-o)/(high-low)*5000};
    });
    const price=`${quotePrice(p.price)} <small class="${p.change>=0?'up':'down'}">${p.change>=0?'+':''}${p.change}% · 24h</small>`;
    const panel=marketChart.panel(marketChart.chart({h:246,mode:s.mode,formatPrice,formatTime,candles}),{mode:s.mode,price,tf:s.tf,menu:s.menu});
    return `<div class="dl-price">${panel}</div>
      <div class="dl-day"><div class="dl-row"><span>24h low</span><span>24h high</span></div>
        <div class="dl-row"><b>${quotePrice(low)}</b><span class="dl-scale" style="--at:${100*at}%"></span><b>${quotePrice(high)}</b></div></div>`;
  }
  function plotData(p,t){
    if(s.chart==='Liquidity'){
      const center=34, step=1+t[2]/10000;
      const bins=Array.from({length:69},(_,i)=>{
        const price=p.price*Math.pow(step,i-center);
        const amount=isReference()&&i===center ? 2650.16 :
          t[3]*(i<center ? .00245+.000032*i:.00142-.000021*(i-center))*(1+.07*Math.cos(i*.37)+.05*Math.sin(i*1.38));
        return {price,amount};
      });
      return {bars:bins,focus:center,axis:[0,center,68].map(i=>quotePrice(bins[i].price))};
    }
    const fees=s.chart==='Fees';
    const weights=fees?[5,3,6,5,5,8,7,9,6,5,3,4,6,8,12,16,11,8,10,7,5,7,6,4]:
      [6,4,7,4,4,8,9,10,5,4,2,4,6,9,11,14,9,10,16,9,6,10,8,5];
    const unit=t[fees?4:5]/weights.reduce((a,b)=>a+b,0);
    const bars=weights.map((w,i)=>({amount:w*unit,hour:String((i+3)%24).padStart(2,'0')+':00'}));
    return {bars,focus:weights.indexOf(Math.max(...weights)),axis:[0,12,23].map(i=>bars[i].hour)};
  }
  function poolPlot(p,t){
    const {bars,focus,axis}=plotData(p,t);
    const liquidity=s.chart==='Liquidity';
    const max=Math.max(...bars.map(b=>b.amount));
    const label=liquidity?'Liquidity by price':'Hourly '+s.chart.toLowerCase()+' in USD';
    return `<section class="dl-plot" aria-label="${label}">
      <div class="dl-row dl-readout"><div><div class="dl-small" data-plot-label></div>
        <b data-plot-value></b></div><div class="dl-plot-side"><span data-plot-key></span>
        <button type="button" data-plot-reset>${liquidity?'Current price':'Peak hour'}</button></div></div>
      <div class="dl-bars ${liquidity?'dl-depth':''}">
        ${bars.map((b,i)=>`<i style="height:${b.amount/max*92}%" class="${i===focus?'dl-marker':liquidity&&i>focus?'dl-right':''}"></i>`).join('')}
        <input aria-label="${label}" type="range" min="0" max="${bars.length-1}" value="${focus}" step="1">
      </div>
      <div class="dl-axis">${axis.map(x=>`<span>${x}</span>`).join('')}</div>
      <div class="dl-row dl-legend">${liquidity?
        `<span class="dl-key-y">${p.quote}</span><span class="dl-key-x">${p.name}</span>`:
        '<span>Hourly · UTC</span><span>Last 24 complete hours</span>'}</div>
    </section>`;
  }
  function inspectPlot(device){
    const plot=device.querySelector('.dl-plot');
    if(!plot)return;
    const range=plot.querySelector('input'), reset=plot.querySelector('[data-plot-reset]');
    const {bars,focus}=plotData(pair(),tier()), liquidity=s.chart==='Liquidity';
    const columns=plot.querySelectorAll('.dl-bars i');
    function inspect(){
      const i=+range.value, item=bars[i], initial=i===focus;
      const label=liquidity?(initial?'Liquidity at current price':'Liquidity at '+quotePrice(item.price)):
        (initial?'Peak hourly ':'Hourly ')+s.chart.toLowerCase();
      const value=liquidity?item.amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+pair().quote:money(item.amount);
      const key=liquidity?quotePrice(item.price):item.hour+' UTC';
      plot.querySelector('[data-plot-label]').textContent=label;
      plot.querySelector('[data-plot-value]').textContent=value;
      plot.querySelector('[data-plot-key]').textContent=liquidity?'':key;
      reset.disabled=initial;
      reset.textContent=initial?'↔ Drag to inspect':(liquidity?'↩ Current price':'↩ Peak hour');
      range.setAttribute('aria-valuetext',key+', '+value);
      columns.forEach((el,j)=>el.classList.toggle('dl-picked',j===i));
    }
    range.oninput=inspect;
    reset.onclick=()=>{range.value=focus;inspect()};
    inspect();
  }
  function composition(p,t){
    const share=isReference() ? .74 : [.62,.48,.57,.41][s.pair];
    const reserves=isReference()?[21921,456102]:[t[3]*share/p.price,t[3]*(1-share)];
    const row=(symbol,part,amount)=>`<div class="dl-reserve">${logo(symbol)}<b>${symbol}</b>
      <span>${Math.round(part*100)}%</span><strong>${amount.toLocaleString('en-US',{maximumFractionDigits:amount<100?2:0})}</strong></div>`;
    return `<section class="dl-composition">
      <h2>Pool composition</h2>
      <div class="dl-mix" aria-hidden="true"><i style="width:${share*100}%"></i></div>
      ${row(p.name,share,reserves[0])}${row(p.quote,1-share,reserves[1])}
    </section>`;
  }
  function pool(){
    const p=pair(),t=tier();
    const here=s.book.filter(a=>a.pair===s.pair&&a.tier===s.tier);
    const h=hours(),w=s.window;
    const summary=[['Fees '+w,short(t[4]*h)],['Fee/TVL '+w,pct(t[4]*h/t[3])],['Volume '+w,short(t[5]*h)],['TVL now',short(t[3])]];
    const head=tallHdr(hdr(pTitle(title(p),t[1]+'%',t[2],visible(p).length),star(s.pair,s.tier)+profile(s.book.length)));
    return [title(p),`<div class="four">${summary.map(([label,v])=>`<div><small>${label}</small><b>${v}</b></div>`).join('')}</div>
      <div class="dl-gap">${tabs('chart',['Price','Liquidity','Fees','Volume'],s.chart)}</div>
      ${s.chart==='Price'?priceChart(p):poolPlot(p,t)}
      ${here.length?'<div class="dl-kicker dl-gap">Your positions here</div>':''}${here.map(a=>positionRow(a)).join('')}
      ${t[3]<100000?note('Very little liquidity. Review the pool size before depositing.'):''}
      ${composition(p,t)}`,
      btn('go=3','Create position','dl-btn dl-pool-action'),'',head];
  }
  function bounds(a=s) {
    const step=Math.log1p(tier()[2]/10000);
    return [pair().price*Math.exp(-step*a.low),pair().price*Math.exp(step*a.high)];
  }
  const ranges = () => bounds().map(px).join(' – ');
  const centerPrice=(id)=>pair().price*Math.pow(1+tier()[2]/10000,id);
  const inRange=a=>a.low>=0&&a.high>=0;
  // One integer per bin. The current bin belongs to the range exactly once.
  const maxBins=70;
  const presets={Narrow:34,Balanced:70};
  function setWidth(w){
    s.width=w;
    if(presets[w]){
      s.bins=presets[w];s.low=s.bins/2;s.high=s.low-1;
    }
  }
  const span=()=>Math.max(44,Math.abs(s.low)+5,Math.abs(s.high)+5);
  function setRange(first,last){
    s.low=-first;s.high=last;s.bins=last-first+1;s.width='Custom';
  }
  function changeEdge(key,value){
    const n=Math.round(value),other=key==='low'?s.high:s.low;
    s[key]=Math.min(maxBins-1-other,Math.max(1-other,n));
    s.bins=s.low+s.high+1;s.width='Custom';
  }
  // The demo uses illustrative weights and a half-filled active bin.
  function weight(i,a=s){
    const d=Math.min(1,Math.abs(i)/Math.max(1,i<0?a.low:a.high));
    return a.shape==='Curve'?1-.87*d:a.shape==='Bid Ask'?.13+.87*d:1;
  }
  function distribution(radius=span(),interactive=true){
    const dx=340/(2*radius+1), x=i=>183+i*dx;
    const left=x(-s.low-.5),right=x(s.high+.5),mid=(left+right)/2;
    let bars='',poolBars='';
    for(let i=-radius;i<=radius;i++){
      const selected=i>=-s.low&&i<=s.high;
      const rect=(base,h,fill)=>`<rect x="${x(i-.5)+.4}" y="${base-h}" width="${dx-.8}" height="${h}" fill="${fill}" rx=".6"/>`;
      if(selected)bars+=rect(67,weight(i)*46,i===0?'var(--gold)':i<0?'#aedfea':'#269dbc');
      const h=2+21*Math.exp(-Math.abs(i)/18)*(.78+.16*Math.sin(i*.48)+.06*Math.cos(i*2.3));
      poolBars+=rect(96,h,selected?'#658f9f':'var(--edge)');
    }
    const handle=(key,cx)=>`<g data-grip="${key}"><circle cx="${cx}" cy="110" r="9" fill="var(--ink)" stroke="var(--ground)" stroke-width="2"/><path d="M${cx-1.5} 107v6m3-6v6" stroke="var(--screen)" stroke-width="1.2"/><circle cx="${cx}" cy="110" r="15" fill="transparent"/></g>`;
    return `<svg class="ch dl-bins" viewBox="0 0 366 ${interactive?126:101}" role="img" aria-label="${s.shape}, ${s.bins} bins, ${ranges()}, current price ${px(pair().price)}">
      ${bars}${poolBars}
      <path d="M183 15V99" stroke="var(--gold)" stroke-width="1" stroke-dasharray="3 2"/>
      <text x="183" y="11" text-anchor="middle" font-family="var(--mono)" font-size="12" fill="var(--gold)">${px(pair().price)}</text>
      ${interactive?`<rect x="12" y="108" width="342" height="4" rx="2" fill="var(--edge)"/>
      <g data-grip="shift"><rect x="${left}" y="107" width="${right-left}" height="6" rx="3" fill="var(--appHint)"/>
      <rect x="${left}" y="98" width="${right-left}" height="24" fill="transparent"/>
      ${right-left>52?`<rect x="${mid-13}" y="104" width="26" height="12" rx="6" fill="var(--ink)"/><path d="M${mid-4} 107v6m4-6v6m4-6v6" stroke="var(--screen)"/>`:''}</g>
      ${handle('low',left)}${handle('high',right)}`:''}</svg>`;
  }
  const shapes={'Spot':'spot','Curve':'curve','Bid Ask':'bid'};
  const balances=()=>[pair().name==='SOL'?2:Number((100/pair().price).toFixed(6)),100];
  const tokens=()=>[pair().name,'USDC'];
  const units=(n,i)=>Number(n.toFixed(i===1?6:pair().name==='SOL'?9:8));
  const oneSide=()=>s.high<0?1:s.low<0?0:null;
  function editAmount(i,n){
    s.anchor=i;s.amounts[i]=Number.isFinite(n)?Math.max(0,n):0;
    if(oneSide()!==null)s.amounts[1-oneSide()]=0;
    else if(s.auto){
      let x=0,y=0;
      for(let id=-s.low;id<=s.high;id++){
        if(id>=0)x+=weight(id)*(id===0?.5:1)/centerPrice(id);
        if(id<=0)y+=weight(id)*(id===0?.5:1);
      }
      s.amounts[1-i]=units(s.amounts[i]*(i===0?y/x:x/y),1-i);
    }
    s.budget=s.amounts[0]*pair().price+s.amounts[1];
  }
  function syncRange(){
    const i=oneSide()??s.anchor;
    editAmount(i,s.amounts[i]);
  }
  function entryError(){
    if(!s.budget)return 'Enter an amount';
    if(pair().name==='SOL'&&s.amounts[0]+rent+openFee+s.setup>balances()[0])return 'Not enough SOL including fees';
    const i=s.amounts.findIndex((n,j)=>n>balances()[j]+1e-8);
    if(i>=0)return 'Not enough '+tokens()[i];
    if(oneSide()===null&&!s.amounts.every(n=>n>0))return 'Enter both amounts';
    return '';
  }
  function tokenRow(i){
    const name=tokens()[i],n=s.amounts[i],off=oneSide()===1-i,auto=oneSide()===null&&s.auto&&s.anchor!==i;
    return `<div class="row2 ${off?'off':''}">
      <div class="r1"><div class="tk"><span class="dl-tokens">${logo(name)}</span>${name}<span class="tg2" data-auto="${i}" ${auto?'':'hidden'}>auto</span></div>
      <input class="val ${auto?'dim':''}" type="number" min="0" step="any" aria-label="${name} amount" inputmode="decimal" placeholder="0.00" ${off?'disabled':''} data-field="token${i}" value="${n||''}"></div>
      <div class="r2"><span class="bal">${WAL}${fmt(balances()[i])}</span>
      ${[100,50,25].map(v=>btn('amount='+i+':'+v,v===100?'MAX':v+'%','pc',off?'disabled':'')).join('')}
      <span class="sp"></span><small data-usd="${i}">${off?'Not needed':money(n*(i?1:pair().price))}</small></div></div>`;
  }
  function rangeControls(radius){
    const price=pair().price;
    return `<div class="dl-range-art">${distribution(radius)}</div><div class="fields2">${bounds().map((v,i)=>{
      const key=i?'high':'low',label=i?'Max':'Min';
      return `<div class="fld2"><small>${label} · ${v>price?'+':v<price?'−':''}${pct(Math.abs(v/price-1))}</small>
        <input aria-label="${label} price" type="number" min="0" step="any" inputmode="decimal" data-edge="${key}" value="${px(v)}">
        <span class="stp">${[-1,1].map(dir=>btn('step='+key+':'+dir,dir===1?'+':'−','',`aria-label="${dir===1?'Increase':'Decrease'} ${label} price" ${(s.bins>=70&&dir===(i?1:-1))||(s.bins<=2&&dir===(i?-1:1))?'disabled':''}`)).join('')}</span></div>`;
    }).join('')}</div>`;
  }
  const feeText=v=>v>0&&v<.000001?'<$0.000001':v>0&&v<.01?'$'+Number(v.toFixed(6)):money(v);
  function slider(cmd,label,total,disabled=false){
    return `<button type="button" class="dl-swipe" data-do="${cmd}" ${disabled?'disabled':''}>
      <span>${ICO.arrow}</span><strong>${label}</strong><b>${total}</b></button>`;
  }
  function openCosts(){
    return `<div class="dl-costs"><div><small>Network fee</small><b>${fmt(openFee)} SOL</b></div>
      <div><small>Refundable rent</small><b>${fmt(rent)} SOL</b></div></div>`;
  }
  function bottomLine(){
    const problem=entryError();
    const blocked=s.phase==='blocked';
    const pending={calculating:'Updating estimate…',blocked:'Quote unavailable'}[s.phase];
    return `${openCosts()}
      ${s.setup?bill('Nonrefundable setup',fmt(s.setup)+' SOL'):''}
      ${blocked?btn('retry','Refresh quote','dl-link dl-retry'):''}
      ${slider('open',problem||pending||'Swipe to open',s.budget?feeText(s.budget):'',!!(problem||pending))}`;
  }
  function create(){
    const auto=s.auto&&oneSide()===null;
    return ['Create position',`<div class="dl-form">
      <div class="lbl2"><span>Amount</span>${btn('auto',`Auto-Fill<span class="toggle ${auto?'on':''}"></span>`,'lk',`role="switch" aria-checked="${auto}" ${oneSide()!==null?'disabled':''}`)}</div>
      <div class="amt">${tokenRow(0)}${tokenRow(1)}</div>
      <div class="lbl2">Distribution</div>
      <div class="shapes">${Object.entries(shapes).map(([name,key])=>btn('shape='+name,glyph(key)+'<b>'+name+'</b>','shape'+(s.shape===name?' on':''),`aria-pressed="${s.shape===name}"`)).join('')}</div>
      <div class="lbl2"><span>Your range</span><span class="lk"><span id="dl-bin-count">${s.bins} bins</span>${btn('width=Balanced','Reset')}</span></div>
      ${tabs('width',['Narrow','Balanced','Custom'],s.width)}
      <div id="dl-controls">${rangeControls()}</div>
      </div>`,bottomLine(),`<span class="dl-small">${pair().name}/USDC · Bin ${tier()[2]}</span>`];
  }
  // In-memory sample positions only.
  function openPosition(aged=false){
    s.position={id:s.nextId++,pair:s.pair,tier:s.tier,shape:s.shape,bins:s.bins,width:s.width,low:s.low,high:s.high,
      share:s.amounts[0]*pair().price/s.budget,liquidity:s.budget,fees:aged?s.budget*.0042:.00008};
    s.book.unshift(s.position);s.action='Close';s.percent=50;
  }
  function restore(a) {
    for(const k of ['pair','tier','shape','bins','width','low','high'])s[k]=a[k];
  }
  function positionRow(a){
    const p=pairs[a.pair],t=p.tiers[a.tier],step=1+t[2]/10000;
    return btn('view='+s.book.indexOf(a),`<span class="dl-row dl-small"><span>#${a.id} · ${px(p.price*step**-a.low)} – ${px(p.price*step**a.high)}</span>
      ${status(inRange(a),inRange(a)?'In range':'Out of range')}<b>${money(a.liquidity)}</b> View</span>`,'dl-holding');
  }
  function holding(a,index){
    const p=pairs[a.pair],t=p.tiers[a.tier],step=1+t[2]/10000;
    const expanded=a===s.position&&!s.collapsed;
    const lo=p.price*step**-a.low,hi=p.price*step**a.high;
    const summary=`<span class="dl-row">${coins(p)}<span class="dl-grow"><b>${title(p)}</b>
        <small>${t[1]}% · Bin ${t[2]} · #${a.id}</small></span>
        ${status(inRange(a),inRange(a)?'In range':'Out of range')}<i class="dl-fold" aria-hidden="true"></i></span>
      <span class="dl-row dl-holding-values"><span><small>Range</small><b>${px(lo)} – ${px(hi)}</b></span>
        <span><small>Liquidity</small><b>${feeText(a.liquidity)}</b></span>
        <span><small>Fees</small><b>${feeText(a.fees)}</b></span></span>`;
    return `<section class="dl-entry" data-entry="${index}">
      ${btn('expand='+index,summary,'dl-entry-head',`aria-expanded="${expanded}"`)}
      ${expanded?holdingDetails(a):''}</section>`;
  }
  function holdingDetails(a){
    const p=pairs[a.pair];
    return `<div class="dl-entry-details">
      <div class="dl-row dl-small"><span>${a.shape} · ${a.bins} bins</span><span>USDC per ${p.name}</span></div>
      ${distribution(span(),false)}
      <div class="dl-balances">${tokens().map((symbol,i)=>{
        const value=a.liquidity*(i?1-a.share:a.share);
        return `<div class="dl-row"><span class="dl-tokens">${logo(symbol)}</span>
          <b class="dl-grow">${fmt(value/(i?1:p.price))} ${symbol}</b>
          <span class="dl-small">${feeText(value)}</span></div>`;
      }).join('')}</div>
      <div class="dl-actions">${btn('manage=Add','Add funds','dl-btn dl-outline')}${btn('manage=Close','Manage position','dl-btn')}</div>
    </div>`;
  }
  function positions(){
    const count=s.book.length;
    const label=`<span class="dl-small">${count} open</span>`;
    if(!count)return ['Your positions',`${s.message?note(s.message):''}<div class="dl-empty-positions"><h2>No open positions</h2>
      <p class="dl-caption">Explore Meteora pools to add liquidity.</p></div>`,btn('go=0','Browse pools','dl-btn'),label];
    const total=field=>feeText(s.book.reduce((v,a)=>v+a[field],0));
    return ['Your positions',`${s.message?note(s.message):''}
      <div class="dl-row dl-book-totals"><div><small>Total liquidity</small><h2>${total('liquidity')}</h2></div>
      <div><small>Unclaimed fees</small><h2>${total('fees')}</h2></div></div>
      ${s.book.map(holding).join('')}`,'',label];
  }

  function quote() {
    const a=s.position, k=s.action;
    const principal=k==='Close'?a.liquidity:k==='Remove'?a.liquidity*s.percent/100:k==='Add'?-(s.addX*pair().price+s.addY):0;
    const fees=['Close','Claim'].includes(k)?a.fees:0;
    const net=principal+fees;
    const next=a.liquidity-principal;
    const ok=k==='Add'?principal<0&&[s.addX,s.addY].every((n,i)=>Number.isFinite(n)&&n>=0&&n<=balances()[i]):k!=='Claim'||fees>0;
    return {principal,fees,net,next,ok};
  }
  function netWallet(){
    return quote().net+((s.action==='Close'?rent:0)-txFee)*sol;
  }
  function preview(){
    const q=quote(),k=s.action,a=s.position;
    const warn=k==='Claim'&&q.fees>0&&netWallet()<0;
    if(k==='Add')return q.ok?'':note(s.addX||s.addY?'Check amounts and available balances.':'Enter an amount.');
    return `<div class="dl-slab dl-gap">
      <div class="dl-kicker">You receive</div>
      ${tokens().map((name,i)=>{
        const value=Math.abs(q.net)*(i?1-a.share:a.share);
        return `<div class="dl-token-row"><span class="dl-tokens">${logo(name)}</span><b class="dl-grow">${fmt(value/(i?1:pair().price))} ${name}</b><span class="dl-small">${feeText(value)}</span></div>`;
      }).join('')}</div>
      ${k==='Remove'?'<p class="dl-caption">Unclaimed fees stay in your position.</p>':''}
      ${!q.ok?note('No fees to claim.'):''}
      ${warn?`<p class="dl-warning" role="status">The network fee exceeds your claim by ${feeText(-netWallet())}. You can wait for more fees.</p>`:''}`;
  }
  function walletLine(){
    const k=s.action,q=quote(),value=netWallet();
    const label=k==='Add'?'You pay':value<0?'Net cost':'To your wallet';
    const amount=q.ok?'≈ '+feeText(Math.abs(value)):'—';
    const detail=k==='Close'?`<div class="dl-refund">Position + fees ${feeText(q.net)} <span>+</span> Rent back ${feeText(rent*sol)}</div>`
      :k==='Remove'?`<div class="dl-refund">${feeText(q.next)} stays in this position</div>`:'';
    return `${detail}<div class="dl-row dl-net"><span>${label} <small>${value<0?'including':'after'} network fee</small></span><b>${amount}</b></div>`;
  }
  function manageFooter(){
    const label={Add:'add funds',Claim:'claim',Remove:'remove '+s.percent+'%',Close:'claim and close'}[s.action];
    const waiting=s.phase==='calculating';
    const warning=s.phase==='cancelled'?'Cancelled in wallet. Nothing was sent.':s.phase==='changed'?'Amounts updated. Review before swiping.':'';
    const invalid=s.action==='Add'?(s.addX||s.addY?'Check balance':'Enter an amount'):'No fees to claim';
    return `${warning?`<div class="dl-update">${warning}</div>`:''}${walletLine()}
      ${slider('apply',!quote().ok?invalid:waiting?'Updating estimate…':'Swipe to '+label,'',!quote().ok||waiting)}`;
  }
  function manage(){
    if(!s.position)return positions();
    const a=s.position,k=s.action;
    return ['Manage position',`<div class="dl-row">${coins(pair())}<div class="dl-grow"><h2>${title(pair())}</h2><span class="dl-small">#${a.id} · Bin ${tier()[2]} · ${ranges()}</span></div><h2>${money(a.liquidity)}</h2></div>
      <div class="dl-sec">${tabs('action',['Add','Claim','Remove','Close'],k)}</div>
      ${k==='Remove'?tabs('percent',['25%','50%','75%'],s.percent+'%'):''}
      ${k==='Add'?tokens().map((name,i)=>`<label class="dl-input"><span class="dl-tokens">${logo(name)}</span>
        <span class="dl-grow">${name}<br><small>Balance ${fmt(balances()[i])}</small></span>
        <input type="number" min="0" step="any" aria-label="Add ${name}" inputmode="decimal" data-field="${i?'addY':'addX'}" placeholder="0.00" value="${(i?s.addY:s.addX)||''}"></label>`).join('')+'<p class="dl-caption">Spot · Current range</p>':''}
      <div id="dl-preview" aria-live="polite">${preview()}</div>`,manageFooter()];
  }
  function apply(){
    const k=s.action,q=quote(),a=s.position;
    if(!q.ok)return;
    if(k==='Add')a.share=(a.liquidity*a.share+s.addX*pair().price)/q.next;
    a.liquidity=q.next;a.fees-=q.fees;
    if(k==='Close')s.book=s.book.filter(v=>v!==a);
  }
  const views=[discover,compare,pool,create,positions,manage];
  const order=views.map((_,i)=>i);
  let timer,drag=null;
  let previousPool=0;
  function go(i,message='',action='Close'){
    clearTimeout(timer);drag=null;s.phase='ready';s.tx=null;
    if(s.position&&!s.book.includes(s.position))s.position=s.book[0]||null;
    if(i===5)s.action=action;
    if(i===2&&(s.stage===1||s.stage===0))previousPool=s.stage;
    // Browsing a different holding must not change the pool we came from.
    if(i===4&&s.stage<4){
      s.origin={stage:s.stage===3?2:s.stage,pair:s.pair,tier:s.tier};
      s.collapsed=false;
    }
    if(i<4&&s.stage>=4&&s.origin){
      s.pair=s.origin.pair;s.tier=s.origin.tier;
      s.origin=null;
    }
    if(i===3&&s.stage!==3){
      if(s.draftPair!==tokenKey(s.pair,s.tier)){
        setWidth('Balanced');s.auto=true;s.shape='Spot';editAmount(1,5);s.draftPair=tokenKey(s.pair,s.tier);
      }else syncRange();
    }
    if(i===5&&!s.position)i=4;
    if((i===4||i===5)&&s.position){
      restore(s.position);
      if(i===4)s.collapsed=false;
    }
    s.stage=i;s.message=message;
    if(i!==3)s.setup=0;
    const hash='#dlmm-'+marks[i];
    if(location.hash!==hash)history.pushState(null,'',hash);
    render();
  }
  const backTo=[0,0,0,2,0,4];
  function screen(idx){
    const [label,content,bottom='',right='',head='']=s.tx?.review??views[idx]();
    const previous=idx===2?previousPool:idx===4?(s.origin?.stage??0):backTo[idx];
    const back=idx===0?MK:icon('go='+previous,'Back',ICO.back);
    const sheet=idx===3||idx===5;
    return `<div class="dl-status">9:41 <span>SAMPLE DATA</span> DLMM</div>
      ${sheet?'<div class="dl-sheet-grip" aria-hidden="true"></div>':''}
      ${head||`<div class="dl-bar">${back}<h1 class="dl-grow">${label}</h1>${right}</div>`}
      <div class="dl-scroll dl-${marks[idx]}">${content}</div>
      ${bottom?`<div class="dl-bottom" aria-live="polite">${bottom}</div>`:''}
      <div class="dl-transaction" aria-live="polite">${s.tx?transactionPanel():''}</div>`;
  }
  function loadExample(id){
    if(id==='book'){seed();return 4}
    s=fresh();s.tier=1;
    if(id==='noPositions')return 4;
    if(['pool','poolEmpty','poolLine'].includes(id)){
      if(id!=='poolEmpty')openPosition(true);
      if(id==='poolLine')s.mode='line';
      return 2;
    }
    if(id==='curve'||id==='usdc')s.shape='Curve';
    if(id==='bid')s.shape='Bid Ask';
    if(id==='narrow')setWidth('Narrow');
    if(id==='custom')setRange(-13,28);
    if(id==='sol')setRange(1,70);
    if(id==='usdc')setRange(-70,-1);
    if(id==='above')setRange(7,31);
    if(id==='setup')s.setup=.005;
    if(['calculating','blocked'].includes(id))s.phase=id;
    s.auto=id!=='manual'&&oneSide()===null;
    editAmount(0,id==='empty'?0:id==='short'?1.99:.1);
    if(id==='usdc'||id==='manual')editAmount(1,3);
    const action={add:'Add',claim:'Claim',small:'Claim',remove:'Remove',close:'Close',refresh:'Close',changed:'Close',
      closing:'Close',closed:'Close',removed:'Remove',cancelled:'Remove',pending:'Remove'}[id];
    s.stage=action?5:id==='position'?4:3;
    if(s.stage!==3){
      openPosition(id!=='small');s.action=action||'Close';
      if(action==='Close'){s.position.liquidity=.84;s.position.fees=.00031}
      if(action==='Add')s.addY=1;
    }
    if(id==='refresh')s.phase='calculating';
    if(id==='changed'||id==='cancelled')s.phase=id;
    if(['processing','created','closing','closed','removed','pending'].includes(id)){
      startTransaction(3);
      if(id==='pending')s.phase='pending';
      else if(!['processing','closing'].includes(id))settle();
    }
    s.draftPair=tokenKey(s.pair,s.tier);
    return s.stage;
  }
  function populateGallery(){
    const live=s;
    for(const el of document.querySelectorAll('[data-example]')){
      const id=el.dataset.example;
      const idx=loadExample(id);
      const frame=el.closest('.frame');
      const link=frame.querySelector('.notes a');
      link.textContent='Try it →';
      link.setAttribute('aria-label','Try '+frame.querySelector('.cap b').textContent);
      frame.querySelector('.cap').append(link);
      el.innerHTML=`<div class="phone dl-device" inert>${screen(idx)}</div>`;
      el.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
    }
    s=live;
  }
  function route() {
    const [hash,example]=location.hash.slice(1).split('/');
    const i=hash==='dlmm-review'?3:['dlmm-history','dlmm-position'].includes(hash)?4:marks.findIndex(key=>hash==='dlmm-'+key);
    const gallery=hash&&i===-1;
    document.body.classList.toggle('dl-live',!gallery);
    document.body.classList.toggle('dl-gallery',!!gallery);
    root.hidden=!!gallery;
    if(gallery) {
      clearTimeout(timer);drag=null;
      const target=document.getElementById(hash);
      if(target)target.scrollIntoView({block:'start',inline:'center'});
      else window.scrollTo(0,0);
      return;
    }
    window.scrollTo(0,0);
    if(example&&[...document.querySelectorAll('[data-example]')].some(el=>el.dataset.example===example)){
      clearTimeout(timer);drag=null;
      const stage=loadExample(example);
      s.stage=stage;
      const play=s.phase==='processing';
      if(play){s.phase='ready';s.tx=null}
      render();
      if(play)confirm();
      return;
    }
    go(i<0?0:i);
  }
  function render(preserve=false){
    const scroll=preserve?root.querySelector('.dl-scroll')?.scrollTop:0;
    const idx=s.stage, [key,name,ref,heading,why,tip]=steps[idx];
    const current=order.indexOf(idx);
    const split=s.compare&&window.matchMedia('(min-width:1100px)').matches;
    const reference=idx===5?({Remove:'manage-remove',Claim:'manage-claim',Add:'manage-add'}[s.action]||ref):idx===3?({Curve:'create-position-curve','Bid Ask':'create-position-bid-ask'}[s.shape]||ref):ref;
    const original=btn('split',split?'Show design notes':'Compare frames ⇄','dl-link dl-pair-compare');
    root.classList.toggle('dl-split',split);
    root.innerHTML=`<nav class="dl-rail" aria-label="Walkthrough">
        <div class="dl-brand">${MK} Meteora</div><p class="dl-kicker">MyBoon / DLMM walkthrough</p>
        <div class="dl-nav">${order.map((i,j)=>btn('go='+i,`<span>0${j+1}</span>${steps[i][1]}`,'',idx===i?'aria-current="step"':'')).join('')}</div>
        <div class="dl-links">${original}<a href="#${reference}">Design frames ↗</a>${btn('restart','Reset demo')}</div>
      </nav>
      <div class="dl-mini"><select aria-label="Walkthrough step" data-field="step">${order.map((i,j)=>`<option value="${i}" ${idx===i?'selected':''}>0${j+1} · ${steps[i][1]}</option>`).join('')}</select>
        ${btn('restart','Reset')}<a href="#${reference}">Frames</a></div>
      <div class="dl-pane">
      ${split?'<div class="dl-label dl-kicker">Interactive</div>':''}
      <section class="dl-device" aria-label="Interactive Meteora design">
        ${screen(idx)}
      </section></div>
      ${split?`<aside class="dl-compare"><div class="dl-label dl-kicker">Design frame</div><div class="dl-original"></div></aside>`:
      `<aside class="dl-note"><div class="dl-kicker">0${current+1} / 0${steps.length} &nbsp;·&nbsp; ${name}</div>
        <h2>${heading}</h2><p>${why}</p><p class="dl-try">${tip}</p>
        ${idx===5?btn('refresh-estimate','Try a quote refresh')+btn('tiny','Try a small claim'):idx===3?btn('retry','Refresh sample quote'):idx===4&&!s.position?btn('go=0','Browse pools'):current<steps.length-1?btn('go='+order[current+1],'Next · '+steps[order[current+1]][1]+' →'):btn('restart','Start again ↺')}</aside>`}
    `;
    if(idx===2)wirePool();
    if(s.tx)paintTransaction();
    if(s.phase==='calculating'){
      if(idx===3)refreshQuote();
      if(idx===5)refreshEstimate();
    }
    if(split){
      const clone=document.getElementById(reference).querySelector('.phone').cloneNode(true);
      clone.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
      clone.inert=true;
      root.querySelector('.dl-original').append(clone);
    }
    const panel=root.querySelector('.dl-scroll');
    panel.scrollTop=scroll||0;
    if(idx===4&&!s.collapsed&&s.position){
      const selected=panel.querySelector('[aria-expanded=true]').closest('.dl-entry');
      const gap=selected.getBoundingClientRect().top-panel.getBoundingClientRect().top;
      if(gap<0||gap+selected.offsetHeight>panel.clientHeight)panel.scrollTop+=gap;
    }
    document.querySelector('.dl-return').href='#dlmm-'+key;
  }
  // Use the same header and chart markup as the reference frames.
  function wirePool(){
    const device=root.querySelector('.dl-device');
    inspectPlot(device);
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
    bind('.hdr .ib','go='+previousPool,previousPool?'Back to comparison':'Back to pools');
    bind('.hdr .tch','pair='+s.pair,'Compare pools');

    bind('.tfb','menu','Chart interval');
    bind('.mt span:first-child','mode=candles','Candlestick chart');
    bind('.mt span:last-child','mode=line','Line chart');
    device.querySelectorAll('.menu div').forEach((el,i)=>{
      const t=el.textContent.trim();
      bind('.menu div:nth-child('+(i+1)+')','tf='+t,t);
    });
  }
  // Keep the slider mounted during every edit, drag and quote refresh.
  function refreshFooter(){
    const footer=root.querySelector('.dl-bottom');
    const next=document.createElement('template');
    next.innerHTML=s.stage===3?bottomLine():manageFooter();
    const old=footer.querySelector('.dl-swipe'),updated=next.content.querySelector('.dl-swipe');
    old.disabled=updated.disabled;
    old.querySelector('strong').textContent=updated.querySelector('strong').textContent;
    old.querySelector('b').textContent=updated.querySelector('b').textContent;
    for(const node of [...footer.children])if(node!==old)node.remove();
    updated.remove();footer.insertBefore(next.content,old);
  }
  function refreshQuote(){
    clearTimeout(timer);
    s.phase=entryError()?'ready':'calculating';
    refreshFooter();
    if(s.phase==='calculating'&&!drag)timer=setTimeout(()=>{
      s.phase='ready';refreshFooter();
    },780);
  }
  function refreshAmounts(radius){
    for(const [i,n] of s.amounts.entries()){
      const field=root.querySelector('[data-field="token'+i+'"]');
      const off=oneSide()===1-i,auto=oneSide()===null&&s.auto&&s.anchor!==i;
      if(field!==document.activeElement)field.value=n||'';
      field.classList.toggle('dim',auto);
      field.disabled=off;
      field.closest('.row2').classList.toggle('off',off);
      field.closest('.row2').querySelectorAll('button').forEach(el=>el.disabled=off);
      root.querySelector('[data-auto="'+i+'"]').hidden=!auto;
      root.querySelector('[data-usd="'+i+'"]').textContent=off?'Not needed':money(n*(i?1:pair().price));
    }
    const toggle=root.querySelector('[data-do="auto"]');
    toggle.disabled=oneSide()!==null;
    toggle.setAttribute('aria-checked',s.auto&&!toggle.disabled);
    toggle.querySelector('.toggle').classList.toggle('on',s.auto&&!toggle.disabled);
    root.querySelector('#dl-bin-count').textContent=s.bins+' bins';
    for(const el of root.querySelectorAll('.dl-tabs button,.shape')){
      el.setAttribute('aria-pressed',el.dataset.do==='width='+s.width||el.dataset.do==='shape='+s.shape);
      if(el.classList.contains('shape'))el.classList.toggle('on',el.dataset.do==='shape='+s.shape);
    }
    root.querySelector('#dl-controls').innerHTML=rangeControls(radius);
    refreshQuote();
  }
  const txCopy={
    Create:['Create position','Position created','Position prepared'],
    Add:['Add funds','Funds added','Deposit prepared'],
    Remove:['Remove liquidity','Liquidity removed','Withdrawal prepared'],
    Claim:['Claim fees','Fees claimed','Claim prepared'],
    Close:['Close position','Position closed','Withdrawal prepared']
  };
  const tick='<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 10l4 4 8-8"/></svg>';
  function startTransaction(step=0){
    const create=s.stage===3,k=create?'Create':s.action;
    const [heading,success,prepared]=txCopy[k];
    const summary=create?s.amounts.map((amount,i)=>amount?fmt(amount)+' '+tokens()[i]:'').filter(Boolean).join(' + ')
      :`#${s.position.id} · Bin ${tier()[2]} · ${ranges()}${k==='Remove'?' · '+s.percent+'%':''}`;
    s.tx={heading,success,summary,step,steps:[prepared,'Simulation passed','Wallet signed','Confirmed on Solana'],
      review:create?null:manage(),footer:create?openCosts():walletLine()};
    s.phase='processing';
  }
  function transactionPanel(){
    const {heading,summary,step,steps,footer,success}=s.tx;
    const done=s.phase==='done',pending=s.phase==='pending';
    const active=['Preparing transaction…','Simulating…','Waiting for wallet…','Confirming on Solana…'];
    const label=done?success:pending?'Check status':active[step];
    return `<div class="dl-veil"></div>
      <section class="dl-progress" role="dialog" tabindex="-1" aria-modal="true" aria-label="${done?success:heading}">
        <div class="dl-grip"></div>
        <div class="dl-row"><h2>${heading} · ${title(pair())}</h2>
          ${done?btn('finish','×','dl-dismiss','aria-label="Dismiss"'):''}</div>
        <p class="dl-caption">${summary}</p>
        <ol>${steps.map((item,i)=>`<li class="${i<step?'complete':i===step?'current':''}">
          <span>${i<step?tick:''}</span>${i<step?item:['Prepare transaction','Simulation','Wallet signature','Solana confirmation'][i]}</li>`).join('')}</ol>
        ${pending?'<p class="dl-caption">Waiting for Solana. Checking the status won’t submit another transaction.</p>':''}
        <div class="dl-result">${footer}
          <button type="button" data-do="${pending?'check':'finish'}" class="dl-outcome ${done?'done':''}" ${done||pending?'':'disabled'}>
            ${done?tick:''}${label}
          </button>
        </div>
      </section>`;
  }
  function settle(){
    if(s.stage===3)openPosition();
    else apply();
    s.tx.step=4;s.phase='done';
  }
  function paintTransaction(){
    const device=root.querySelector('.dl-device');
    const layer=device.querySelector('.dl-transaction');
    for(const el of device.children)el.inert=el!==layer;
    layer.innerHTML=transactionPanel();
    if(s.phase==='done')layer.querySelector('.dl-progress').focus({preventScroll:true});
  }
  function confirm(){
    if(!['ready','changed','cancelled'].includes(s.phase)||(s.stage===3?entryError():!quote().ok))return;
    clearTimeout(timer);
    startTransaction();
    paintTransaction();
    function advance(){
      if(s.phase!=='processing')return;
      if(++s.tx.step===4)settle();
      paintTransaction();
      if(s.phase==='processing')timer=setTimeout(advance,820);
    }
    timer=setTimeout(advance,750);
  }
  function refreshEstimate(){
    clearTimeout(timer);
    s.phase='calculating';refreshFooter();
    timer=setTimeout(()=>{
      s.phase='changed';
      if(s.action==='Close'||s.action==='Claim')s.position.fees+=.001;
      root.querySelector('#dl-preview').innerHTML=preview();
      refreshFooter();
    },1100);
  }
  root.addEventListener('pointerdown',e=>{
    if(drag||e.button!==0||s.phase==='processing')return;
    const swipe=e.target.closest('.dl-swipe:not(:disabled)');
    const handle=e.target.closest('[data-grip]');
    if(!handle&&!swipe)return;
    if(handle)clearTimeout(timer);
    const el=swipe||root.querySelector('#dl-controls');
    el.setPointerCapture(e.pointerId);
    drag={el,id:e.pointerId,start:e.clientX,rect:(swipe||handle.closest('svg')).getBoundingClientRect(),
      progress:0,radius:span(),first:-s.low,last:s.high,edge:handle?.dataset.grip};
    el.classList.add('dragging');
  });
  root.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {edge,el,rect,radius,first,last}=drag;
    const delta=e.clientX-drag.start;
    if(edge){
      const bins=Math.round(delta/rect.width*366/340*(2*radius+1));
      if(drag.bins===bins||(!bins&&drag.bins===undefined))return;
      drag.bins=bins;
      if(edge==='shift'){
        const shift=Math.max(-radius-first,Math.min(radius-last,bins));
        setRange(first+shift,last+shift);
      }else changeEdge(edge,Math.min(radius,edge==='low'?-first-bins:last+bins));
      syncRange();refreshAmounts(radius);
    }else{
      const travel=rect.width-54;
      drag.progress=Math.max(0,Math.min(1,delta/travel));
      el.style.setProperty('--drag',drag.progress*travel+'px');
    }
  });
  function endDrag(e){
    if(!drag||drag.id!==e.pointerId)return;
    const {edge,el,progress,first,last}=drag;
    drag=null;el.classList.remove('dragging');
    if(edge){
      if(e.type==='pointercancel')setRange(first,last);
      syncRange();refreshAmounts();return;
    }
    el.style.removeProperty('--drag');
    if(e.type==='pointerup'&&progress>=.82&&!el.disabled)confirm();
  }
  root.addEventListener('pointerup',endDrag);
  root.addEventListener('pointercancel',endDrag);
  root.addEventListener('lostpointercapture',endDrag);
  root.addEventListener('change',({target})=>{
    const key=target.dataset.edge;
    if(!key)return;
    const price=Number(target.value);
    if(price>0)changeEdge(key,(key==='low'?-1:1)*Math.log(price/pair().price)/Math.log1p(tier()[2]/10000));
    syncRange();refreshAmounts();
  });
  root.addEventListener('click',event=>{
    const target=event.target.closest('[data-do]');
    if(!target||target.disabled||s.phase==='processing')return;
    const [cmd,v]=target.dataset.do.split('=');
    switch(cmd){
      case 'finish':if(s.phase==='done')go(s.stage===3?2:4);return;
      case 'check':if(s.phase==='pending'){settle();paintTransaction()}return;
      case 'refresh-estimate':if(!s.tx)refreshEstimate();return;
      case 'go':return go(+v);
      case 'restart':seed();return go(0);
      case 'account':return go(4);
      case 'expand':{
        const selected=s.book[+v];
        s.collapsed=s.position===selected&&!s.collapsed;
        s.position=selected;s.message='';restore(selected);
        render(true);
        root.querySelector('[data-do="expand='+v+'"]').focus({preventScroll:true});
        return;
      }
      case 'view':s.position=s.book[+v];return go(4);
      case 'retry':if(!s.tx)refreshQuote();return;
      case 'tiny':{
        const a=s.book.find(a=>a.fees>0&&a.fees<txFee*sol);
        if(a)s.position=a;
        else {setWidth('Balanced');s.auto=true;editAmount(1,1);openPosition()}
        return go(5,'','Claim');
      }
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
      case 'shape':s.shape=v;break;
      case 'width':setWidth(v);break;
      case 'open':case 'apply':if(event.detail===0)confirm();return;
      case 'manage':s.addX=s.addY=0;return go(5,'',v);
      case 'action':clearTimeout(timer);s.phase='ready';restore(s.position);s.action=v;break;
      case 'percent':clearTimeout(timer);s.phase='ready';s.percent=parseInt(v,10);break;
    }
    if(['auto','step','shape','amount','width'].includes(cmd)){
      syncRange();refreshAmounts();
      if(cmd==='step')root.querySelector('[data-do="'+target.dataset.do+'"]')?.focus({preventScroll:true});
      return;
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
    if(key==='window'){s.window=target.value;render(true);return}
    if(key.startsWith('token')){
      editAmount(+key.at(-1),Number(target.value));refreshAmounts();return;
    }
    s[key]=+target.value;

    if(key==='addX'||key==='addY'){
      root.querySelector('#dl-preview').innerHTML=preview();
      refreshFooter();
    }
  });
  window.addEventListener('hashchange',route);
  window.matchMedia('(min-width:1100px)').addEventListener('change',()=>{if(!root.hidden)render(true)});
  // The design gallery also contains tappable avatar examples.
  document.getElementById('out').addEventListener('click',event=>{
    if(!event.target.closest('.pfb'))return;
    seed();s.stage=0;
    location.hash='dlmm-positions';
  });
  populateGallery();
  function seed(){
    s=fresh();
    for(const [i,j,low,high,budget] of [[0,1,35,34,50],[0,0,54,-5,14],[2,0,17,16,24]]){
      s.pair=i;s.tier=j;setRange(-low,high);s.auto=true;
      editAmount(oneSide()??1,budget);
      openPosition(true);
    }
    s.book.reverse();s.position=s.book[0];s.position.width='Balanced';restore(s.position);
  }
  seed();
  route();
})();
