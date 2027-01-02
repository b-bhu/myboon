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
    style:'currency', currency:'USD', notation:'compact', minimumFractionDigits:0, maximumFractionDigits:2
  }) : '—'
  const pct = n => finite(n) ? num(n,4) + '%' : '—'
  const cents = n => finite(n) ? num(n*100) + '¢' : '—'
  const movement = n => finite(n) ? `<span class="${n>0?'up':n<0?'down':''}">${n>0?'+':''}${n.toFixed(2)}%</span>` : '—'
  const date = value => new Date(value).toLocaleString('en-GB', {
    timeZone:'Asia/Kolkata', day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'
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
    ['Polymarket','Explore event outcomes']
  ]
  // Same marks, proportions and grid breakpoints as the Apps launcher.
  function mark(name, size=24) {
    const file = catalog.find(([app])=>app===name)?.[2]
    const ratio = name==='Meteora' ? 1 : name==='Polymarket' ? .66 : size<=34 ? .9 : .64
    const symbol = name==='Wallet Swap'
      ? '<path d="M3 15V11H32L24 3" stroke="var(--bone)" stroke-width="3.5"/><path d="M35 23V27H6L14 35" stroke="var(--gold)" stroke-width="3.5"/>'
      : '<path d="M6 31V17m17 16V15m9 7V5" stroke="var(--bone)" stroke-width="2"/><path d="M6 27v-6m17 7v-9m9-2V9" stroke="var(--bone)" stroke-width="6"/><path d="M14.5 3v20" stroke="var(--gold)" stroke-width="2"/><path d="M14.5 8v10" stroke="var(--gold)" stroke-width="6"/>'
    const dir = '../../../apps/web/public/wallet-mock/'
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
  window.registerB('BApps', root => {
    const s = window.bAppsSnapshot
    // This build only exposes Meteora. Use its actual pool addresses, including
    // the SOL / USDC tier that was part of the older cross-venue comparison.
    const pools = s.pools.filter(p=>p.venue==='Meteora')
    const predictions = s.predictions.filter(p=>p.end>Date.parse(s.asOf))
    const options = [
      ...s.phoenix.map(p=>({id:'phoenix:'+p.symbol+'-PERP',app:'Phoenix',label:p.symbol+'-PERP',default:true,item:p})),
      ...pools.map(p=>({id:'meteora:'+p.address,app:p.venue,label:p.pair,default:p.comparison,item:p})),
      ...predictions.map(p=>({id:'polymarket:'+p.slug,app:'Polymarket',label:p.label,default:p.slug==='solana-above-60-on-january-1-2027',item:p})),
      {id:'swap:sol-usdc',app:'Wallet Swap',label:'1 SOL → USDC',default:true},
      {id:'spot:bitcoin',app:'Spot',label:'Bitcoin'}
    ]
    const defaults = () => new Set(options.filter(o=>o.default).map(o=>o.id))
    let pins = defaults(), list = false, origin
    const $ = sel=>root.querySelector(sel)
    root.innerHTML = `<link rel="stylesheet" href="${path('apps-shortcuts.css')}">
      <div class="frame"><main>
        <div class="row"><h1>Apps</h1>
          <button aria-label="Grid view" data-list="0">${svg('M2 2h7v7H2zM15 2h7v7h-7zM2 15h7v7H2zM15 15h7v7h-7z',21)}</button>
          <button aria-label="List view" data-list="1">${svg('M2 5h2m4 0h14M2 12h2m4 0h14M2 19h2m4 0h14',21)}</button>
          <button aria-label="Edit shortcuts" title="Edit shortcuts" data-edit>${svg('M4 16L17 3l4 4L8 20H4zM14 6l4 4',21)}</button>
        </div><nav aria-label="Apps"></nav>
        <div id="pins" role="region" aria-label="Market shortcuts"></div>
      </main><section class="page" hidden></section></div>`

    function launcher() {
      root.querySelectorAll('[data-list]').forEach(b=>b.setAttribute('aria-pressed', Number(b.dataset.list)===Number(list)))
      $('nav').className = list?'rows':'grid'
      $('nav').innerHTML = catalog.map(([name,purpose])=>`
        <button ${appLink(name)}>${mark(name,list?38:76)}
        <span>${name}${list?`<small>${purpose}</small>`:''}</span>${list?more:''}</button>`).join('')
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
      Spot:[usd(s.spot?.priceUsd),'BTC / USD']
    }
    function shortcut(o) {
      const [value,caption]=refs[o.app]
      return `<button class="simple" ${choose(o)}>${mark(o.app,32)}
        <span>${text(o.label)}<small>${o.app}</small></span><span>${value}<small>${caption}</small></span>${more}</button>`
    }
    function poolPin(o) {
      const p = o.item
      return `<button class="pool" ${choose(o)}>
        <span class="pair">${p.comparison?coin('sol')+coin('usdc'):''}${text(o.label)}</span>
        <span>${money(p.liquidityUsd)}<small>Liquidity</small></span>
        <span>${money(p.volume24hUsd)}<small>24h volume</small></span>
      </button>`
    }
    function renderPins() {
      const selected = options.filter(o=>pins.has(o.id))
      const perpsPins = selected.filter(o=>o.app==='Phoenix')
      const poolPins = selected.filter(o=>o.app==='Meteora')
      const predictionsPins = selected.filter(o=>o.app==='Polymarket')
      $('#pins').innerHTML=selected.length ? `
        ${perpsPins.length?perps(perpsPins):''}
        ${poolPins.length?`<section>${heading('Meteora','Meteora pools')}${poolPins.map(poolPin).join('')}</section>`:''}
        ${predictionsPins.length?`<section>${heading('Polymarket')}${predictionsPins.map(question).join('')}</section>`:''}
        ${selected.filter(o=>refs[o.app]).map(shortcut).join('')}
        <small class="foot">Snapshot from ${date(s.asOf)}</small>
        ${pins.has('spot:bitcoin')?'<small>Bitcoin price from CoinGecko</small>':''}`
        : '<button data-edit class="action">Choose your first market</button>'
    }
    const page=$('.page')
    function present(button,title,body,edit=false) {
      origin=button
      $('main').inert=true
      page.hidden=false
      page.classList.toggle('picker',edit)
      page.innerHTML=`<header class="row">
        ${edit?'':`<button data-close aria-label="Back to Apps">${svg('M20 12H4m7-7-7 7 7 7',20)}</button>`}
        <h2>${title}</h2>${edit?`<button data-close aria-label="Close editor">${svg('M6 6l12 12M6 18L18 6',22)}</button>`:''}
        </header>
        <div class="content" tabindex="0">${body}</div>
        ${edit?`<footer><button data-restore>Restore defaults</button><button data-close class="done">Done</button></footer>`:''}`
      $('[data-close]').focus({preventScroll:true})
    }
    function back() {
      const edited=page.classList.contains('picker')
      page.hidden=true
      page.replaceChildren()
      $('main').inert=false
      if(edited) renderPins()
      ;(origin.isConnected ? origin : $('[data-edit]')).focus({preventScroll:true})
    }
    function updateEdit() {
      root.querySelectorAll('[data-toggle]').forEach(b=>b.setAttribute('aria-checked',pins.has(b.dataset.toggle)))
      $('[data-count]').textContent=pins.size+' pinned'
      $('[data-restore]').disabled=options.every(o=>!!o.default===pins.has(o.id))
    }
    function option(o,label) {
      return `<button role="checkbox" class="option" data-toggle="${text(o.id)}">
        ${label}
        <span class="toggle" aria-hidden="true">${svg('M5 12H19M12 5V19',18)}${svg('M5 12l4 4 10-10',15)}</span>
      </button>`
    }
    function group(app, title, metric, layout, content) {
      const rows = options.filter(o=>o.app===app)
      if (!rows.length) return ''
      return `<section aria-label="${title}">
        <div class="row"><h3>${mark(app,22)}${title}</h3>${metric?`<small>${metric}</small>`:''}</div>
        <div class="pick ${layout}">${rows.map(o=>option(o,content(o))).join('')}</div></section>`
    }
    function edit(button) {
      const perps = group('Phoenix','Phoenix perps','','contracts',o=>
        `${coin(o.item.symbol.toLowerCase())}<b>${text(o.item.symbol)}</b>`)
      const liquidity = group('Meteora','Meteora pools','24h volume','pools',o=>
        `<span><b>${text(o.label)}</b><small>${money(o.item.volume24hUsd)}</small></span>`)
      const questions = group('Polymarket','Polymarket','Yes price','questions',o=>
        `<span>${text(o.label)}</span><b>${cents(o.item.yes)}</b>`)
      const references = options.filter(o=>refs[o.app]).map(o=>option(o,
        `<span><b>${mark(o.app,20)}${o.app}</b><small>${o.label}</small></span>`)).join('')
      present(button,'Edit shortcuts <small aria-live="polite" data-count></small>',
        perps+liquidity+questions+`<div class="pick references">${references}</div>
        <small class="foot">Snapshot from ${date(s.asOf)}</small>`,true)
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
`)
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
      if('open' in d||'pin' in d)preview(button)
      if('edit' in d)edit(button)
      if('close' in d)back()
      if('toggle' in d){
        if(pins.has(d.toggle))pins.delete(d.toggle)
        else pins.add(d.toggle)
        updateEdit()
      }
      if('restore' in d){pins=defaults();updateEdit();$('.content').scrollTop=0;$('[data-toggle]').focus()}
    }
    $('.frame').onkeydown=e=>{
      if(e.key==='Escape'&&!page.hidden){e.preventDefault();e.stopPropagation();back()}
    }
    launcher()
    renderPins()
  })
})()
