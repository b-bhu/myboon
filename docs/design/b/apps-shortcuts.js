// One captured edition of the Apps tab. Keep destination previews in this
// edition so opening a shortcut never silently swaps in an older example.
;(() => {
  const base = document.currentScript.src
  const path = relative => new URL(relative, base).href
  const text = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const finite = Number.isFinite
  const num = (n, digits=2) => n.toLocaleString('en-US', {maximumFractionDigits:digits})
  const usd = n => finite(n) ? '$' + num(n) : '—'
  const money = n => finite(n) ? n.toLocaleString('en-US', {
    style:'currency', currency:'USD', notation:'compact', maximumFractionDigits:2
  }) : '—'
  const pct = n => finite(n) ? num(n,4) + '%' : '—'
  const cents = n => finite(n) ? num(n*100) + '¢' : '—'
  const movement = n => finite(n) ? `<span class="${n>0?'up':n<0?'down':''}">${n>0?'+':''}${n.toFixed(2)}%</span>` : '—'
  const date = value => new Date(value).toLocaleString('en-GB', {
    timeZone:'Asia/Kolkata', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'
  }).replace(',', '') + ' IST'
  const svg = (d, size=18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
  const more = svg('M9 5l7 7-7 7',15)
  const coin = name => `<img class="coin" alt="" src="${path('../../../packages/api/assets/token-icons/'+name+'.png')}">`
  const catalog = [
    ['Spot','Explore tokens and prices'],
    ['Wallet Swap','Exchange tokens on Solana'],
    ['Phoenix','Trade perpetual futures','phoenix.svg'],
    ['Meteora','Provide liquidity in a price range','meteora.svg'],
    ['Orca','Explore Whirlpools (read only)','orca.svg'],
    ['Raydium','Browse CLMM pools (read only)','raydium.svg'],
    ['Kamino','Check supply rates (read only)','kamino.png'],
    ['Polymarket','Explore event outcomes']
  ]
  // Same marks, proportions and grid breakpoints as the Apps launcher.
  function mark(name, size=24) {
    const file = catalog.find(([app])=>app===name)?.[2]
    const ratio = ['Orca','Meteora','Kamino'].includes(name) ? 1 :
      name==='Polymarket' ? .66 : size<=34 ? .9 : name==='Raydium' ? .76 : .64
    const symbol = name==='Wallet Swap'
      ? '<path d="M3 15V11H32L24 3" stroke="var(--bone)" stroke-width="3.5"/><path d="M35 23V27H6L14 35" stroke="var(--gold)" stroke-width="3.5"/>'
      : '<path d="M6 31V17m17 16V15m9 7V5" stroke="var(--bone)" stroke-width="2"/><path d="M6 27v-6m17 7v-9m9-2V9" stroke="var(--bone)" stroke-width="6"/><path d="M14.5 3v20" stroke="var(--gold)" stroke-width="2"/><path d="M14.5 8v10" stroke="var(--gold)" stroke-width="6"/>'
    const dir = ['Orca','Raydium'].includes(name) ? '../shared/assets/' : '../../../apps/web/public/wallet-mock/'
    const image = file ? `<img alt="" src="${path(dir+file)}">` : name==='Polymarket'
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="#3359ec" stroke-width="2"><path d="M2 6L22 1V23L2 18ZM2 6L22 12 2 18"/></svg>'
      : `<svg viewBox="0 0 38 38" fill="none" stroke-linejoin="round">${symbol}</svg>`
    return `<span aria-hidden="true" class="mark" data-app="${name}" style="--size:${size}px;--ratio:${ratio}">${image}</span>`
  }
  const appLink = name => `data-open="${name}"`
  const heading = (name,label=name) => `<button class="heading" ${appLink(name)}>${mark(name)}${label}${more}</button>`
  function spark(closes) {
    const values = closes?.filter(n=>finite(n) && n>0) ?? []
    if(values.length<2) return ''
    const floor = Math.min(...values), span = Math.max(...values)-floor
    const points = values.map((n,i)=>[100*i/(values.length-1),span ? 29-27*(n-floor)/span : 15].join(',')).join(' ')
    return `<svg class="spark" aria-hidden="true" viewBox="0 0 100 32" preserveAspectRatio="none">
      <polyline points="${points}" vector-effect="non-scaling-stroke" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`
  }
  const metrics = [
    ['Liquidity', p=>p.liquidityUsd],
    ['24h volume', p=>p.volume24hUsd],
    ['Volume / $1', p=>p.liquidityUsd>0 && finite(p.volume24hUsd) ? p.volume24hUsd/p.liquidityUsd : null]
  ]
  window.registerB('BApps', root => {
    const s = window.bAppsSnapshot
    const pools = s.pools.filter(p=>p.comparison)
    const others = s.pools.filter(p=>!p.comparison)
    const predictions = s.predictions.filter(p=>p.end>Date.parse(s.asOf))
    const options = [
      ...(pools.length ? [{id:'compare',app:'Meteora',label:'SOL / USDC',caption:pools.map(p=>p.venue).join(' / '),default:true}] : []),
      ...s.phoenix.map(p=>({id:'phoenix:'+p.symbol+'-PERP',app:'Phoenix',label:p.symbol+'-PERP',default:true,item:p})),
      ...others.map(p=>({id:'meteora:'+p.address,app:p.venue,label:p.pair,item:p})),
      ...predictions.map((p,i)=>({id:'polymarket:'+p.slug,app:'Polymarket',label:p.label,default:i===0,item:p})),
      {id:'swap:sol-usdc',app:'Wallet Swap',label:'1 SOL → USDC',default:true},
      {id:'spot:bitcoin',app:'Spot',label:'Bitcoin'},
      {id:'kamino:usdc',app:'Kamino',label:'USDC supply APY'}
    ]
    const defaults = () => new Set(options.filter(o=>o.default).map(o=>o.id))
    let pins = defaults(), list = false, metric = 0, origin
    const $ = sel=>root.querySelector(sel)
    root.innerHTML = `<link rel="stylesheet" href="${path('apps-shortcuts.css')}">
      <div class="frame"><main>
        <div class="row"><h1>Apps</h1>
          <button aria-label="Grid view" data-list="0">${svg('M2 2h7v7H2zM15 2h7v7h-7zM2 15h7v7H2zM15 15h7v7h-7z',21)}</button>
          <button aria-label="List view" data-list="1">${svg('M2 5h2m4 0h14M2 12h2m4 0h14M2 19h2m4 0h14',21)}</button>
        </div><nav aria-label="Apps"></nav>
        <div class="row shortcuts"><h2>Market shortcuts</h2><button class="action" data-edit>${svg('M4 16L17 3l4 4L8 20H4zM14 6l4 4',16)} Edit</button></div>
        <div id="pins"></div>
      </main><section class="page" hidden></section></div>`

    function launcher() {
      root.querySelectorAll('[data-list]').forEach(b=>b.setAttribute('aria-pressed', Number(b.dataset.list)===Number(list)))
      $('nav').className = list?'rows':'grid'
      $('nav').innerHTML = catalog.map(([name,purpose])=>`
        <button ${appLink(name)}>${mark(name,list?38:76)}
        <span>${name}${list?`<small>${purpose}</small>`:''}</span>${list?more:''}</button>`).join('')
    }

    function compare() {
      return `<section class="compare">
        <div class="row"><h3>${coin('sol')}${coin('usdc')}SOL / USDC</h3><time>${date(s.asOf)}</time></div>
        <div class="metrics" role="group" aria-label="Compare pools by">
          ${metrics.map(([label],i)=>`<button data-metric="${i}">${label}</button>`).join('')}
        </div>
        <div class="venues columns" aria-live="polite">${pools.map(p=>`
          <button ${appLink(p.venue)} data-pool="${text(p.address)}">
            <span class="chart"><strong></strong><i></i></span>
            <span class="venue">${mark(p.venue,20)}${text(p.venue)}${more}</span>
          </button>`).join('')}</div>
        <small class="explain" hidden>Trading volume over 24h per $1 of liquidity at this snapshot. Earnings depend on fees and price ranges.</small>
      </section>`
    }
    function draw() {
      const [label,read] = metrics[metric]
      const max = Math.max(0,...pools.map(read).filter(finite))
      root.querySelectorAll('[data-metric]').forEach((b,i)=>b.setAttribute('aria-pressed',i===metric))
      root.querySelectorAll('.venues button').forEach((b,i)=>{
        const n = read(pools[i])
        const amount = metric===2 ? usd(n) : money(n)
        b.querySelector('strong').textContent = amount
        b.querySelector('i').style.height = (max && finite(n) ? 100*n/max : 0)+'%'
        b.setAttribute('aria-label',pools[i].venue+', '+label+', '+(finite(n)?amount:'unavailable')+'. Open pool preview')
      })
      $('.explain').hidden = metric!==2
    }
    const choose = o=>`data-pin="${text(o.id)}"`
    function perps(rows) {
      return `<section>${heading('Phoenix','Phoenix perps')}<small>24h change</small>
        <div class="columns perps">${rows.map(o=>{
          const p=o.item
          return `<button ${choose(o)}><span class="ticker">${coin(p.symbol.toLowerCase())}${text(p.symbol)}</span>
            <strong>${usd(p.markPrice)}</strong>${movement(p.change24h)}
            <span class="${p.change24h<0?'down':'up'}">${spark(p.closes)}</span></button>`
        }).join('')}</div></section>`
    }
    function question(o) {
      const p=o.item
      return `<button class="prediction" ${choose(o)}><b>${text(p.label)}</b>
        <small>${money(p.volume24h)} in 24h volume</small>
        <span class="odds"><span>Yes ${cents(p.yes)}</span><span>No ${cents(p.no)}</span></span>
        ${finite(p.yes)?`<span class="scale"><i style="width:${100*p.yes}%"></i></span>`:''}</button>`
    }
    const refs = {
      'Wallet Swap':[finite(s.swap?.usdc)?num(s.swap.usdc,4)+' USDC':'—','Jupiter estimate'],
      Spot:[usd(s.spot?.priceUsd),'BTC / USD'],
      Kamino:[pct(s.kamino?.supplyApyPct),'Largest USDC reserve']
    }
    function shortcut(o) {
      const [value,caption]=refs[o.app] ?? [money(o.item.liquidityUsd),'Pool liquidity']
      return `<button class="simple" ${choose(o)}>${mark(o.app,32)}
        <span>${text(o.label)}<small>${o.app}</small></span><span>${value}<small>${caption}</small></span>${more}</button>`
    }
    function renderPins() {
      const selected = options.filter(o=>pins.has(o.id))
      const perpsPins = selected.filter(o=>o.app==='Phoenix')
      const predictionsPins = selected.filter(o=>o.app==='Polymarket')
      $('#pins').innerHTML=selected.length ? `
        ${pins.has('compare')?compare():''}
        ${perpsPins.length?perps(perpsPins):''}
        ${selected.filter(o=>o.item?.address).map(shortcut).join('')}
        ${predictionsPins.length?`<section>${heading('Polymarket')}${predictionsPins.map(question).join('')}</section>`:''}
        ${selected.filter(o=>refs[o.app]).map(shortcut).join('')}
        ${pins.has('compare')?'':`<small class="foot">Snapshot from ${date(s.asOf)}</small>`}
        ${pins.has('spot:bitcoin')?'<small class="foot">Bitcoin price from CoinGecko</small>':''}`
        : '<button data-edit class="action">Choose your first market</button>'
      if(pins.has('compare')) draw()
    }
    const page=$('.page')
    function present(button,title,body,edit=false) {
      origin=button
      $('main').hidden=true
      page.hidden=false
      page.innerHTML=`<header class="row"><button data-close aria-label="Back to Apps">${svg('M20 12H4m7-7-7 7 7 7',20)}</button>
        <h2>${title}</h2>${edit?'<button class="action" data-close>Done</button>':''}</header>
        <div class="content" tabindex="0">${body}</div>`
      $('[data-close]').focus({preventScroll:true})
    }
    function back() {
      const edited=!!$('[data-toggle]')
      page.hidden=true
      page.replaceChildren()
      $('main').hidden=false
      if(edited) renderPins()
      ;(origin.isConnected ? origin : $('[data-edit]')).focus({preventScroll:true})
    }
    function updateEdit() {
      root.querySelectorAll('[data-toggle]').forEach(b=>b.setAttribute('aria-checked',pins.has(b.dataset.toggle)))
      $('[data-restore]').disabled=options.every(o=>!!o.default===pins.has(o.id))
    }
    function edit(button) {
      present(button,'Edit shortcuts',options.map(o=>`<button role="checkbox" class="option" data-toggle="${text(o.id)}">
        ${o.id==='compare'?`<span class="pair">${coin('sol')}${coin('usdc')}</span>`:mark(o.app)}
        <span>${text(o.label)}<small>${text(o.caption??o.app)}</small></span></button>`).join('')
        +'<button class="action" data-restore>Restore default shortcuts</button>',true)
      updateEdit()
    }
    const facts = rows=>`<dl>${rows.map(([key,value])=>`<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`
    function detail(app,p) {
      if(app==='Phoenix') return `<h3>${coin(p.symbol.toLowerCase())}${text(p.symbol)}-PERP</h3>
        <strong class="price">${usd(p.markPrice)}</strong> ${movement(p.change24h)} over 24h
        <div class="${p.change24h<0?'down':'up'}">${spark(p.closes)}</div>
        ${facts([['24h volume',money(p.volume24h)],['Open interest',money(p.openInterest)]])}`
      if(app==='Polymarket') return `<h3>${text(p.label)}</h3>
        ${facts([['Yes',cents(p.yes)],['No',cents(p.no)],['24h volume',money(p.volume24h)],['Closes',date(p.end)]])}`
      if(p?.address) return `<h3>${text(p.pair)}</h3>
        ${facts([['Liquidity',money(p.liquidityUsd)],['24h volume',money(p.volume24hUsd)],
          [app==='Meteora'?'Base fee':'Fee',pct(p.feePct)]])}
        <small>Pool address</small><code>${text(p.address)}</code>`
      if(refs[app]) {
        const [value,caption]=refs[app]
        const note={
          'Wallet Swap':'A fresh quote is required before swapping.',
          Spot:'Bitcoin price from CoinGecko. '+movement(s.spot?.change24hPct)+' over 24h.',
          Kamino:'Supply APY for the largest USDC reserve in the sample.'
        }
        return `<h3>${options.find(o=>o.app===app).label}</h3>
          <strong class="price">${value}</strong><small>${caption}</small><p>${note[app]}</p>`
      }
      return '<p>No matching markets in this snapshot.</p>'
    }
    function preview(button) {
      const pin=options.find(o=>o.id===button.dataset.pin)
      const app=pin?.app??button.dataset.open
      const rows=app==='Phoenix'?s.phoenix:app==='Polymarket'?predictions:s.pools.filter(p=>p.venue===app)
      const selected=pin?.item??rows.find(p=>p.address===button.dataset.pool)
      const index=Math.max(0,rows.indexOf(selected))
      const tabs=rows.length>1?`<div class="choices">${rows.map((p,i)=>{
        const label=p.symbol?p.symbol+'-PERP':p.pair??p.label
        return `<button data-index="${i}">${text(label)}</button>`
      }).join('')}</div>`:''
      present(button,mark(app)+app,`<small>Preview from ${date(s.asOf)}</small>
        <div class="summary" aria-live="polite"></div>${tabs}
        ${['Kamino','Raydium','Orca'].includes(app)?'<small>Browse only</small>':''}`)
      function select(i) {
        $('.summary').innerHTML=detail(app,rows[i])
        root.querySelectorAll('[data-index]').forEach((tab,k)=>tab.setAttribute('aria-pressed',k===i))
      }
      select(index)
      if(tabs) $('.choices').onclick=e=>{
        const choice=e.target.closest('[data-index]')
        if(!choice)return
        select(+choice.dataset.index)
        $('.content').scrollTop=0
      }
    }
    $('.frame').onclick=e=>{
      const button=e.target.closest('button')
      if(!button)return
      const d=button.dataset
      if('list' in d){list=d.list==='1';launcher()}
      if('metric' in d){metric=+d.metric;draw()}
      if('open' in d||'pin' in d)preview(button)
      if('edit' in d)edit(button)
      if('close' in d)back()
      if('toggle' in d){
        if(pins.has(d.toggle))pins.delete(d.toggle)
        else pins.add(d.toggle)
        updateEdit()
      }
      if('restore' in d){pins=defaults();updateEdit();$('[data-close]').focus()}
    }
    $('.frame').onkeydown=e=>{
      if(e.key==='Escape'&&!page.hidden){e.preventDefault();e.stopPropagation();back()}
    }
    launcher()
    renderPins()
  })
})()
