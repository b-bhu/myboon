(() => {
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
  const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('')
  const mount = (root, css, body) => {
    root.innerHTML = `<style>
      * {box-sizing:border-box}
      section {color:var(--bone);font:15px var(--sans);text-align:center}
      button,input {font:inherit;color:inherit;background:none;border:0;padding:0;margin:0}
      button {cursor:pointer;touch-action:manipulation;min-height:44px;font-size:14px;font-weight:600;border-radius:var(--r-btn)}
      button:active {background:var(--lift)}
      :focus-visible {outline:2px solid var(--gold);outline-offset:2px}
      small {font:11px var(--mono);letter-spacing:1px;text-transform:uppercase;color:var(--dim)}
      output {font:700 34px/44px var(--mono)}
      .row {display:flex;align-items:center;justify-content:space-between;gap:8px}
      .keys {display:flex;gap:8px}
      .keys button {flex:1;background:var(--surface2);border:1px solid var(--border);font:600 14px var(--mono)}
      .keys button:is(:hover,:active,[aria-pressed=true]) {background:var(--lift);color:var(--gold)}
      ${css}
      @media(prefers-reduced-motion:reduce){* {transition:none!important;animation:none!important}}
    </style><section>${body}</section>`
    return s => root.querySelector(s)
  }

  window.registerB('BNumber', root => {
    const $ = mount(root, `
      .roll {display:flex;justify-content:center;margin:16px 0 8px;height:44px;overflow:hidden;font:700 34px/44px var(--mono)}
      .roll span {white-space:pre;display:block}
      .roll .minor {color:var(--dim)}
      .change {font:14px var(--mono);margin-bottom:32px}
    `, `<small>Wallet balance</small>
      <div role="status"><div class="roll" aria-hidden="true"></div></div>
      <div class="change"></div>
      <div class="keys"><button>−$250</button><button>+$25.75</button><button>+$1,000</button></div>`)
    let balance = 998428
    const start = 961520
    function update(delta) {
      const old = money(balance)
      balance += delta
      const value = money(balance)
      const roll = $('.roll')
      roll.parentNode.setAttribute('aria-label', value)
      roll.replaceChildren()
      for (let i = 0; i < value.length; i++) {
        const digit = value[i]
        const before = old[i + old.length - value.length]
        const strip = document.createElement('span')
        roll.append(strip)
        if (i >= value.length - 3) strip.className = 'minor'
        strip.textContent = digit
        if (!delta || !/\d/.test(digit) || before === digit || matchMedia('(prefers-reduced-motion: reduce)').matches) continue
        const from = /\d/.test(before) ? Number(before) : 0
        const sign = Math.sign(delta)
        const steps = (10 + sign * (Number(digit) - from)) % 10
        const frames = Array.from({length:steps + 1}, (_, j) => (10 + from + j * sign) % 10)
        strip.textContent = (sign > 0 ? frames : frames.reverse()).join('\n')
        const offsets = ['translateY(0)', 'translateY(-' + steps * 44 + 'px)']
        strip.animate({transform:sign > 0 ? offsets : offsets.reverse()}, {
          duration:320 + i * 22, easing:'cubic-bezier(.24,.78,.21,1)', fill:'forwards'
        })
      }
      const change = balance - start
      $('.change').textContent = (change >= 0 ? '+' : '−') + money(Math.abs(change)) + ' today'
      $('.change').style.color = change >= 0 ? 'var(--viridian)' : 'var(--vermillion)'
      $('.keys button').disabled = balance < 25000
      $('.keys button').style.opacity = balance < 25000 ? .35 : 1
    }
    ;[-25000,2575,100000].forEach((delta,i) => $('.keys').children[i].onclick = () => update(delta))
    update(0)
  })

  window.registerB('BAmountInput', root => {
    const available = 125000
    const $ = mount(root, `
      label {display:flex;gap:8px;align-items:center;background:var(--walletCore);border-radius:8px;padding:12px 16px;margin:12px 0;cursor:text}
      input {min-width:0;width:100%;font:700 34px/44px var(--mono);caret-color:var(--gold)}
      input:focus {outline:none}
      label:focus-within {outline:1px solid var(--gold)}
      b {font-size:15px;color:var(--dim)}
      .meter {height:4px;background:var(--border);margin:16px 0;border-radius:4px}
      .meter i {display:block;height:100%;background:var(--bone);transition:width .25s ease;border-radius:inherit}
      .row span {font:14px var(--mono);color:var(--dim)}
      .invalid span {color:var(--vermillion)}
    `, `<div class="row"><small>Available</small><span id="balance">${money(available)}</span></div>
      <label><input aria-label="Amount in USDC" aria-describedby="balance" inputmode="decimal" placeholder="0" value="312.5" autocomplete="off"><b>USDC</b></label>
      <div class="meter"><i></i></div>
      <div class="keys"><button>25%</button><button>50%</button><button>75%</button><button>Max</button></div>`)
    const input = $('input')
    const buttons = Array.from($('.keys').children)
    function paint() {
      const amount = Math.round(Number(input.value) * 100)
      const invalid = !Number.isFinite(amount) || amount > available
      input.setAttribute('aria-invalid', invalid)
      $('.row').classList.toggle('invalid', invalid)
      $('#balance').textContent = !Number.isFinite(amount) ? 'Enter an amount' : invalid ? 'Exceeds ' + money(available) : money(available)
      $('.meter i').style.width = clamp(amount / available * 100 || 0,0,100) + '%'
      $('.meter i').style.background = invalid ? 'var(--vermillion)' : ''
      buttons.forEach((b,i) => b.setAttribute('aria-pressed', amount === available * (i+1)/4))
    }
    buttons.forEach((b,i) => b.onclick = () => {
      input.value = String(available * (i+1) / 400)
      paint()
    })
    let last = input.value
    input.onfocus = () => { last = input.value; input.select() }
    input.oninput = () => {
      const next = input.value.replace(',', '.')
      if (input.value !== next) input.value = next
      if (!/^\d{0,8}(\.\d{0,2})?$/.test(next)) input.value = last
      last = input.value
      paint()
    }
    input.onkeydown = e => { if (e.key === 'Enter') input.blur() }
    paint()
  })

  window.registerB('BRuler', root => {
    const $ = mount(root, `
      .row {margin:12px 0}
      button {width:44px;font-size:20px;border:1px solid var(--border)}
      .scale {position:relative;height:80px;overflow:hidden;cursor:ew-resize;user-select:none;touch-action:pan-y;mask-image:linear-gradient(90deg,transparent,var(--bone) 12% 88%,transparent)}
      .ticks {position:absolute;left:50%;top:8px;transition:transform .18s ease-out}
      .ticks i {position:absolute;top:0;height:16px;background:var(--border);width:2px;transform:translateX(-50%)}
      .ticks i.major {height:32px;background:var(--dim)}
      .ticks span {position:absolute;top:40px;left:50%;transform:translateX(-50%);font:12px var(--mono);color:var(--dim)}
      .scale:active .ticks {transition-duration:.06s}
      button:disabled {opacity:.4;cursor:default}
      .scale:after {content:"";position:absolute;top:0;left:50%;transform:translateX(-50%);width:4px;height:44px;background:var(--gold);border-radius:4px}
      .scale:focus-visible {outline-offset:-2px}
      footer {color:var(--dim);font:14px var(--mono)}
    `, `<small>Leverage</small>
      <div class="row"><button aria-label="Decrease leverage">−</button><output>5×</output><button aria-label="Increase leverage">+</button></div>
      <div class="scale" tabindex="0" role="slider" aria-label="Leverage" aria-valuemin="1" aria-valuemax="20">
        <div class="ticks">${repeat(77,i => `<i style="left:${i*16}px" class="${i%4?'':'major'}">${i%4?'':'<span>'+(1+i/4)+'</span>'}</i>`)}</div>
      </div><footer></footer>`)
    const scale = $('.scale')
    let step = 16
    function set(next) {
      step = clamp(Math.round(next),0,76)
      const value = 1 + step/4
      scale.setAttribute('aria-valuenow', value)
      scale.setAttribute('aria-valuetext', value + ' times')
      $('output').textContent = value + '×'
      $('.ticks').style.transform = 'translateX(' + -16*step + 'px)'
      $('footer').textContent = '$100 margin · $' + value*100 + ' exposure'
      $('button').disabled = !step
      $('button:last-child').disabled = step === 76
    }
    $('button').onclick = () => set(step-1)
    $('button:last-child').onclick = () => set(step+1)
    scale.onkeydown = e => {
      const n = {ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageUp:4,PageDown:-4,Home:-76,End:76}[e.key]
      if (n) { e.preventDefault(); set(step+n) }
    }
    scale.onpointerdown = e => {
      if (!e.isPrimary || e.button) return
      const origin = e.clientX, start = step
      let dragged = false
      scale.setPointerCapture(e.pointerId)
      scale.onpointermove = move => {
        if (Math.abs(move.clientX-origin)>4) dragged = true
        if (dragged) set(start + (origin-move.clientX)/16)
      }
      scale.onpointerup = () => {
        const r = scale.getBoundingClientRect()
        if (!dragged) set(start + (origin-r.left-r.width/2)/16)
      }
      scale.onlostpointercapture = () => { scale.onpointermove = scale.onpointerup = null }
    }
    set(step)
  })
  window.registerB('BRange', root => {
    const $ = mount(root, `
      .plot {position:relative;margin:16px 16px 12px;height:100px;touch-action:pan-y;cursor:ew-resize}
      .bins {display:flex;gap:1px;height:100%;align-items:end;border-bottom:1px solid var(--border)}
      .bins i {flex:1;background:var(--border);border-radius:2px 2px 0 0}
      .bins i.selected {background:var(--gold)}
      .spot {position:absolute;top:0;left:50%;height:100%;border-left:1px dashed var(--bone)}
      .handle {position:absolute;top:0;height:100%;width:40px;transform:translateX(-50%);display:grid;place-items:center}
      .handle:before {content:"";position:absolute;top:0;height:100%;width:2px;background:var(--bone)}
      .handle:after {content:"Ⅱ";position:relative;background:var(--bone);color:var(--walletCore);padding:8px 4px;border-radius:4px;font:bold 12px var(--mono);text-align:center;width:12px}
      .handle:focus-visible {z-index:1;outline:none}
      .handle:focus-visible:after {outline:2px solid var(--gold);outline-offset:2px}
      span {font:14px var(--mono)}
      footer {text-align:left}
      footer div:last-child {text-align:right}
      strong {display:block;font:600 18px var(--mono);margin-top:4px}
    `, `<div class="row"><small>SOL / USDC</small><span>Spot $150</span></div>
      <div class="plot">
        <div class="bins">${repeat(60,i => {
          const peak = (c,w) => Math.exp(-(((i-c)/w)**2))
          return `<i style="height:${5+peak(18,6)*38+peak(30,8)*75+peak(42,5)*30+Math.sin(i*21)**2*15}%"></i>`
        })}</div><div class="spot"></div>
        <div class="handle" tabindex="0" role="slider" aria-label="Low price"></div>
        <div class="handle" tabindex="0" role="slider" aria-label="High price"></div>
      </div>
      <footer class="row"><div><small>Low</small><strong></strong></div><span></span><div><small>High</small><strong></strong></div></footer>`)
    const plot = $('.plot'), handles = [...root.querySelectorAll('.handle')]
    const bounds = [138,167]
    const limits = i => i ? [bounds[0]+6,180] : [120,bounds[1]-6]
    function paint() {
      const [low,high] = bounds
      handles.forEach((el,i) => {
        const [min,max] = limits(i)
        el.style.left = (bounds[i]-120)/60*100 + '%'
        el.setAttribute('aria-valuemin',min)
        el.setAttribute('aria-valuemax',max)
        el.setAttribute('aria-valuenow',bounds[i])
        el.setAttribute('aria-valuetext','$'+bounds[i])
        root.querySelectorAll('strong')[i].textContent = '$'+bounds[i]
      })
      Array.from($('.bins').children).forEach((bar,i) => bar.classList.toggle('selected', i+120 >= low && i+120 < high))
      const inside = low<=150 && high>=150
      $('footer span').textContent = inside ? 'In range' : 'Out of range'
      $('footer span').style.color = inside ? 'var(--viridian)' : 'var(--dim)'
    }
    handles.forEach((el,i) => el.onkeydown = e => {
      const n = {ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,Home:-60,End:60}[e.key]
      if (n) { e.preventDefault(); bounds[i] = clamp(bounds[i]+n,...limits(i)); paint() }
    })
    plot.onpointerdown = e => {
      if (!e.isPrimary || e.button) return
      const r = plot.getBoundingClientRect()
      const price = x => 120 + 60*(x-r.left)/r.width
      const i = price(e.clientX) < (bounds[0]+bounds[1])/2 ? 0 : 1
      const offset = Math.abs(price(e.clientX)-bounds[i]) < 3 ? price(e.clientX)-bounds[i] : 0
      plot.setPointerCapture(e.pointerId)
      plot.onpointermove = move => {
        bounds[i] = clamp(Math.round(price(move.clientX)-offset),...limits(i))
        paint()
      }
      plot.onpointermove(e)
      plot.onlostpointercapture = () => { plot.onpointermove = null }
    }
    paint()
  })

  window.registerB('BSegment', root => {
    const $ = mount(root, `
      .switch {position:relative;display:flex;padding:2px;border:1px solid var(--border);border-radius:6px;background:var(--walletCore)}
      .switch i {position:absolute;inset:2px auto 2px 2px;width:calc((100% - 4px)/3);border-radius:4px;background:var(--lift);transition:transform .36s cubic-bezier(.25,1.45,.38,1)}
      button {position:relative;flex:1;color:var(--dim)}
      button[aria-pressed=true] {color:var(--bone)}
      .profile {display:flex;align-items:end;height:92px;gap:2px;margin:16px 0 8px}
      .profile i {flex:1;background:var(--dim);border-radius:2px 2px 0 0;transition:height .36s cubic-bezier(.24,.85,.25,1)}
      .profile i:nth-child(17) {background:var(--gold)}
      p {margin:0;color:var(--dim);font-size:14px}
    `, `<div class="switch" role="group" aria-label="Liquidity distribution"><i></i><button>Spot</button><button>Curve</button><button>Bid-Ask</button></div>
      <div class="profile" aria-hidden="true">${repeat(33,i=>`<i style="transition-delay:${Math.abs(i-16)*6}ms"></i>`)}</div>
      <p role="status"></p>`)
    const buttons = [...root.querySelectorAll('button')]
    function choose(index) {
      $('.switch i').style.transform = 'translateX('+index*100+'%)'
      buttons.forEach((b,i) => b.setAttribute('aria-pressed',i===index))
      Array.from($('.profile').children).forEach((bar,i) => {
        const x = (i-16)/16
        bar.style.height = [46,9+88*Math.exp(-5*x*x),12+85*x*x][index]+'%'
      })
      $('p').textContent = ['Equal liquidity across the range','More liquidity near the current price','More liquidity at the edges'][index]
    }
    buttons.forEach((b,i) => {
      b.onclick = () => choose(i)
      b.onkeydown = e => {
        if (!['ArrowLeft','ArrowRight'].includes(e.key)) return
        e.preventDefault()
        const next = (i + (e.key==='ArrowLeft'?2:1)) % 3
        buttons[next].focus()
        choose(next)
      }
    })
    choose(1)
  })
})()
