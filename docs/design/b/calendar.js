const calendarURL = new URL('calendar.css', document.currentScript.src).href
window.registerB('BCalendar', root => {
  const {events, now, history} = window.bCalendar
  const instant = Date.parse(now)
  const local = iso => new Date(Date.parse(iso) + 330 * 60000).toISOString()
  const today = local(now).slice(0,10)
  const first = '2026-12-01', last = '2027-01-31'
  const dayAt = (day,n) => new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10)
  const fmt = (day,opts) => new Date(day).toLocaleDateString('en-GB',{timeZone:'UTC',...opts})
  const date = day => fmt(day,{day:'numeric',month:'short'})
  const weekday = day => fmt(day,{weekday:'short'})
  const $ = s => root.querySelector(s)
  const text = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const num = n => n.toLocaleString('en-US',{maximumFractionDigits:4}).replace('-','−')
  const qty = (n,u) => n==null ? '—' : num(n) + text(u==='Points'||u==='Index'||!u?'':u)
  const usd = n => n==null ? '—' : n.toLocaleString('en-US',{style:'currency',currency:'USD',notation:'compact',minimumFractionDigits:0,maximumFractionDigits:2})
  const upcoming = e => e.startsAt && Date.parse(e.startsAt)>instant
  const byDay = Object.groupBy(events, e=>e.localDay)
  const at = new Map(events.map((e,i)=>[e.id,i]))
  const names = {
    'us-cpi':'US CPI inflation', 'us-jobs-report-nfp':'US nonfarm payrolls',
    'us-gdp':'US GDP growth', 'fomc-rate-decision':'Fed rate decision',
    'us-ppi':'US producer prices','us-retail-sales':'US retail sales'
  }
  const title = e => text(names[e.entitySlug] || [e.country,e.title,e.unit==='Index'?'index':''].filter(Boolean).join(' '))
  const paths = {
    back:'M20 12H4 M11 5l-7 7 7 7', left:'M15 6l-6 6 6 6', right:'M9 6l6 6-6 6',
    down:'M6 9l6 6 6-6', find:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
    minus:'M5 12h14', plus:'M5 12h14 M12 5v14'
  }
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`
  const button = (action,label,glyph) => `<button data-do="${action}" aria-label="${label}">${icon(glyph)}</button>`
  const reminder = new Set()
  let start = today
  root.innerHTML = `<link rel="stylesheet" href="${calendarURL}">
    <div class="stage">
      <div class="agenda">
        <header>
          <h2 id="range"></h2>
          <button data-do="today">Today</button>
          ${button('prev','Previous week','left')}${button('next','Next week','right')}
          ${button('search','Search events','find')}
        </header>
        <nav aria-label="Days this week"></nav>
        <main tabindex="0" aria-label="Week agenda"></main>
      </div>
      <div class="search" hidden>
        <header>${button('back','Back to calendar','back')}<input type="search" placeholder="Search CPI, Fed, earnings…" aria-label="Find event"></header>
        <div class="results"></div>
      </div>
      <div class="detail" hidden></div>
    </div>`
  const main = $('main')
  const nav = $('nav')
  const clock = minutes => {
    const tick = Array.from({length:12},(_,i)=>`<path transform="rotate(${30*i} 40 40)" d="M40 16v${i%3?2:4}"/>`).join('')
    return `<svg class="clock" viewBox="0 0 80 80" aria-hidden="true">
      <circle cx="40" cy="40" r="32" stroke="var(--border)" stroke-width="5"/>
      <circle cx="40" cy="40" r="32" stroke="var(--mint)" pathLength="60" stroke-width="5" stroke-dasharray="${Math.min(60,minutes)} 60" transform="rotate(-90 40 40)"/>
      <g stroke="var(--dim)" stroke-width="1.6">${tick}</g>
      <path d="M40 40L34 51M40 40L40 23" stroke-width="3"/><circle cx="40" cy="40" r="3" fill="var(--mint)" stroke="none"/>
    </svg>`
  }

  // Rows in a release share one local time and country. Never combine same-hour
  // figures across countries, or mix up a forecast with an already reported number.
  function release(group) {
    const row = group[0]
    const t = row.localTime || 'Time unconfirmed'
    const next = row.localDay===today && upcoming(row) && row===events.find(upcoming)
    const claims = row.country==='US' && group.length===3 && group.every(e=>/jobless claims/i.test(e.title))
    const labels = e => claims ? (/initial/i.test(e.title)?'Initial claims':/continuing/i.test(e.title)?'Continuing':'4-week average') : title(e)
    const minutes = Math.ceil((Date.parse(row.startsAt)-instant)/60000)
    const result = group.some(e=>e.actual!=null)
    const forecast = group.some(e=>e.estimate!=null)
    const previous = group.some(e=>e.previous!=null)
    const columns = [result && 'Actual',forecast && 'Forecast',previous && 'Previous'].filter(Boolean).slice(0,2)
    const groupRows = claims ? [...group].sort((a,b)=>labels(b).localeCompare(labels(a))) : group
    return `<div class="release ${next?'feature':''}">
      ${next?`<div class="moment"><div><span class="soon">${t} IST &nbsp; In ${minutes} min</span><h3>${claims?'US jobless claims':text(row.country||'Upcoming')+' releases'}</h3></div>${clock(minutes)}</div>`:''}
      <div class="columns"><strong>${next?'':t}</strong>${columns.map(c=>`<span>${c}</span>`).join('')}<i></i></div>
      ${groupRows.map(e=>`<button class="columns" data-event="${at.get(e.id)}" aria-label="${title(e)}, ${t}, ${columns.map(c=>c+' '+qty(e[c==='Forecast'?'estimate':c.toLowerCase()],e.unit)).join(', ')}">
        <span>${labels(e)}</span>${columns.map(c=>`<b>${qty(e[c==='Forecast'?'estimate':c.toLowerCase()],e.unit)}</b>`).join('')}${icon('right')}
      </button>`).join('')}
    </div>`
  }
  function timed(rows) {
    return Object.values(Object.groupBy(rows,e=>e.localTime+'-'+e.country)).map(release).join('')
  }
  function earning(e) {
    const eps = e.epsActual!=null || (e.revenueActual==null && e.epsEstimated!=null)
    const actual = eps ? e.epsActual : e.revenueActual
    const value = actual ?? (eps ? e.epsEstimated : e.revenueEstimated)
    return `<button class="earn" data-event="${at.get(e.id)}"><span>${title(e)}<small>Time unconfirmed</small></span>
      ${value==null?'':`<span><small>${eps?'EPS':'Revenue'} ${actual!=null?'actual':'forecast'}</small>${usd(value)}</span>`}${icon('right')}</button>`
  }
  function dayContent(day) {
    const rows = byDay[day] || []
    const reports = rows.filter(e=>e.type==='earnings')
    const macro = rows.filter(e=>e.type==='economic')
    const earlier = macro.filter(e=>day===today && e.startsAt && !upcoming(e))
    const label = day===today?'Today':weekday(day)
    return `<section data-day="${day}">
      <h3>${label} <span>${date(day)}</span>${day===today?'<small>Replay at '+local(now).slice(11,16)+' IST</small>':day===start?'<small>India time</small>':''}</h3>
      ${!rows.length?'<p>No scheduled events</p>':''}
      ${timed(macro.filter(e=>!earlier.includes(e)))}
      ${reports.length>2?`<details><summary>${reports.length} earnings reports${icon('down')}</summary>${reports.map(earning).join('')}</details>`:reports.map(earning).join('')}
      ${earlier.length?`<details><summary>Earlier today <small>${earlier.length} events</small>${icon('down')}</summary>${timed(earlier)}</details>`:''}
      ${day===today && start===today ? nextMacro() : ''}
    </section>`
  }
  function nextMacro() {
    const e=events.find(item=>item.localDay>today && item.localTime && item.type==='economic')
    if(!e || e.localDay>dayAt(start,6)) return ''
    const pair = events.filter(item=>item.startsAt===e.startsAt && item.country===e.country)
    const names = pair.map(item=>item.title.replace(/ \([^)]+\)$/, '').replace('JOLTs','JOLTS'))
    return `<button class="jump" data-jump="${e.localDay}"><span>Next macro day</span><b>${weekday(e.localDay)} ${date(e.localDay)} at ${e.localTime}</b>${icon('right')}<strong>${text(names.join(' and '))}</strong></button>`
  }
  let selectedTail
  function select(day) {
    for(const b of nav.children) b.setAttribute('aria-pressed',String(b.dataset.day===day))
    for(const section of main.querySelectorAll('section')) section.classList.toggle('selected',section.dataset.day===day)
  }
  function week(day) {
    selectedTail=null
    start = day
    const days = Array.from({length:7},(_,i)=>dayAt(day,i)).filter(d=>d>=first && d<=last)
    $('#range').textContent = date(days[0]) + ' – ' + date(days.at(-1))
    $('[data-do="prev"]').disabled = days[0]===first
    $('[data-do="next"]').disabled = days.at(-1)===last
    nav.innerHTML = days.map(d=>`<button data-day="${d}" aria-label="${weekday(d)} ${date(d)}, ${byDay[d]?.length||0} events" class="${byDay[d]?'':'quiet'}">
      <small>${weekday(d)}</small><b>${Number(d.slice(-2))}</b></button>`).join('')
    main.innerHTML = days.map(dayContent).join('') + `<p class="source">Backpack calendar as of 31 Dec 2026 at ${local(now).slice(11,16)} IST</p>`
    main.scrollTop=0
    select(days[0])
  }
  main.onscroll = () => {
    if (selectedTail && Math.abs(main.scrollTop-selectedTail.y)<1) return
    selectedTail=null
    const edge = main.getBoundingClientRect().top+5
    const visible = Array.from(main.querySelectorAll('section')).filter(e=>e.getBoundingClientRect().top<=edge)
    if(visible.length) select(visible.at(-1).dataset.day)
  }
  function jump(day) {
    const section = main.querySelector('[data-day="'+day+'"]')
    main.scrollTop += section.getBoundingClientRect().top - main.getBoundingClientRect().top
    // A short final day can't always scroll as far as the top.
    selectedTail={y:main.scrollTop}
    select(day)
  }

  const search = $('.search'), detail = $('.detail'), input = $('input')
  const matches = events.map(e=>[e.title,e.country,names[e.entitySlug],e.entitySlug,e.symbol,date(e.localDay)].join(' ').toLowerCase())
  const picks = events.filter(e=>upcoming(e) && history[e.id]?.releases.length)
  function find() {
    const query = input.value.trim().toLowerCase()
    const terms = query.split(/\s+/)
    const results = query ? events.filter((e,i)=>terms.every(t=>matches[i].includes(t))) : picks
    $('.results').innerHTML = `<h3>${query ? results.length+' matches' : 'Upcoming with history'}</h3>
      ${results.map(e=>`<button data-event="${at.get(e.id)}"><span><small>${weekday(e.localDay)} ${date(e.localDay)} &nbsp; ${e.localTime ? e.localTime+' IST' : 'Time unconfirmed'}</small>${title(e)}</span>${icon('right')}</button>`).join('')}`
    $('.results').scrollTop=0
  }
  input.oninput = find
  function facts(e) {
    const item = (label,value) => value==='—' ? '' : `<div><small>${label}</small><b>${value}</b></div>`
    const f = e.type==='earnings'
      ? [['EPS',e.epsActual],['EPS forecast',e.epsEstimated],['Revenue',e.revenueActual],['Revenue forecast',e.revenueEstimated]].map(([label,n])=>item(label,usd(n))).join('')
      : [['Actual',e.actual],['Forecast',e.estimate],['Previous',e.previous]].map(([label,n])=>item(label,qty(n,e.unit))).join('')
    return f ? `<div class="facts">${f}</div>` : ''
  }

  const pct = value => (value>0?'+':'')+num(value)+'%'
  // A difference from last month and a difference from consensus are separate questions.
  function cpiComparison(e,rows) {
    if(e.entitySlug!=='us-cpi') return ''
    const match = rows.find(r=>r.actual!=null && r.actual===r.estimate)
    if(!match) return ''
    const surprise = rows.find(r=>r.actual===match.actual && r.estimate!=null && r.actual!==r.estimate)
    if(!surprise) return ''
    const month = r=>fmt(r.date,{month:'long'})
    return `<p class="comparison">At ${qty(match.actual,match.unit)}, ${month(surprise)} was ${surprise.actual>surprise.estimate?'above':'below'} forecast and ${month(match)} matched it.</p>`
  }
  function previous(e,rows) {
    if (!rows.length) return ''
    const markets = history[e.id].markets
    const name = r => r.kind==='spot' ? r.instrument+' spot' : (markets.find(m=>m.symbol===r.instrument)?.displaySymbol || r.instrument)+' perp'
    return `<h3>Previous releases</h3>
      ${cpiComparison(e,rows)}
      <div class="past headings"><span>Release</span><span>Forecast</span><span>Actual</span><span>BTC 24h</span>${icon('down')}</div>
      ${rows.map(r=>{
        const moves=r.reactions || []
        const spot=moves.find(m=>m.kind==='spot' && m.instrument==='Bitcoin')
        const stamp=r.startsAt ? local(r.startsAt) : r.date
        const move=m=>`<b class="${m.changePct<0?'fall':'rise'}">${pct(m.changePct)}</b>`
        return `<details>
          <summary class="past"><strong>${date(stamp.slice(0,10))}</strong><span>${qty(r.estimate,r.unit)}</span><b>${qty(r.actual,r.unit)}</b>${spot?move(spot):'<span>—</span>'}${icon('down')}</summary>
          <div class="context"><b>${text(r.title)}</b>
          <p>${r.startsAt ? stamp.slice(11,16)+' IST' : 'Time unconfirmed'}${r.previous!=null?' &nbsp; Previous '+qty(r.previous,r.unit):''}</p>
          ${moves.length ? `<p>24h from ${date(local(moves[0].from).slice(0,10))} at ${local(moves[0].from).slice(11,16)} IST</p>` : ''}
          ${moves.map(m=>`<div><span>${text(name(m))}</span>${move(m)}</div>`).join('')}
          </div></details>`
      }).join('')}
      <p class="fine">BTC spot over the 24 hours around each past release. These moves don’t predict the next one. A dash means no figure was supplied.</p>
      <p class="source">Spot data by CoinGecko API. Perpetuals by Hyperliquid.</p>`
  }

  let origin
  function open(e,source) {
    origin=source
    const rows = history[e.id]?.releases || []
    const scheduled = e.localTime ? e.localTime+' IST' : 'Time unconfirmed'
    detail.innerHTML = `<header><button data-do="back">${icon('back')}${search.hidden?'Calendar':'Search'}</button>
        ${upcoming(e)?'<button data-do="remind"></button>':''}</header>
      <article tabindex="0">
        <p class="stamp">${weekday(e.localDay)} ${date(e.localDay)} ${e.localDay.slice(0,4)} &nbsp; ${scheduled}</p>
        <h2>${title(e)}</h2>
        ${names[e.entitySlug] && e.entitySlug!=='fomc-rate-decision'?`<p>${text(e.title)}</p>`:''}
        ${facts(e)}
        ${previous(e,rows)}
        <p class="source">Backpack calendar as of 31 Dec 2026</p>
      </article>`
    if(upcoming(e)){
      const b = detail.querySelector('[data-do="remind"]')
      const label = () => {
        b.textContent = reminder.has(e.id)?'Reminder on (demo)':'Remind me'
        b.setAttribute('aria-pressed',String(reminder.has(e.id)))
      }
      label()
      b.onclick=()=>{if(reminder.has(e.id))reminder.delete(e.id);else reminder.add(e.id);label()}
    }
    $('.agenda').inert=search.inert=true
    detail.hidden=false
    detail.querySelector('button').focus({preventScroll:true})
  }
  function back() {
    if(!detail.hidden){
      detail.hidden=true
      search.inert=false
      $('.agenda').inert=!search.hidden
      origin.focus({preventScroll:true})
    } else {
      $('.agenda').inert=false
      search.hidden=true
      $('[data-do="search"]').focus({preventScroll:true})
    }
  }
  $('.stage').onkeydown = event=>{
    if(event.key==='Escape' && (!detail.hidden || !search.hidden)){
      event.preventDefault()
      event.stopPropagation()
      back()
    }
  }
  $('.stage').onclick = event=>{
    const b=event.target.closest('button')
    if (!b) return
    if (b.dataset.day || b.dataset.jump) return jump(b.dataset.day || b.dataset.jump)
    if (b.dataset.event!=null) return open(events[b.dataset.event],b)
    switch(b.dataset.do) {
      case 'today':week(today);break
      case 'prev':week(dayAt(start,-7));break
      case 'next':week(dayAt(start,7));break
      case 'search':
        $('.agenda').inert=true
        search.hidden=false
        input.value=''
        find()
        input.focus({preventScroll:true})
        break
      case 'back':back();break
    }
  }
  week(today)
})
