(() => {
  // BTCUSDT Binance spot, 2024-01-09, 21:00–21:40 UTC, rounded to 2 decimals.
  // Open, high, low, close, volume. Original archive linked below the chart.
  const candles = [
    [46642.53, 46700, 46628.78, 46690.74, 24.92],
    [46690.74, 46690.75, 46649.1, 46681.09, 24.3],
    [46681.09, 46720, 46681.09, 46716.74, 20.18],
    [46716.75, 46716.75, 46701, 46702, 16.65],
    [46702.01, 46727.99, 46702, 46713.99, 31.82],
    [46713.98, 46729.85, 46711.1, 46729.15, 25.73],
    [46729.15, 46764, 46728, 46764, 18.61],
    [46764, 46782.51, 46763.99, 46781.19, 28.21],
    [46781.19, 46791.1, 46774, 46774, 16.93],
    [46774.01, 46774.01, 46708, 46719.99, 25.31],
    [46720, 46739.77, 46711.27, 46720.01, 26.89],
    [46720.02, 47400, 46714, 47303, 509.09],
    [47303, 47799, 47303, 47656, 1181.67],
    [47656, 47880, 47423.3, 47647.12, 746.61],
    [47647.12, 47929.43, 47632.65, 47918.36, 589.61],
    [47914.25, 47972, 46458.01, 46729.84, 777.4],
    [46705.61, 47198.46, 46625.11, 46696.01, 472.76],
    [46683.02, 46706.06, 45622, 46066.01, 1255.44],
    [46066.01, 46604.66, 46046.12, 46528, 631.29],
    [46528.01, 46590.6, 46415.95, 46522.02, 289.13],
    [46522.02, 46522.02, 46028.9, 46033.75, 290.76],
    [46033.76, 46345.19, 46000, 46212.87, 433.83],
    [46212.87, 46403.76, 46152.44, 46271.1, 343.47],
    [46271.11, 46432.42, 46111.1, 46360.03, 270.2],
    [46355.92, 46490.05, 46091.74, 46112, 394.16],
    [46112, 46161.1, 44748.67, 45655.05, 1413.83],
    [45655.04, 45825.75, 44939.56, 45234.37, 492.89],
    [45234.38, 45697.82, 45234.37, 45409.33, 410.05],
    [45409.33, 45726.76, 45346.62, 45600.97, 341.55],
    [45600.04, 46088.88, 45600.04, 45887.67, 353.58],
    [45889.91, 46092.51, 45824.62, 46000.81, 248.65],
    [46000.81, 46049.99, 45672.74, 45972.9, 269.23],
    [45972.9, 45972.9, 45571.1, 45651.8, 271.99],
    [45651.8, 45882.35, 45650.7, 45718.67, 170.48],
    [45718.67, 45950, 45718.66, 45893.99, 175.26],
    [45894, 46000, 45890.17, 45983.97, 228.12],
    [45983.98, 46185.93, 45942.08, 46167.68, 372.86],
    [46167.67, 46186.8, 46100, 46152.85, 159.15],
    [46152.85, 46158, 45916.64, 46099.93, 121.89],
    [46099.94, 46266.8, 46094, 46241.73, 309.24],
    [46241.73, 46252, 46126, 46199.86, 115.3],
  ]
  const moments = [
    {
      minute: 11, title: 'A false post.', accent: 'A real jump.',
      text: 'The SEC’s X account falsely announced approval of spot Bitcoin ETFs. BTC rose from 46,720 to 47,303 USDT in that minute.',
    },
    {
      minute: 15, title: 'Four minutes', accent: 'later.',
      text: 'BTC touched 47,972 USDT, then closed the minute at 46,730. The reversal was already underway before the public correction.',
    },
    {
      minute: 26, title: 'The post', accent: 'was false.',
      text: 'The SEC chair said there was no approval. In MyBoon, you can go from a Bitcoin story straight to the BTC market on Phoenix.',
    },
  ]
  const plot = document.querySelector('.plot')
  const chart = plot.querySelector('svg')
  const x = minute => 10 + minute * 18
  const y = price => 52 + (48000 - price) * 0.089
  const position = (node, left, top) => {
    node.style.left = left / 820 * 100 + '%'
    node.style.top = top / 420 * 100 + '%'
    plot.append(node)
  }
  function label(text, left, top) {
    const node = document.createElement('span')
    node.textContent = text
    node.setAttribute('aria-hidden', 'true')
    position(node, left, top)
  }
  const grid = [48000,47000,46000,45000].map(price => {
    label(price.toLocaleString('en-US'), 752, y(price))
    return `<line x1="0" x2="740" y1="${y(price)}" y2="${y(price)}"/>`
  })
  for (let i = 0; i <= 40; i += 10) {
    label('21:' + String(i).padStart(2,'0'), x(i), 412)
    grid.push(`<line x1="${x(i)}" x2="${x(i)}" y1="6" y2="390"/>`)
  }
  const bars = candles.map(([open,high,low,close,volume],i) => `
    <g transform="translate(${x(i)} 0)" color="var(--${close >= open ? 'up' : 'down'})">
      <line stroke="currentColor" stroke-width="1.7" y1="${y(high)}" y2="${y(low)}"/>
      <rect x="-6" width="12" y="${y(Math.max(open,close))}" height="${Math.max(2,Math.abs(y(open)-y(close)))}" rx="1.5"/>
      <rect x="-6" width="12" y="${390 - volume/30}" height="${volume/30}" opacity=".36"/>
    </g>`)
  chart.innerHTML = `<g stroke="var(--line)" stroke-dasharray="3 6">${grid.join('')}</g>
    <g id="bars" fill="currentColor">${bars.join('')}</g>`
  const chapters = [...document.querySelectorAll('[data-index]')]
  const pins = moments.map(({minute}, i) => {
    const pin = document.createElement('button')
    pin.className = 'pin'
    pin.textContent = i + 1
    pin.setAttribute('aria-label','Show ' + chapters[i].querySelector('strong').textContent)
    position(pin, x(minute), y(candles[minute][1]) - 37)
    return pin
  })
  const intro = document.querySelector('#intro')
  const detail = document.querySelector('#moment')
  const next = document.querySelector('#next')
  const inside = document.querySelector('.controls [data-tour]')
  let active = -1
  function select(index) {
    active = index
    const current = moments[index]
    intro.hidden = !!current
    detail.hidden = !current
    next.hidden = index === moments.length - 1
    inside.hidden = !next.hidden
    next.firstChild.textContent = current ? 'Next moment ' : 'Replay the spike '
    if (current) {
      detail.querySelector('h1').innerHTML = current.title + '<br><span>' + current.accent + '</span>'
      detail.querySelector('p').textContent = current.text
    }
    const nextMinute = moments[index + 1]?.minute ?? candles.length
    document.querySelectorAll('#bars g').forEach((bar, i) => {
      bar.style.opacity = current && i >= nextMinute ? '.21' : '1'
    })
    chapters.forEach((chapter, i) => {
      chapter.setAttribute('aria-pressed', index === i)
      pins[i].setAttribute('aria-pressed', index === i)
    })
  }
  next.onclick = () => {
    select(active + 1)
    if (next.hidden) inside.focus({ preventScroll: true })
  }
  document.querySelector('#reset').onclick = () => {
    select(-1)
    next.focus({ preventScroll: true })
  }
  chapters.forEach((chapter, i) => {
    pins[i].onclick = chapter.onclick = () => {
      select(i)
      if (detail.getBoundingClientRect().top < 0) {
        detail.scrollIntoView({block:'start'})
      }
    }
  })
  select(-1)
})()
