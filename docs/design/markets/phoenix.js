// Phoenix list and perpetual market detail. Fixed examples, no trading connection.
(() => {
  const {root,back,show}=window.market;
  root.classList.add('phoenix');
  const rows=[
    ['BTC',40,'44,896',-.57,'20.5','btc'],
    ['EURUSD',100,'1.074',.55,'20.4','🇪🇺'],
    ['USDJPY',100,'161.009',-.39,'19.4','🇯🇵'],
    ['GBPUSD',100,'1.281',.26,'17.6'],
    ['ETH',25,'1,429',1.66,'10.5','eth'],
    ['SOL',25,'55.760',-.32,'10.4','sol'],
    ['USDCHF',100,'0.865890',-.82,'8.7'],
    ['USDCAD',100,'1.442',-.36,'7.5'],
    ['AUDUSD',100,'0.647540',.12,'3.0'],
    ['ANT',20,'138.270',2.54,'2.9'],
    ['ZEC',10,'647.240',-.4,'1.1'],
    ['MSTR',10,'121.56',-.91,'0.796'],
    ['NVDA',20,'133.640',4.7,'0.770','nvda']
  ].map(([symbol,leverage,price,delta,oi,image])=>({symbol,leverage,price,delta,oi,image}));
  const pct=m=>`<span class="md-${m.delta<0?'down':'up'}">${m.delta>0?'+':''}${m.delta.toFixed(2)}%</span>`;
  const ranges=['1m','5m','15m','1h','4h','1d'];
  const deep=rows.find(m=>m.symbol===query.get('symbol')?.toUpperCase());
  let filter='',range='1h',mode='candles',news=false,current=deep;
  function markets(){
    current=null;
    root.innerHTML=`<div class="ph-header"><button data-back aria-label="Back to Apps"><img src="ref/wordmark.png" width="76" alt="MyBoon"></button>
      <button data-profile aria-label="Phoenix profile"><svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" fill="none" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21v-3q8-7 16 0v3z"/></svg></button></div>
      <div class="ph-table ph-label"><span>Market</span><span>Price</span><span>24h</span><span>OI</span></div>
      <div class="ph-rows"></div>
      <label class="ph-search">${icon('search',false,16)}<input type="search" placeholder="Search Phoenix…" aria-label="Search Phoenix"></label>`;
    const input=root.querySelector('input');
    input.value=filter;
    input.oninput=()=>{
      filter=input.value;
      root.querySelector('.ph-rows').innerHTML=rows.filter(m=>m.symbol.includes(filter.toUpperCase().trim())).map(m=>{
        const mark=m.image && /^[a-z]+$/.test(m.image)?`<img width="28" height="28" alt="" src="../../packages/api/assets/token-icons/${m.image}.png">`:m.image||m.symbol[0];
        return `<button class="ph-table" data-symbol="${m.symbol}">
          <span><i>${mark}</i><b>${m.symbol}</b><small>${m.leverage}×</small></span>
          <span>$${m.price}</span>${pct(m)}<span>$${m.oi>=1?m.oi+'M':Math.round(m.oi*1000)+'K'}</span></button>`
      }).join('')||'<p>No matching markets</p>';
    };
    input.oninput();
  }
  function detail(){
    const {symbol,price,delta}=current;
    const last=Number(price.replaceAll(',',''));
    const decimals=price.split('.')[1]?.length||0;
    const fmt=n=>n.toFixed(Math.min(5,decimals));
    const step=[1,5,15,60,240,1440][ranges.indexOf(range)];
    const sample=i=>last*(1+(.004*Math.sin(i*.29+step)+.002*Math.cos(i*2.2)+.0002*i));
    const candles=Array.from({length:45},(_,i)=>{
      const o=last+sample(i-1)-sample(44),c=last+sample(i)-sample(44);
      return {o,c,h:Math.max(o,c)+last*.0008,l:Math.min(o,c)-last*.0008,v:15+Math.abs(Math.sin(i*1.77))*90};
    });
    const time=i=>new Date(Date.UTC(2026,11,18,6,(i-44)*step)).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'UTC'});
    const chart=sel=>marketChart.chart({h:318,mode,candles,formatPrice:fmt,formatTime:time,sel});
    root.innerHTML=`<div class="md-top"><button data-back aria-label="Go back">‹</button><b>${symbol}-PERP</b><span>Phoenix</span><button class="md-info" aria-label="Market information">i</button></div>
      <div class="md-scroll">
        <div class="md-price"><b>$${price}</b><strong>${pct(current)}</strong><div><small>24h vol</small>$${symbol==='EURUSD'?'5.9':(Number(current.oi)*2.4).toFixed(1)}M</div></div>
        <div class="ph-mode"><button data-mode="candles" aria-label="Candles" aria-pressed="${mode==='candles'}">${launcherMark('Spot',19)}</button>
        <button data-mode="line" aria-label="Line" aria-pressed="${mode==='line'}"><svg width="20" height="14" viewBox="0 0 20 14"><path d="M1 12l6-7 4 4 8-8" stroke="currentColor" fill="none" stroke-width="2"/></svg></button></div>
        <div class="ph-plot">${chart()}</div>
        <div class="md-range">${ranges.map(r=>`<button aria-pressed="${r===range}" data-range="${r}">${r}</button>`).join('')}
        <button class="md-news" aria-pressed="${news}">News</button></div>
        ${news?'<button class="ph-note" data-out="Feed">Latest updates →</button>':''}
        <details><summary>RSI 14　${delta>0?'61':'43'}</summary>
          <svg viewBox="0 0 390 88"><path d="M0 24H390M0 62H390" stroke="var(--line)" stroke-dasharray="4 3"/>
          <polyline points="${candles.map((x,i)=>[i*390/44,44-2400*(x.c-last)/last].join(',')).join(' ')}" fill="none" stroke="var(--gold)" stroke-width="2"/></svg></details>
      </div><div class="md-actions"><button data-out="Connect">Connect external Solana wallet for Phoenix</button></div>`;
    const box=root.querySelector('.ph-plot');
    function scrub(e){
      const rect=box.getBoundingClientRect();
      box.innerHTML=chart(Math.min(44,Math.max(0,Math.floor((e.clientX-rect.left)/rect.width*55)-1)));
    }
    box.onpointerdown=e=>{box.setPointerCapture(e.pointerId);scrub(e)};
    box.onpointermove=e=>{if(box.hasPointerCapture(e.pointerId))scrub(e)};
    box.onlostpointercapture=()=>box.innerHTML=chart();
  }
  root.addEventListener('click',e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const d=button.dataset;
    if(d.back!==undefined) return !current||deep?back():markets();
    if(d.profile!==undefined) return location.href='wallet.html?app=phoenix&pull=1';
    if(d.symbol)current=rows.find(m=>m.symbol===d.symbol);
    else if(d.mode)mode=d.mode;
    else if(d.range)range=d.range;
    else if(button.matches('.md-news'))news=!news;
    else if(button.matches('.md-info'))return show(current.symbol+'-PERP','<p>Phoenix · Perpetual futures</p><p>Maximum leverage '+current.leverage+'×</p>');
    else return;
    detail();
  });
  if(current)detail();else markets();
})();
