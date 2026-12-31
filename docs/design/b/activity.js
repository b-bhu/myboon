/* Each overview pairs observations from a fixed public edition. The chronological
   feed can advance independently without changing which event a tap opens. */
const activityStyle = new URL('activity.css?v=overview', document.currentScript.src).href
window.registerB('BActivity', root => {
  const {timeline,heatmap,sentiment} = window.bActivity
  const tokens = [...heatmap.tokens].sort((a,b)=>b.volumeUsd-a.volumeUsd)
  const tokenFor = mint=>tokens.find(t=>t.address===mint)
  const archive = new Map(timeline.items.map(e=>[e.id,e]))
  const text = s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const clean = s=>text(s).replaceAll(' · ',' / ')
  const usd = n=>n.toLocaleString('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2})
  const dollars = n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'})
  const fmt = (iso,opts)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',...opts}).format(new Date(iso))
  const date = iso=>fmt(iso,{day:'numeric',month:'short'})
  const time = iso=>fmt(iso,{hour:'2-digit',minute:'2-digit'})
  const clock = iso=>fmt(iso,{hour:'2-digit',minute:'2-digit',second:'2-digit'})
  const stamp = iso=>date(iso)+' at '+time(iso)+' IST'
  const pct = n=>(n>0?'+':'')+n.toLocaleString('en-US',{maximumFractionDigits:2}).replace('-','−')+'%'
  const fact = (e,label)=>e.facts.find(f=>f.label===label)?.value
  const rank = e=>fact(e,'Trending rank')
  const pair = e=>text(e.headline.split(' ').find(word=>word.includes('/')) || e.symbol)
  const venue = e=>text(e.subject.split(' · ')[0])
  const tokenLink = t=>'data-mint="'+text(t.address)+'"'
  const eventLink = e=>'data-event="'+text(e.id)+'"'
  const icon = path=>'<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'
  const tip = icon('M9 5l7 7-7 7')
  const arrow = icon('M4 12h16m-7-7 7 7-7 7')
  const backIcon = icon('M20 12H4m7-7-7 7 7 7')
  const down = icon('M12 4v16m-7-7 7 7 7-7')
  const refresh = icon('M20 11a8 8 0 1 0-1.6 6M20 5v6h-6')
  const compact = id=>text(id.slice(0,5)+'…'+id.slice(-5))
  const source = (e,more='')=>`<details class="source"><summary>Source and coverage${tip}</summary>
    <p>${clean(e.attribution)}. ${clean(e.coverage||e.scope)}</p>${more}
    ${e.pool?'<small>Pool address</small><code>'+text(e.pool)+'</code>':''}
    ${e.mint?'<small>Token mint</small><code>'+text(e.mint)+'</code>':''}
    </details>`

  const published = timeline.items
  const sectors = published.filter(e=>e.kind==='sectors'&&e.sectors?.length)
  const newer = sectors[0], older = sectors.find(e=>e.window===newer.window && e.observedAt<newer.observedAt)
  const sectorRows = newer.sectors.map(s=>({...s,prior:older?.sectors.find(a=>a.categoryId===s.categoryId)?.volumeUsd}))
  const meme = sectorRows.find(s=>s.categoryId==='meme')
  const poolOpen = published.find(e=>fact(e,'Turnover since open'))
  const trending = published.find(rank)
  const search = published.find(e=>e.kind==='discovery'&&e.metric.unit==='rank')
  const firstSearch = published.find(e=>e.signal===search.signal && e.pool===search.pool && e.mint===search.mint
    && e.quoteMint===search.quoteMint && e.dex===search.dex && e.window===search.window && e.observedAt<search.observedAt)
  const elapsed = e=>Math.round((Date.parse(fact(e,'Snapshot'))-Date.parse(fact(e,'Pool opened')))/1000)
  const liquidity = e=>window.bActivityLiquidity?.[e.id]
  const movements = e=>(liquidity(e)?.items||[]).filter(m=>Number.isFinite(m.volumeUsd))
  const laterRemoval = e=>movements(e)
    .filter(m=>m.kind==='remove' && Date.parse(m.observedAt)>Date.parse(fact(e,'Snapshot')))
    .reduce((max,m)=>!max||m.volumeUsd>max.volumeUsd?m:max,null)

  // Both observations use the same dollar scale. Rolling windows can overlap.
  function sectorsGraphic() {
    const max = Math.max(...sectorRows.flatMap(s=>[s.volumeUsd,s.prior||0]))
    const bar = n=>n==null?'':`<i style="height:${100*n/max}%"></i>`
    return `<span class="chart">
      <span class="key"><span>${time(older.observedAt)}</span><span>${time(newer.observedAt)} IST</span></span>
      <span class="groups">${sectorRows.map(s=>`<span class="sector">
        <span class="bars">${bar(s.prior)}${bar(s.volumeUsd)}</span>
        <strong>${text(s.name)}</strong>
        <span class="amounts"><span>${s.prior==null?'':usd(s.prior)}</span>${usd(s.volumeUsd)}</span>
      </span>`).join('')}</span></span>`
  }
  function home() {
    const change = Math.round((meme.volumeUsd/meme.prior-1)*100)
    const removal = laterRemoval(poolOpen)
    return `<main tabindex="0">
      <header class="mast"><b>Solana</b><time>${fmt(timeline.asOf,{day:'numeric',month:'short',year:'numeric'})} IST</time><button data-feed>Feed ${down}</button></header>
      <button class="lead" ${eventLink(newer)}>
        <span class="display">Memecoin turnover rose <em>${change}%</em></span>
        <span>DeFi led 24h turnover in both samples of 21 Solana pools.</span>
        ${sectorsGraphic()}
        <span class="more">Compare sectors and see DeFi pools ${arrow}</span>
      </button>
      <div class="picks">
        <button ${eventLink(poolOpen)}><small>New pool ${tip}</small>
          <strong>${pair(poolOpen)}</strong>
          <span><b>${fact(poolOpen,'Turnover since open')}</b> traded in about ${elapsed(poolOpen)} seconds.</span>
          ${removal?`<span>${usd(removal.volumeUsd)} removed at ${time(removal.observedAt)}.</span>`:''}
        </button>
        <button ${eventLink(trending)}><small>Trending ${rank(trending)} ${tip}</small>
          <strong>${pair(trending)}</strong>
          <span><b>${usd(trending.metric.value)}</b> traded over 24 hours.</span>
          <span>${text(fact(trending,'Liquidity'))} in pool liquidity.</span>
        </button>
      </div>
      <button class="tokens" data-all><span class="mini" aria-hidden="true">${tokens.slice(0,5).map(t=>`<i style="flex-grow:${t.volumeUsd}"></i>`).join('')}</span>
        <span><b>Token volume</b><small>Trending pools at ${time(heatmap.fetchedAt)} IST</small></span><em>All ${tokens.length} ${tip}</em></button>
      <section id="feed"><header><h2>Activity feed</h2><button data-refresh>Refresh ${refresh}</button></header>
        <small role="status"></small><button data-pending hidden>Show latest activity ↑</button><div class="stream"></div>
      </section>
      <small class="credit">${text(heatmap.attribution)}</small>
    </main>`
  }

  function sectorDetail(e) {
    const compare = e===newer || e===older
    const strongest = e.sectors[0]
    const buttons = compare?`<div class="select">${[older,newer].map(row=>`<button data-sector="${text(row.id)}" aria-pressed="${row===e}">${time(row.observedAt)} IST</button>`).join('')}</div>`:''
    return `<h1>${text(e.headline)}</h1>
      ${compare?`<p>Memecoins rose from <b>${usd(meme.prior)}</b> to <b>${usd(meme.volumeUsd)}</b> in 24h turnover. The windows overlap and the pool sample can change.</p>${sectorsGraphic()}`:''}
      <section class="breakdown"><h2>${text(strongest.name)} pools</h2>${buttons}
      <p>${text(e.summary)}</p>
      ${e.facts.map(f=>{
        const [name,dex]=f.label.split(' · ')
        const t=tokenFor(f.mint)
        const node=t?'button':'div'
        return `<${node} class="pool" ${t?tokenLink(t):''}><span>${text(name)}<small>${text(dex)} ${f.mint?compact(f.mint):''}</small></span><b>${text(f.value)}${t?tip:''}</b></${node}>`
      }).join('')}</section>`
  }

  function searchDetail(e) {
    const pairEvents=[firstSearch,search]
    // Preserve each returned amount in the label; lengths only use its printed precision.
    const amounts=pairEvents.map(row=>fact(row,'Turnover · 24h'))
    const dollarsK=amounts.map(s=>Number(s?.match(/^\$([\d.]+)K$/)?.[1]))
    return `<h1>${pair(e)} ranked #${search.metric.value} at both checks</h1>
      <p>Its cross-network search rank stayed the same while 24h turnover fell on ${venue(e)}.</p>
      <figure class="turnover">${pairEvents.map((row,i)=>`<div class="${row===e?'picked':''}">
        <time>${time(row.observedAt)} IST</time><strong>${text(amounts[i])}</strong>
        <i style="width:${100*dollarsK[i]/Math.max(...dollarsK)}%"></i>
        <small>${text(fact(row,'Liquidity'))} in liquidity</small></div>`).join('')}</figure>
      <p>These 24h totals overlap. They include buys and sells and don’t tell us which side led.</p>`
  }

  function poolDetail(e) {
    if(e===firstSearch || e===search) return searchDetail(e)
    const opened=fact(e,'Pool opened'), dollarsAtOpen=fact(e,'Turnover since open')
    if(opened && dollarsAtOpen && fact(e,'Liquidity') && Number.isFinite(elapsed(e)) && elapsed(e)>=0) {
      const after=laterRemoval(e)
      return `<h1>${pair(e)} on ${venue(e)}</h1>
        <p>About ${elapsed(e)} seconds after opening, the pool had already traded <b>${text(dollarsAtOpen)}</b>.</p>
        <div class="sequence">
          <div><time>${clock(opened)}</time><b>Pool opened</b></div>
          <div><time>${clock(fact(e,'Snapshot'))}</time><b>${text(fact(e,'Liquidity'))} in liquidity</b></div>
          ${after?`<div><time>${clock(after.observedAt)}</time><b>${dollars(after.volumeUsd)} removed</b></div>`:''}
        </div>
        <p>${after?'That was the largest removal in the later sample. These snapshots can’t tell us how much liquidity remains.':text(e.summary)}</p>`
    }
    if(rank(e) && e.metric.unit==='usd' && fact(e,'Liquidity')) {
      return `<h1>${pair(e)} ranked ${text(rank(e))} among trending Solana pools</h1>
        <p>Traders exchanged <b>${usd(e.metric.value)}</b> in this ${venue(e)} pool over 24 hours. It held <b>${text(fact(e,'Liquidity'))}</b> in liquidity at the snapshot.</p>
        <p class="muted">${text(e.summary)}</p>`
    }
    return basic(e)
  }
  function liquidityDetail(e) {
    const page=liquidity(e)
    if(!page) return ''
    const items=movements(e)
    const removed=items.filter(m=>m.kind==='remove').length
    if(!items.length) return `<small>No liquidity events in the sample at ${stamp(page.asOf)}.</small>`
    return `<details class="moves"><summary>Liquidity events ${tip}</summary>
      <small>Sample at ${stamp(page.asOf)}. Times in IST.</small>
      <p>${items.length-removed} additions and ${removed} removals in this sample.</p>
      <div class="samples">${items.map(m=>`<span class="${m.kind}"><b>${m.kind==='add'?'+':'−'}${dollars(m.volumeUsd)}</b><small>${date(m.observedAt)} at ${clock(m.observedAt)}</small></span>`).join('')}</div>
      <small>${text(page.attribution)}</small></details>`
  }
  function basic(e) {
    return `<h1>${clean(e.headline)}</h1><p>${clean(e.summary)}</p>
      ${e.facts.length?`<details><summary>Event details ${tip}</summary>${e.facts.map(f=>`<p>${clean(f.label)} <b>${clean(f.value)}</b></p>`).join('')}</details>`:''}`
  }
  function observation(e) {
    const t=tokenFor(e.mint)
    const match=e.kind==='macro' && e.signal==='sentiment_'+sentiment.asOf.slice(0,10)
    const body=e.kind==='sectors'&&e.sectors?.length?sectorDetail(e)
      :e.kind==='discovery'?poolDetail(e)
      :match?`<h1>${text(e.headline)}</h1><strong class="big">${e.metric.value} / 100</strong>
        <div class="meter"><i style="left:${e.metric.value}%"></i></div>
        <p>${text(sentiment.items[0].classification)} on ${date(sentiment.asOf)}. ${text(e.summary)}</p>`:basic(e)
    const opened = fact(e,'Pool opened')
    const when = opened && fact(e,'Turnover since open') && Number.isFinite(Date.parse(opened))
      ? 'Opened '+stamp(opened) : stamp(e.observedAt)
    return `<small>${when}</small>${body}
      ${t?`<button ${tokenLink(t)} class="link">Explore ${text(t.symbol)} token volume ${arrow}</button>`:''}
      ${liquidityDetail(e)}${source(e)}`
  }

  function allTokens() {
    return `<small>${stamp(heatmap.fetchedAt)}</small><h1>Token volume</h1>
      <p>Ranked by 24h token volume in the Solana sample. Percentages show price change in each token’s top pool.</p>
      <div class="token-map">${tokens.map((t,i)=>`<button ${tokenLink(t)} style="--volume:${100*t.volumeUsd/tokens[0].volumeUsd}%">
        <small>${i+1}</small><strong>${text(t.symbol)}</strong><b>${usd(t.volumeUsd)}</b><span class="${t.priceChangePct<0?'negative':''}">${pct(t.priceChangePct)}</span>
      </button>`).join('')}</div>${source(heatmap)}`
  }
  function token(t) {
    const links=published.filter(e=>e.mint===t.address)
    const price=t.priceUsd?.toLocaleString('en-US',{style:'currency',currency:'USD',maximumSignificantDigits:6})
    return `<small>${stamp(heatmap.fetchedAt)}</small><h1>${text(t.name)}</h1>
      <strong class="big">${usd(t.volumeUsd)}</strong>
      <p>24h volume for ${text(t.symbol)}, ranked <b>#${tokens.indexOf(t)+1}</b> of ${tokens.length} in the Solana sample.</p>
      <div class="spark" aria-hidden="true">${tokens.map(item=>`<i class="${item===t?'current':''}" style="height:${100*item.volumeUsd/tokens[0].volumeUsd}%"></i>`).join('')}</div>
      <p>${price?'The token price was <b>'+price+'</b>. ':''}${t.priceChangePct!=null?'Its top pool recorded a <b>'+pct(t.priceChangePct)+'</b> price change over 24 hours.':''}</p>
      ${t.marketCapUsd!=null?'<p class="muted">Market cap at the snapshot was '+usd(t.marketCapUsd)+'.</p>':''}
      ${links.length?`<section><h2>Pool activity</h2>${links.map(e=>`<button ${eventLink(e)} class="link"><span>${clean(e.headline)}<small>${stamp(e.observedAt)}</small></span>${tip}</button>`).join('')}</section>`:''}
      ${source(heatmap,'<small>Token mint</small><code>'+text(t.address)+'</code>')}`
  }

  root.innerHTML=`<link rel="stylesheet" href="${activityStyle}"><div class="stage">${home()}</div>`
  const $ = sel=>root.querySelector(sel)
  const stage=$('.stage'),main=$('main'),feed=$('#feed'),stream=$('.stream')
  const stack=[]
  let shown=timeline,pending,manual,failed=false
  function feedCopy(e) {
    if(e.kind==='sectors' && e.sectors?.length && e.metric.unit==='usd')
      return {title:clean(e.headline), value:usd(e.metric.value), label:text(e.window)+' turnover'}
    if(e.kind==='discovery'){
      const amount=fact(e,'Turnover · 24h')
      const label='24h turnover on '+venue(e)
      if(e.metric.unit==='rank' && amount && amount!=='Unavailable')
        return {title:clean(e.headline),value:text(amount),label}
      if(rank(e) && e.metric.unit==='usd' && e.window==='24h')
        return {title:pair(e)+' trends '+text(rank(e))+' on Solana',value:usd(e.metric.value),label}
      if(fact(e,'Turnover since open'))
        return {title:pair(e)+' opens on '+venue(e),note:text(fact(e,'Turnover since open'))+' traded since opening'}
    }
    return {title:clean(e.headline),note:clean(e.summary)}
  }
  // Keep the latest position in the feed. A ticker alone never identifies a pool.
  function feedGroups(items) {
    const groups=[], matches=new Map()
    for(const e of items) {
      const copy=feedCopy(e)
      const comparable=copy.value && (e.kind==='sectors' || (e.pool && e.mint && e.quoteMint && e.dex))
      const key=comparable && JSON.stringify([fmt(e.observedAt,{dateStyle:'short'}),e.kind,e.signal,
        e.pool,e.mint,e.quoteMint,e.dex,e.subject,e.headline,e.window,e.metric.label,e.metric.unit,e.attribution])
      const group=key && matches.get(key)
      if(group) group.push({e,...copy})
      else {
        const rows=[{e,...copy}]
        groups.push(rows)
        if(key) matches.set(key,rows)
      }
    }
    return groups
  }
  function feedEntry(rows) {
    const {e,title,note,value,label}=rows[0]
    if(rows.length===1) return `<button class="single" ${eventLink(e)}>
      <b>${title}</b>${tip}
      <small>${note || value+' in '+label}</small><time>${time(e.observedAt)}</time>
    </button>`
    // Each endpoint opens its own observation. The headline opens the latest.
    return `<div class="checks"><b>${title}${tip}</b><small>${label}</small>
      <div class="readings">${rows.slice().reverse().map(row=>`
        <button ${eventLink(row.e)} aria-label="${title}, ${label}, ${row.value} at ${time(row.e.observedAt)} IST">
          <time>${time(row.e.observedAt)}</time><strong>${row.value}</strong>
        </button>`).join(rows.length===2?arrow:'')}</div></div>`
  }
  function status() {
    const note=failed?'Refresh unavailable. Showing ':shown.partial?'Partial coverage as of ':'Updated '
    $('#feed [role="status"]').textContent=note+stamp(shown.asOf)
    $('[data-pending]').hidden=!pending
  }
  function show(page) {
    shown=page
    pending=null
    // Keep the overview's IDs and the currently displayed feed only.
    archive.clear()
    for(const e of published) archive.set(e.id,e)
    let day=''
    for(const e of page.items) if(!archive.has(e.id)) archive.set(e.id,e)
    stream.innerHTML=feedGroups(page.items).map(rows=>{
      const next=date(rows[0].e.observedAt)
      const heading=next===day?'':'<h3>'+next+' IST</h3>'
      day=next
      return heading+feedEntry(rows)
    }).join('') || '<p>No observations in this sample.</p>'
    status()
  }
  function receive(page,force=false) {
    if(Date.parse(page.asOf)<Date.parse((pending||shown).asOf))return
    failed=false
    const changes=page.items.length!==shown.items.length || page.items.some((e,i)=>e.id!==shown.items[i]?.id)
    const reading=(main.scrollTop>0 && main.scrollTop+main.clientHeight>feed.offsetTop) || stream.contains(root.activeElement)
    if((stack.length || (!force && reading)) && changes) {
      pending=page
      status()
    } else if(!changes) {
      shown=page
      pending=null
      status()
    } else show(page)
  }
  function error() {
    failed=true
    status()
  }
  async function reload(b) {
    if(manual||!window.bActivityRefresh) return
    manual=new AbortController()
    b.disabled=true
    b.textContent='Refreshing…'
    try { receive(await window.bActivityRefresh(manual.signal),true) }
    catch { if(!manual.signal.aborted) error() }
    finally { manual=null;b.innerHTML='Refresh '+refresh;b.disabled=false }
  }
  function back() {
    if(!stack.length)return
    stage.lastElementChild.remove()
    const {origin,y}=stack.pop()
    const previous=stage.lastElementChild
    previous.hidden=false
    ;(previous===main?main:previous.querySelector('article')).scrollTop=y
    origin.focus({preventScroll:true})
  }
  function jump() {
    main.scrollTop+=feed.getBoundingClientRect().top-main.getBoundingClientRect().top
    $('[data-refresh]').focus({preventScroll:true})
  }
  stage.onclick=event=>{
    const b=event.target.closest('button')
    if(!b)return
    const data=b.dataset
    if('back' in data)return back()
    if('feed' in data)return jump()
    if('refresh' in data)return reload(b)
    if('pending' in data){show(pending);return jump()}
    if(data.sector){
      const article=b.closest('article')
      const selected=archive.get(data.sector)
      const previous=article.querySelector('.breakdown')
      const copy=document.createElement('template')
      copy.innerHTML=sectorDetail(selected)
      previous.replaceWith(copy.content.querySelector('.breakdown'))
      article.querySelector('small').textContent=stamp(selected.observedAt)
      article.querySelector('[aria-pressed=true]').focus({preventScroll:true})
      return
    }
    const previous=b.closest('main,article')
    const content=data.mint?token(tokenFor(data.mint)):data.event?observation(archive.get(data.event)):allTokens()
    const page=document.createElement('div')
    page.className='page'
    page.innerHTML=`<header><button data-back>${backIcon} Back</button></header><article tabindex="0">${content}</article>`
    stack.push({origin:b,y:previous.scrollTop})
    stage.lastElementChild.hidden=true
    stage.append(page)
    page.querySelector('button').focus({preventScroll:true})
  }
  stage.onkeydown=event=>{
    if(event.key==='Escape'&&stack.length){
      event.preventDefault()
      event.stopPropagation()
      back()
    }
  }
  show(timeline)
  const stop=window.watchBActivity?.(root.host,receive,error)
  return ()=>{stop?.();manual?.abort()}
})
