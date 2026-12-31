// Each selection is an edition item, independent of the market used to inspect it.
(() => {
  const symbol=r=>r.perp?.split(':').pop();
  // A minute is not a unique ID. NVIDIA has two 11:30 reports in this edition.
  const stamp=id=>id.slice(0,5);
  function rowsFor(r){
    const seen=new Set();
    return [[r.time,r.title],...r.more].map(([t,source],i)=>{
      const id=seen.has(t)?t+'-'+i:t;
      seen.add(t);
      return [id,source];
    }).sort(([a],[b])=>stamp(b).localeCompare(stamp(a)));
  }
  const money=n=>n<1?'$'+N(n,7):USD(n);
  const hour=t=>Number(t.slice(0,2));
  const clock=h=>String(h).padStart(2,'0')+':00';
  const key=(i,t)=>i+'@'+t;
  const zec={
    '22:32':['ZEC rally passes 33% after Anthropic’s research','Reports put the daily rise above 33% at 22:32. The 24-hour chart ends later, at 23:00 UTC.','ZEC had already jumped by 20:00, before the 20:20 rally report. The timing alone doesn’t tell us how much the research contributed.'],
    '21:56':['Zcash outpaces Bitcoin in a two-hour rebound','The report put ZEC up 29% in two hours against a 5% rise for Bitcoin.','The wider market was recovering too. That explains some of the backdrop but leaves a 24 percentage point gap.'],
    '21:02':['Teams propose a pause on Sapling withdrawals','The proposal would suspend withdrawals from the shielded pool on 12 January.','The teams have proposed a date. Adoption is still uncertain.'],
    '20:57':['ZEC’s rally reaches 17%','A second report put the move at 17% after Anthropic discussed Zcash.','This figure includes the earlier jump. Adding the two reports would count the move twice.'],
    '20:20':['Zcash rises more than 15%','The first rally report followed publication of a note on the project.','The earlier hourly close already showed a move. The report doesn’t establish what drove the buying.'],
    '03:14':['Large holders deposit 28,000 ZEC on Binance','Large wallets continued to move tokens onto the exchange.','An exchange deposit makes a sale possible. It doesn’t confirm that anyone sold.']
  };
  const edited={
    1:['Starknet puts Bitcoin mining proposal to a vote','The vote concerns a proposed switch to merged mining with Bitcoin.','Watch for a voting result and an implementation date. Opening the vote changes neither rule.'],
    2:['Report flags exposed keys linked to nearly 130,000 BTC','The analysis traces the exposure to Bitcoin Cash. The estimate covers bitcoin potentially affected. The report gives no confirmed loss.'],
    3:['Bitcoin trades below its 2024 halving price','The report puts Bitcoin 28% below where it traded at the halving.','The green figure above covers just one day. Bitcoin can recover today and still be down over the longer period.'],
    4:['ZKsync approves an emergency upgrade','The team approved version 0.34.2. The next milestone is activation on the network.'],
    5:['Canton rallies alongside a fund approval','DWS received approval for a tokenized fund. The reported 10% jump and the daily return above cover different windows.'],
    6:['ONDO drops despite USDY’s Solana launch','The report puts ONDO’s decline at 20%. USDY is the product launching on Solana, while the chart tracks ONDO.'],
    7:['Ethereum plans a 75,000-validator test','Developers plan to test post-quantum consensus on a development network.','A test network lets developers evaluate the change before deciding whether to use it on the main network.'],
    8:['Russia’s Duma passes a bill targeting illegal mining','The bill would allow prison terms of up to five years for illegal mining. The report leaves the effective date open.'],
    9:['Jupiter puts staking rewards to a vote','The DAO is weighing a cut of half or an end to the rewards.','The vote is still open in this report.'],
    10:['Stablecoin market value contracts','The report estimates a $300 billion decline in total value. It gives no breakdown by issuer or by network.'],
    11:['Tokenized stocks pass $1 billion in weekly trading','The figure counts trades on decentralized exchanges. The same shares can change hands more than once during the week.'],
    12:['The CFTC sets out its crypto priorities','The plan covers 2026 through 2030. Individual rules can have different start dates.'],
    13:['USDC transfers pass $115 trillion','This total covers the lifetime of the stablecoin. A single dollar can count many times as it moves between wallets.'],
    14:['Solana Foundation sets new targets for 2027','The foundation is targeting $50 billion in real-world assets and $25 billion in stablecoins.','These are targets for next year. The report gives no current balance for either category.'],
    15:['Binance Wallet adds direct USDe minting','Users can now mint USDe and access rewards in the wallet. The report gives no reward rate.'],
    16:['DATA holders weigh a change to staking rewards','The proposal includes buybacks and up to 373 million additional DATA. The net change in supply depends on how many tokens the program buys back.'],
    17:['BitMine joins an Ethereum security alliance','Coinbase, BitGo and Kraken are also members. The announcement covers participation and gives no date for a network change.'],
    18:['Bitcoin ETF holders face a paper loss','The report puts the average unrealized loss around 40%. Returns for an individual holder depend on when they bought.'],
    19:['Zhipu closes lower in Hong Kong','The stock lost 13.91% in the local session. The perpetual market above covers a full day, including hours when the exchange was closed.'],
    20:['Anthropic joins the Nasdaq-100','The report cites a 373% jump in futures trading volume. Volume measures trading activity and says little about the direction of the next price move.'],
    21:['US House advances chip export restrictions','NVIDIA fell in premarket trading. The vote and the price move coincided, but the report doesn’t isolate what drove the decline.'],
    22:['Intel secures a commitment for over two million chips','The deal could reach $22 billion. Actual revenue will depend on deliveries and the final terms.'],
    23:['White House signals liability for AI companies','The statement concerns harm caused by models. Details of enforcement and the timing of any changes remain open.'],
    24:['CFTC challenges California’s trading ban','The lawsuit seeks to block restrictions on Kalshi event contracts. The filing leaves the outcome to the court.'],
    25:['SK Hynix falls more than 5%','The drop came as export restrictions weighed on chip stocks. The report gives no estimate of the effect on the company’s sales.'],
    26:['S&P 500 slide draws a historical comparison','The report compares the length of the losing streak with the past 85 years. A long streak can consist of small daily losses.'],
    27:['Amazon signs a 20-year power deal','The agreement covers all output from two existing reactors at Beaver Valley. The plants are already operating.'],
    28:['OpenAI limits access to its strongest model','Under the reported change, subscribers also need an invitation. The report gives no rollout timetable.'],
    29:['Korean funds prepare to support the KOSPI','Foreign investors have sold shares for 13 consecutive sessions. The report describes preparations and leaves the amount of any purchases open.']
  };
  const calendarReports={
    '7@20:28':['Ether recovers above $1,500','The report put the daily gain at 2.51% at 20:28. The chart above ends later, at 23:00 UTC.'],
    '3@22:44':['Bitcoin liquidation risk climbs','The report estimates a tenfold increase in risk after a 20% decline. It gives no dollar figure for positions that actually closed.'],
    '14@21:05':['SOL trades above $60 again','The report measured a daily gain of 4.84%. The chart above uses a later close for its 24-hour comparison.'],
    '18@05:05':['Bitcoin ETFs lose $217 million in a day','Grayscale’s fund brought in more money than any other fund in the group. Withdrawals elsewhere more than offset those deposits.','The next release will show whether investors kept pulling money from the funds.'],
    '14@04:53':['Solana ETFs see $6.39 million in net withdrawals','Investors withdrew more than they deposited across US spot SOL funds.','This figure covers a single day of fund flows. It leaves activity on Solana’s exchanges out of the picture.']
  };
  function copy(i,t,source){
    if(i===0)return zec[t];
    return calendarReports[key(i,t)]||(t===feedDec22[i].time&&edited[i])||window.reportCopy?.[key(i,t)]||[source];
  }
  const assetLinks={0:[0,3,20],1:[1,3],7:[7,3],14:[14,9]};
  const assetReason={
    0:{3:'Bitcoin is the comparison in the 21:56 report.',20:'Anthropic published the research discussed at 22:32.'},
    1:{3:'The 13:02 proposal involves Bitcoin miners.'},
    7:{3:'Bitcoin is a market benchmark for this edition.'},
    14:{9:'Jupiter is a Solana trading venue.'}
  };
  function setToggle(store,id){
    if(store.has(id))store.delete(id);else store.add(id);
  }
  function saved(s,a){
    const entries=[...a.data.saved].reverse().map(k=>{
      const [id,t]=k.split('@'),r=feedDec22[id],report=rowsFor(r).find(x=>x[0]===t);
      if(!report)return '';
      return B('reopen',`<span class="grow"><span class="small dim block">${E(r.name)} at ${stamp(t)} UTC</span><b>${E(copy(+id,...report)[0])}</b></span>${I('next',16)}`,'line',k);
    }).join('');
    a.on('reopen',k=>{const [id,item]=k.split('@');a.go('story',{id:+id,item})});
    return H('Saved reports')+`<div class="scroll pad">${entries||`<div class="quiet">${I('book',32)}<h3>No saved reports</h3><p>Use the bookmark in a story to keep the selected update here.</p>${B('back','Back','secondary')}</div>`}</div>`;
  }
  function plot(values,groups,report){
    const min=Math.min(...values),span=Math.max(...values)-min||1;
    const x=h=>8+344*(h+1)/24;
    const y=h=>100-78*(values[h+1]-min)/span;
    const point=(v,i)=>x(i-1)+','+y(i-1);
    const selected=hour(report),close=selected+1;
    const minute=selected+Number(report.slice(3,5))/60;
    return `<svg class="f-plot ${change(values)<0?'down':'up'}" viewBox="0 0 360 124" preserveAspectRatio="none" aria-hidden="true">
      <path d="M8 ${y(-1)}H352" stroke="var(--faint)" stroke-opacity=".55" stroke-dasharray="3 4"/>
      <path d="M${values.map(point).join(' L')} L352 109H8Z" fill="currentColor" opacity=".07"/>
      <polyline points="${values.map(point).join(' ')}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="352" cy="${y(23)}" r="3.2" fill="currentColor"/>
      <path d="M8 110H352" stroke="var(--border)"/>
      ${Object.keys(groups).map(Number).sort((a,b)=>(a===selected)-(b===selected)).map(h=>{
        const active=h===selected,n=groups[h].length;
        const c=active?'var(--gold)':'var(--dim)';
        return `<g transform="translate(${x(active?minute:h+.5)} 110)" stroke="${c}" stroke-width="${active?3:2}">
          <path d="M0 ${active?-7:-3}V${active?6:3}"/>${!active&&n>1?'<path d="M-4 -3V3"/>':''}</g>`;
      }).join('')}
      <circle class="f-close" cx="${x(close)}" cy="${y(close)}" r="5.5" fill="var(--gold)" stroke="var(--walletCore)" stroke-width="2"/>
    </svg>`;
  }
  function market(s,a,r,rows,asset,select){
    const {closes}=asset;
    if(!closes)return '';
    const groups={};
    rows.forEach(row=>(groups[hour(row[0])]??=[]).unshift(row));
    const hrs=Object.keys(groups).map(Number);
    const t=stamp(s.item),h=hour(t);
    const closeLabel=k=>clock(k+1)+' close at '+money(closes[k+2]);
    const symbolLabel=symbol(asset);
    const links=(assetLinks[s.id]||[s.id]).map(i=>feedDec22[i]).filter(item=>item.closes);
    a.on('asset',sym=>{s.asset=links.find(r=>symbol(r)===sym);s.group=null;s.anchor=true;s.trading=false;a.render()});
    const tabs=links.length>1?seg(links.map(symbol),symbolLabel,'asset'):'';
    a.on('retry',()=>{s.scenario=null;a.render()});
    if(s.scenario==='missing')return tabs+`<div class="between f-miss"><span>Price unavailable</span>${B('retry','Try again','link')}</div>`;
    const reason=assetReason[s.id]?.[feedDec22.indexOf(asset)];
    const ix=rows.findIndex(([id])=>id===s.item);
    const step=d=>{if(rows[ix+d])select(rows[ix+d][0])};
    a.on('fold',()=>{s.folded=!s.folded;s.group=null;a.render()});
    if(s.folded){
      const position=100*(1+h+Number(t.slice(3))/60)/24;
      return (asset!==r?tabs:'')+B('fold',`
        <span><b>${symbolLabel} <span class="mono">${money(closes.at(-1))}</span></b><span class="small dim block">22 Dec perp close</span></span>
        <span class="f-mini-plot"><span class="f-trend" style="--published:${position}%">${spark(closes,'100%',24)}</span>
          <span class="gold">${t} report</span></span>
        <span>${delta(change(closes))} <small class="dim">24h</small><span class="row gold">Chart ${I('down',15)}</span></span>`,
        'f-mini','','Show '+symbolLabel+' price chart. 22 Dec 23:00 UTC close '+money(closes.at(-1))+', '+pct(change(closes))+' over 24 hours. Report at '+t+' UTC.');
    }
    a.on('next-item',n=>step(+n));
    a.on('choose-hour',()=>{s.group=null;a.render()});
    a.on('open-hour',()=>{s.group=h;a.render();a.$('.f-chooser .line').focus({preventScroll:true})});
    a.after(()=>{
      const plot=a.$('.f-graph');
      const near=e=>{
        const rect=plot.getBoundingClientRect();
        const h=((e.clientX-rect.left)/rect.width*360-8)*24/344-1;
        return hrs.reduce((p,c)=>Math.abs(p+.5-h)<=Math.abs(c+.5-h)?p:c);
      };
      let start;
      plot.onpointerdown=e=>{start=e.clientX;plot.setPointerCapture(e.pointerId)};
      plot.onpointermove=e=>{
        if(!plot.hasPointerCapture(e.pointerId)||Math.abs(e.clientX-start)<5)return;
        const k=near(e);
        plot.firstElementChild.innerHTML=plotHTML(k);
        a.$('.f-scan').textContent=groups[k].length>1?groups[k].length+' reports':stamp(groups[k][0][0])+' UTC';
        a.$('.f-after').textContent=closeLabel(k);
        a.$('.f-before').textContent=groups[k].length>1?groups[k].length+' reports from '+clock(k):stamp(groups[k][0][0])+' UTC report';
      };
      plot.onpointercancel=()=>a.render();
      plot.onpointerup=e=>{
        const k=near(e);
        if(groups[k].length>1){s.group=k;a.render()}
        else select(groups[k][0][0]);
      };
      plot.onkeydown=e=>{
        if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
          e.preventDefault();step(e.key==='ArrowLeft'?1:-1);
          a.$('.f-graph').focus({preventScroll:true});
        }else if(e.key==='Enter'&&groups[h].length>1){
          e.preventDefault();s.group=h;a.render();a.$('.f-chooser .line').focus({preventScroll:true});
        }
      };
    });
    const plotHTML=k=>plot(closes,groups,k===h?s.item:groups[k][0][0]);
    const stepper=(d,label,icon)=>`<button data-do="next-item" data-val="${d}" class="ico" aria-label="${label}" ${rows[ix+d]?'':'disabled'}>${I(icon,18)}</button>`;
    const howMany=groups[h].length;
    const details=`<span class="small dim f-before">${t} UTC report${howMany>1?` <span class="gold">${howMany} this hour ${I('down',13)}</span>`:''}</span><b class="block f-after">${closeLabel(h)}</b>`;
    return `<div class="f-market">${tabs}
      <button class="f-quote" data-do="fold" aria-label="Collapse price chart">
        <span class="grow"><b class="mono">${money(closes.at(-1))}</b><span class="dim block small">${symbolLabel} perp at 23:00 UTC</span></span>
        <span>${delta(change(closes))} <small class="dim">24h</small><span class="small dim block">Hyperliquid</span></span>${I('up',16)}
      </button>
      ${reason?`<p class="small dim">${reason}</p>`:''}
      <div class="f-graph" role="slider" tabindex="0" aria-label="Report time, 22 Dec" aria-valuetext="${t} UTC" aria-valuemin="1" aria-valuemax="${rows.length}" aria-valuenow="${rows.length-ix}">
        <div>${plotHTML(h)}</div>
      </div>
      <div class="between f-axis"><span>21 Dec 23:00</span><span class="f-scan gold"></span><span>22 Dec 23:00</span></div>
      <div class="between f-steps">${stepper(1,'Earlier report','left')}
        ${howMany>1?B('open-hour',details,'grow','',`Choose from ${howMany} reports this hour. First close after the ${t} report was ${money(closes[h+2])} at ${clock(h+1)} UTC`):`<span class="grow">${details}</span>`}
        ${stepper(-1,'Later report','next')}</div>
      ${s.group!=null?`<div class="f-chooser"><div class="between"><b>Reports from ${clock(s.group)} UTC</b>${B('choose-hour',I('close',18),'ico','','Close report choices')}</div>
        ${groups[s.group].map(([time,source])=>B('select',`<time class="mono gold">${stamp(time)}</time><span>${E(copy(s.id,time,source)[0])}</span>`,'line',time)).join('')}</div>`:''}
    </div>`;
  }
  // Supported paths mirror the reviewed identities. Historical comparison data never pre-fills an order.
  function actions(s,a,id){
    const routes={3:['Phoenix'],7:['Phoenix'],14:['Wallet Swap','Spot','Phoenix']}[id]||[];
    const sym=symbol(feedDec22[id]);
    if(!routes.length)return '';
    a.on('trade-options',()=>{s.trading=!s.trading;a.render()});
    if(s.trading)a.on('back',()=>{s.trading=false;a.render()});
    a.on('route',venue=>{
      if(!routes.includes(venue))return;
      s.trading=false;
      if(venue==='Wallet Swap')a.go('swap',{pay:'USDC',receive:sym});
      else a.go('instrument',{venue,symbol:sym});
    });
    const quote=USD(prices[sym]),asOf='23 Dec at 16:00 UTC';
    const single=routes.length===1;
    const control=`<button class="f-trade row" data-do="trade-options" aria-expanded="${!!s.trading}">
      ${C(sym,23)}<b class="grow">${sym} markets</b><span>${single?'Phoenix perp':'Swap, spot &amp; perp'}</span>${I(s.trading?'down':'up',17)}</button>`;
    if(!s.trading)return `<div class="f-tray">${control}</div>`;
    if(single)return `<div class="f-tray">${control}<div class="dock f-actions">${B('route',C('Phoenix',32)+
      `<span class="grow">${sym}-PERP on Phoenix<small>${asOf}</small></span><b class="mono">${quote}</b>${I('next',16)}`,'secondary f-single','Phoenix')}</div></div>`;
    const options={'Wallet Swap':['Swap','USDC → SOL'],Spot:['Spot chart','Buy or sell'],Phoenix:['Phoenix perp','Leverage']};
    return `<div class="f-tray">${control}<div class="dock f-actions"><div class="between small dim"><b>Demo spot ${quote}</b><time>${asOf}</time></div>
      <div class="row">${routes.map(v=>B('route',`<span>${options[v][0]}<small>${options[v][1]}</small></span>`,
      'secondary',v,sym+' '+options[v].join(', '))).join('')}</div></div></div>`;
  }
  function story(s,a){
    const id=s.id??=0,r=feedDec22[id];
    const rows=r?rowsFor(r):[];
    s.item??=r?.time;
    const ix=rows.findIndex(([t])=>t===s.item);
    if(!r||ix<0)return H('Story')+`<div class="scroll quiet"><h2>This update is unavailable</h2>${B('tab','Open Stories','secondary','feed')}</div>`;
    const item=key(id,s.item),following=a.data.alerts.has('story'+id),saved=a.data.saved.has(item);
    s.folded??=true;
    const latest=rows[0][0];
    const asset=s.asset||r;
    const holding=window.heldStories(a.data).includes(id)?symbol(r):null;
    if(holding)a.on('view-holding',()=>a.go('wAsset',{asset:holding}));
    function select(t){
      s.item=t;s.group=null;s.collapsed=false;s.evidence=false;s.anchor=true;s.trading=false;
      a.render();
    }
    a.on('select',select);
    a.on('report',t=>{if(t!==s.item)return select(t);s.collapsed=!s.collapsed;a.render()});
    a.on('proof',()=>{s.evidence=!s.evidence;a.render();if(s.evidence)a.$('.f-proof').scrollIntoView({block:'nearest'})});
    a.on('follow',()=>{setToggle(a.data.alerts,'story'+id);a.render()});
    a.on('save',()=>{setToggle(a.data.saved,item);a.render()});
    a.on('newer',()=>select(rows[0][0]));
    a.on('lead',()=>select(r.time));
    const head=H(E(namesForHeader(r)),B('follow',I('bell'),'ico '+(following?'on':''),'',following?'Stop alerts':'Follow story'));
    const graph=market(s,a,r,rows,asset,select);
    const dock=actions(s,a,feedDec22.indexOf(asset));
    const reports=rows.map(([report,source],index)=>{
      const time=stamp(report);
      const [title,intro,context]=copy(id,report,source);
      const chosen=ix===index,open=chosen&&!s.collapsed;
      const proofTitle=holding?'Archive':intro?'Archived headline':'Price context';
      const evidence=open&&s.evidence?`<div class="f-proof">${intro?`<b>MyBoon archive</b><time class="block">22 Dec at ${time} UTC</time><p>${E(source)}</p>`:''}
        <p class="small dim">This edition has no publisher name or article link.</p>
        ${dock||holding?'':'<p class="small dim">No actions available for this selection.</p>'}
        ${r.closes?`<p>${symbol(r)} closed at ${money(r.closes[hour(time)+1])} at ${clock(hour(time))} UTC${time.endsWith(':00')?'':', before this update'}.</p><span class="small dim">Hyperliquid hourly close</span>`:''}
        ${id===0?`<p>Over the full day, ZEC gained ${pct(change(r.closes)).slice(1)} and Bitcoin gained ${pct(change(feedDec22[3].closes)).slice(1)}.</p>`:''}</div>`:'';
      return `<article class="dispatch ${chosen?'chosen':''}">
        <button data-do="report" data-val="${report}" ${chosen?`aria-expanded="${open}"`:''}>
          <span class="between"><time>${report===r.time&&rows.length>1?'Lead at ':''}${time} UTC</time>${I(chosen?(open?'up':'down'):'next',17)}</span><h3>${E(title)}</h3></button>
        ${open?`<div class="f-body">${intro?`<p>${intro}</p>${context?`<p>${context}</p>`:''}`:r.closes?'':'<p class="dim small">MyBoon archive, 22 Dec 2026</p>'}
          <div class="between f-tools">${intro||r.closes?B('proof',s.evidence?'Show less':proofTitle,'link'):''}
            ${holding?B('view-holding',I('wallet',16)+'Your '+holding,'link row','','View your '+holding+' holding'):''}
            ${B('save',I('book',17)+(saved?'Saved':'Save'),'link row '+(saved?'on':''),'',saved?'Remove saved report':'Save report')}</div>
          ${evidence}</div>`:''}
      </article>`;
    });
    // Keep the story we opened first, including when the lead is the oldest report.
    // The remaining reports and chart controls keep chronological ordering.
    const [selected]=reports.splice(ix,1);
    const related=reports.length?`<div class="between f-related"><b>Other updates</b><span class="dim small">Newest first</span></div>${reports.join('')}`:'';
    a.after(()=>{
      if(s.anchor){a.$('.scroll').scrollTop=0;s.anchor=false}
    });
    const jump=latest!==s.item?B('newer','Latest '+stamp(latest),'link f-new'):'';
    const lead=s.item!==r.time&&latest!==r.time?B('lead','Back to lead','link f-new'):'';
    const total=`<span class="small dim">${rows.length} ${rows.length===1?'update':'updates'}</span>`;
    return head+`<div class="scroll f-reader"><div class="f-story">
      ${graph}
      <div class="between f-date"><b>22 Dec 2026</b>${jump}${lead||total}</div>
    </div><div class="pad f-reports">${selected}${related}</div></div>${dock}`;
  }
  function namesForHeader(r){return r.name==='Commodity Futures Trading Commission'?'CFTC':r.name}
  window.feedViews={...window.feedViews,story,saved};
})();
