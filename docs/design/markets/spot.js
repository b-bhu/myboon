(function(){
  // SpotScreen.tsx. Local market examples, including the cbBTC expansion.
  const {root,back,show}=window.market
  const params=new URLSearchParams(location.search)
  const connected=params.has('connected')
  const assets='../../packages/api/assets/token-icons/'
  const tokens=[
    ['HYPE','HYPE','4.4M',63.93,-2.5,'hype.png'],
    ['ANT','Anthropic - Backpack Securities','4.3M',138.32,2.3,null],
    ['BP','Backpack','11M',0.5977,0.4,'bp.svg'],
    ['Fartcoin','Fartcoin','2.1M',0.0685,0.6,'fartcoin.svg'],
    ['MET','Meteora','1.6M',0.1565,7.9,'../../apps/web/public/wallet-mock/meteora.svg'],
    ['NVDAx','NVIDIA xStock','2.5M',134.06,4.8,'nvda.png'],
    ['ANTFUN','AntFun','3.7M',0.005247,16.9,null],
    ['TWO','TwoStrangers','258.8K',0.002149,-16.7,null],
    ['TROLL','TROLL','876K',0.0149,3.1,null],
    ['cbBTC','Coinbase Wrapped BTC','16.7M',44846.15,-0.6,null],
    ['SOL','Solana','96.2M',55.76,-0.3,'sol.png',12,'So11111111111111111111111111111111111111112'],
    ['USDC','USD Coin','73.3M',1,0,'usdc.png',4180.3,'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
    ['JUP','Jupiter','21.4M',0.1821,-0.9,'jup.svg'],
    ['BONK','Bonk','4.5M',0.00000378,0.8,'bonk.svg'],
    ['WIF','dogwifhat','1.9M',0.2336,2.4,'wif.svg'],
  ].map(([symbol,name,liq,price,change,icon,held,mint])=>({symbol,name,liq,price,change,icon,held:connected?held:0,mint}))
  const token=s=>tokens.find(t=>t.symbol.toLowerCase()===s?.toLowerCase())
  const usd=n=>'$'+n.toLocaleString('en-US',{maximumFractionDigits:n>=1?2:n>=.01?4:n>=.0001?6:8})
  const pct=n=>`<span class="md-${n<0?'down':'up'}">${n<0?'':'+'}${n.toFixed(1)}%</span>`
  const verification=t=>t.symbol==='TWO'?'Verification unavailable':'Verified token'
  const mark=t=>t.icon ? `<img width="34" height="34" src="${t.icon.startsWith('.')?t.icon:assets+t.icon}" alt="">` :
    `<span class="st-icon" data-name="${t.symbol}">${t.symbol==='cbBTC'?'₿':t.symbol[0]}</span>`
  const metrics=(labels,values)=>`<div class="st-metrics">${labels.map((label,i)=>`<div><small>${label}</small>${values[i]}</div>`).join('')}</div>`
  const stats=t=>t.symbol==='HYPE'?[usd(t.price),'$42,585,472.19','$16,017,948.61','$4,409,400.27']:[usd(t.price),t.symbol==='cbBTC'?'$164,288,571.68':'—',t.symbol==='cbBTC'?'$57,947,575.14':'—',t.symbol==='cbBTC'?'$16,715,440.89':'$'+t.liq]
  function expansion(t){
    return `<div class="st-expanded">
      ${metrics(['5m','1h','6h','24h'],[0.1,0.3,-0.6,t.change].map(pct))}
      <button data-info="${t.symbol}">Token details and safety ›</button>
      ${metrics(['Market cap','24h volume','Liquidity'],stats(t).slice(1))}
      <p>Position: ${t.held?`${t.held} ${t.symbol} · ${usd(t.held*t.price)}`:'not held'}</p>
      <p>${verification(t)}　Organic activity · high</p>
      <p>Price · 12:23 PM · Jupiter stats · 12:23 PM</p>
      <div class="st-trade"><button data-trade="buy">Buy ${t.symbol}</button><button data-trade="sell" ${t.held?'':'disabled'}>Sell ${t.symbol}</button><button data-trade="swap">Swap</button></div>
    </div>`
  }
  const credit='<div class="st-credit">Powered by CoinGecko API</div>'
  function profile(){
    const held=tokens.filter(t=>t.held)
    if(!connected)return '<div class="st-empty">Connect a wallet to view Spot Profile</div>'
    return `<div class="st-profile"><b>Spot profile</b>
      <article>Current token value<strong>${usd(held.reduce((sum,t)=>sum+t.price*t.held,0))}</strong>
      ${held.length} priced tokens · 0 unpriced · Oldest price 12:23 PM · balances fresh${credit}</article>
      <div>Your tokens</div>
      ${held.map(t=>`<button data-info="${t.symbol}">${mark(t)}<span><b>${t.symbol}</b><small>${t.held.toLocaleString('en-US')} ${t.symbol}</small></span><span>${usd(t.held*t.price)}<small>12:23 PM</small></span></button>`).join('')}
      <div>Valuation coverage</div>${metrics(['Tokens','Priced','Unpriced'],[held.length,held.length,0])}</div>`
  }
  root.classList.add('spot-view')
  root.innerHTML=`<div class="st-top"><button data-back aria-label="Go back">←</button><b>Spot</b>
    <button data-wallet>${!connected?'Connect wallet':'6uXX···abcd'}</button></div>
    <div class="st-market"><div class="st-columns"><span>Token</span><span>Price</span><span>24h</span></div>${credit}</div>
    <div class="st-list"></div>
    <div class="st-search"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="8" r="5"/><path d="m12 12 5 5"/></svg>
      <input placeholder="Search token or paste mint" aria-label="Search token or paste mint"><button aria-label="Clear search" data-clear>×</button></div>
    <div class="st-tabs" role="tablist">
      <button role="tab" data-tab="terminal"><svg viewBox="0 0 20 20"><path d="m2 14 6-6 3 3 7-7" fill="none" stroke="currentColor" stroke-width="2"/></svg>Terminal</button>
      <button role="tab" data-tab="profile"><svg viewBox="0 0 20 20"><circle cx="10" cy="6" r="4"/><path d="M2 18Q2 10 10 11T18 18Z"/></svg>Profile</button>
    </div>`
  const list=root.querySelector('.st-list'),input=root.querySelector('input')
  let expanded=token(params.get('symbol')),tab='terminal'
  function render(){
    const terminal=tab==='terminal'
    root.querySelectorAll('[data-tab]').forEach(el=>el.setAttribute('aria-selected',el.dataset.tab===tab))
    root.querySelectorAll('.st-market,.st-search').forEach(el=>el.hidden=!terminal)
    root.querySelector('[data-back]').ariaLabel=terminal&&expanded?'Collapse token':'Go back'
    if(!terminal){list.innerHTML=profile(); return}
    const q=input.value.trim().toLowerCase()
    const visible=tokens.filter(t=>[t.name,t.symbol,t.mint].some(field=>field?.toLowerCase().includes(q)))
    root.querySelector('.st-credit').hidden=!visible.length
    list.innerHTML=visible.map(t=>`<div class="st-item">
      <button class="st-row" data-token="${t.symbol}" aria-expanded="${expanded===t}">
        ${mark(t)}<span><b>${t.symbol}</b><small>${t.name}</small><small>Liq $${t.liq}${t.held?' · '+t.held+' held':''}</small>
        ${expanded===t?'':verification(t)}</span>
        <span>${usd(t.price)}</span>${pct(t.change)}
      </button>${expanded===t?expansion(t):''}</div>`).join('') ||
      '<div class="st-empty">No matching tokens<small>Try a symbol, name, or canonical mint.</small></div>'
    const active=list.querySelector('[aria-expanded=true]')
    if(active) list.scrollTop+=active.getBoundingClientRect().top-list.getBoundingClientRect().top-list.clientHeight*.15
  }
  input.oninput=()=>{expanded=null;list.scrollTop=0;render()}
  root.addEventListener('click',event=>{
    const b=event.target.closest('button')
    if(!b)return
    const d=b.dataset
    if('back' in d){
      if(!expanded||tab==='profile')return back()
      expanded=null
    } else if('clear' in d){input.value='';input.oninput();input.focus();return}
    else if(d.tab){tab=d.tab;list.scrollTop=0}
    else if(d.token) expanded=expanded?.symbol===d.token?null:token(d.token)
    else if(d.info){
      const t=token(d.info)
      return show(t.name+' · '+t.symbol,`<h2>Overview</h2>${['Price','Market cap','24h volume','Liquidity'].map((label,i)=>`<p>${label} · ${stats(t)[i]}</p>`).join('')}
        <h2>Safety</h2><p>${verification(t)}</p>${t.mint?`<p>Token mint</p><p>${t.mint}</p>`:''}<small>Sample data</small>`)
    } else if('wallet' in d) return location.href='wallet-connect/index.html'+(params.has('embed')?'?embed=1':'')
    else if(d.trade==='buy'||d.trade==='sell'){
      const title=(d.trade==='buy'?'Buy ':'Sell ')+expanded.symbol
      const url='wallet.html?embed=1&caller=spot&token='+expanded.symbol+'&side='+d.trade+(connected?'':'&scenario=setup')
      return show(title,`<iframe title="${title}" class="st-swap" src="${url}"></iframe>`)
    } else if(d.trade) return location.href=`wallet.html?mode=swap&token=${expanded.symbol}&side=${d.trade}${params.has('embed')?'&embed=1':''}`
    else return
    render()
  })
  render()
})()
