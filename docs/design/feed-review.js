// Interactive design only. The editorial feed, events and wallet flows are fixtures.
// The SOL replay uses the first 48 complete hourly candles after the Dec 6 publication.
(() => {
  const ui = document.getElementById('feed-preview');
  const reviewingActivity = ui.hasAttribute('data-activity-review');
  const params = new URLSearchParams(location.search);
  const embedded = params.has('embed') || params.has('proto');
  const inFrame = window.parent !== window;
  if (embedded) document.body.classList.add('embedded');
  const assets = '../../apps/web/public/wallet-mock/';
  const tabs = ['Latest', 'Stories', 'Calendar', 'Activity'];
  const glyphs = {
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v2"/>',
    compass:'<circle cx="12" cy="12" r="9"/><path d="m16 8-3 5-5 3 3-5z"/>',
    bell:'<path d="M6 10a6 6 0 0 1 12 0v4l2 3H4l2-3zM10 20q2 2 4 0M12 2v2"/>',
    save:'<path d="M6 3h12v18l-6-4-6 4z"/>',
    next:'<path d="m9 6 6 6-6 6"/>', back:'<path d="M20 12H4m7-7-7 7 7 7"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',
    feed:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6M7 16h4"/>',
    apps:'<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
    wallet:'<path d="M3 7V6q0-2 2-2h12v4M3 7v11q0 2 2 2h16V8H5Q3 8 3 6M21 12h-6v4h6"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
    up:'<path d="M12 20V4M5 11l7-7 7 7"/>',
    rewind:'<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2"/>',
    story:'<circle cx="6" cy="5" r="2"/><path d="M6 7v10M10 5h11M10 12h8M10 19h11"/><circle cx="6" cy="19" r="2"/>',
    pause:'<path d="M8 5v14M16 5v14" stroke-width="4"/>',
    play:'<path d="m7 4 12 8-12 8Z" fill="currentColor"/>',
    check:'<path d="m4 12 5 5L20 6"/>', phone:'<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
    compare:'<path d="M2 4h5v16H2zM10 4h4v16h-4zM17 4h5v16h-5z"/>',
    sliders:'<path d="M4 7h4m4 0h8M4 17h8m4 0h4"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/>',
    bank:'<path d="M2 9 12 3l10 6H2zM5 12v5m5-5v5m4-5v5m5-5v5M3 20h18"/>',
    ship:'<path d="m3 13 9-3 9 3-3 6H6zM7 11V6h10v5M12 6V3M4 22h16"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5M17 3v5M3 11h18"/>',
    arrow:'<path d="M4 12h16m-7-7 7 7-7 7"/>'
  };
  const icon = (name, size=20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`;
  const button = (action,label,body,cls='') => `<button class="${cls}" data-do="${action}" aria-label="${label}">${body}</button>`;
  const action = (cmd,label,mark='next') => button(cmd,label,`${label}${icon(mark,16)}`,'action');
  const ticker = {SOL:'Solana',JUP:'Jupiter',MET:'Meteora',ETH:'Ethereum',FED:'Federal Reserve',OIL:'Oil markets',BTC:'Bitcoin'};
  function logo(token) {
    const img = {SOL:'solana.svg',JUP:'jupiter.png',MET:'meteora.svg',ETH:'ethereum.svg'}[token];
    return `<span class="coin" aria-hidden="true">${img?`<img src="${assets+img}" alt="">`:token==='BTC'?'<b>₿</b>':icon(token==='FED'?'bank':'ship',18)}</span>`;
  }

  const updates = [
    {key:'SOL', age:'12m', title:'SOL slips back below $60 after two brief recoveries',
      body:["SOL held above $60 for a full day on Orca. Over the next day, 17 of 24 hourly closes fell below that level.","Both attempts to reclaim $60 lasted just an hour. The last candle closed at $59.93."],
      chart:{kind:'solReplay',pair:'SOL/USDC',hours:48}, actions:['SOL','swap','spot','perps'], story:1, flow:0},
    {key:'JUP',age:'36m',title:'Jupiter lets borrowers repay loans with collateral',
      body:["Borrowers can now sell part of a deposit to pay down debt without moving funds between apps."],
      story:3,flow:1},
    {key:'FED',age:'1h',title:'Traders look past the rate decision to the Fed’s next signal',
      body:["Markets expect rates to stay put. The bigger question is whether the Fed signals a change in direction.","The new projections arrive alongside the decision. The press conference follows half an hour later."],
      story:0,event:2},
    {key:'MET',age:'2h',title:'Tokenised shares draw record volume on Meteora',
      body:["November trading reached $949 million as more tokenised equities found liquidity on Solana.","Monthly turnover measures trading activity. It cannot tell us how long investors held the tokens."],
      actions:['Tokenised stocks','pools'], story:2,flow:2},
    {key:'OIL',age:'3h',title:'Tankers wait as Gulf shipping costs climb',
      body:["Higher insurance costs are changing which routes carriers are willing to take.","Even with shipments continuing, higher freight costs can raise the price buyers pay for oil."],
      story:4,event:1},
    {key:'ETH',age:'5h',title:'Ether liquidity shifts between pools',
      body:["One large withdrawal accounts for most of the decline in a tracked ETH pair.","Liquidity in a single pool can fall while activity shifts to another venue."],
      actions:['ETH','perps'], flow:3},
    {key:'SOL',age:'8h',title:'Solana’s security working group grows to 62 members',
      body:["Payments firms and cloud providers have joined the effort to protect Solana against quantum computing risks.","The group now includes infrastructure operators as well as validator teams."],
      story:5},
    {key:'BTC',age:'11h',title:'Bitcoin funds see a reversal in daily flows',
      body:["A day of net buying follows a run of withdrawals. The weekly total remains negative."],
      actions:['BTC','perps'], story:0,event:2},
    {key:'SOL',age:'Dec 6',title:'Solana rebounds above $60 after weekend liquidations',
      body:["SOL recovered after a wave of forced selling across decentralised lending markets."],
      actions:['SOL','swap','spot','perps'], story:1}
  ];
  const stories = [
    {name:'The Fed’s next move',tag:'Macro',post:2,events:[
      ['1h','Attention shifts to the new rate projections.'],['Dec 7','Traders scale back expectations of an immediate rate cut.'],['Dec 4','Labour data points to slower hiring.'],['Nov 30','Officials signal they want more evidence on inflation.']]},
    {name:'Can Solana hold $60?',tag:'Solana',post:0,events:[
      ['12m','SOL finishes the period at $59.93.'],['Dec 8','Two hourly recoveries above $60 reverse within an hour.'],['Dec 7','First hourly close below $60 in the observation window.'],['Dec 6','MyBoon asks whether the rebound will last.']]},
    {name:'Wall Street comes to Solana',tag:'Tokenised stocks',post:3,events:[
      ['2h','Meteora reports a record month for tokenised equities.'],['Dec 3','More equity pairs appear in Solana pools.'],['Nov 30','Traders test liquidity outside US market hours.']]},
    {name:'How Solana borrowers unwind debt',tag:'DeFi',post:1,events:[
      ['36m','Jupiter adds repayment from collateral.'],['Dec 6','Weekend volatility puts pressure on borrowers.'],['Dec 5','Lending markets see a rise in collateral sales.']]},
    {name:'The cost of crossing Hormuz',tag:'Energy',post:4,events:[
      ['3h','Insurance quotes for tankers rise.'],['Dec 7','Operators delay departures.'],['Dec 5','Traffic slows through the strait.']]},
    {name:'Solana prepares for quantum risk',tag:'Infrastructure',post:6,events:[
      ['8h','The coalition reaches 62 organisations.'],['Dec 7','Validator teams outline migration requirements.'],['Dec 4','Anza demonstrates a prototype.']]},
    {name:'Bitcoin ETF flows reverse',tag:'Bitcoin',post:7,events:[
      ['11h','Funds report net buying for the day.'],['Dec 7','Weekly outflows deepen after consecutive withdrawals.']]},
    {name:'Ether liquidity shifts',tag:'Ethereum',post:5,events:[
      ['5h','One LP removes liquidity from ETH/USDC.'],['Dec 7','Trading in the pair concentrates in fewer pools.']]},
    {name:'Dollar firms ahead of the Fed',tag:'Currencies',post:2,summary:'The dollar index edged higher as traders waited for new rate projections.',events:[
      ['1h','The dollar holds its early gains.'],['Dec 7','US yields ease before the decision.']]},
    {name:'Volatility rises into the meeting',tag:'Volatility',post:2,summary:'Option prices point to a wider range of potential market moves around the Fed decision.',events:[
      ['1h','The volatility index climbs ahead of the announcement.'],['Dec 7','Demand for downside protection increases.']]}
  ];
  // Times and market observations outside Replay are scenarios, not live quotes.
  const events = [
    [8,'15:00','US job openings','FED','7.2M','7.3M',0,'-0.8','+1.1','-0.4'],
    [9,'15:30','Crude oil inventories','OIL','−1.2M','+0.6M',4,'+1.5','-0.5','+0.3'],
    [9,'19:00','Fed interest rate decision','FED','4.00%','4.00%',0,'+2.4','-1.9','+0.7'],
    [9,'19:30','Fed press conference','FED',null,null,0],
    [10,'13:30','Initial jobless claims','FED','220K','218K',0,'-0.3','+0.8','+1.2'],
    [11,'15:00','Consumer sentiment','FED','58.2','57.6',0,'+1.3','-1.1','+0.6'],
    [15,'13:30','US inflation rate','FED','2.9%','3.0%',0,'-1.2','+0.6','+1.8']
  ];
  const flows = [
    ['SOL','Trades','4m','SOL sellers outpace buyers on Orca','Orca · SOL/USDC','$2.8M','Sell volume','63% of volume came from sellers in the last hour. The previous hour was nearly even.',0,63],
    ['JUP','Wallets','11m','Three tracked wallets bought JUP','Solana · 3 wallets','+$420K','Net purchases','All three increased their JUP balances. One also transferred tokens to a second wallet.',1],
    ['MET','Liquidity','23m','Liquidity builds in a Meteora pool','Meteora · SOL/USDC','+$1.2M','Net liquidity','Deposits exceeded withdrawals across the last 30 minutes.',3],
    ['ETH','Liquidity','42m','One LP withdraws from ETH/USDC','Orca · ETH/USDC','−$860K','Net liquidity','One position accounts for most of the withdrawal. Its next destination is unknown.',5],
    ['SOL','Wallets','1h','Two wallets trim SOL holdings','Solana · 2 wallets','−$680K','Net sales','These are observed swaps only. The same wallets may hold SOL elsewhere.',0],
    ['JUP','Trades','2h','Buying picks up in JUP/USDC','Orca · JUP/USDC','$1.6M','Buy volume','Buyers accounted for 72% of volume in this pool over the last hour.',1,28],
    ['SOL','Liquidity','3h','New deposits deepen a SOL pool','Orca · SOL/USDC','+$920K','Net liquidity','Liquidity increased in this pair while SOL traded close to $60.',0]
  ];
  const closes=[61.3934,60.7168,60.9712,61.6806,62.2862,61.9349,61.5604,61.9423,62.1618,61.6083,60.4919,61.2262,60.8354,60.9341,61.555,61.3928,61.7092,61.1942,61.7787,61.6534,62.7257,62.8128,62.1612,62.1404,61.4389,60.9042,61.0457,61.6112,60.0535,60.1469,59.8284,59.7012,59.5731,59.319,59.2604,59.2451,58.9843,59.0784,59.2237,59.3878,59.5831,59.8715,59.9867,59.5245,59.9013,60.1536,59.8809,60.2588,59.9303];
  const money = n=>'$'+n.toFixed(2);
  function chart(hour=48) {
    const x = i=>4+i*6.55, y = p=>8+(63-p)*21;
    const path = closes.slice(0,hour+1).map((p,i)=>`${i?'L':'M'}${x(i)},${y(p)}`).join(' ');
    return `<svg class="plot" viewBox="0 0 324 120" role="img" aria-label="SOL in US dollars on Orca through hour ${hour}, closing at ${money(closes[hour])}">
      <path d="M4 29H319M4 92H319" stroke="var(--line)" opacity=".55"/>
      <path d="M4 71H319" stroke="var(--gold)" stroke-dasharray="3 4" opacity=".75"/>
      <path d="${path} L${x(hour)} 98H4Z" fill="var(--dim)" opacity=".07"/>
      <path d="${path}" stroke="var(--text)" stroke-width="1.9" stroke-linejoin="round" fill="none"/>
      <text x="5" y="84" fill="var(--gold)">$60</text>
      ${hour>=30?`<path d="M${x(30)} 69V25h9" stroke="var(--dim)" fill="none"/>
      <text x="214" y="21">First close</text><text x="214" y="34">below $60</text>
      <circle cx="${x(30)}" cy="${y(closes[30])}" r="3.5" fill="var(--core)" stroke="var(--gold)" stroke-width="1.7"/>`:''}
      <circle cx="${x(hour)}" cy="${y(closes[hour])}" r="4" fill="var(--gold)" stroke="var(--core)" stroke-width="1.5"/>
      <text x="4" y="116">Dec 6</text><text x="161" y="116" text-anchor="middle">Dec 7</text><text x="320" y="116" text-anchor="end">Dec 8</text>
    </svg>`;
  }
  // Example editorial attachments. A topic alone never selects a chart or an app.
  const instruments = {
    SOL:{name:'Solana',price:closes.at(-1),vol:300,cap:'$34.6B',liq:'$420M',post:0},
    JUP:{name:'Jupiter',price:0.7124,vol:180,cap:'$2.1B',liq:'$61M',post:1,path:[0,1.1,0.8,1.7,3.2,2.9,3.7,3.1,3.4,4.6,4,4.8,5.8]},
    BONK:{name:'Bonk',price:0.000022,vol:120,cap:'$1.7B',liq:'$22M',path:[0,1,1.4,0.1,0.5,-1,-2.2,-1.7,-2.8,-2.3,-3.9,-3.5,-3.2]},
    RAY:{name:'Raydium',price:4.81,vol:100,cap:'$1.3B',liq:'$48M',path:[0,-0.3,1.5,2.2,2.1,3.4,3,4.4,5.9,5.4,7.8,7,7.4]},
    JTO:{name:'Jito',price:2.12,vol:80,cap:'$828M',liq:'$14M',path:[0,-1,-1.3,-0.1,-0.5,-0.3,0.6,0.5,-0.5,-1.3,-1.8,-0.9,-1.1]},
    WIF:{name:'dogwifhat',price:0.419,vol:80,cap:'$419M',liq:'$18M',path:[0,2.1,2.5,1.2,1.8,1.4,2.4,3.5,3.6,2.3,1.8,2.5,2.2]},
    ORCA:{name:'Orca',price:1.34,vol:70,cap:'$80M',liq:'$7M',path:[0,-1,-1.3,-2,-1,-1.2,-1.9,-3.1,-4,-3.4,-4.2,-4.6,-5.1]},
    PYTH:{name:'Pyth Network',price:0.121,vol:70,cap:'$695M',liq:'$19M',path:[0,0.2,1.2,1,0.9,2,2.1,2.5,3.1,2.4,2.1,2.8,3.6]}
  };
  const fmtPrice = p=>'$'+p.toFixed(p<0.001?6:p<1?4:2);
  const signed = n=>(n>=0?'+':'−')+Math.abs(n).toFixed(1)+'%';
  const signClass = n=>n<0?'down':'up';
  function points(key) {
    if(key==='SOL')return closes.slice(-25);
    const {price,path}=instruments[key];
    return path.map(n=>price*(100+n)/(100+path.at(-1)));
  }
  const changePct=series=>100*(series.at(-1)/series[0]-1);
  function line(series,compact=false) {
    const lo=Math.min(...series), span=Math.max(...series)-lo || 1;
    const path=series.map((p,i)=>`${i?'L':'M'}${4+312*i/(series.length-1)},${92-82*(p-lo)/span}`).join(' ');
    return `<svg class="${compact?'spark':'plot'}" viewBox="0 0 320 104" preserveAspectRatio="none" aria-hidden="true">
      ${compact?'':'<path d="M4 10H316 M4 51H316 M4 92H316" stroke="var(--line)"/>'}
      <path d="${path} L316 102H4Z" fill="currentColor" opacity=".08"/>
      <path d="${path}" stroke="currentColor" stroke-width="${compact?1.6:2}" vector-effect="non-scaling-stroke" stroke-linejoin="round" fill="none"/>
    </svg>`;
  }

  const venues={
    swap:{app:'Jupiter',icon:'jupiter.png',label:'Swap'},
    spot:{app:'Jupiter',icon:'jupiter.png',label:'Spot'},
    perps:{app:'Phoenix',icon:'phoenix.svg',label:'Perps'},
    pools:{app:'Meteora',icon:'meteora.svg',label:'Pools'}
  };
  function actions(target){
    if(!target)return '';
    const [symbol,...routes]=target;
    return `<section class="act"><h3>Take action · ${symbol}</h3><div class="destinations">
      ${routes.map(route=>{
        const v=venues[route];
        return button('venue:'+route+':'+symbol,v.app+' '+v.label+' · '+symbol,
          `<img src="${assets+v.icon}" alt=""><strong>${v.label}</strong><small>${v.app}</small>`,'dest');
      }).join('')}</div></section>`;
  }
  function destination(route,symbol){
    const v=venues[route],name=route==='perps'?symbol+'-PERP':symbol+' / USDC';
    const prices={BTC:47500,ETH:1500};
    const price=instruments[symbol]?.price??prices[symbol];
    if(route==='pools')return ['Meteora · Pools',`<article class="landing"><div class="venue"><img src="${assets+v.icon}" alt="">Meteora</div><h1>${symbol}</h1>
      <small>Selected pool category · Solana</small></article><p class="fine">Sample destination. Pool discovery continues in MyBoon.</p>${button('back','Back','Back','outline')}`];
    const side=route==='perps'?['Long','Short']:['Buy','Sell'];
    return [v.app+' · '+v.label,`<article class="landing"><div class="venue"><img src="${assets+v.icon}" alt="">${v.app}</div>
      <h1>${name}</h1><div class="row">Sample price <b class="stat">${fmtPrice(price)}</b></div>
      <div class="order" data-price="${price}" data-symbol="${symbol}" data-route="${route}">
        ${segment(side,route==='perps'?-1:0,'side')}
        <label>${route==='perps'?'Position size':'Order value'} in USDC
          <input type="number" inputmode="decimal" min="0" step="any" placeholder="0.00" aria-label="Sample amount in USDC">
        </label>
        <output aria-live="polite">Enter a sample amount</output>
      </div></article>
      <p class="fine">Destination preview only. No fees or slippage included. No orders are sent.</p>
      ${button('back','Back','Back','outline')}`];
  }
  function updateDraft(order){
    const {price,symbol,route}=order.dataset;
    const amount=order.querySelector('input').valueAsNumber;
    const direction=order.querySelector('[aria-pressed="true"]');
    const output=order.querySelector('output');
    if(!(amount>0&&Number.isFinite(amount/price)))output.textContent='Enter a positive sample amount';
    else if(!direction)output.textContent='Choose Long or Short';
    else{
      const units=(amount/price).toLocaleString('en-US',{maximumSignificantDigits:6});
      output.textContent=direction.textContent+' ≈ '+units+' '+symbol+(route==='perps'?'-PERP':'');
    }
  }
  // Activity is a design fixture. The heatmap window never changes the time
  // attached to a reported event, a sentiment observation or a trading day.
  const windows = ['5m','1h','6h','24h'];
  const heatColumns = [['SOL','RAY'],['JUP','JTO','ORCA'],['BONK','WIF','PYTH']];
  // Each pair is [USD turnover in millions, change in percent].
  const shortWindows = {
    SOL:[[1.4,0.3],[18,-1.2],[93,-2.1]], RAY:[[0.42,0.1],[6,1.3],[27,4.8]],
    JUP:[[0.65,0.8],[10,2.2],[46,3.4]], JTO:[[0.36,-0.2],[4,-0.6],[20,1.3]],
    ORCA:[[0.29,-0.3],[3,-1.1],[19,-3.8]], BONK:[[0.78,-0.6],[9,-1.9],[34,-2.8]],
    WIF:[[0.41,0.4],[5,0.8],[22,-1.2]], PYTH:[[0.32,-0.1],[4,0.5],[18,1.6]]
  };
  function observation(key, period) {
    const [volume,delta] = shortWindows[key][period] ?? [instruments[key].vol,changePct(points(key))];
    return {volume,delta,amount:volume<1?'$'+Math.round(volume*1000)+'K':'$'+volume+'M'};
  }
  function heatmap(period){
    const sample=k=>observation(k,period);
    return `<div class="row ac-heading"><h2>${logo("SOL")}Solana heatmap</h2>
      <div class="ac-periods" role="group" aria-label="Heatmap interval">${windows.map((w,i)=>
        `<button data-do="period:${i}" aria-pressed="${i===period}">${w}</button>`).join('')}</div></div>
      <div class="heatmap ac-map">${heatColumns.map(keys=>`<div style="flex:${keys.reduce((sum,k)=>sum+sample(k).volume,0)}">
      ${keys.map(k=>{
        const {volume,delta,amount}=sample(k);
        const strength=Math.min(75,31+Math.abs(delta)*6);
        return `<button class="heat-token" data-do="token:${k}:${period}" aria-label="${k} ${signed(delta)}, ${amount} volume in ${windows[period]}, open chart" style="flex:${volume};--tone:var(--${delta<0?'red':'green'});--strength:${strength}%">
          <strong>${k}</strong><span>${signed(delta)}</span>${k==='SOL'?`${period===3?line(points(k),true):''}<small>${amount} vol</small>`:''}</button>`;
      }).join('')}</div>`).join('')}</div>
      <div class="ac-legend"><small>Size by volume · Color by price change</small>${button('coverage','Heatmap coverage',icon('info',16))}</div>`;
  }
  function tokenDetail(key,period=3){
    const t=instruments[key],series=points(key),pct=changePct(series);
    const {amount,delta}=observation(key,period);
    return ['Token · Solana',`<div class="row"><h2>${t.name}</h2><span class="eyebrow">${key} / USD</span></div>
      ${period!==3?`<p class="fine">${windows[period]} heatmap · ${signed(delta)} · ${amount} volume</p>`:''}
      <article class="token-price"><div class="row"><b class="stat">${fmtPrice(t.price)}</b><span class="num ${signClass(pct)}">${signed(pct)} · 24h</span></div>
      <div class="${signClass(pct)}">${line(series)}</div>
      <div class="row"><small>24h ago · ${fmtPrice(series[0])}</small><small>Latest</small></div></article>
      <div class="figures">${[['24h volume','$'+t.vol+'M'],['Market cap',t.cap],['Liquidity',t.liq]].map(([label,val])=>`<div><small>${label}</small><b>${val}</b></div>`).join('')}</div>
      ${actions(key==='SOL'?['SOL','swap','spot','perps']:[key,'swap','spot'])}
      ${activityEvents.filter(e=>e.asset===key).slice(0,2).map(e=>jump(e.cmd,e.headline,e.kind+' · '+e.age,'sliders')).join('')}
      ${t.post!=null?jump('post:'+t.post,updates[t.post].title,'Related update','feed'):''}
      ${t.post!=null?linksto({...updates[t.post],flow:null}):''}`];
  }
  function hasReplay(u){
    const c=u.chart;
    return c?.kind==='solReplay' && c.pair==='SOL/USDC' && c.hours===48 &&
      closes.length===c.hours+1 && closes.every(p=>Number.isFinite(p)&&p>0);
  }
  function attachment(u){
    if(!hasReplay(u))return '';
    const c=u.chart;
    const pct=changePct(closes);
    return `<div class="market"><div class="row"><strong>SOL / USDC</strong><span class="num">${money(closes.at(-1))}</span><span class="${signClass(pct)} num">${pct.toFixed(2).replace('-','−')}%</span><small>${c.hours}H</small></div>${chart()}</div>`;
  }
  const read = key => {try{return JSON.parse(localStorage.getItem('feed-preview-v1:'+key))}catch{return null}};
  const save = (key,value) => {try{localStorage.setItem('feed-preview-v1:'+key,JSON.stringify(value))}catch{/* Local file storage may be disabled. */}};
  let saved=new Set(read('saved')||[]), reminders=new Set(read('reminders')||[]);
  let prefs=read('prefs')||{updates:true,activity:false,widget:0};
  const dateLabel = day=>new Date(Date.UTC(2026,11,day)).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});
  const jump=(cmd,title,sub='',mark='story')=>button(cmd,title,`${icon(mark)}<span>${title}<small>${sub}</small></span>${icon('next',16)}`,'jump');
  const meta=(key,time)=>`<div class="meta">${logo(key)}<strong>${ticker[key]}</strong><time>${time}</time></div>`;
  const segment=(names,selected,cmd,values)=>`<div class="segments">${names.map((n,i)=>`<button aria-pressed="${selected===i}" data-do="${cmd}:${values?.[i]??i}">${n}</button>`).join('')}</div>`;
  const title=(label,content)=>`<section><h3>${label}</h3>${content}</section>`;
  const press=(cmd,label,body)=>button(cmd,label,body,'open');
  const star=i=>button('save:'+i,'Save update',icon('save',19),'icon save');
  const notice=i=>button('notify:'+i,'Event reminder',icon('bell',18),'icon reminder');
  function update(i) {
    const u=updates[i];
    return `<article class="post" data-id="post-${i}">
      <div class="row">${meta(u.key,u.age)}${star(i)}</div>
      ${press('post:'+i,u.title,`<h2>${u.title}</h2><p>${u.body[0]}</p>${attachment(u)}`)}
    </article>`;
  }
  // Topic mosaic uses the 3/2/1 column spans of the mobile Feed.
  const topics=[
    {id:1,name:'SOL at $60',market:'SOL',change:changePct(points('SOL')),series:points('SOL')},
    {id:0,name:'Fed rates',market:'US2Y',change:-6,unit:'bp',series:[9,8,6,6.5,5,5,4.5,5,4,2.5,2,1]},
    {id:4,name:'Hormuz',market:'WTI',change:2.8},
    {id:2,name:'Stock tokens',market:'TSLAx',change:4.2},
    {id:3,name:'DeFi loans',market:'JUP',change:5.8},
    {id:5,name:'SOL security',market:'SOL',change:changePct(points('SOL'))},
    {id:6,name:'BTC funds',market:'BTC',change:-0.7},
    {id:7,name:'ETH pools',market:'ETH',change:1.8},
    {id:8,name:'DXY',change:0.3},
    {id:9,name:'VIX',change:8.4}
  ];
  function mosaic(){
    const tiles=topics.map(({id,name,market,change,unit,series},i)=>{
      const s=stories[id],pct=unit?change+' '+unit:signed(change);
      return button('story:'+id,s.name+' · '+pct,`<strong>${name}</strong>
        ${i<8?`<span class="direction ${signClass(change)}">${change<0?'↘':'↗'}</span>`:''}
        ${series?`<div class="${signClass(change)}">${line(series,true)}</div>`:''}
        <span class="move">${market?`<small>${market}</small> `:''}<b class="${signClass(change)}">${pct}</b></span>
        ${series?`<small class="eyebrow">${s.events.length} updates</small>`:''}`,
        'tile '+(i===0?'lead':i===1?'tall':i>=8?'slim':'wide'));
    }).join('');
    const recent=[1,3,0,2,4,7,5,6].map(id=>{
      const s=stories[id], [when,text]=s.events[0];
      return button('story:'+id,s.name,`<span class="beat"><span class="row"><strong>${s.name}</strong><time>${when}</time></span><span class="latest-beat">${text}</span></span>`,'beat-link');
    }).join('');
    return `<div class="row section-head"><h2>Developing stories</h2><small>24h moves</small></div>
      <div class="mosaic">${tiles}</div><h3>Latest developments</h3><article class="recent">${recent}</article>`;
  }
  function storyDetail(s,i){
    const topic=topics.find(t=>t.id===i),post=updates[s.post];
    const market=topic.market||topic.name;
    const move=topic.unit?topic.change+' '+topic.unit:signed(topic.change);
    return ['Developing story',`<div class="row"><span class="eyebrow">${s.tag} · ${s.events.length} updates</span><time>${s.events[0][0]}</time></div>
      <h1>${s.name}</h1><p>${s.summary||post.body[0]}</p>
      <article class="story-market"><div class="row"><strong>${market}</strong><span class="num ${signClass(topic.change)}">${move} · 24h</span></div>
        ${topic.series?`<div class="${signClass(topic.change)}">${line(topic.series)}</div>`:''}</article>
      ${actions(s.actions??post.actions)}
      ${title('How it unfolded',s.events.map(([date,text])=>`<div class="beat"><time>${date}</time><p>${text}</p></div>`).join(''))}
      ${jump('post:'+s.post,'Read the related update',ticker[post.key],'feed')}
      ${linksto({...post,story:null})}`];
  }
  const dateFor=(offset,day)=>new Date(Date.UTC(2026,11+offset,day));
  function calendar(offset,day){
    const month=dateFor(offset,1),count=dateFor(offset+1,0).getUTCDate();
    const monthName=month.toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
    const ids=d=>offset===0?events.flatMap((e,i)=>e[0]===d?[i]:[]):[];
    const selected=ids(day);
    const cells=Array.from({length:count},(_,i)=>{
      const d=i+1,n=ids(d).length;
      return `<button data-do="day:${d}" aria-pressed="${day===d}" aria-label="${d} ${monthName}, ${n} events" ${i===0?`style="grid-column:${(month.getUTCDay()+6)%7+1}"`:''}>
        ${d}<span class="dots">${'<i></i>'.repeat(n)}</span></button>`;
    }).join('');
    return `<div class="row month"><h2>${monthName}</h2><div>
      ${button('month:-1','Previous month',icon('next',16),'icon prev')}
      ${button('today','Return to December 8','Today','today')}
      ${button('month:1','Next month',icon('next',16),'icon')}</div></div>
      <div class="month-grid">${[...'MTWTFSS'].map(d=>`<small>${d}</small>`).join('')}${cells}</div>
      <div class="row section-head agenda"><h2>${dateFor(offset,day).toLocaleDateString('en-US',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})}</h2><small>${selected.length} event${selected.length===1?'':'s'} · UTC</small></div>
      ${selected.map(eventRow).join('')||'<p class="fine">No events in this sample for this date.</p>'}`;
  }
  function eventRow(i){
    const [day,t,name,key,forecast]=events[i];
    return `<article data-id="event-${i}" class="event">${press('event:'+i,name,`<div class="eyebrow">${t} UTC</div><h2>${name}</h2><p>${forecast?'Estimate <b>'+forecast+'</b> · Previous <b>'+events[i][5]+'</b>':'Federal Reserve · Remarks and Q&A'}</p>`)}${notice(i)}</article>`;
  }
  // Original event IDs stay stable for links from Latest, notifications and widgets.
  const filterLabels=['All','Trades','Wallets','Liquidity','Discovery','Sectors','Macro'];
  const evidence=[
    {asset:'SOL',window:'1h',rows:[['Buy volume','$1.64M'],['Sell volume','$2.80M'],['Trades','1,482']],previous:51},
    {asset:'JUP',window:'1h',rows:[['7xQk…3JTn','+$215K'],['B73e…paW6','+$130K'],['9aXZ…21Xk','+$75K']],transfer:'7xQk…3JTn sent 12,000 JUP to another address.'},
    {asset:'SOL',window:'30m',rows:[['Added','$1.86M'],['Removed','$660K']],pool:'Meteora · DAMM v2'},
    {window:'15m',rows:[['Removed','$860K'],['Position','9kTh…pT58']],pool:'Orca · Whirlpool'},
    {asset:'SOL',window:'1h',rows:[['Pr1t…82bz','−$390K'],['6xDA…Fqp2','−$290K']]},
    {asset:'JUP',window:'1h',rows:[['Buy volume','$1.60M'],['Sell volume','$622K'],['Trades','853']],previous:49},
    {asset:'SOL',window:'1h',rows:[['Added','$1.2M'],['Removed','$280K']],pool:'Orca · Whirlpool'}
  ];
  const observations=[
    {kind:'Discovery',tag:'Search interest',asset:'BONK',age:'16m',headline:'BONK leads Solana pool searches',
      where:'Raydium · BONK/SOL',number:'#1',metric:'Search rank',secondary:'$8.4M traded · 24h',
      note:'This pool tops the search sample. Its $8.4M in trading volume includes both buys and sells. Search rank alone cannot tell us how much money came in.',
      rows:[['Search rank · 13:44 UTC','#1'],['Turnover · last 24h','$8.4M'],['Liquidity','$2.1M'],['Pool age','2 years']]},
    {kind:'Sectors',tag:'Sectors',age:'29m',headline:'DEX pools lead Solana turnover',where:'Solana · 24h sample',number:'$92M',metric:'DEX turnover',
      note:'Three pools account for $92M in the DEX sample. Each pool counts once, even if it appears in multiple categories.',
      sectors:[['DEXs',92],['Memecoins',64],['Staking',31]],
      pools:[['JUP','Orca · JUP/USDC','$43M'],['RAY','Raydium · RAY/SOL','$31M'],['ORCA','Orca · ORCA/SOL','$18M']]},
    {kind:'Discovery',tag:'Trending pool',asset:'RAY',age:'36m',headline:'RAY/SOL tops the trending pool list',
      where:'Raydium · Solana',number:'$31M',metric:'24h turnover',secondary:'$4.2M liquidity',
      note:'This is the highest-ranked pool in the Solana trending sample. The trending list and search ranking use different signals.',
      rows:[['Trending rank · 13:24 UTC','#1'],['Pool age','8 months'],['Liquidity','$4.2M'],['Turnover · 24h','$31M']]},
    {kind:'Discovery',tag:'New pool',asset:'JTO',age:'52m',headline:'A new JTO/USDC pool opens on Orca',
      where:'Orca · Solana',number:'$340K',metric:'Liquidity',secondary:'$76K traded since open',
      note:'The pool opened today. JTO was already trading in other pools.',
      rows:[['Created','Dec 8 · 13:08 UTC'],['Pool age at 14:00 UTC','52m'],['Liquidity','$340K'],['Turnover since open','$76K']]},
    {kind:'Macro',tag:'US ETFs',age:'11h',headline:'US Bitcoin ETFs return to net inflows',where:'Dec 7 · Final',number:'+$184M',metric:'Net flow',cmd:'macro:1'},
    {kind:'Macro',tag:'Sentiment',age:'14h',headline:'Fear eases as the index rises six points',where:'Crypto Fear & Greed · Dec 8',number:'38',metric:'Fear',cmd:'macro:0'}
  ];
  const eventsById=flows.map(([key,kind,age,headline,where,number,metric,note,post,sell],i)=>({
    key,kind,age,headline,where,number,metric,note,post,sell,cmd:'flow:'+i,...evidence[i]
  }));
  const activityEvents=[
    ...eventsById.slice(0,2),observations[0],eventsById[2],observations[1],observations[2],
    eventsById[3],observations[3],...eventsById.slice(4),...observations.slice(4)
  ];
  observations.forEach((item,i)=>{item.cmd??='insight:'+i});
  const facts=rows=>`<div class="ac-facts">${rows.map(([label,value])=>`<div class="row"><span>${label}</span><b>${value}</b></div>`).join('')}</div>`;
  function pressure(sell){
    return `<div class="ac-pressure">
      <div class="row"><b class="up">Buy ${100-sell}%</b><b class="down">Sell ${sell}%</b></div>
      <div class="ac-meter" aria-hidden="true"><i style="width:${100-sell}%"></i></div></div>`;
  }
  function sectorChart(sectors){
    return `<div class="ac-sectors">${sectors.map(([k,n])=>`<div><span>${k}</span><i style="width:${100*n/sectors[0][1]}%"></i><b>$${n}M</b></div>`).join('')}</div>`;
  }
  function eventCard(e,detail=false){
    const {key,kind,age,headline,where,number,metric,sell,cmd}=e;
    const tone=number.startsWith('−')||sell>50?'down':number.startsWith('+')||sell?'up':'';
    const badge=key?logo(key):`<span class="coin">${icon(({Sectors:'compare',Macro:'bank'})[kind]||'compass',17)}</span>`;
    const content=`<div class="ac-byline">${badge}<strong>${e.tag||kind}</strong><time>${age} ago</time>${detail?'':icon('next',16)}</div>
      <h2>${headline}</h2><small>${where}${e.window?' · '+e.window:''}</small>
      ${sell?pressure(sell):e.sectors?sectorChart(e.sectors):''}
      ${e.sectors?'':`<div class="ac-number"><b class="${tone}">${number}</b><small>${metric}</small>${e.secondary?`<small>${e.secondary}</small>`:''}</div>`}`;
    return `<article class="ac-event" data-id="${cmd.replace(':','-')}">${detail?content:press(cmd,headline,content)}</article>`;
  }
  function eventDetail(e){
    const {asset,kind,note,post,previous,window:duration}=e;
    const wallet=kind==='Wallets';
    const scope=wallet?'Public wallet sample from holder and trader lists. Net swaps exclude transfers. This sample covers only selected addresses.':
      e.pool?e.pool+' · Only deposits and withdrawals in this pool are counted.':
      kind==='Trades'?'Only classified swaps in this pool count toward the split.':
      e.sectors?'Solana · 24h ending Dec 8 at 13:31 UTC. Totals cover only the sampled pools.':
      'Solana pools only. Rank and turnover are separate observations.';
    const related=post!==undefined && !(post===3 && asset==='SOL') ?
      jump('post:'+post,updates[post].title,'Related update','feed')+linksto({...updates[post],flow:null}):'';
    const routes=asset?[asset,'swap','spot',...(asset==='SOL'?['perps']:[])]:updates[post]?.actions;
    return ['Market activity',`${eventCard(e,true)}<p>${note}</p>
      ${e.rows?title(wallet?'Net trades by wallet':e.pool?'Liquidity events':kind==='Trades'?'Pool trades · '+duration:'Pool snapshot',facts(e.rows)):''}
      ${previous?title('Previous hour',pressure(previous)):''}
      ${e.transfer?title('Separate transfer',`<p>${e.transfer}</p>`):''}
      ${e.pools?title('DEX pools · 24h turnover',e.pools.map(([k,name,amount])=>jump('token:'+k,name,amount+' · Open '+k,'compare')).join('')):''}
      <small class="ac-source">${scope}</small>
      ${actions(routes)}
      ${asset?jump('token:'+asset,instruments[asset].name+' · '+asset,'Token details and chart','compare'):''}${related}`];
  }
  // The two macro readings have independent coverage and observation dates.
  const etfDays=[['Nov 27',76],['Nov 30',-84],['Dec 1',-128],['Dec 2',46],['Dec 3',-140],['Dec 4',-95],['Dec 7',184]];
  function fundPlot(){
    return `<svg viewBox="0 0 82 40" aria-hidden="true"><path d="M0 20H82" stroke="var(--faint)"/>${etfDays.map(([,n],i)=>
      `<rect x="${2+i*11.7}" y="${20-Math.max(0,n/10)}" width="8" height="${Math.abs(n)/10}" rx="1" fill="var(--${n<0?'red':'green'})"/>`).join('')}</svg>`;
  }
  function gauge(){
    return `<svg viewBox="0 0 64 39" aria-hidden="true">
      <path d="M5 33a27 27 0 0 1 54 0" stroke="var(--line)" stroke-width="7" fill="none"/>
      ${['#ef476f','#f59e72','#ffd166','#71d6ac','#06d6a0'].map((color,i)=>`<path d="M5 33a27 27 0 0 1 54 0" stroke="${color}" pathLength="100" stroke-dasharray="18 100" stroke-dashoffset="-${i*20}" fill="none" stroke-width="7"/>`).join('')}
      <g transform="rotate(-21.6 32 33)"><path d="M29 33L32 10L35 33Z" fill="currentColor"/><circle cx="32" cy="33" r="4" fill="currentColor"/></g></svg>`;
  }
  function macroStrip(){
    return `<div class="ac-macro">
      ${button('macro:0','Crypto Fear and Greed, 38, fear',`${gauge()}<span><small>Fear & Greed</small><b>38 <em>Fear</em></b></span>`)}
      ${button('macro:1','US Bitcoin ETF flows, plus 184 million dollars, December 7',`${fundPlot()}<span><small>US BTC ETFs</small><b class="up">+$184M</b></span>`)}
    </div>`;
  }
  function macroDetail(i){
    if(i===0)return ['Fear & Greed',`<div class="ac-reading">${gauge()}<h1>38 · Fear</h1><p>Up 6 points since yesterday</p></div>
      ${facts([['Previous reading','32 · Fear'],['Scale','0 fear – 100 greed'],['Observed','Dec 8 · 00:00 UTC']])}
      <p>This daily sentiment index still sits in fear territory. It covers the wider crypto market.</p>
      <small>Sample data · Daily crypto sentiment index.</small>`];
    return ['US crypto ETF flows',`<div class="ac-reading">${fundPlot()}<h1 class="up">+$184M</h1><p>US spot Bitcoin ETFs · Dec 7</p>
      <small>Net flows · Seven US trading days</small></div>
      ${title('Dec 7 · US trading day',facts([['Bitcoin · final','+$184M'],['Ether · preliminary','−$21M'],['Solana','Awaiting report']]))}
      ${jump('post:7',updates[7].title,'Related update','feed')}
      ${title('Bitcoin · Net flows in USD',facts(etfDays.slice().reverse().map(([date,n])=>[date,(n>0?'+':'−')+'$'+Math.abs(n)+'M'])))}
      ${title('Dec 7 · Bitcoin by fund',facts([['IBIT','+$151M'],['FBTC','+$48M'],['Other funds','−$15M']]))}
      <small>Illustrative US trading reports. Weekends and holidays are excluded.</small>`];
  }
  function activityView(filter,period){
    const choices=filterLabels.map((n,i)=>`<button data-do="filter:${i}" aria-pressed="${filter===i}">${n}</button>`);
    return `<div class="ac"><div class="ac-heat">${heatmap(period)}</div>${macroStrip()}
      <div class="ac-filters"><div class="row">${choices.slice(0,4).join('')}
      <button data-do="more" aria-label="${filter>3?'Show all activity':'More activity filters'}" aria-expanded="${filter>3}">${icon('sliders',18)}</button></div>
      <div class="row" ${filter>3?'':'hidden'}>${choices.slice(4).join('')}</div></div>
      <div class="ac-stream">${activityEvents.filter(e=>!filter||e.kind===filterLabels[filter]).map(e=>eventCard(e)).join('')}</div>
      <div class="end">Sample activity · Dec 8, 14:00 UTC</div></div>`;
  }
  function linksto(u){
    return (u.story!=null?jump('story:'+u.story,stories[u.story].name,'Story timeline'):'')+
      (u.flow!=null?jump('flow:'+u.flow,flows[u.flow][3],'Activity','sliders'):'')+
      (u.event!=null?jump('event:'+u.event,events[u.event][2],dateLabel(events[u.event][0]),'calendar'):'');
  }
  function tabView(tab,filter,day,month,period) {
    if(tab===0)return `<div class="catch">${button('digest','Catch up on three updates',icon('rewind',17)+' 3 new since your visit') }${action('marker','Resume','arrow')}</div>
      ${updates.map((u,i)=>(i===3?'<div class="marker">Your last visit</div>':'')+update(i)).join('')}<div class="end">End of sample · Dec 6</div>`;
    if(tab===1)return mosaic();
    if(tab===2)return calendar(month,day);
    return activityView(filter,period);
  }

  const checkpoints=[0,24,30,48];
  function stamp(hour){
    return 'Dec '+(6+Math.floor((13+hour)/24))+' · '+String((13+hour)%24).padStart(2,'0')+':00 UTC';
  }
  function insight(hour){
    if(hour===0)return 'SOL starts at $61.39 on Orca.';
    if(hour<24)return 'SOL has closed above $60 every hour so far.';
    if(hour<30)return 'SOL held above $60 throughout the first day.';
    if(hour<45)return 'The first hourly close below $60 came at $59.83.';
    if(hour<48)return 'SOL briefly reclaimed $60 after a stretch of lower closes.';
    return 'Both recoveries above $60 reversed within an hour.';
  }
  function replay(hour){
    return `<article class="replay" aria-label="SOL price history">
      <div class="row"><strong class="pair">SOL / USDC · Orca</strong>${action('play','Replay','play')}</div>
      <div class="row"><strong class="stat">${money(closes[hour])}</strong><time>${stamp(hour)}</time></div>
      <div class="trace">${chart(hour)}</div>
      <input aria-label="Hourly close" type="range" min="0" max="48" value="${hour}" aria-valuetext="${stamp(hour)}, ${money(closes[hour])}">
      ${segment(checkpoints.map(h=>h?'+'+h+'h':'Start'),checkpoints.indexOf(hour),'hour',checkpoints)}
      <p class="insight">${insight(hour)}</p>
      <small>Hourly closes · Dec 6–8, 2026 · GeckoTerminal</small>
    </article>`;
  }
  const widgetNames=['Latest','Calendar','Activity'];
  function widget(){
    const i=prefs.widget;
    return `<p>Preview a MyBoon widget on your home screen. Tap it to open the related item.</p>
    ${segment(widgetNames,i,'widget')}
    <div class="wall">${button(['post:0','event:2','flow:0'][i],'Open widget item',`<div class="row"><img class="brand" src="../../apps/hybrid-expo/assets/branding/myboon-wordmark-header.png" alt="MyBoon"><small>${widgetNames[i]}</small></div>
      <h2>${[updates[0].title,events[2][2],flows[0][3]][i]}</h2><small>${['SOL / USDC · $59.93','Dec 9 · 19:00 UTC','63% sell volume · 1h'][i]}</small>`,'widget')}</div><p class="fine">Preview only. Your phone settings stay unchanged.</p>`;
  }
  const toggle=(key,label)=>`<button class="preference" role="switch" aria-checked="${prefs[key]}" data-do="pref:${key}">${label}<i></i></button>`;
  function detail(cmd,hour){
    const [kind,id,symbol]=cmd.split(':'),i=Number(id),u=updates[i];
    switch(kind){
      case 'digest':return ['Since your last visit',`<h1>3 new developments</h1><p>Solana lost $60 again, Jupiter changed how loans can be repaid and attention turned to the Fed’s projections.</p>
        ${[0,1,2].map(j=>jump('post:'+j,updates[j].title,ticker[updates[j].key]+' · '+updates[j].age,'feed')).join('')}
        ${action('marker','Resume where you left off','arrow')}`];
      case 'saved':return ['Saved updates',[...saved].reverse().map(j=>jump('post:'+j,updates[j].title,ticker[updates[j].key],'save')).join('')||'<p>Tap the bookmark on an update to keep it here.</p>'];
      case 'token':return tokenDetail(id,symbol===undefined?3:+symbol);
      case 'venue':return destination(id,symbol);
      case 'post':return ['Latest update',`<div class="row">${meta(u.key,u.age)}${star(i)}</div><h1>${u.title}</h1>
        ${u.body.map(p=>`<p>${p}</p>`).join('')}
        ${hasReplay(u)?replay(hour):''}
        ${actions(u.actions)}
        ${title('Continue exploring',linksto(u))}`];
      case 'story':return storyDetail(stories[i],i);
      case 'event':{
        const [d,t,name,k,f,prev,s,...changes]=events[i];
        return ['Calendar',`<div class="eyebrow">${dateLabel(d)} · ${t} UTC</div><h1>${name}</h1>
          ${f?`<article class="row">Estimate <b>${f}</b> Previous <b>${prev}</b></article>`:''}
          <button class="outline" data-do="notify:${i}">${icon('bell',18)}<span></span></button>
          ${changes.length?title('Last 3 releases · '+(k==='OIL'?'WTI':'BTC')+' 24h move',changes.map((p,j)=>`<div class="row release">${['Previous release','2 releases ago','3 releases ago'][j]}<b class="${+p>0?'up':'down'}">${p}%</b></div>`).join('')):''}
          ${jump('story:'+s,stories[s].name,'Related story')}<small>Sample event and price history</small>`];
      }
      case 'flow':return eventDetail(eventsById[i]);
      case 'insight':return eventDetail(observations[i]);
      case 'macro':return macroDetail(i);
      case 'coverage':return ['Solana heatmap',`<h1>What the tiles show</h1>
        <p>Each tile represents a Solana token. Its area shows trading volume in USD, and its color shows the price change over the selected interval.</p>
        <p>This example covers eight tokens. Each pool is counted once. Tap a token to see its 24-hour chart.</p>
        <small>Illustrative CoinGecko sample · Dec 8, 14:00 UTC. Macro readings and events have their own time windows.</small>`];
      case 'alerts':return ['Notifications',`${jump('settings','Notification settings','Alerts and home-screen widget','sliders')}
        ${title('Sample alerts',(prefs.updates?jump('post:0','SOL closed below $60','Update · See what happened next','rewind'):'')+
        (prefs.activity?jump('flow:0',flows[0][3],'Trading activity','sliders'):'')+(!prefs.updates&&!prefs.activity?'<p>No alerts enabled.</p>':''))}
        ${title('Event reminders',[...reminders].map(j=>jump('event:'+j,events[j][2],dateLabel(events[j][0]),'calendar')).join('')||'<p>Use the bell on any calendar event to add a reminder here.</p>')}`];
      case 'settings':return ['Feed settings',`${title('Notifications',toggle('updates','Story follow-ups')+toggle('activity','Unusual market activity'))}
        <p class="fine">Sample alerts only. No push notifications will be sent.</p>${jump('widgets','Home-screen widget',widgetNames[prefs.widget],'phone')}`];
      case 'widgets':return ['Home-screen widget',widget()];
    }
  }
  ui.innerHTML=`
    <div class="workspace">
      <header class="reviewbar">${reviewingActivity?'<strong>Activity</strong><small>Interactive mock · Sample data</small>':'<strong>Feed</strong><small>Final mock · Sample data</small>'}
        <div class="tools">${button('mode','Single phone',icon('phone',16)+'<span>Single view</span>','mode')}
        ${button('reset','Reset preview',icon('rewind',16)+'Reset')}
        <a href="index.html">Design index</a></div>
      </header>
      <div class="phones"></div>
    </div>`;
  const screens=[];
  function sync(){
    for(const btn of ui.querySelectorAll('[data-do^="save:"], [data-do^="notify:"]')){
      const [kind,id]=btn.dataset.do.split(':'),isSave=kind==='save';
      const on=(isSave?saved:reminders).has(+id);
      btn.setAttribute('aria-pressed',String(on));
      const label=isSave?(on?'Remove bookmark':'Save update'):(on?'Remove reminder':'Remind me');
      btn.setAttribute('aria-label',label);
      if(btn.querySelector('span')) btn.querySelector('span').textContent=label;
    }
  }
  function phone(start,index){
    const frame=document.createElement('div');
    frame.className='frame';
    frame.innerHTML=`<div class="phone">
      <div class="base"><div class="head">
        <img class="brand" src="../../apps/hybrid-expo/assets/branding/myboon-wordmark-header.png" alt="MyBoon">
        <small class="sample">Sample</small>
        <button class="newest" data-do="newest" hidden>${icon('up',16)} Latest</button>
        ${['save','bell'].map((name,j)=>button(['saved','alerts'][j],['Saved updates','Notifications'][j],icon(name),'icon')).join('')}
      </div><div class="tabs"></div>
      <div class="scroll" tabindex="0"></div>
      <nav>${button('home','Feed',icon('feed')+'Feed','current')}${['apps','wallet'].map(t=>button('nav:'+t,t==='apps'?'Apps':'Wallet',icon(t)+(t==='apps'?'Apps':'Wallet'))).join('')}</nav></div>
      <div class="shade" hidden><div class="sheet" role="dialog" aria-label="Feed detail"><div class="toolbar"></div><div class="body"></div></div></div>
      <div class="toast" role="status" hidden></div>
    </div>`;
    ui.querySelector('.phones').append(frame);
    const $=q=>frame.querySelector(q);
    const scroll=$('.scroll'),sheet=$('.shade'),body=$('.body');
    const offsets=[0,0,0,0], stack=[];
    let tab=start,filter=0,period=3,day=9,month=0,hour=48,focusBefore,timer;
    const key=(reviewingActivity?'activity-preview-':'tabs-final-')+index;
    const past=!reviewingActivity && read(key);
    if(past&&tabs[past.tab]){
      tab=past.tab;filter=past.filter;period=past.period??3;day=past.day;month=past.month;
      past.offsets.forEach((v,i)=>offsets[i]=v);
    }
    function remember(){
      offsets[tab]=scroll.scrollTop;
      if(!reviewingActivity)save(key,{tab,filter,period,day,month,offsets});
    }
    function updateShortcut(){
      $('.newest').hidden=tab!==0 || scroll.scrollTop<scroll.clientHeight*0.6;
    }
    function toast(text){
      clearTimeout(timer);
      $('.toast').textContent=text;
      $('.toast').hidden=false;
      timer=setTimeout(()=>$('.toast').hidden=true,1850);
    }
    function render(){
      $('.tabs').innerHTML=segment(tabs,tab,'tab');
      scroll.innerHTML=tabView(tab,filter,day,month,period);
      scroll.setAttribute('aria-label',tabs[tab]);
      scroll.scrollTop=offsets[tab];
      updateShortcut();
      sync();
    }
    function close(){
      stopPlayback();
      sheet.hidden=true;
      $('.base').inert=false;
      stack.length=0;
      body.replaceChildren();
      focusBefore?.focus({preventScroll:true});
    }
    function show(){
      $('.toast').hidden=true;
      stopPlayback();
      const item=stack.at(-1);
      hour=item?.hour??48;
      if(!item)return close();
      const [label,content]=detail(item.cmd,hour);
      $('.toolbar').innerHTML=`${stack.length>1?button('back','Back',icon('back'),'icon'):''}<strong>${label}</strong>${button('close','Close',icon('close'),'icon')}`;
      body.innerHTML=content;
      bindChart();
      sheet.hidden=false;
      $('.base').inert=true;
      $('.sheet').setAttribute('aria-label',label);
      sync();
      body.scrollTop=item.offset;
      $('.toolbar button').focus({preventScroll:true});
    }
    function place(el,gap=12){
      scroll.scrollTop+=el.getBoundingClientRect().top-scroll.getBoundingClientRect().top-gap;
    }
    function select(next){
      remember();
      if(next===tab)offsets[tab]=0;
      tab=next;
      render();
      $('.tabs [aria-pressed=true]').focus({preventScroll:true});
      remember();
    }
    function reset(){
      close();clearTimeout(timer);$('.toast').hidden=true;
      offsets.fill(0);tab=start;filter=0;period=3;month=0;day=9;hour=48;render();remember();preview();
    }
    let playback=null;
    function stopPlayback(){
      if(playback===null)return;
      clearInterval(playback);
      playback=null;
      labelPlayback();
    }
    function labelPlayback(){
      const btn=body.querySelector('[data-do="play"]');
      if(!btn)return;
      const label=playback!==null?'Pause':hour<48?'Play':'Replay';
      btn.setAttribute('aria-label',label);
      btn.innerHTML=label+icon(playback!==null?'pause':'play',16);
    }
    function changeHour(next){
      hour=next;
      stack.at(-1).hour=hour;
      const box=body.querySelector('.replay');
      const range=box.querySelector('input');
      range.value=hour;
      range.setAttribute('aria-valuetext',stamp(hour)+', '+money(closes[hour]));
      box.querySelector('.trace').innerHTML=chart(hour);
      box.querySelector('time').textContent=stamp(hour);
      box.querySelector('.stat').textContent=money(closes[hour]);
      box.querySelector('.insight').textContent=insight(hour);
      for(const btn of box.querySelectorAll('[data-do^="hour:"]')){
        btn.setAttribute('aria-pressed',String(btn.dataset.do==='hour:'+hour));
      }
      labelPlayback();
    }
    function play(){
      if(playback!==null)return stopPlayback();
      if(hour===48)changeHour(0);
      playback=setInterval(()=>{
        changeHour(hour+1);
        if(hour===48)stopPlayback();
      },200);
      labelPlayback();
    }
    function scrub(e){
      const bounds=e.currentTarget.getBoundingClientRect();
      const fraction=(e.clientX-bounds.left)/bounds.width;
      changeHour(Math.min(48,Math.max(0,Math.round((fraction*324-4)/6.55))));
    }
    function bindChart(){
      const trace=body.querySelector('.trace');
      if(!trace)return;
      labelPlayback();
      let startX;
      trace.addEventListener('pointerdown',e=>{
        if(!e.isPrimary||e.button!==0)return;
        startX=e.clientX;
        trace.setPointerCapture(e.pointerId);
      });
      trace.addEventListener('pointermove',e=>{
        if(!trace.hasPointerCapture(e.pointerId)||Math.abs(e.clientX-startX)<5)return;
        stopPlayback();
        scrub(e);
      });
      trace.addEventListener('pointerup',e=>{
        if(!trace.hasPointerCapture(e.pointerId))return;
        stopPlayback();
        scrub(e);
      });
      body.querySelector('.replay input').addEventListener('pointerdown',stopPlayback);
    }
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPlayback()});
    frame.addEventListener('input',e=>{
      if(e.target.type==='range'){stopPlayback();changeHour(+e.target.value)}
      if(e.target.type==='number')updateDraft(e.target.closest('.order'));

    });
    frame.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!sheet.hidden){stack.pop();show()}
    });
    frame.addEventListener('click',e=>{
      if(e.target===sheet)return close();
      const btn=e.target.closest('[data-do]');
      if(!btn)return;
      const cmd=btn.dataset.do,[kind,arg]=cmd.split(':'),i=Number(arg);
      switch(kind){
        case 'newest':scroll.scrollTop=0;scroll.focus({preventScroll:true});return;
        case 'home':return select(0);
        case 'nav':
          if(inFrame)parent.postMessage({t:'mb-nav',tab:arg},'*');
          else location.href=arg+'.html?proto&embed=1';
          return;
        case 'tab':return select(i);
        case 'close':return close();
        case 'back':stack.pop();return show();
        case 'period':
          period=i;
          $('.ac-heat').innerHTML=heatmap(period);
          $('.ac-periods [aria-pressed=true]').focus({preventScroll:true});
          remember();
          return;
        case 'more':{
          const extra=$('.ac-filters .row:last-child');
          if(filter>3 && !extra.hidden){
            $('.ac-filters [data-do="filter:0"]').click();
            return;
          }
          extra.hidden=!extra.hidden;
          btn.setAttribute('aria-expanded',String(!extra.hidden));
          return;
        }
        case 'filter':{
          const top=Math.min(scroll.scrollTop,$('.ac-macro').offsetTop+$('.ac-macro').offsetHeight+4-scroll.offsetTop);
          filter=i;offsets[tab]=top;render();remember();
          $('.ac-filters [aria-pressed=true]').focus({preventScroll:true});
          return;
        }
        case 'today':
        case 'month':
        case 'day':
          if(kind==='today'){month=0;day=8}
          else if(kind==='month'){month+=i;day=1}
          else day=i;
          offsets[tab]=0;render();remember();
          $('.month-grid [aria-pressed=true]').focus({preventScroll:true});
          return;
        case 'marker':
          if(!sheet.hidden)close();
          return place($('.marker'));
        case 'save':
        case 'notify':{
          const isSave=kind==='save',set=isSave?saved:reminders;
          if(set.has(i))set.delete(i);else set.add(i);
          save(isSave?'saved':'reminders',[...set]);sync();
          return toast(isSave?(set.has(i)?'Update saved':'Bookmark removed'):(set.has(i)?'Sample reminder added':'Reminder removed'));
        }
        case 'side':{
          const order=btn.closest('.order');
          order.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
          updateDraft(order);
          return;
        }
        case 'play':return play();
        case 'hour':stopPlayback();return changeHour(i);
        case 'pref':
          prefs[arg]=!prefs[arg];save('prefs',prefs);
          btn.setAttribute('aria-checked',String(prefs[arg]));return;
        case 'widget':prefs.widget=i;save('prefs',prefs);return show();
      }
      if(sheet.hidden)focusBefore=btn;
      else stack.at(-1).offset=body.scrollTop;
      stack.push({cmd,offset:0});
      show();
    });
    scroll.addEventListener('scroll',updateShortcut,{passive:true});
    scroll.addEventListener('scrollend',remember);
    window.addEventListener('pagehide',()=>{if(frame.clientWidth)remember()});
    function preview(){
      if(!reviewingActivity || !index || !frame.clientWidth || embedded)return;
      place(index===1?$('[data-id="flow-1"]'):$('.ac-filters'),index===1?$('.ac-filters').offsetHeight+10:0);
      remember();
      if(index===2){
        focusBefore=$('[data-do="flow:0"]');
        stack.push({cmd:'flow:0',offset:0});
        show();
        $('.toolbar button').blur();
      }
    }
    screens.push({reset,render});
    render();
    preview();
  }
  ui.querySelector('[data-do=reset]').onclick=()=>{
    if(reviewingActivity){screens.forEach(s=>s.reset());return}
    saved.clear();reminders.clear();prefs={updates:true,activity:false,widget:0};
    save('saved',[]);save('reminders',[]);save('prefs',prefs);
    screens.forEach(s=>s.reset());
  };
  ui.querySelector('.mode').onclick=e=>{
    const single=ui.querySelector('.workspace').classList.toggle('single');
    e.currentTarget.innerHTML=icon(single?'compare':'phone',16)+(single?'Compare':'Single view');
    e.currentTarget.setAttribute('aria-label',single?'Compare':'Single phone');
    if(!single)screens.slice(1).forEach(s=>s.render());
  };
  (embedded?[reviewingActivity?3:0]:reviewingActivity?[3,3,3]:[0,1,3]).forEach(phone);
  if(inFrame)parent.postMessage({t:'mb-size',h:844},'*');
})();
