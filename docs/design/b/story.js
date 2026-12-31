// BStory is an edited replay of one subject, not a generated explanation.
// The story clock includes reports BETWEEN the hourly perpetual closes.
window.registerB('BStory', root => {
  const zec = feedDec22.find(s => s.perp === 'ZEC')
  const btc = feedDec22.find(s => s.perp === 'BTC')
  const related = feedDec22.find(s => s.name === 'Anthropic')?.more.find(([, title]) => title.includes('Zcash'))
  const source = typeof zecSource === 'undefined' ? null : zecSource
  const minute = stamp => Number(stamp.slice(0, 2)) * 60 + Number(stamp.slice(3))
  const clock = time => new Date(Date.UTC(2026, 11, 22, 0, time)).toISOString().slice(11, 16)
  const dollars = n => '$' + n.toFixed(2)
  const change = (asset, i, from = i - 1) => {
    const pct = (asset.closes[i] / asset.closes[from] - 1) * 100
    return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%'
  }
  const reports = [[zec.time, zec.title], ...zec.more].map(([time, title]) => ({ at: minute(time), title }))
  const notesAt = related ? minute(related[0]) : Infinity
  const last = 23 * 60
  const closes = zec.closes.map((_, i) => (i - 1) * 60)
  const stops = [...new Set([...closes, ...reports.map(r => r.at), ...(related ? [notesAt] : [])])]
    .sort((a, b) => a - b)
  const jump = 20 * 60
  const up = change(zec, 21)
  const lead = minute(zec.time)
  const chevron = '<svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.3"/></svg>'
  const rewind = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 10 10 4v12zm8 0 8-6v12z" fill="currentColor"/></svg>'
  const $ = selector => root.querySelector(selector)
  root.innerHTML = `
    <link rel="stylesheet" href="story.css">
    <section aria-label="Zcash story">
      <header>
        <span class="identity">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="12" fill="var(--gold)"/>
            <path d="M7 7h9L8 17h9M12 3.5V7m0 10v3.5" stroke="var(--walletCore)" fill="none" stroke-width="2.6"/>
          </svg>Zcash
        </span>
        <span class="day"></span>
        <button class="prev" aria-label="Previous close or report">${chevron}</button>
        <time></time>
        <button class="next" aria-label="Next close or report">${chevron}</button>
        <button class="return"></button>
      </header>
      <article>
        <h1></h1>
        <div class="plot">
          <div class="track" role="slider" aria-label="Rewind the story by close or report" tabindex="0"
            aria-valuemin="0" aria-valuemax="${stops.length - 1}">
            <svg viewBox="0 0 360 137" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="ink" x2="0" y2="1">
                  <stop stop-color="var(--viridian)" stop-opacity=".65"/>
                  <stop offset="1" stop-color="var(--primary)" stop-opacity=".24"/>
                </linearGradient>
              </defs>
              <path class="area" fill="url(#ink)"/>
              <path class="line" fill="none" stroke="var(--viridian)" stroke-width="3.5" stroke-linejoin="round"/>
              <path class="lift" fill="none" stroke="var(--gold)" stroke-width="4.5" stroke-linecap="round"/>
              <path class="edge" stroke="var(--gold)" stroke-width="1.8" stroke-dasharray="3 3"/>
              <circle class="close" r="5" fill="var(--bone)" stroke="var(--ground)" stroke-width="2"/>
              <g class="handle" fill="var(--gold)">
                <circle r="10.5" stroke="var(--ground)" stroke-width="2"/>
                <path d="m-1 -4 -4 4 4 4m3 -8 4 4 -4 4" stroke="var(--walletCore)" fill="none" stroke-width="1.6" stroke-linejoin="round"/>
              </g>
            </svg>
            <div class="axis" aria-hidden="true"><span>23:00</span><span>05:00</span><span>11:00</span><span>17:00</span><span>23:00</span></div>
          </div>
          <div class="readout">
            <span class="value"></span> <span class="gain"></span> <span class="label"></span>
          </div>
          <button class="jump">${rewind} Rewind to 20:00</button>
          <span class="cancel" hidden>Release to cancel</span>
        </div>
        <div class="caption">Hyperliquid ZEC perp <span>Drag to rewind</span></div>
        <p class="window"></p>
        <p class="fact"></p>
        <p class="follow"></p>
        <div class="paper" hidden>
          <p class="subject">Claude examined how Zcash could adapt to quantum computing.</p>
          <blockquote></blockquote>
          <a target="_blank" rel="noopener noreferrer"></a>
          <p class="account"></p>
        </div>
        <aside>
          <h2>MyBoon’s take<svg viewBox="0 0 134 10" preserveAspectRatio="none" aria-hidden="true">
            <path d="M1 8Q52 -2 133 5Q83 3 53 9L71 5Q35 4 1 8Z" fill="currentColor"/></svg></h2>
          <p class="take"></p>
          <details class="timing">
            <summary>How we checked</summary>
            <p class="comparison"></p>
            <p class="fork"></p>
            <p class="basis"></p>
          </details>
        </aside>
        <div class="context">
          <h2>What else happened?</h2>
          <p>Large holders moved roughly 28,000 ZEC to Binance before the rally. At 21:02, Zcash teams proposed pausing Sapling withdrawals.</p>
        </div>
        <div class="wire">
          <h2 tabindex="-1">Rewind by report</h2>
          <ol></ol>
        </div>
        <footer></footer>
      </article>
    </section>`
  const section = $('section')
  const track = $('.track')
  const paper = $('.paper')
  const back = $('.return')
  const timing = $('.timing')
  $('.gain').textContent = change(zec, 24, 0) + ' 24h'
  $('.follow').textContent = 'Most of the rise came in the next three hours.'
  const baseline = 'The 22:32 headline says over 33%. We can’t verify it without a starting price.'
  $('.comparison').textContent = `From 19:00 to 20:00 UTC the ZEC perpetual rose from ${dollars(zec.closes[20])} to ${dollars(zec.closes[21])} (${up}). Bitcoin’s perpetual gained ${change(btc, 21).slice(1)} on the same exchange.`
  if (source?.forkUrl) {
    $('.fork').innerHTML = `Someone copied the research repository at 19:55 UTC. That dates the copy. We can’t confirm which notes it contained then or when traders saw them.<br><a target="_blank" rel="noopener noreferrer">See the GitHub record ↗</a>`
    $('.fork a').href = source.forkUrl
  } else $('.fork').hidden = true
  $('.basis').textContent = `The next three hours added ${change(zec, 24, 21).slice(1)}. Compounded over 19:00 to 23:00, ZEC rose ${change(zec, 24, 20).slice(1)} against Bitcoin’s ${change(btc, 24, 20).slice(1)}. That window ends after the 22:32 headline, so it can’t verify the reported figure.`

  // No quote is inferred from an edition headline. The other subject's
  // headline is evidence of coverage only, even if we also have the original.
  function showSource(t) {
    const proposal = t >= minute('21:02') && t < minute('21:56')
    paper.hidden = proposal ? !source?.saplingExcerpt : t < notesAt
    if (paper.hidden) return
    $('.subject').hidden = proposal || !source
    $('.account').hidden = !!source
    $('blockquote').hidden = $('.paper a').hidden = !source
    if (!source) {
      $('.account').textContent = t >= lead
        ? 'The 22:32 report says Anthropic described Zcash as possibly the most complex crypto system.'
        : t >= minute('20:57') ? 'The 20:57 report says Anthropic praised Zcash’s cryptography.'
          : 'The Anthropic feed mentions research on Bitcoin and Zcash.'
      return
    }
    $('blockquote').textContent = '“' + (proposal ? source.saplingExcerpt : source.excerpt) + '”'
    const link = $('.paper a')
    link.textContent = proposal ? 'Read the Sapling proposal ↗' : `${source.author} in ${source.publisher}’s research note ↗`
    link.title = proposal ? 'Zcash Community Forum' : source.title
    link.href = proposal ? source.saplingUrl : source.url
  }
  if (related) {
    reports.push({ at: notesAt, title: related[1], related: true })
    reports.sort((a,b) => b.at-a.at)
  }
  for (const report of reports) {
    const li = document.createElement('li')
    li.innerHTML = `<button><time>${clock(report.at)}</time><span></span>${chevron}</button>`
    li.querySelector('span').textContent = report.title
    if (report.related) {
      const tag = document.createElement('small')
      tag.textContent = 'From the Anthropic feed'
      li.querySelector('span').prepend(tag)
    }
    const original = report.related ? source?.url : report.at === minute('21:02') ? source?.saplingUrl : null
    if (original) {
      const link = document.createElement('a')
      link.href = original
      link.textContent = report.related ? 'Read Anthropic’s note ↗' : 'Read the Sapling proposal ↗'
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      li.append(link)
    }
    report.node = li
    li.querySelector('button').onclick = e => visit(report.at, e.currentTarget)
    $('ol').append(li)
  }

  // A price is always at its close. The handle sits on the story clock,
  // which can run ahead of the final known point without interpolating it.
  const x = t => 12 + (t + 60) * 336 / 1440
  const y = i => 100 - (zec.closes[i] - zec.closes[0]) * .435
  function draw(t, i) {
    const path = closes.slice(0, i + 1).map((at, k) => x(at) + ',' + y(k)).join(' L')
    $('.line').setAttribute('d', 'M' + path)
    $('.area').setAttribute('d', `M${path} V137 H12 Z`)
    $('.lift').setAttribute('d', t < jump ? '' : `M${x(jump - 60)} ${y(20)} L${x(jump)} ${y(21)}`)
    $('.close').setAttribute('cx', x(closes[i]))
    $('.close').setAttribute('cy', y(i))
    $('.edge').setAttribute('d', `M${x(t)} ${y(i) + 6} V137`)
    $('.handle').setAttribute('transform', `translate(${x(t)} 120)`)
  }

  // Edited at each boundary. Never use a newer headline to explain an
  // earlier close. BTC is the same venue and hour, not the press comparison.
  function copy(t, i) {
    const comparison = `ZEC gained ${up.slice(1)} in the hour to 20:00. Bitcoin gained ${change(btc, 21).slice(1)}.`
    const timing = related && t >= notesAt ? ` We first covered the note at ${related[0]}.` : ''
    const take = 'The note may have drawn attention to Zcash’s cryptography. Timing alone can’t tell us why people bought.'
    if (t >= lead) return [
      'Was ZEC moving<br><em>before the news?</em>',
      related ? `ZEC gained ${up.slice(1)} in the hour to 20:00, before our ${related[0]} report. We can’t tell if the jump began before Anthropic published the note.` : comparison,
      t === last
        ? 'Bitcoin rallied too, but ZEC’s percentage gain was more than four times Bitcoin’s from 19:00 to 23:00. Claude’s praise may have drawn extra attention to Zcash’s cryptography. We can’t tell what prompted people to buy.'
        : take,
    ]
    if (t >= minute('21:56')) return [
      'Report puts ZEC<br><em>up 29% in two hours</em>',
      'The 21:56 report puts Bitcoin up 5% over the same stretch.',
      take,
    ]
    if (t >= minute('21:02')) return [
      'Teams propose a <em>pause on Sapling withdrawals</em>',
      'The teams say Sapling holds under 1.5% of circulating ZEC. A pause still needs community and miner approval.',
      'This would affect one pool. The proposal came after the rally was already underway.',
    ]
    if (t >= minute('20:57')) return [
      '<em>ZEC up 17%</em> in the latest report',
      'The 20:57 report mentions Claude’s assessment of Zcash’s cryptography.',
      take,
    ]
    if (t >= minute('20:20')) return [
      '<em>ZEC briefly gains</em> more than 15%',
      'The 20:20 report mentions a research note. It doesn’t establish when the note went public.',
      `The jump was visible in the 20:00 close.${timing} We don’t know when traders saw the research.`,
    ]
    if (t >= notesAt) return [
      'First coverage of <em>Anthropic’s note</em>',
      'We first covered the note at ' + related[0] + '. ZEC had already gained ' + up.slice(1) + ' in the hour to 20:00.',
      'The price moved before our report. We don’t know when the note first became public, or when traders saw it.',
    ]
    if (t >= jump) return [
      `<em>ZEC surges ${up.slice(1)}</em> in one hour`,
      `From ${dollars(zec.closes[20])} at 19:00 to ${dollars(zec.closes[21])} at 20:00. Bitcoin gained just ${change(btc, 21).slice(1)}.`,
      'The gap points to a possible Zcash-specific move. We don’t know whether the earlier Binance deposits played a role.',
    ]
    if (t >= minute('03:14')) return [
      '<em>28,000 ZEC</em> moves to Binance',
      'At 03:14, a report said large holders had deposited roughly that amount, extending a run of inflows.',
      'Those coins could be sold on the exchange. Deposits alone don’t tell us whether the holders sold.',
    ]
    return [
      '<em>Zcash</em> before the first report',
      i ? `ZEC has moved ${change(zec, i, 0)} since the 23:00 close on December 21.` : 'The first hourly close in this edition.',
      'No Zcash coverage yet to help explain the price.',
    ]
  }

  let now, saved, gesture
  function render(t) {
    now = t
    const full = t === last
    const i = Math.floor(t / 60) + 1
    const stamp = clock(t)
    const close = clock(closes[i])
    const price = dollars(zec.closes[i])
    const [title, fact, take] = copy(t, i)
    section.classList.toggle('full', full)
    $('.day').textContent = (t < 0 ? '21' : '22') + ' Dec'
    $('header time').textContent = full ? zec.time + ' report' : stamp + ' UTC'
    $('header time').ariaLabel = (full ? 'Lead report at ' + zec.time : 'Story through ' + stamp) + ' UTC'
    $('.prev').disabled = t === closes[0]
    $('.next').disabled = full
    back.innerHTML = full ? 'Reports' + chevron : 'Full story' + chevron
    $('h1').innerHTML = title
    $('.value').textContent = price
    $('.label').textContent = close + ' UTC close'
    timing.hidden = !full
    $('.context').hidden = !full
    $('.follow').hidden = !full
    $('.window').hidden = t < lead
    $('.window').textContent = full ? `${baseline} The chart shows ${change(zec, 24, 0).slice(1)} over 24 hours to 23:00.` : baseline
    $('.gain').hidden = !full
    const nextReport = reports.findLast(r => r.at > t)?.at
    $('.jump').hidden = !full && !nextReport
    $('.jump').innerHTML = full ? rewind + ' Rewind to 20:00' : 'Next report ' + clock(nextReport ?? last) + chevron
    $('.fact').textContent = fact
    $('.take').textContent = take
    showSource(t)
    for (const r of reports) {
      r.node.hidden = t < r.at
      r.node.querySelector('button').disabled = t === r.at
    }
    $('.wire').hidden = !reports.some(r => t >= r.at)
    $('footer').textContent = '22 Dec 2026 replay. All times UTC. Each price is the last available hourly close.'
    track.setAttribute('aria-valuenow', stops.indexOf(t))
    track.setAttribute('aria-valuetext', `${$('.day').textContent} ${stamp} UTC. ${close} close ${price}. ${$('h1').textContent}`)
    draw(t, i)
  }

  function visit(t, origin) {
    if (now === last) saved = { top: section.scrollTop, origin }
    render(t)
    section.scrollTop = 0
    if (origin) track.focus({ preventScroll: true })
  }
  function restore() {
    render(last)
    section.scrollTop = saved?.top || 0
    ;(saved?.origin || track).focus({ preventScroll: true })
    saved = null
  }
  back.onclick = () => {
    if (now !== last) return restore()
    $('.wire h2').focus({ preventScroll: true })
    section.scrollTop += $('.wire').getBoundingClientRect().top - $('header').getBoundingClientRect().bottom
  }
  $('.jump').onclick = e => visit(now === last ? jump : reports.findLast(r => r.at > now)?.at ?? last, e.currentTarget)
  function step(n) {
    const t = stops[stops.indexOf(now) + n]
    if (t === undefined) return
    visit(t)
    if (t === last || t === closes[0]) track.focus({ preventScroll: true })
  }
  $('.prev').onclick = () => step(-1)
  $('.next').onclick = () => step(1)
  section.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (gesture || now !== last)) {
      e.preventDefault()
      e.stopPropagation()
      if (gesture) finish(true)
      else restore()
      return
    }
    if (e.target !== track) return
    const n = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]
    if (n) step(n)
    else if (e.key === 'Home') visit(closes[0])
    else if (e.key === 'End') restore()
    else return
    e.preventDefault()
  })

  function preview(e) {
    const { left, width, top, bottom } = gesture.rect
    const away = e.clientY < top - 26 || e.clientY > bottom + 26 ||
      e.clientX < left - 24 || e.clientX > left + width + 24
    $('.cancel').hidden = !away
    gesture.away = away
    const target = ((e.clientX - left) / width * 360 - 12) * 1440 / 336 - 60
    const t = away ? gesture.start : stops.reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a)
    if (t !== now) render(t)
  }
  function finish(cancel) {
    if (!gesture) return
    const { start, away, id, scroll } = gesture
    gesture = null
    track.releasePointerCapture(id)
    $('.cancel').hidden = true
    section.classList.remove('dragging')
    if (cancel || away) render(start)
    else if (start === last && now !== last) saved = { top: scroll }
  }
  track.onpointerdown = e => {
    if (gesture || !e.isPrimary || e.button !== 0) return
    track.setPointerCapture(e.pointerId)
    gesture = { id: e.pointerId, start: now, x: e.clientX, rect: track.getBoundingClientRect(), scroll: section.scrollTop }
  }
  track.onpointermove = e => {
    if (gesture?.id !== e.pointerId) return
    if (!gesture.drag && Math.abs(e.clientX - gesture.x) < 5) return
    gesture.drag = true
    section.classList.add('dragging')
    preview(e)
  }
  track.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return
    preview(e)
    finish(false)
  }
  track.onpointercancel = track.onlostpointercapture = e => {
    if (gesture?.id === e.pointerId) finish(true)
  }
  render(last)
})
