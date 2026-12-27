// A market's lines share one sample history, even when the time window changes.
const { oddsChart, wireOdds, change24h } = (() => {
  const ranges = { '1H':60, '6H':360, '1D':1440, '1W':10080, All:30240 }
  const clubCodes = { 1:'MUN',3:'ARS',4:'NEW',6:'TOT',7:'AVL',8:'CHE',11:'EVE',14:'LIV',21:'WHU',31:'CRY',43:'MCI',54:'FUL' }
  const pct = n => Math.round(n * 10) / 10
  const clamp = (x,min,max) => Math.max(min, Math.min(x,max))

  function shortName(g,name,i) {
    if (g.fixture) {
      const f = gameById(g.fixture)
      const team = i === 0 ? f.a : f.b
      if (name.startsWith(clubs[team])) {
        return name.replace(clubs[team], clubCodes[team] || clubs[team].slice(0,3).toUpperCase())
      }
    }
    return ({ Australia:'AUS', 'New Zealand':'NZ' })[name] || name.replace(/^Over /,'O ').replace(/^Under /,'U ')
  }

  // Interpolate deterministic samples at several scales. Pin the endpoints to
  // the mock's existing day snapshots and keep each outcome group at 100%.
  function historyFor(g) {
    const triple = outcomes(g).length === 3
    const seed = [...g.id].reduce((n,c) => n * 31 % 100003 + c.charCodeAt(0), 0)
    const first = g.prices[0], second = g.others?.[0][0] || 0
    const anchors = [
      [-1440, first - g.moves[0], second - (g.otherMoves?.[0] || 0)],
      [0, first, second],
      [1440, g.prices[1], g.others?.[1][0] || 0]
    ]
    if(liveQuotes(g))anchors.splice(2,0,[18,...liveQuotes(g)])
    const noise = n => {
      const x = Math.sin(seed + n * 27.43) * 37154.23
      return x - Math.floor(x) - 0.5
    }
    function wiggle(t,offset) {
      let sum = 0
      for (const [scale,amplitude] of [[3200,14],[380,9],[57,6],[9,4],[1,2],[0.25,1.2]]) {
        const x = t / scale + offset + scale
        const left = Math.floor(x)
        sum += (noise(left) + (noise(left+1) - noise(left)) * (x-left)) * amplitude
      }
      return sum
    }
    return t => {
      const end = anchors.findIndex(a => a[0] >= t)
      const b = anchors[end], a = anchors[end-1] || b
      const p = a === b ? 0 : (t-a[0]) / (b[0]-a[0])
      const blend = (x,y) => x + (y-x) * p
      function value(i,amplitude=1) {
        const at = minute => wiggle(minute,i*83)
        return blend(a[i],b[i]) + amplitude*(at(t) - blend(at(a[0]),at(b[0])))
      }
      const home = pct(clamp(value(1),0,triple?97:100))
      if (!triple) return [home,pct(100-home)]
      const draw = pct(clamp(value(2,0.52),1,99-home))
      return [home,draw,pct(100-home-draw)]
    }
  }

  // A match result uses a shared three-way curve, even when the underlying
  // sides are separate Yes/No markets. Read the same samples as the chart.
  function change24h(g,i=0){
    if(g.fast)return 0
    if(!g.sides)return (i?-1:1)*(g.liveMove??g.moves[day])
    const winner=g.fixture==='mersey'&&g.group==='winner'
    const plot=winner?get('merseyWinner'):g
    const line=winner?plot.sides.indexOf(g.choice):i
    const last=liveQuotes(plot)?18:day*1440
    const sample=historyFor(plot)
    return (winner&&i?-1:1)*Math.round(sample(last)[line]-sample(last-1440)[line])
  }

  function oddsChart(g, compact=false) {
    const range = g.fixture && live(gameById(g.fixture)) ? '1H' : '1D'
    const wide = outcomes(g).some((name,i)=>shortName(g,name,i).length>5)
    const choices = Object.keys(ranges).map(r =>
      `<button type="button" aria-pressed="${range===r}" data-window="${r}">${r}</button>`
    ).join('')
    return `<div class="oddsHistory${compact?' smallPlot':''}${wide?' wideCaption':''}" data-odds="${g.id}">
      <div class="oddsPlot" role="slider" tabindex="0" aria-label="Historical chances for ${g.label || g.question} in UTC" aria-valuemin="0"></div>
      <div class="oddsWindows" role="group" aria-label="History range">${choices}</div>
    </div>`
  }

  function dateAt(t,withDate=false) {
    const date = new Date(base + t*60000)
    const clock = date.toISOString().slice(11,16)
    const label = date.toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
    return withDate ? label+' '+clock+' UTC' : clock
  }

  // Place the labels as close to their lines as possible, including at ties.
  function spread(ys,h,gap) {
    const sorted = ys.map((y,i)=>({y,i})).sort((a,b)=>a.y-b.y)
    const result = []
    let last = -gap/2
    sorted.forEach((point,k)=>{
      const high = h-gap/2-gap*(ys.length-1-k)
      last = result[point.i] = clamp(point.y,last+gap,high)
    })
    return result
  }

  function init(root) {
    const g = get(root.dataset.odds)
    const plot = root.querySelector('.oddsPlot')
    const windows = [...root.querySelectorAll('[data-window]')]
    const small = root.classList.contains('smallPlot')
    const h = small ? 84 : 174
    const names = outcomes(g)
    const homeDrawAway = names.length===3
    const colors = homeDrawAway ? ['accent','dim','positive'] : ['accent','positive']
    const last = liveQuotes(g)?18:(now() - base) / 60000
    const sample = historyFor(g)
    const W = 300
    const y = value => 6 + (100-value)*(h-12)/100
    let stamps, values, x, cursor

    function draw(window) {
      const duration = ranges[window]
      const start = last - duration
      stamps = Array.from({length:121}, (_,k)=>start + k*duration/120)
      values = stamps.map(t=>sample(t))
      x = t => pct((t-start)*W/duration)
      const grid = [25,50,75].map(v=>`<path class="oh-grid" d="M0 ${y(v)}H${W}"/>`).join('')
      const paths = names.map((_,i)=>{
        const points = values.map((row,k)=>x(stamps[k])+','+pct(y(row[i]))).join(' ')
        return `<polyline stroke="var(--${colors[i]})" points="${points}" vector-effect="non-scaling-stroke"/>`
      }).join('')
      const ticks = [start,start+duration/2,last].map((t,i)=>{
        const label = duration>=10080 || (duration===1440 && i===0) ? dateAt(t,true).split(' ').slice(0,2).join(' ') : dateAt(t)
        return `<span>${i===2?'Now':label}</span>`
      }).join('')
      plot.innerHTML = `<div class="oh-field" aria-hidden="true">
        <svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="none">${grid}${paths}</svg>
        <div class="oh-cursor"></div><div class="oh-labels"></div>
        <div class="oh-axis">${ticks}</div><time></time>
      </div>`
      plot.setAttribute('aria-valuemax',stamps.length-1)
      windows.forEach(b=>b.setAttribute('aria-pressed',b.dataset.window===window))
      moveTo(stamps.length-1)
    }
    function moveTo(k) {
      cursor = k
      const row = values[k], positions = spread(row.map(v=>y(v)+(small?0:6)),h,small?24:38)
      const active = k!==stamps.length-1
      plot.classList.toggle('oh-reading',active)
      plot.style.setProperty('--at',x(stamps[k])/W*100+'%')
      plot.querySelector('time').textContent = dateAt(stamps[k],true)
      plot.setAttribute('aria-valuenow',k)
      plot.setAttribute('aria-valuetext',dateAt(stamps[k],true)+', '+names.map((n,i)=>n+' '+row[i]+'%').join(', '))
      plot.querySelector('.oh-labels').innerHTML = row.map((v,i)=>{
        const d = Math.round(v-values[0][i])
        const diff = d>0?'+'+d:d<0?'−'+Math.abs(d):'0'
        const label = shortName(g,names[i],i)
        return `<div style="color:var(--${colors[i]})">
          <span class="oh-point" style="top:${y(v)}px"></span>
          <div class="oh-label" style="top:${positions[i]}px"><span>${label}</span><b>${Math.round(v)}%</b>${small?'':`<small>${diff} pts</small>`}</div>
        </div>`
      }).join('')
    }
    function scrub(e) {
      const bounds = plot.querySelector('.oh-field').getBoundingClientRect()
      const pos = (e.clientX-bounds.left)/bounds.width*W
      const k = stamps.reduce((best,t,i)=>Math.abs(x(t)-pos)<Math.abs(x(stamps[best])-pos)?i:best,0)
      if (k!==cursor) moveTo(k)
    }
    const finish = ()=>moveTo(stamps.length-1)
    plot.onpointerdown = e=>{ plot.setPointerCapture(e.pointerId); scrub(e) }
    plot.onpointermove = e=>{ if(e.pointerType==='mouse'||plot.hasPointerCapture(e.pointerId))scrub(e) }
    plot.onpointerleave = e=>{ if(!plot.hasPointerCapture(e.pointerId))finish() }
    plot.onpointerup = plot.onpointercancel = plot.onblur = finish
    plot.onkeydown = e=>{
      const end = stamps.length-1
      const next = {ArrowLeft:cursor-1,ArrowRight:cursor+1,Home:0,End:end}[e.key]
      if (next===undefined) return
      e.preventDefault()
      moveTo(clamp(next,0,end))
    }
    windows.forEach(button=>button.onclick=()=>draw(button.dataset.window))
    draw(windows.find(b=>b.getAttribute('aria-pressed')==='true').dataset.window)
  }
  function wireOdds() {
    document.querySelectorAll('[data-odds]').forEach(root=>{
      if (!root.querySelector('.oh-field')) init(root)
    })
  }
  return {oddsChart,wireOdds,change24h}
})()
