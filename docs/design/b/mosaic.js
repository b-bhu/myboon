// A leaf for every report, left to right in time. The gold one is the
// edition's choice, even when it isn't the newest report on the subject.
window.registerB('BMosaic', root => {
  // Short editorial captions for this replay only. Always open the source title.
  const captions = {
    'Zcash@22:32': 'ZEC rallies over 33% as Anthropic weighs in',
    'Starknet@13:02': 'Vote on merged mining with Bitcoin',
    'Bitcoin Cash@19:34': 'Exposed keys tied to nearly 130K BTC',
    'Bitcoin@14:55': '28% below its 2024 halving price',
    'ZKsync@14:59': 'Quantum-safe upgrade approved',
    'Canton Network@13:30': 'Up 10% as DWS wins fund approval',
    'Ondo Finance@12:50': 'ONDO falls 20% as USDY lands on Solana',
    'Ethereum@00:22': '75,000 validators to test quantum security',
    'Russia@12:48': 'Duma backs up to 5 years for illegal mining',
    'Jupiter@15:23': 'Vote to halve or end staking rewards',
    'Stablecoins@01:02': 'Market cap falls about $300B as liquidity drains',
    'Coinbase@20:36': 'Tokenized stocks top $1B in weekly DEX volume',
    'Commodity Futures Trading Commission@19:52': 'US crypto plan through 2030',
    'Circle@06:23': 'Lifetime USDC volume tops $115T',
    'Solana@15:03': '2027 targets of $50B in real assets and $25B in stablecoins',
    'Ethena@09:41': 'Binance Wallet adds USDe minting',
    'DATA Network@06:56': 'Plan for buybacks and up to 373M extra DATA',
    'BitMine Immersion Technologies@13:30': 'Joins Ethereum quantum security alliance',
    'US spot Bitcoin ETFs@12:01': 'Holders face a 40% paper loss on average',
    'Zhipu (02513.HK)@08:17': 'Shares close down 13.91% in Hong Kong',
    'Anthropic@07:38': 'Joins the Nasdaq-100 as futures volume jumps 373%',
    'NVIDIA@11:30': 'Shares plunge in premarket trading as US House backs chip export curbs',
    'Intel Corporation@06:54': 'Chinese buyer commits to over 2M AI chips worth up to $22B',
    'AI Industry@14:26': 'White House signals liability for firms',
    'Kalshi@15:26': 'CFTC sues to block California’s ban on event contract trading',
    'SK Hynix@07:23': 'Shares drop over 5% on chip curbs',
    'S&P 500@21:13': 'Worst losing streak in 85 years',
    'Amazon@12:43': '20-year nuclear power deal',
    'OpenAI@03:35': 'Top model goes invite-only',
    'KOSPI@10:43': 'Funds prepare to buy after 13 days of foreign selling',
  }
  const shortName = {
    'Canton Network': 'Canton', 'Ondo Finance': 'Ondo',
    'Commodity Futures Trading Commission': 'CFTC', 'DATA Network': 'DATA',
    'BitMine Immersion Technologies': 'BitMine', 'US spot Bitcoin ETFs': 'US BTC ETFs',
    'Zhipu (02513.HK)': 'Zhipu', 'Intel Corporation': 'Intel',
  }
  // The second caption describes a different report about the same subject.
  // Keep it separate from the lead. They can cover unrelated events.
  const relatedCaption = {
    'Zcash@21:56': 'ZEC up 29% in two hours',
    'Ondo Finance@09:10': 'Japanese stock ETF deal',
    'Coinbase@17:09': 'Wallet prepares for quantum computing',
    'Commodity Futures Trading Commission@15:17': 'Kalshi case in California',
    'AI Industry@13:30': 'Model costs hit AI startups',
    'SK Hynix@07:12': 'AI memory test center',
    'S&P 500@02:32': 'Trader bets on a rebound',
    'Amazon@00:49': 'AWS plans at least $6B in Malaysia',
    'KOSPI@06:41': 'Index closes 2.21% lower',
    'Bitcoin@22:44': 'Liquidation risk jumps tenfold',
    'Ethereum@20:28': 'ETH tops $1,500',
    'Stablecoins@16:10': 'Dubai rules may favor RLUSD',
    'Circle@21:56': '$100M for a Hyperliquid rival',
    'Solana@21:05': 'SOL retakes $60',
    'BitMine Immersion Technologies@22:57': 'Tom Lee’s $188M pay',
    'US spot Bitcoin ETFs@14:38': 'IBIT moves 2,378 BTC',
    'Anthropic@21:16': 'Shares fall 11% in two sessions',
    'NVIDIA@18:00': 'S&P cuts rating to AA− with a negative outlook',
    'OpenAI@19:33': 'Safety checks expand',
  }
  const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
  const arrow = '<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4 6 6-6 6"/></svg>'
  const stories = feedDec22.map((story, i) => {
    // Position within this subject, not time, identifies an item. NVIDIA
    // has two different 11:30 reports. Neither is later than the other.
    const lead = { time: story.time, title: story.title }
    const reports = [lead, ...story.more.map(([time, title]) => ({ time, title }))]
      .sort((a, b) => a.time.localeCompare(b.time))
    // When the lead is newest, look back one distinct timestamp. Recency
    // gives a predictable shortcut without claiming the two reports are linked.
    const latest = reports.at(-1)
    const jump = latest.time > lead.time ? latest :
      reports.findLast(r => r.time < lead.time) || reports.find(r => r !== lead)
    return {
      ...story, lead, reports, jump,
      rank: i + 1, label: shortName[story.name] || story.name,
      caption: captions[story.name + '@' + lead.time] || story.title,
    }
  })

  function fan({ reports, lead }) {
    const leaves = reports.map((r, i) => {
      const x = i / (reports.length - 1)
      const kind = r === lead ? 'lead' : r.time > lead.time ? 'later' : 'other'
      return `<i class="${kind} ${r === lead ? 'raised' : ''}"
        style="left:${x * 100}%;--angle:${(x - .5) * 36}deg;--bow:${Math.sin(x * Math.PI) * 11}%"></i>`
    })
    return `<span aria-hidden="true" class="fan">${leaves.join('')}</span>`
  }

  // With six reports the two visible titles still leave at least four to
  // discover. Give those subjects a fan throughout the edition.
  const featured = s => s && s.reports.length >= 6
  // Reserve the entire swipe distance for double-digit report counts.
  const deep = s => s?.reports.length >= 10
  const spans = []
  for (let i = 0; i < stories.length; i = spans.length) {
    const current = stories[i], next = stories[i+1], third = stories[i+2]
    if (!next || deep(current) || deep(next)) spans.push(12)
    else if (featured(current) && next.reports.length === 1 && third?.reports.length === 1) spans.push(-7,5,5)
    // Stagger two taller stories between short ones. A single report
    // doesn't have to take on the height of its neighbour's stack.
    else if (current.reports.length === 1 && featured(next) && third?.reports.length > 1 &&
      !featured(third) && stories[i+3]?.reports.length === 1) spans.push(5,-7,-5,7)
    else if (featured(current)) spans.push(7,5)
    else if (featured(next)) spans.push(5,7)
    else spans.push(6,6)
  }

  function tile(s, i) {
    const { rank, reports, lead, jump } = s
    const span = spans[i]
    const size = featured(s) ? 'feature' : ''
    const layout = span === 12 ? 'wide' : Math.abs(span) === 5 ? 'narrow' : ''
    const multiple = !!jump
    const later = multiple && jump.time > lead.time
    const target = later ? 'Latest' : multiple && jump.time < lead.time ? 'Earlier' : 'Also'
    const teaser = multiple && (relatedCaption[s.name + '@' + jump.time] || jump.title)
    const finder = size ? `<button class="leaf-count" data-index="${reports.indexOf(lead)}"
      aria-label="Search all ${reports.length} reports on ${escape(s.name)}">
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="8" cy="8" r="5.5"/><path d="m12 12 5 5"/>
      </svg>${reports.length} reports</button>` : ''
    const count = !multiple || size ? '' : `<span class="count" aria-hidden="true">
      <svg viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="1.6">
        <path d="m7 4-4.5 1.5L6 17l2-.6M17 4l4.5 1.5L18 17l-2-.6"/>
        <rect x="8" y="2" width="8" height="13" rx="1.5"/>
      </svg>${reports.length}</span>`
    const shortcut = multiple ? `
      <button class="jump${later ? ' newest' : ''}" data-index="${reports.indexOf(jump)}"
        aria-label="${escape(s.name)}. ${target} at ${jump.time} UTC. ${escape(jump.title)}">
        <small>${target} ${jump.time}${arrow}</small>
        <span class="${teaser === jump.title ? 'raw' : ''}">${escape(teaser)}</span>
      </button>` : ''
    return `<li class="${size} ${layout}" style="grid-column:span ${Math.abs(span)};grid-row:span ${span < 0 ? 2 : 1}" data-story="${i}">
      ${size ? '<div class="face">' : ''}
      <button class="open" data-index="${reports.indexOf(lead)}"
        aria-label="${escape(`Rank ${rank}, ${s.name}. Lead at ${lead.time} UTC. ${lead.title}`)}${multiple ? '. ' + reports.length + ' reports' : ''}">
        <span class="subject"><small>#${rank}</small><b>${escape(s.label)}</b></span>
        <span class="caption${s.caption === lead.title ? ' raw' : ''}">${escape(s.caption)}</span>
        ${size && multiple ? fan(s) : ''}
        <span class="byline"><time>${multiple ? 'Lead ' + lead.time : lead.time + ' UTC'}</time>${count}</span>
      </button>${size ? finder + '</div>' : ''}${shortcut}
    </li>`
  }

  function market({ perp, closes }) {
    if (!perp || closes?.length !== 25 || !closes.every(n => Number.isFinite(n) && n > 0)) return ''
    // The replay ends at 23:00 UTC, independently of the report time.
    const change = (closes[24] / closes[0] - 1) * 100
    const min = Math.min(...closes), range = Math.max(...closes) - min
    const points = closes.map((v, i) => `${i},${range ? 29 - 26 * (v-min)/range : 16}`).join(' ')
    return `<div class="quote">
      <div>${escape(perp.split(':').pop())} perp <small>Hyperliquid</small></div>
      <svg role="img" viewBox="0 0 24 32" preserveAspectRatio="none">
        <polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${points}" />
        <line y1="0" y2="32" />
      </svg>
      <div>${change > 0 ? '+' : ''}${change.toFixed(1)}%<small>24h to 23:00 UTC</small></div>
    </div>`
  }

  root.innerHTML = `
    <link rel="stylesheet" href="mosaic.css">
    <section aria-label="Stories for 22 December 2026">
      <ol>${stories.map(tile).join('')}</ol>
      <div class="peek" hidden aria-hidden="true"></div>
      <article hidden aria-label="Story preview" tabindex="-1">
        <header><button class="back">${arrow} Stories</button><time>22 Dec 2026 UTC</time></header>
        <div class="read">
          <button class="all" aria-controls="headlines"></button>
          <h3></h3>
          <div class="report" aria-live="polite" aria-atomic="true"></div>
          <button class="swap"></button>
        </div>
        <div class="market"></div>
        <footer>
          <button class="prev" aria-label="Previous report">${arrow}<time></time></button>
          <div class="deck">
            <div class="leaves"></div>
            <input type="range" min="0" aria-label="Report in time order">
          </div>
          <button class="next" aria-label="Next report">${arrow}<time></time></button>
          <small class="position"></small>
        </footer>
        <div id="headlines" hidden>
          <div class="index-title"><span></span><small aria-live="polite"></small></div>
          <input type="search" autocomplete="off" aria-label="Filter headlines" placeholder="Find a headline">
          <div class="matches"></div>
        </div>
      </article>
    </section>`

  const $ = selector => root.querySelector(selector)
  const list = $('ol'), preview = $('article'), range = $('input'), swap = $('.swap')
  const all = $('.all'), headlines = $('#headlines'), search = $('input[type=search]'), matches = $('.matches')
  let story, origin, pairedReport, direct

  // On the large tiles, use the pages themselves to pick a report. The main
  // button still opens the lead, and the reader offers exact keyboard steps.
  function pageAt(pages, x) {
    const rect = pages.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (x - rect.left) / rect.width))
    return Math.round(fraction * (pages.childElementCount - 1))
  }
  const peek = $('.peek')
  function beyond(tile, { clientX, clientY }) {
    return clientX < tile.left || clientX > tile.right || clientY < tile.top || clientY > tile.bottom
  }
  for (const pages of list.querySelectorAll('.feature .fan')) {
    const button = pages.closest('button')
    const tile = button.closest('li')
    const { reports, label, rank, lead } = stories[tile.dataset.story]
    let startX, dwell, anchor, bounds, onLead
    // The titles share one grid cell so even the longest one fits without
    // the preview shifting under the reader's eyes as they browse.
    function placePreview() {
      peek.innerHTML = `<b>#${rank} ${escape(label)}</b><time></time><small></small>
        <div>${reports.map(r => `<span>${escape(r.title)}</span>`).join('')}</div>
        <aside><strong>Lift to read</strong>${reports.length > 6 ? '<em>Pause to slow</em>' : ''}<em>Slide out to cancel</em></aside>`
      peek.hidden = false
      const fanBox = pages.getBoundingClientRect()
      const top = list.getBoundingClientRect().top
      const above = fanBox.top - top - peek.offsetHeight - 13
      peek.classList.toggle('above', above >= 0)
      peek.style.top = (above < 0 ? fanBox.bottom - top + 48 : above) + 'px'
    }
    // Pause to enlarge the local spacing in both the drawing and the gesture.
    // A quick sweep still crosses every report, no matter how many there are.
    const stride = 28
    function indexAt(x) {
      if (!anchor) {
        // Taps follow the painted face of the raised card, even where
        // it covers other reports. A sweep still reaches every page.
        if (onLead && Math.abs(x - startX) < 5) return reports.indexOf(lead)
        return pageAt(pages, x)
      }
      const offset = Math.round((x - anchor.x) / stride)
      return Math.max(0, Math.min(reports.length - 1, anchor.index + offset))
    }
    function magnify(index) {
      const last = reports.length - 1
      const shift = (index - anchor.index) * stride / pages.clientWidth
      const middle = Math.max(0, Math.min(1, anchor.index / last + shift))
      const scale = stride * last / pages.clientWidth
      pages.classList.add('zoom')
      Array.from(pages.children).forEach((page, i) => {
        // Keep the two ends in view while opening space around the selection.
        const x = i < index ? middle * (i / index) ** scale :
          i > index ? 1 - (1 - middle) * ((last - i) / (last - index)) ** scale : middle
        page.style.left = x * 100 + '%'
      })
    }
    function releaseZoom() {
      if (!anchor) return
      anchor = null
      pages.classList.remove('zoom')
      Array.from(pages.children).forEach((page, i) => {
        page.style.left = 100 * i / (reports.length - 1) + '%'
      })
    }
    function resumeSweep(event) {
      if (!anchor) return
      const dx = event.clientX - anchor.x
      const speed = Math.abs(event.clientX - anchor.lastX) / Math.max(1, event.timeStamp - anchor.lastAt)
      anchor.lastX = event.clientX
      anchor.lastAt = event.timeStamp
      const box = pages.getBoundingClientRect()
      // A quick sweep gets the whole day back. The outer margins also
      // guarantee access to either end even if the finger travels slowly.
      const atEdge = dx < 0 ? event.clientX <= box.left : event.clientX >= box.right
      if ((Math.abs(dx) > stride && speed > .25) || (atEdge && Math.abs(dx) > stride / 2)) {
        releaseZoom()
        onLead = false
      }
    }
    function inspect(event) {
      const { clientX } = event
      const outside = beyond(bounds, event)
      const returning = pages.classList.contains('away')
      pages.classList.toggle('away', outside)
      if (outside) {
        clearTimeout(dwell)
        releaseZoom()
        return
      }
      resumeSweep(event)
      const index = indexAt(clientX)
      const active = pages.children[index]
      if (!returning && active.classList.contains('picked')) return
      if (anchor) magnify(index)
      else if (reports.length > 6) {
        clearTimeout(dwell)
        dwell = setTimeout(() => {
          anchor = { x: clientX, index, lastX: clientX, lastAt: performance.now() }
          magnify(index)
        }, 350)
      }
      pages.querySelector('.picked')?.classList.remove('picked')
      active.classList.add('picked')
      const item = reports[index]
      peek.querySelector('time').textContent = item.time + ' UTC'
      peek.querySelector('small').textContent = `${index + 1} of ${reports.length}`
      peek.querySelector('.shown')?.classList.remove('shown')
      peek.querySelector('div').children[index].classList.add('shown')
    }
    pages.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return
      startX = event.clientX
      onLead = event.target.classList.contains('lead')
      // Keep the capture zone attached to the visible fan, not the
      // headline above it. Both touch and mouse use the painted boundary.
      const box = pages.getBoundingClientRect()
      const tileBox = tile.getBoundingClientRect()
      const reach = Math.min(10, tileBox.bottom - box.bottom,
        Math.max(5, box.top - button.querySelector('.caption').getBoundingClientRect().bottom - 3))
      bounds = { left: tileBox.left, right: tileBox.right, top: box.top - reach, bottom: box.bottom + reach }
      pages.style.setProperty('--side', (box.left - tileBox.left) + 'px')
      pages.style.setProperty('--reach', reach + 'px')
      pages.setPointerCapture(event.pointerId)
      placePreview()
      inspect(event)
    }
    pages.onpointermove = event => {
      if (pages.hasPointerCapture(event.pointerId)) inspect(event)
    }
    pages.onpointerup = event => {
      // A horizontal touch gesture can finish without a click. Vertical
      // scrolling sends pointercancel and leaves the grid in place.
      if (!pages.hasPointerCapture(event.pointerId)) return
      if (beyond(bounds, event)) return
      openReport(button, indexAt(event.clientX))
    }
    // Don't let a synthetic click land on the newly opened reader.
    pages.addEventListener('touchend', event => {
      if (event.cancelable && (!preview.hidden || (bounds && beyond(bounds, event.changedTouches[0])))) event.preventDefault()
    }, { passive: false })
    pages.onlostpointercapture = () => {
      clearTimeout(dwell)
      releaseZoom()
      pages.querySelector('.picked')?.classList.remove('picked')
      pages.classList.remove('away')
      peek.hidden = true
      peek.replaceChildren()
    }
  }

  function show(index) {
    const { reports, lead, jump } = story
    const item = reports[index]
    // These reports share a subject. They needn't be developments in one event.
    const label = r => r === lead ? 'Lead report' : r.time === lead.time ? 'Separate report'
      : r === reports.at(-1) ? 'Latest report' : r === jump ? 'Earlier report' : r === reports[0] ? 'First report'
      : r.time > lead.time ? 'Later report' : 'Earlier report'
    const heading = (r, text = label(r)) => `<span class="tag ${r === lead ? 'gold' : r.time > lead.time ? 'newest' : ''}">${text} <time>${r.time}</time></span>`
    $('.report').innerHTML = `${heading(item)}<p>${escape(item.title)}</p>`
    const mark = $('.quote line')
    if (mark) {
      // The vertical mark is a time, never a price interpolated between closes.
      const [h, m] = item.time.split(':').map(Number)
      const x = 1 + h + m / 60
      mark.setAttribute('x1', x)
      mark.setAttribute('x2', x)
      mark.ownerSVGElement.setAttribute('aria-label', `Hourly closes. The white line marks the ${item.time} UTC report.`)
    }
    if (reports.length > 1) {
      // Keep an exact pair while the reader compares two headlines. A pass
      // over a card during a drag doesn't replace a deliberate selection.
      const other = item === lead ? pairedReport : lead
      const action = other === lead ? 'Compare with lead' : other !== jump ? 'Return to' : label(other)
      swap.classList.remove('compact')
      swap.innerHTML = `${heading(other, action)}${arrow}<span>${escape(other.title)}</span>`
      swap.setAttribute('aria-label', `${action} ${other.time} UTC. ${other.title}`)
      swap.onclick = () => {
        if (item !== lead) pairedReport = item
        show(reports.indexOf(other))
      }
      range.value = index
      range.setAttribute('aria-valuetext', `${index + 1} of ${reports.length}, ${label(item)}, ${item.time} UTC`)
      if ((index === 0 && root.activeElement === $('.prev')) ||
          (index === reports.length - 1 && root.activeElement === $('.next'))) {
        range.focus({ preventScroll: true })
      }
      $('.prev').disabled = index === 0
      $('.next').disabled = index === reports.length - 1
      $('.prev time').textContent = reports[index - 1]?.time || ''
      $('.next time').textContent = reports[index + 1]?.time || ''
      $('.position').textContent = `${index + 1} of ${reports.length} on ${story.label}`
      $('.leaves .raised').classList.remove('raised')
      $('.leaves .fan').children[index].classList.add('raised')
    }
    const read = $('.read')
    if (!swap.hidden && read.scrollHeight > read.clientHeight) swap.classList.add('compact')
    read.scrollTop = 0
    read.tabIndex = read.scrollHeight > read.clientHeight ? 0 : -1
  }

  list.onclick = event => {
    const button = event.target.closest('button')
    if (!button || !preview.hidden) return
    // The pointer handler owns fan releases, including cancellation.
    if (event.detail && event.target.closest('.fan')) return
    openReport(button, Number(button.dataset.index))
    if (direct) all.click()
  }
  function openReport(button, index) {
    origin = button
    direct = button.classList.contains('leaf-count')
    story = stories[origin.closest('li').dataset.story]
    pairedReport = story.reports[index] === story.lead ? story.jump : story.reports[index]
    $('h3').textContent = story.name
    all.hidden = story.reports.length < 3
    all.textContent = `All ${story.reports.length} reports`
    search.value = ''
    matches.replaceChildren()
    $('.market').innerHTML = market(story)
    $('footer').hidden = swap.hidden = story.reports.length === 1
    $('.deck').style.maxWidth = 44 * story.reports.length + 'px'
    $('.leaves').innerHTML = story.reports.length > 1 ? fan(story) : ''
    range.max = story.reports.length - 1
    list.inert = true
    preview.hidden = false
    show(index)
    $('.back').focus({ preventScroll: true })
  }
  function rememberSelection() {
    const item = story.reports[range.valueAsNumber]
    if (item !== story.lead) pairedReport = item
  }
  // Find a report by what it said, even if the reader has no idea when
  // it ran. Use only timestamps and original headlines from this subject.
  function outline() {
    const query = search.value.trim().toLowerCase()
    const groups = ['Overnight', 'Morning', 'Afternoon', 'Evening']
    let group, html = '', count = 0
    for (let i = story.reports.length - 1; i >= 0; i--) {
      const item = story.reports[i]
      if (!item.title.toLowerCase().includes(query)) continue
      count++
      const part = groups[Math.floor(Number(item.time.slice(0, 2)) / 6)]
      if (part !== group && story.reports.length > 6 && !query) html += `<h4>${part}</h4>`
      group = part
      const lead = item === story.lead ? '<b>Lead</b>' : ''
      const title = query ? item.title.split(new RegExp('(' + query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'))
        .map((s, n) => n % 2 ? `<mark>${escape(s)}</mark>` : escape(s)).join('') : escape(item.title)
      html += `<button data-report="${i}"><span><time>${item.time}</time>${lead}</span><div>${title}</div></button>`
    }
    matches.innerHTML = html || '<p>No matching headlines.</p><button class="clear">Show all reports</button>'
    matches.scrollTop = 0
    $('.index-title small').textContent = query ? `${count} of ${story.reports.length}` : `${count} reports`
    if (!direct) matches.querySelector(`[data-report="${range.value}"]`)?.setAttribute('aria-current', 'true')
  }
  all.onclick = () => {
    $('.index-title span').textContent = story.name
    search.hidden = !featured(story)
    $('.back').innerHTML = arrow + (direct ? ' Stories' : ' Report')
    headlines.hidden = false
    if (!matches.childElementCount) outline()
    else {
      matches.querySelector('[aria-current]')?.removeAttribute('aria-current')
      matches.querySelector(`[data-report="${range.value}"]`)?.setAttribute('aria-current', 'true')
      matches.scrollTop = Number(matches.dataset.offset)
    }
    $('.back').focus({ preventScroll: true })
  }
  function closeOutline() {
    direct = false
    matches.dataset.offset = matches.scrollTop
    headlines.hidden = true
    $('.back').innerHTML = arrow + ' Stories'
    all.focus({ preventScroll: true })
  }
  search.oninput = outline
  matches.onclick = event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.classList.contains('clear')) {
      search.value = ''
      outline()
      return
    }
    closeOutline()
    show(Number(button.dataset.report))
    rememberSelection()
  }
  function step(by) {
    show(range.valueAsNumber + by)
    rememberSelection()
  }
  $('.prev').onclick = () => step(-1)
  $('.next').onclick = () => step(1)
  range.oninput = () => show(range.valueAsNumber)
  range.onchange = rememberSelection
  $('.back').onclick = () => {
    if (!headlines.hidden && !direct) return closeOutline()
    headlines.hidden = true
    preview.hidden = true
    list.inert = false
    origin.focus({ preventScroll: true })
  }
  // Chrome can swallow the first click after a fast horizontal flick.
  // A completed touch inside Back should still work on that first tap.
  $('.back').addEventListener('touchend', event => {
    if (!event.cancelable || event.touches.length || event.changedTouches.length !== 1) return
    const button = event.currentTarget
    if (beyond(button.getBoundingClientRect(), event.changedTouches[0])) return
    event.preventDefault()
    button.click()
  }, { passive: false })
  $('section').onclick = event => {
    if (!preview.hidden && event.target === $('section')) $('.back').click()
  }
  preview.onkeydown = event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (event.target === search && search.value) {
      search.value = ''
      return outline()
    }
    $('.back').click()
  }
})
