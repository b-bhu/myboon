// The heatmap, pool timeline and daily sentiment are independent snapshots.
const activityStyle = new URL('activity.css', document.currentScript.src).href
window.registerB('BActivity', root => {
  const {timeline,heatmap,sentiment} = window.bActivity
  const tokens = [...heatmap.tokens].sort((a,b)=>b.volumeUsd-a.volumeUsd)
  const events = timeline.items
  const text = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const usd = n => n.toLocaleString('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2})
  const fmt = (iso,opts) => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',...opts}).format(new Date(iso))
  const date = iso => fmt(iso,{day:'numeric',month:'short'})
  const time = iso => fmt(iso,{hour:'2-digit',minute:'2-digit'})
  const stamp = iso => date(iso)+' at '+time(iso)+' IST'
  const pct = (n,digits=2) => n==null ? '—' : (n>0?'+':'')+n.toLocaleString('en-US',{maximumFractionDigits:digits}).replace('-','−')+'%'
  const tip = '<svg class="tip" viewBox="0 0 18 18" aria-hidden="true"><path d="m6 4 5 5-5 5"/></svg>'
  const split = s => s.split(' · ').map(text).join(' / ')
  const fact = (e,label) => e.facts.find(f=>f.label===label)?.value
  const pair = e => text(e.headline.split(' ').find(word=>word.includes('/')) || e.symbol)
  const venue = e => text(e.subject.split(' · ')[0])
  const tokenLink = t => 'data-mint="'+text(t.address)+'"'
  const eventLink = e => 'data-event="'+text(e.id)+'"'
  const title = (label,action='') => `<header><h2>${label}</h2>${action}</header>`
  const compact = m => m.slice(0,5)+'…'+m.slice(-5)
  const mark = '<svg class="zec" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="12"/><path d="M7.5 8H18L8 18h10.5M13 4v4m0 10v4"/></svg>'

  // Area follows volume within the five shown. Keep the smaller cells readable.
  function map() {
    const [lead,...rest] = tokens.slice(0,5)
    const total = items=>items.reduce((sum,t)=>sum+t.volumeUsd,0)
    const cell = t => `<button ${tokenLink(t)} class="tile" style="flex-grow:${t.volumeUsd}">
      ${t.address==='A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS'?mark:''}
      <strong>${text(t.symbol)}</strong><b>${usd(t.volumeUsd)}</b><span>${pct(t.priceChangePct,Math.abs(t.priceChangePct)>=1000?0:2)}</span>
    </button>`
    const row = ts => `<div class="pair" style="flex-grow:${total(ts)}">${ts.map(cell).join('')}</div>`
    return `<div class="map">${cell(lead)}<div class="other" style="flex-grow:${total(rest)}">${row(rest.slice(0,2))}${row(rest.slice(2))}</div></div>`
  }
  const search = events.find(e=>e.kind==='discovery' && e.metric.unit==='rank')
  const earlier = search?.pool && events.find(e=>e.signal===search.signal && e.pool===search.pool && e.mint===search.mint
    && e.quoteMint===search.quoteMint && e.window===search.window && e.metric.unit==='rank' && e.observedAt<search.observedAt)
  function comparison() {
    const column = e => `<button ${eventLink(e)}>
      <span>${time(e.observedAt)}${tip}</span><b>#${e.metric.value}</b>
      <strong>${text(fact(e,'Turnover · 24h') || '—')}</strong>
      <b>${text(fact(e,'Liquidity') || '—')}</b></button>`
    return `<section class="comparison">
      ${title(pair(search),'<small>'+venue(search)+'</small>')}
      <div class="compare">
        <div><span>${date(search.observedAt)} IST</span><span>Search rank</span><span>24h turnover</span><span>Liquidity</span></div>
        ${column(earlier)}${column(search)}
      </div>
      <small>Search rank across all networks</small>
    </section>`
  }
  const sectors = events.filter(e=>e.kind==='sectors')
  function sectorChart() {
    const current = sectors[0]
    const max = Math.max(...current.sectors.map(s=>s.volumeUsd))
    return `<section>${title('Sector turnover','<small>'+text(current.window)+'</small>')}
      <small>${split(current.subject)}</small>
      <div class="bars">${current.sectors.map(s=>`<div><span>${text(s.name)}</span><i style="--width:${100*s.volumeUsd/max}%"></i><b>${usd(s.volumeUsd)}</b></div>`).join('')}</div>
      <div class="compare-links">${[...sectors].reverse().map(e=>`<button ${eventLink(e)}>Pools at ${time(e.observedAt)}${tip}</button>`).join('')}</div>
    </section>`
  }
  function discovery(e) {
    const rank = fact(e,'Trending rank')
    return `<button class="discovery" ${eventLink(e)}>
      <small>${venue(e)} <time>${time(e.observedAt)}</time></small>
      <strong>${pair(e)}${tip}</strong>
      <span>${rank?'Trending '+text(rank):'New pool'}</span>
      <b>${usd(e.metric.value)}</b>
      <small>${text(e.metric.label)}</small></button>`
  }
  function home() {
    const macro = events.find(e=>e.kind==='macro')
    const day = sentiment.items[0]
    const featured = earlier && search.metric.value===earlier.metric.value
    const rest = events.filter(e=>e.kind==='discovery' && (!featured || e!==search && e!==earlier))
    return `<main>
      ${title('Solana volume','<button data-all>All '+tokens.length+tip+'</button>')}
      <small>${heatmap.interval} token volume in trending pools</small>
      ${map()}
      <small class="legend">Top pool price change <time>${stamp(heatmap.fetchedAt)}</time></small>
      ${featured?comparison():''}
      <section>${title('Pool activity','<small>'+stamp(timeline.asOf)+'</small>')}
        <div class="discovery-grid">${rest.map(discovery).join('')}</div>
      </section>
      ${sectorChart()}
      <section><button class="macro" ${eventLink(macro)}><span><small>Global crypto on ${date(day.observedAt)}</small>
        <strong>Fear &amp; Greed</strong><span>${text(day.classification)}</span></span>
        <b>${day.value}<small> / 100</small></b>${tip}</button></section>
      <small class="credit">${text(heatmap.attribution)}</small>
    </main>`
  }
  function allTokens() {
    return `<h2>Solana volume</h2><p>${text(heatmap.scope)}<br>${stamp(heatmap.fetchedAt)}</p>
      <div class="rankings"><small><span>Token</span><span>24h volume</span><span>Top pool</span></small>
      ${tokens.map(t=>`<button ${tokenLink(t)}><b>${text(t.symbol)}</b><span>${usd(t.volumeUsd)}</span>
        <span class="${t.priceChangePct<0?'fall':'rise'}">${pct(t.priceChangePct)}</span></button>`).join('')}</div>
      <small class="credit">${text(heatmap.attribution)}</small>`
  }
  const row = (name,value)=>`<div class="fact"><span>${name}</span><b>${value}</b></div>`
  const identity = (name,id)=>`<details><summary>${name} <span>${compact(id)}</span>${tip}</summary><code>${text(id)}</code></details>`
  function token(t) {
    const links = events.filter(e=>e.mint===t.address)
    return `<small>${stamp(heatmap.fetchedAt)}</small><h1>${text(t.symbol)}</h1><p>${text(t.name)}</p>
      <section><small>24h token volume</small><strong class="large">${usd(t.volumeUsd)}</strong>
      ${row('Top pool change over 24h',pct(t.priceChangePct))}
      ${row('Price',t.priceUsd.toLocaleString('en-US',{style:'currency',currency:'USD',maximumSignificantDigits:6}))}
      ${t.marketCapUsd!=null?row('Market cap',usd(t.marketCapUsd)):''}
      ${identity('Token mint',t.address)}</section>
      ${links.length?`<section><h2>Pool snapshots</h2>${links.map(e=>`<button ${eventLink(e)} class="link"><span>${text(e.headline)}<small>${stamp(e.observedAt)}</small></span>${tip}</button>`).join('')}</section>`:''}
      <small class="credit">${text(heatmap.scope)}<br>${text(heatmap.attribution)}</small>`
  }
  function observation(e) {
    const t = tokens.find(t=>t.address===e.mint)
    return `<small>${stamp(e.observedAt)}</small><h1>${text(e.headline)}</h1><p>${split(e.subject)}</p>
      <p class="lead">${text(e.summary)}</p>
      <section>${e.sectors?`<h2>${usd(e.metric.value)} in ${text(e.sectors[0].name)}</h2><p>24h turnover</p>`:''}
        ${e.facts.filter(f=>f.label!=='Snapshot'||f.value!==e.observedAt).map(f=>row(split(f.label)+(f.mint?`<small>${compact(f.mint)}</small>`:''),f.value.includes('T') && Number.isFinite(Date.parse(f.value))?stamp(f.value):text(f.value))).join('')}
        ${e.pool?identity('Pool address',e.pool):''}
      </section><p>${split(e.coverage)}</p>
      ${t?`<button ${tokenLink(t)} class="link"><span>View ${text(t.symbol)} token volume<small>${stamp(heatmap.fetchedAt)}</small></span>${tip}</button>`:''}
      <small class="credit">${text(e.attribution)}</small>`
  }
  root.innerHTML = `<link rel="stylesheet" href="${activityStyle}"><div class="stage">${home()}</div>`
  const stage = root.querySelector('.stage')
  const stack = []
  function back() {
    if (!stack.length) return
    stage.lastElementChild.remove()
    const origin = stack.pop()
    stage.lastElementChild.hidden=false
    origin.focus({preventScroll:true})
  }
  stage.onclick = event => {
    const b = event.target.closest('button')
    if (!b) return
    if (b.hasAttribute('data-back')) return back()
    const {mint,event:id} = b.dataset
    const content = mint ? token(tokens.find(t=>t.address===mint)) : id ? observation(events.find(e=>e.id===id)) : allTokens()
    const page = document.createElement('div')
    page.className='page'
    page.innerHTML = `<header><button data-back>${tip} Back</button></header><article tabindex="0">${content}</article>`
    stack.push(b)
    stage.lastElementChild.hidden=true
    stage.append(page)
    page.querySelector('button').focus({preventScroll:true})
  }
  stage.onkeydown = event => {
    if (event.key==='Escape' && stack.length) {
      event.preventDefault()
      event.stopPropagation()
      back()
    }
  }
})
