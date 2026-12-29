// Stories, Calendar and Activity use linked illustrative data from December 2026.
if (page === 'Feed') {
  phone.classList.add('explore');
  sheet.classList.add('body');
  const glyphs = {
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v2"/>',
    compass:'<circle cx="12" cy="12" r="9"/><path d="m16 8-3 5-5 3 3-5z"/>',
    next:'<path d="m9 6 6 6-6 6"/>', back:'<path d="M20 12H4m7-7-7 7 7 7"/>',
    feed:icons.feed,
    story:'<circle cx="6" cy="5" r="2"/><path d="M6 7v10M10 5h11M10 12h8M10 19h11"/><circle cx="6" cy="19" r="2"/>',
    compare:'<path d="M2 4h5v16H2zM10 4h4v16h-4zM17 4h5v16h-5z"/>',
    sliders:'<path d="M4 7h4m4 0h8M4 17h8m4 0h4"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/>',
    bank:'<path d="M2 9 12 3l10 6H2zM5 12v5m5-5v5m4-5v5m5-5v5M3 20h18"/>',
    ship:'<path d="m3 13 9-3 9 3-3 6H6zM7 11V6h10v5M12 6V3M4 22h16"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5M17 3v5M3 11h18"/>',
  };
  const icon = (name, size=20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`;
  const button = (action,label,body,cls='') => `<button class="${cls}" data-do="${action}" aria-label="${label}">${body}</button>`;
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
    [15,'13:30','US inflation rate','FED','2.9%','3.0%',0,'-1.2','+0.6','+1.8'],
    [18,'05:00','Inflation Rate YoY (Nov)','JPY','2.4%','2.5%'],
    [18,'08:30','BoJ Interest Rate Decision','JPY','1.5%','1.5%'],
    [18,'12:30','Retail Sales Ex Fuel MoM (Nov)','GBP','-0.5%','0.9%'],
    [18,'12:30','Retail Sales Ex Fuel YoY (Nov)','GBP','2.6%','2.5%'],
    [18,'12:30','Retail Sales MoM (Nov)','GBP','-0.3%','0.7%'],
    [18,'12:30','Retail Sales YoY (Nov)','GBP','2.4%','2.3%'],
    [18,'19:00','Retail Sales Ex Autos MoM (Oct)','CAD','-0.9%','1%'],
    [18,'19:00','Retail Sales MoM (Nov)','CAD'],
    [18,'19:00','Retail Sales YoY (Oct)','CAD','5.8%','7.5%'],
    ['CCL','$0.22'],['DRI','$2.26'],['HERE','$121.26M'],['WGO','$0.33']
  ].map(row => row.length===2 ? [18,'Time unconfirmed',row[0]+' earnings',row[0],row[1]] : row);
  const flows = [
    ['SOL','Trades','4m','SOL sellers outpace buyers on Orca','SOL/USDC on Orca','$2.8M','Sell volume','63% of volume came from sellers in the last hour. The previous hour was nearly even.',0,63],
    ['JUP','Wallets','11m','Three tracked wallets bought JUP','3 Solana wallets','+$420K','Net purchases','All three increased their JUP balances. One also transferred tokens to a second wallet.',1],
    ['MET','Liquidity','23m','Liquidity builds in a Meteora pool','SOL/USDC on Meteora','+$1.2M','Net liquidity','Deposits exceeded withdrawals across the last 30 minutes.',3],
    ['ETH','Liquidity','42m','One LP withdraws from ETH/USDC','ETH/USDC on Orca','−$860K','Net liquidity','One position accounts for most of the withdrawal. Its next destination is unknown.',5],
    ['SOL','Wallets','1h','Two wallets trim SOL holdings','2 Solana wallets','−$680K','Net sales','These are observed swaps only. The same wallets may hold SOL elsewhere.',0],
    ['JUP','Trades','2h','Buying picks up in JUP/USDC','JUP/USDC on Orca','$1.6M','Buy volume','Buyers accounted for 72% of volume in this pool over the last hour.',1,28],
    ['SOL','Liquidity','3h','New deposits deepen a SOL pool','SOL/USDC on Orca','+$920K','Net liquidity','Liquidity increased in this pair while SOL traded close to $60.',0]
  ];
  const closes=[61.3934,60.7168,60.9712,61.6806,62.2862,61.9349,61.5604,61.9423,62.1618,61.6083,60.4919,61.2262,60.8354,60.9341,61.555,61.3928,61.7092,61.1942,61.7787,61.6534,62.7257,62.8128,62.1612,62.1404,61.4389,60.9042,61.0457,61.6112,60.0535,60.1469,59.8284,59.7012,59.5731,59.319,59.2604,59.2451,58.9843,59.0784,59.2237,59.3878,59.5831,59.8715,59.9867,59.5245,59.9013,60.1536,59.8809,60.2588,59.9303];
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
    return `<section class="act"><h3>Take action on ${symbol}</h3><div class="destinations">
      ${routes.map(route=>{
        const v=venues[route];
        return button('venue:'+route+':'+symbol,v.app+' '+v.label+' for '+symbol,
          `<img src="${assets+v.icon}" alt=""><strong>${v.label}</strong><small>${v.app}</small>`,'dest');
      }).join('')}</div></section>`;
  }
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
  // Trading volume in millions of dollars and percentage change. Frozen sample.
  const trending=[
    ['CLAUDIA',3.2,22.20],['AgenC',2.9,-25.35],['USELESS',2.3,8.21],['Ollie',2.2,108.28],
    ['PINO',2.1,-7.26],['SAKURA',2,594.70],['George',1.7,-70.06],['LAURA',1.6,169.29],
    ['TWO',1.4,-15.16],['SKYNET',1.4,0.21],['katakana',1.2,71.37],['BROK',1.1,-35.24],
    ['SI',.6352,7],['Blanda',.5306,-51.28],['DMR',.4757,-14.91],['NOAH',.4578,-2.59],
    ['Achi',.4267,-29.53],['Punch',.3728,-20.84],['DRKT',.0854,-50.42],['DOOM',.0654,-48.33]
  ];
  const turnover=n=>'$'+(n<1?(n*1000).toFixed(1)+'K':n.toFixed(1)+'M');
  let showRanks=false;
  function heatmap(period){
    const rows=period===3?trending:heatColumns.flat().map(k=>{
      const {volume,delta}=observation(k,period);
      return [k,volume,delta];
    }).sort((a,b)=>b[1]-a[1]);
    const tile=([name,volume,delta],i)=>{
      const cmd=period===3?'trend:'+i:'token:'+name+':'+period;
      const move=(delta>0?'+':'')+delta.toFixed(2)+'%',amount=turnover(volume);
      const label=`${name} ${move}, ${amount} volume in ${windows[period]}`;
      if(showRanks)return button(cmd,label,`<small>${i+1}</small><strong>${name}</strong><span>${amount}<small class="${signClass(delta)}">${move}</small></span>${icon('next',12)}`);
      return `<button class="heat-token ${signClass(delta)}" data-do="${cmd}" aria-label="${label}" style="flex:${volume}"><strong>${name}</strong><span>${move}</span></button>`;
    };
    const sum=items=>items.reduce((n,row)=>n+row[1],0);
    const column=(start,split,end)=>{
      const band=(a,b)=>`<div style="flex:${sum(rows.slice(a,b))}">${rows.slice(a,b).map((r,i)=>tile(r,a+i)).join('')}</div>`;
      return `<div style="flex:${sum(rows.slice(start,end))}">${band(start,split)}${band(split,end)}</div>`;
    };
    const count=`${rows.length} trending tokens`,size=windows[period]+' volume';
    return `<div class="row ac-heading"><h2>Solana heatmap</h2>
      <div class="ac-periods" role="group" aria-label="Heatmap interval">${windows.map((w,i)=>
        `<button data-do="period:${i}" aria-pressed="${i===period}">${w}</button>`).join('')}</div></div>
      ${showRanks?'':`<div class="heatmap ac-map">${column(0,1,3)}${column(3,5,8)}</div>`}
      <div class="row ac-legend"><small>${showRanks?`${count} by ${size}<br>Price change`:`${rows.length>8?'Top 8 of ':''}${count}<br>Size shows ${size}<br>Color shows price change`} (top pool)</small>
        <button data-do="heat-view">${showRanks?'Show map':'View list'}</button></div>
      ${showRanks?`<div class="ac-ranks">${rows.map(tile).join('')}</div>`:''}
      <time>12:39 PM</time>`;
  }
  function trendDetail(i){
    const [name,volume,delta]=trending[i];
    const katakana=name==='katakana';
    return ['Solana token',`<h1>${katakana?'Air Katakana ('+name+')':name}</h1>
      ${facts([...(katakana?[['Price','$0.0000355071'],['Liquidity','$6,653.75']]:[]),
        ['24h volume',turnover(volume)],['24h price change',(delta>0?'+':'')+delta.toFixed(2)+'%']])}
      <article><strong>Price history</strong><p>USD price over 24 hours</p>
        <div class="token-price">${line(katakana?[3,12,4,2,1,0,.2,.1,.1]:[0,delta*.3,delta*.25,delta*.62,delta*.49,delta])}</div>
        <small>Sample chart with partial coverage</small></article>
      <article>${['Holder trend','Ownership concentration','Top traders','Liquidity pools','Safety checks'].map(label=>`<details><summary>${label}</summary><small>No ${label.toLowerCase()} data in this sample.</small></details>`).join('')}</article>
      <small>Powered by CoinGecko API</small>`,true];
  }
  function tokenDetail(key,period=3){
    const t=instruments[key],series=points(key),pct=changePct(series);
    const {amount,delta}=observation(key,period);
    return ['Solana token',`<div class="row"><h2>${t.name}</h2><span class="eyebrow">${key} / USD</span></div>
      ${period!==3?`<p class="fine">${windows[period]} change ${signed(delta)}<br>Volume ${amount}</p>`:''}
      <article class="token-price"><div class="row"><b class="stat">${fmtPrice(t.price)}</b><span class="num ${signClass(pct)}">${signed(pct)} over 24h</span></div>
      <div class="${signClass(pct)}">${line(series)}</div>
      <div class="row"><small>${fmtPrice(series[0])} 24h ago</small><small>Latest</small></div></article>
      <div class="figures">${[['24h volume','$'+t.vol+'M'],['Market cap',t.cap],['Liquidity',t.liq]].map(([label,val])=>`<div><small>${label}</small><b>${val}</b></div>`).join('')}</div>
      ${actions(key==='SOL'?['SOL','swap','spot','perps']:[key,'swap','spot'])}
      ${activityEvents.filter(e=>e.asset===key).slice(0,2).map(e=>jump(e.cmd,e.headline,e.kind+', '+e.age+' ago','sliders')).join('')}
      ${t.post!=null?jump('post:'+t.post,updates[t.post].title,'Related update','feed'):''}
      ${t.post!=null?linksto({...updates[t.post],flow:null}):''}`];
  }
  const dateLabel = day=>new Date(Date.UTC(2026,11,day)).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});
  const jump=(cmd,title,sub='',mark='story')=>button(cmd,title,`${icon(mark)}<span>${title}<small>${sub}</small></span>${icon('next',16)}`,'jump');
  const meta=(key,time)=>`<div class="meta">${logo(key)}<strong>${ticker[key]}</strong><time>${time}</time></div>`;
  const title=(label,content)=>`<section><h3>${label}</h3>${content}</section>`;
  const press=(cmd,label,body)=>button(cmd,label,body,'open');
  // Calendar and Activity still link to the original example stories.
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
  let unavailable=query.get('scenario')==='error';
  // Same ranked page and score-gap rules as the compact mobile replay.
  // Negative spans occupy two rows. Never reorder the stories to fill space.
  function pairWidths(i){
    const gap=feedDec22[i].score-feedDec22[i+1].score;
    return gap>9?[8,4]:gap>3?[7,5]:[6,6];
  }
  const spans=[-7,-5,...pairWidths(2),4,4,4,-7,5,5,...pairWidths(10),8,4,4,4,4,7,5,5,7,4,4,4,6,6,4,4,4,12];
  const shortNames={
    'Commodity Futures Trading Commission':'CFTC','BitMine Immersion Technologies':'BitMine',
    'Intel Corporation':'Intel','US spot Bitcoin ETFs':'US BTC ETFs','Zhipu (02513.HK)':'Zhipu',
    'Canton Network':'Canton','Ondo Finance':'Ondo','DATA Network':'DATA'
  };
  // Short tile copy only. The sheet and accessibility label retain the replay headline.
  const leads={
    Zcash:'ZEC jumps after Anthropic research',
    Starknet:'Vote on merged mining with Bitcoin',
    Ethereum:'75,000 validators to test quantum security'
  };
  const safeText=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const updateCount=r=>r.more.length ? `${r.more.length+1} updates` : '1 update';
  function dailyMove(closes){
    const change=changePct(closes);
    return (change>0?'+':change<0?'−':'')+Math.abs(change).toFixed(2)+'%';
  }
  function mosaic(){
    if(unavailable)return `<div class="story-error"><h2>Stories unavailable</h2>${button('retry','Try again','Try again','retry')}</div>`;
    const tiles=feedDec22.map((r,i)=>{
      const span=spans[i], width=Math.abs(span), tall=span<0;
      const symbol=r.perp?.split(':').pop();
      const metric=r.closes ? `${symbol} ${dailyMove(r.closes)} over 24 hours` : updateCount(r);
      const label=safeText(`${r.name}, ${r.title}, ${metric}, ${r.time} UTC`);
      const stats=r.closes
        ? `<span class="move ${signClass(changePct(r.closes))}"><span>${symbol}</span> <b>${dailyMove(r.closes)}</b>${width>=5?line(r.closes,true):''}</span>`
        : `<span class="story-stats">${updateCount(r)} <time>${r.time}</time></span>`;
      return `<button class="tile${tall?' tall':''}${width===4?' slim':''}" data-do="developing:${i}" aria-label="${label}" style="grid-column:span ${width}">
        <strong>${safeText(shortNames[r.name]||r.name)}</strong>
        ${tall?`<span class="excerpt">${leads[r.name]}</span>`:''}
        ${stats}</button>`;
    });
    return `<div class="mosaic">${tiles.join('')}</div>`;
  }
  // Optional comparison in this same mock. Report copy is a proposed edit of the
  // six replay items, not a transcript of the historical Latest publications.
  const zecReports={
    '22:32': ['ZEC rally passes 33% after Anthropic’s research',
      'Anthropic highlighted the complexity of Zcash’s cryptography. By 22:32, reports put ZEC’s daily gain above 33%.',
      'ZEC had already climbed from $596.56 to $658.58 in the hour before the first rally report. How much the research contributed is unclear.'],
    '21:56': ['ZEC gains 29% in two hours as Bitcoin rises 5%',
      'Both assets rebounded, but ZEC gained 24 percentage points more than Bitcoin over the reported two hours.',
      'A broad recovery explains some of the backdrop. It doesn’t establish why ZEC moved so much further.'],
    '21:02': ['Teams propose a January 12 pause on Sapling withdrawals',
      'The proposed soft fork would pause withdrawals from the Sapling shielded pool until a recovery circuit is available.',
      'January 12 is the proposed date. The report does not establish that the change has been adopted.'],
    '20:57': ['ZEC rally reaches 17%',
      'A second report put the move at 17% after Anthropic discussed Zcash’s cryptographic design.',
      'This extends the move first reported at 20:20. It isn’t a separate 17% gain.'],
    '20:20': ['ZEC jumps more than 15% after a research note',
      'The first rally report described a brief jump after research on Zcash appeared.',
      'The report gives the sequence of events. It does not establish what drove the buying.'],
    '03:14': ['Large holders deposit about 28,000 ZEC on Binance',
      'Large wallets moved more ZEC onto Binance, continuing a run of exchange inflows.',
      'Deposits make tokens available for trading. They don’t confirm a sale.']
  };
  // Illustrative related assets for this interaction, not live venue mappings.
  const storyAssets=[
    {symbol:'ZEC',perp:'ZEC',label:'Zcash'},
    {symbol:'BTC',perp:'BTC',label:'Bitcoin'},
    {symbol:'ANT',perp:'xyz:ANT',label:'Anthropic'}
  ];
  function storyQuote(asset){
    const {closes}=feedDec22.find(item=>item.perp===asset.perp);
    const tone=signClass(changePct(closes));
    const price=closes.at(-1).toLocaleString('en-US',{style:'currency',currency:'USD'});
    return `<div class="row"><span class="caption">${asset.label} perpetual</span><span class="caption">24h change</span></div>
      <div class="row quotes"><strong>${price}</strong><b class="${tone}">${dailyMove(closes)}</b></div>
      <div class="${tone}">${line(closes)}</div>
      <div class="row credit"><span>Hyperliquid</span><time>22 Dec 2026 at 23:00 UTC</time></div>`;
  }
  function mergedZcash(r){
    const rows=[[r.time,r.title],...r.more];
    const btc=feedDec22.find(item=>item.perp==='BTC');
    const change=changePct(r.closes),gap=change-changePct(btc.closes);
    const fmt=n=>'$'+n.toFixed(2);
    const report=([time,headline],index)=>{
      const [title,intro,context]=zecReports[time];
      // Each close is on the hour, starting at 23:00 UTC on the prior day.
      const hour=Number(time.slice(0,2));
      return `<details class="dispatch" ${index===0?'open':''}>
        <summary><span class="row"><time>${time} UTC</time>${icon('next',16)}</span>
          <strong>${title}</strong></summary>
        <p>${intro}</p><p>${context}</p>
        <details class="evidence"><summary>View evidence</summary>
          <p>${safeText(headline)}</p>
          <div class="row"><span>Last hourly close before this report</span><b>${fmt(r.closes[hour+1])}</b></div>
          <small>Hyperliquid ZEC perpetual at ${time.slice(0,2)}:00 UTC</small>
        </details></details>`;
    };
    return ['Zcash',`<div class="zcash-story">
      <div class="row story-head"><h1>Zcash</h1></div>
      <div class="segments asset-switch" role="group" aria-label="Chart asset">
        ${storyAssets.map((a,n)=>`<button data-do="chart-asset:${n}" aria-pressed="${n===0}" aria-controls="story-quote">${a.symbol}</button>`).join('')}
      </div>
      <article class="day-market">
        <div id="story-quote" aria-live="polite">${storyQuote(storyAssets[0])}</div>
        <details class="benchmark"><summary>Bitcoin gained ${dailyMove(btc.closes).slice(1)} over the same day</summary>
          <p>ZEC finished ${gap.toFixed(2)} percentage points ahead of BTC. Both figures use Hyperliquid perpetuals over the 24 hours ending at 23:00 UTC. The report below quotes a different snapshot.</p>
        </details>
      </article>
      <div class="row day-label"><h2>December 22</h2><span class="caption">${updateCount(r)}</span></div>
      ${rows.map(report).join('')}
    </div>
    <div class="action-dock" role="group" aria-label="Take action">
      <h2>Take action</h2>
      <div class="row">
        <button data-do="preview:phoenix">${launcherMark('Phoenix')}<span>Phoenix<small>ZEC perps</small></span></button>
        <button data-do="preview:polymarket">${launcherMark('Polymarket')}<span>Polymarket<small>Browse markets</small></span></button>
      </div>
    </div>`,true];
  }
  function developingDetail(i){
    const r=feedDec22[i],name=safeText(r.name);
    if(query.get('detail')!=='current' && r.perp==='ZEC')return mergedZcash(r);
    return ['Story',`<div class="row eyebrow">22 Dec 2026<time>${r.time} UTC</time></div>
      <h1>${name}</h1><p>${safeText(r.title)}</p>
      ${r.closes?`<article class="story-market"><div class="row"><strong>${r.perp}</strong><span class="num ${signClass(changePct(r.closes))}">${dailyMove(r.closes)} over 24h</span></div>
        <div class="${signClass(changePct(r.closes))}">${line(r.closes)}</div>
        <small>Hyperliquid perpetual at 23:00 UTC</small></article>`:''}
      ${r.more.length?`<h2>Other updates on Dec 22</h2>${r.more.map(([time,text])=>`<div class="beat"><time>${time} UTC</time><p>${safeText(text)}</p></div>`).join('')}`:''}`,true];
  }
  function storyDetail(s,i){
    const topic=topics.find(t=>t.id===i),post=updates[s.post];
    const market=topic.market||topic.name;
    const move=topic.unit?topic.change+' '+topic.unit:signed(topic.change);
    return ['Developing story',`<div class="row"><span class="eyebrow">${s.tag}</span><span class="eyebrow">${s.events.length} updates</span><time>${s.events[0][0]}</time></div>
      <h1>${s.name}</h1><p>${s.summary||post.body[0]}</p>
      <article class="story-market"><div class="row"><strong>${market}</strong><span class="num ${signClass(topic.change)}">${move} over 24h</span></div>
        ${topic.series?`<div class="${signClass(topic.change)}">${line(topic.series)}</div>`:''}</article>
      ${actions(s.actions??post.actions)}
      ${title('How it unfolded',s.events.map(([date,text])=>`<div class="beat"><time>${date}</time><p>${text}</p></div>`).join(''))}
      ${jump('post:'+s.post,'Read the related update',ticker[post.key],'feed')}
      ${linksto({...post,story:null})}`];
  }
  const dateFor=(offset,day)=>new Date(Date.UTC(2026,11+offset,day));
  function calendar(offset,day){
    const month=dateFor(offset,1),count=dateFor(offset+1,0).getUTCDate();
    const monthName=dateFor(offset,day).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
    const ids=d=>offset===0?events.flatMap((e,i)=>e[0]===d?[i]:[]):[];
    const selected=ids(day);
    const cells=Array.from({length:count},(_,i)=>{
      const d=i+1,n=ids(d).length;
      return `<button class="${!offset && d===18?'current-day':''}" data-do="day:${d}" aria-pressed="${day===d}" aria-label="${dateFor(offset,d).toLocaleDateString('en-GB',{dateStyle:'long',timeZone:'UTC'})}, ${n} events" ${i===0?`style="grid-column:${(month.getUTCDay()+6)%7+1}"`:''}>
        ${d}<span class="dots">${n?'<i></i>':''}</span></button>`;
    }).join('');
    return `<div class="row month"><h2>${monthName}</h2><div>
      ${button('month:-1','Previous month',icon('next',16),'icon prev')}
      ${button('today','Return to December 18','Today','today')}
      ${button('month:1','Next month',icon('next',16),'icon')}</div></div>
      <div class="month-grid">${[...'MTWTFSS'].map(d=>`<small>${d}</small>`).join('')}${cells}</div>
      <div class="row section-head agenda"><h2>${dateFor(offset,day).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',timeZone:'UTC'})}</h2><small>${selected.length} event${selected.length===1?'':'s'}</small></div>
      ${selected.map(eventRow).join('')||'<p class="fine">No events in this sample for this date.</p>'}`;
  }
  function eventStats([day,time,name,key,estimate,value]){
    if(time==='Time unconfirmed')return `${key==='HERE'?'Revenue':'EPS'} estimate <b>${estimate}</b>`;
    if(!estimate)return '';
    return key==='JPY'?`Actual <b>${value}</b>　 Consensus <b>${estimate}</b>`:
      `Consensus <b>${estimate}</b>　 Previous <b>${value}</b>`;
  }
  function eventRow(i){
    const [day,t,name,key]=events[i];
    const impact=key==='OIL'?'Medium':'High',stats=eventStats(events[i]);
    return `<article class="event">${press('event:'+i,name,`
      <div class="row"><small class="eyebrow">${t} <span>${day===18?key:'USD'}</span></small>
        ${t==='Time unconfirmed'?'':`<small class="impact">${impact} impact <b>${impact==='High'?'▪▪▪':'▪▪▫'}</b></small>`}</div>
      <h2>${name}</h2>${stats?`<p>${stats}</p>`:''}`)}</article>`;
  }
  const filterLabels=['All','Trades','Wallets','Liquidity','Discovery','Sectors','Macro'];
  const evidence=[
    {asset:'SOL',window:'1h',rows:[['Buy volume','$1.64M'],['Sell volume','$2.80M'],['Trades','1,482']],previous:51},
    {asset:'JUP',window:'1h',rows:[['7xQk…3JTn','+$215K'],['B73e…paW6','+$130K'],['9aXZ…21Xk','+$75K']],transfer:'7xQk…3JTn sent 12,000 JUP to another address.'},
    {asset:'SOL',window:'30m',rows:[['Added','$1.86M'],['Removed','$660K']],pool:'Meteora DAMM v2'},
    {window:'15m',rows:[['Removed','$860K'],['Position','9kTh…pT58']],pool:'Orca Whirlpool'},
    {asset:'SOL',window:'1h',rows:[['Pr1t…82bz','−$390K'],['6xDA…Fqp2','−$290K']]},
    {asset:'JUP',window:'1h',rows:[['Buy volume','$1.60M'],['Sell volume','$622K'],['Trades','853']],previous:49},
    {asset:'SOL',window:'1h',rows:[['Added','$1.2M'],['Removed','$280K']],pool:'Orca Whirlpool'}
  ];
  const observations=[
    {kind:'Discovery',tag:'Search interest',asset:'BONK',age:'16m',headline:'BONK leads Solana pool searches',
      where:'BONK/SOL on Raydium',number:'#1',metric:'Search rank',secondary:'$8.4M traded in 24h',
      note:'This pool tops the search sample. Its $8.4M in trading volume includes both buys and sells. Search rank alone cannot tell us how much money came in.',
      rows:[['Search rank at 13:44 UTC','#1'],['24h turnover','$8.4M'],['Liquidity','$2.1M'],['Pool age','2 years']]},
    {kind:'Sectors',tag:'Sectors',age:'just now',headline:'DeFi leads turnover in the Solana sample',where:'17 Solana pools over 24h',number:'$21.7M',metric:'DeFi turnover',
      note:'Each pool counts once, even if it appears in multiple categories.',
      sectors:[['DeFi',21.7],['AI',7.3],['Memecoins',.5895]]},
    {kind:'Discovery',tag:'Trending pool',asset:'RAY',age:'36m',headline:'RAY/SOL tops the trending pool list',
      where:'Raydium on Solana',number:'$31M',metric:'24h turnover',secondary:'$4.2M liquidity',
      note:'This is the highest-ranked pool in the Solana trending sample. The trending list and search ranking use different signals.',
      rows:[['Trending rank at 13:24 UTC','#1'],['Pool age','8 months'],['Liquidity','$4.2M'],['24h turnover','$31M']]},
    {kind:'Discovery',tag:'New pool',asset:'JTO',age:'52m',headline:'A new JTO/USDC pool opens on Orca',
      where:'Orca on Solana',number:'$340K',metric:'Liquidity',secondary:'$76K traded since open',
      note:'The pool opened today. JTO was already trading in other pools.',
      rows:[['Created','Dec 8 at 13:08 UTC'],['Pool age at 14:00 UTC','52m'],['Liquidity','$340K'],['Turnover since open','$76K']]},
    {kind:'Macro',tag:'US ETFs',age:'11h',headline:'US Bitcoin ETFs return to net inflows',where:'Final figures for Dec 7',number:'+$184M',metric:'Net flow',cmd:'macro:1'},
    {kind:'Macro',tag:'Sentiment',age:'14h',headline:'Crypto sentiment shows extreme fear',where:'Crypto Fear & Greed on Dec 18',number:'15',metric:'Extreme fear',cmd:'macro:0'}
  ];
  const eventsById=flows.map(([key,kind,age,headline,where,number,metric,note,post,sell],i)=>({
    key,kind,age,headline,where,number,metric,note,post,sell,cmd:'flow:'+i,...evidence[i]
  }));
  const activityEvents=[
    observations[1],...eventsById.slice(0,2),observations[0],eventsById[2],observations[2],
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
    return `<div class="ac-sectors">${sectors.map(([k,n])=>`<div><span>${k}</span><i style="width:${100*n/sectors[0][1]}%"></i><b>${turnover(n)}</b></div>`).join('')}</div>`;
  }
  function eventCard(e,detail=false){
    const {key,kind,age,headline,where,number,metric,sell,cmd}=e;
    const tone=number.startsWith('−')||sell>50?'down':number.startsWith('+')||sell?'up':'';
    const badge=key?logo(key):`<span class="coin">${icon(({Sectors:'compare',Macro:'bank'})[kind]||'compass',17)}</span>`;
    const content=`<div class="ac-byline">${badge}<strong>${e.tag||kind}</strong><time>${age==="just now"?age:age+" ago"}</time>${detail?'':icon('next',16)}</div>
      <h2>${headline}</h2><small>${where}${e.window?' over '+e.window:''}</small>
      ${sell?pressure(sell):e.sectors?sectorChart(e.sectors):''}
      ${e.sectors?'':`<div class="ac-number"><b class="${tone}">${number}</b><small>${metric}</small>${e.secondary?`<small>${e.secondary}</small>`:''}</div>`}`;
    return `<article class="ac-event" data-id="${cmd.replace(':','-')}">${detail?content:press(cmd,headline,content)}</article>`;
  }
  function eventDetail(e){
    const {asset,kind,note,post,previous,window:duration}=e;
    const wallet=kind==='Wallets';
    const scope=wallet?'Public wallet sample from holder and trader lists. Net swaps exclude transfers. This sample covers only selected addresses.':
      e.pool?e.pool+'. Only deposits and withdrawals in this pool are counted.':
      kind==='Trades'?'Only classified swaps in this pool count toward the split.':
      e.sectors?'Totals cover the sampled Solana pools over 24 hours.':
      'Solana pools only. Rank and turnover are separate observations.';
    const related=post!==undefined && !(post===3 && asset==='SOL') ?
      jump('post:'+post,updates[post].title,'Related update','feed')+linksto({...updates[post],flow:null}):'';
    const routes=asset?[asset,'swap','spot',...(asset==='SOL'?['perps']:[])]:updates[post]?.actions;
    return ['Market activity',`${eventCard(e,true)}<p>${note}</p>
      ${e.rows?title(wallet?'Net trades by wallet':e.pool?'Liquidity events':kind==='Trades'?'Pool trades over '+duration:'Pool snapshot',facts(e.rows)):''}
      ${previous?title('Previous hour',pressure(previous)):''}
      ${e.transfer?title('Separate transfer',`<p>${e.transfer}</p>`):''}
      ${e.pools?title('24h turnover by DEX pool',e.pools.map(([k,name,amount])=>jump('token:'+k,name,amount+' traded in '+k,'compare')).join('')):''}
      <small class="ac-source">${scope}</small>
      ${actions(routes)}
      ${asset?jump('token:'+asset,instruments[asset].name+' ('+asset+')','Token details and chart','compare'):''}${related}`];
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
      <g transform="rotate(-63 32 33)"><path d="M29 33L32 10L35 33Z" fill="currentColor"/><circle cx="32" cy="33" r="4" fill="currentColor"/></g></svg>`;
  }
  function macroStrip(){
    return `<div class="ac-macro">
      ${button('macro:0','Crypto Fear and Greed, 15, extreme fear',`${gauge()}<span><small>Fear & Greed</small><b>15 <em>Extreme fear</em></b></span>`)}
    </div><div class="credit">Powered by CoinGecko API</div>`;
  }
  function macroDetail(i){
    if(i===0)return ['Fear & Greed',`<div class="ac-reading">${gauge()}<h1>15</h1><p>Extreme fear</p></div>
      ${facts([['Scale','0 fear – 100 greed'],['Observed','Dec 18']])}
      <p>This daily sentiment index still sits in fear territory. It covers the wider crypto market.</p>
      <small>Sample daily crypto sentiment index.</small>`];
    return ['US crypto ETF flows',`<div class="ac-reading">${fundPlot()}<h1 class="up">+$184M</h1><p>US spot Bitcoin ETFs on Dec 7</p>
      <small>Net flows over seven US trading days</small></div>
      ${title('US trading day on Dec 7',facts([['Bitcoin (final)','+$184M'],['Ether (preliminary)','−$21M'],['Solana','Awaiting report']]))}
      ${jump('post:7',updates[7].title,'Related update','feed')}
      ${title('Bitcoin net flows in USD',facts(etfDays.slice().reverse().map(([date,n])=>[date,(n>0?'+':'−')+'$'+Math.abs(n)+'M'])))}
      ${title('Bitcoin by fund on Dec 7',facts([['IBIT','+$151M'],['FBTC','+$48M'],['Other funds','−$15M']]))}
      <small>Illustrative US trading reports. Weekends and holidays are excluded.</small>`];
  }
  function activityView(filter,period){
    const choices=filterLabels.map((n,i)=>`<button data-do="filter:${i}" aria-pressed="${filter===i}">${n}</button>`);
    return `<div class="ac"><div class="ac-heat">${heatmap(period)}</div>${macroStrip()}
      <div class="ac-filters"><div class="row">${choices.slice(0,4).join('')}
      <button data-do="more" aria-label="${filter>3?'Show all activity':'More activity filters'}" aria-expanded="${filter>3}">${icon('sliders',18)}</button></div>
      <div class="row" ${filter>3?'':'hidden'}>${choices.slice(4).join('')}</div></div>
      <div class="ac-stream"><small class="coverage">Partial coverage</small>${activityEvents.filter(e=>!filter||e.kind===filterLabels[filter]).map(e=>eventCard(e)).join('')}</div>
      <div class="end">Sample activity</div></div>`;
  }
  function linksto(u){
    return (u.story!=null?jump('story:'+u.story,stories[u.story].name,'Story timeline'):'')+
      (u.flow!=null?jump('flow:'+u.flow,flows[u.flow][3],'Activity','sliders'):'')+
      (u.event!=null?jump('event:'+u.event,events[u.event][2],dateLabel(events[u.event][0]),'calendar'):'');
  }

  function detail(cmd) {
    const [kind,id,symbol]=cmd.split(':'),i=Number(id),u=updates[i];
    switch(kind) {
      case 'trend':return trendDetail(i);
      case 'token':return tokenDetail(id,symbol===undefined?3:+symbol);

      case 'post':return ['Latest update',`<div class="row">${meta(u.key,u.age)}</div><h1>${u.title}</h1>
        ${u.body.map(p=>`<p>${p}</p>`).join('')}${actions(u.actions)}${linksto(u)}`];
      case 'developing':return developingDetail(i);
      case 'story':return storyDetail(stories[i],i);
      case 'event':{
        const [d,t,name,k,f,prev,s,...changes]=events[i];
        return ['Calendar',`<div class="eyebrow">${dateLabel(d)} at ${t} <span>${d===18?k:'USD'}</span></div><h1>${name}</h1>
          <p>${eventStats(events[i])}</p>
          ${d===18&&k!=='JPY'?button('remind:'+i,'Event reminder',reminders.has(i)?'Remove reminder':'Remind me','notification-option'):''}
          ${changes.length?title((k==='OIL'?'WTI':'BTC')+' 24h change after the last 3 releases',changes.map((p,j)=>`<div class="row release">${['Previous release','2 releases ago','3 releases ago'][j]}<b class="${+p>0?'up':'down'}">${p}%</b></div>`).join('')):''}
          ${stories[s]?jump('story:'+s,stories[s].name,'Related story'):''}<small>Sample event and price history</small>`];
      }
      case 'flow':return eventDetail(eventsById[i]);
      case 'insight':return eventDetail(observations[i]);
      case 'macro':return macroDetail(i);
      case 'coverage':return ['Solana heatmap',`<h1>What the tiles show</h1>
        <p>Each tile represents a Solana token. Its area shows trading volume in USD, and its color shows the price change over the selected interval.</p>
        <p>This example covers eight tokens. Each pool is counted once. Tap a token to see its 24-hour chart.</p>
        <small>CoinGecko sample from Dec 8 at 14:00 UTC. Macro readings and events have their own time windows.</small>`];

    }
  }

  const reminders = new Set();
  let day=18, month=0, period=3, filter=0;
  function render() {
    list.innerHTML = active==='Stories' ? mosaic() : active==='Calendar' ? calendar(month,day) : activityView(filter,period);
  }
  render();
  if(active==='Stories' && query.get('story')==='zcash' && !unavailable){
    show(...developingDetail(feedDec22.findIndex(r=>r.perp==='ZEC')));
  }
  phone.addEventListener('click', e=>{
    const cmd=e.target.closest('[data-do]')?.dataset.do;
    if(!cmd) return;
    const [kind,arg]=cmd.split(':'),i=Number(arg);
    switch(kind) {
      case 'retry': unavailable=false; break;
      case 'chart-asset': {
        const asset=storyAssets[i];
        for(const tab of sheet.querySelectorAll('.asset-switch button')){
          tab.setAttribute('aria-pressed',String(tab.dataset.do===cmd));
        }
        $('#story-quote').innerHTML=storyQuote(asset);
        sheet.querySelector('.benchmark').hidden=i!==0;
        sheet.querySelector('[data-do="preview:phoenix"] small').textContent=asset.symbol+' perps';
        return;
      }
      case 'preview': {
        if(arg==='polymarket')return openMarket('Polymarket');
        const selected=sheet.querySelector('.asset-switch [aria-pressed=true]');
        const asset=storyAssets.find(a=>a.symbol===selected?.textContent);
        if(arg==='phoenix' && asset)return openMarket('Phoenix','symbol='+asset.symbol);
        return;
      }
      case 'remind':
        if (reminders.has(i)) reminders.delete(i);
        else reminders.add(i);
        show(...detail('event:'+i));
        return;
      case 'month': month+=i; day=1; break;
      case 'day': day=i; break;
      case 'today': month=0; day=18; break;
      case 'heat-view': showRanks=!showRanks; break;
      case 'period': period=i; break;
      case 'filter': filter=i; break;
      case 'more': {
        const extra=$('.ac-filters .row:last-child');
        extra.hidden=!extra.hidden;
        $('[data-do="more"]').setAttribute('aria-expanded',String(!extra.hidden));
        return;
      }
      case 'venue': {
        return openMarket({swap:'Wallet Swap',pools:'Meteora',perps:'Phoenix',spot:'Spot'}[arg]);
      }
      default: {
        const content=detail(cmd);
        if(content) show(...content);
        return;
      }
    }
    render();
  });
}
