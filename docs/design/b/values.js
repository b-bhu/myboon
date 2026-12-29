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

  window.registerB('BOTP', root => {
    const CORRECT = '482917'
    const $ = mount(root, `
      section {text-align:center}
      .otp {width:100%}
      .copy {min-height:52px;margin-bottom:16px}
      .title,.help {margin:0;transition:opacity .18s ease}
      .title {font-size:18px;font-weight:600;line-height:1.3}
      .help {font-size:14px;color:var(--dim);margin-top:4px}
      .help.bad {color:var(--vermillion)}
      .stage {position:relative;transition:height .28s ease}
      .row {position:relative;display:flex;justify-content:flex-start;align-items:stretch;gap:4px;width:100%}
      .box {flex:1;min-width:44px;min-height:44px;aspect-ratio:1;border-radius:var(--r-card);background:var(--walletCore);display:flex;align-items:center;justify-content:center;border:1px solid transparent}
      .box.on {background:var(--lift);border-color:var(--border)}
      .box .d {font:600 20px var(--mono);font-variant-numeric:tabular-nums;color:var(--bone);opacity:0;transform:scale(.8)}
      .box.on .d {animation:otp-in .12s ease-out forwards}
      .otp.fail .box.on {background:color-mix(in srgb,var(--vermillion) 16%,var(--walletCore));border-color:color-mix(in srgb,var(--vermillion) 40%,var(--border))}
      .otp.fail .box .d {color:var(--vermillion);animation:none;opacity:1;transform:none}
      .focus {position:absolute;pointer-events:none;color:var(--gold);z-index:2}
      .otp.fail .focus {color:var(--vermillion)}
      .focus i {position:absolute;width:12px;height:12px;border:2px solid currentColor}
      .focus .tl {top:0;left:0;border-right:0;border-bottom:0;border-radius:6px 0 0 0}
      .focus .tr {top:0;right:0;border-left:0;border-bottom:0;border-radius:0 6px 0 0}
      .focus .bl {bottom:0;left:0;border-right:0;border-top:0;border-radius:0 0 0 6px}
      .focus .br {bottom:0;right:0;border-left:0;border-top:0;border-radius:0 0 6px 0}
      .otp input {position:absolute;inset:0;opacity:0;width:100%;height:100%;border:0;background:transparent;caret-color:transparent;color:transparent;font-size:16px}
      .otp input:focus-visible {outline:none}
      .pill {position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);height:48px;border-radius:var(--r-btn);background:var(--viridian);color:var(--walletCore);display:flex;align-items:center;justify-content:center;gap:8px;font-size:15px;font-weight:600;opacity:0;pointer-events:none;overflow:hidden;white-space:nowrap}
      .pill svg {width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:square;flex:none}
      .pill span,.pill svg {opacity:0}
      .otp.ok .row {opacity:0;transform:scale(.72);transition:opacity .22s ease,transform .28s ease}
      .otp.ok .pill {opacity:1}
      .otp.ok .pill.ready svg,.otp.ok .pill.ready span {opacity:1;transition:opacity .18s ease}
      .actions {display:flex;justify-content:center;gap:16px;margin-top:16px}
      .actions button {width:auto;min-width:44px;color:var(--gold);padding:0 12px}
      .hint {margin:12px 0 0;font-size:12px;color:var(--faint)}
      @keyframes otp-in {to {opacity:1;transform:scale(1)}}
      @keyframes otp-shake {
        0%,100% {transform:translateX(0)}
        12% {transform:translateX(calc(var(--otp-box,48px) * -.18))}
        28% {transform:translateX(calc(var(--otp-box,48px) * .14))}
        44% {transform:translateX(calc(var(--otp-box,48px) * -.1))}
        60% {transform:translateX(calc(var(--otp-box,48px) * .07))}
        76% {transform:translateX(calc(var(--otp-box,48px) * -.04))}
        88% {transform:translateX(calc(var(--otp-box,48px) * .02))}
      }
      .otp.shake .row {animation:otp-shake .3s cubic-bezier(.36,.07,.19,.97)}
      @media (prefers-reduced-motion:reduce) {
        .box.on .d {animation:none;opacity:1;transform:none}
        .otp.shake .row {animation:none}
        .otp.ok .row,.title,.help,.stage,.otp.ok .pill.ready svg,.otp.ok .pill.ready span {transition:none}
      }
    `, `<div class="otp">
      <div class="copy"><p class="title">Enter the 6-digit code</p><p class="help">Open your authenticator app</p></div>
      <div class="stage"><div class="row">${'<div class="box"><span class="d"></span></div>'.repeat(6)}<div class="focus" aria-hidden="true"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div><input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" aria-label="Six-digit code"></div>
      <div class="pill"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 5-3.2 8.4-7 10-3.8-1.6-7-5-7-10V6z"/><path d="M9 12.2l2.1 2.1 4.2-4.4"/></svg><span>Two-factor on</span></div></div>
      <div class="actions"><button type="button" class="back">Back</button><button type="button" class="replay">Replay</button></div>
      <p class="hint">Demo code <span style="font-family:var(--mono)">482917</span>. Any other code fails.</p>
    </div>`)

    const otp = $('.otp')
    const input = otp.querySelector('input')
    const row = $('.row')
    const stage = $('.stage')
    const focusEl = $('.focus')
    const pill = $('.pill')
    const title = $('.title')
    const help = $('.help')
    const boxes = [...row.querySelectorAll('.box')]
    const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches
    const OUT = 4
    let digits = '', mode = 'idle', raf = 0, timer = 0, sx = {x:0,v:0}, sw = {x:0,v:0}, tx = 0, tw = 0

    function spring(s, target, dt, k, d) {
      const a = -k * (s.x - target) - d * s.v
      s.v += a * dt
      s.x += s.v * dt
    }
    function boxGeom(i) {
      const b = boxes[i].getBoundingClientRect(), r = row.getBoundingClientRect()
      return {x: b.left - r.left - OUT, w: b.width + OUT * 2, h: b.height + OUT * 2, y: b.top - r.top - OUT}
    }
    function wrapGeom() {
      const a = boxes[0].getBoundingClientRect(), b = boxes[5].getBoundingClientRect(), r = row.getBoundingClientRect()
      return {x: a.left - r.left - OUT, w: b.right - a.left + OUT * 2, h: a.height + OUT * 2, y: a.top - r.top - OUT}
    }
    function applyFocus(x, w, h, y) {
      focusEl.style.left = x + 'px'
      focusEl.style.top = y + 'px'
      focusEl.style.width = w + 'px'
      focusEl.style.height = h + 'px'
    }
    function targetGeom() {
      return digits.length === 6 ? wrapGeom() : boxGeom(Math.min(digits.length, 5))
    }
    function snapFocus() {
      const g = targetGeom()
      sx.x = tx = g.x
      sw.x = tw = g.w
      sx.v = sw.v = 0
      applyFocus(g.x, g.w, g.h, g.y)
    }
    function tick(now) {
      if (!row.isConnected) { raf = 0; return }
      if (!tick.t) tick.t = now
      const dt = Math.min(.032, (now - tick.t) / 1000)
      tick.t = now
      if (reduce()) { snapFocus(); raf = 0; tick.t = 0; return }
      spring(sx, tx, dt, 300, 30)
      spring(sw, tw, dt, 300, 30)
      const g = targetGeom()
      applyFocus(sx.x, sw.x, g.h, g.y)
      if (Math.abs(sx.x - tx) < .2 && Math.abs(sw.x - tw) < .2 && Math.abs(sx.v) < .4 && Math.abs(sw.v) < .4) {
        sx.x = tx
        sw.x = tw
        sx.v = sw.v = 0
        applyFocus(tx, tw, g.h, g.y)
        raf = 0
        tick.t = 0
        return
      }
      raf = requestAnimationFrame(tick)
    }
    function moveFocus(instant) {
      const g = targetGeom()
      tx = g.x
      tw = g.w
      if (instant || reduce()) { snapFocus(); return }
      if (!raf) { tick.t = 0; raf = requestAnimationFrame(tick) }
    }
    function paint() {
      boxes.forEach((b, i) => {
        const ch = digits[i] || ''
        const d = b.querySelector('.d')
        if (d.textContent !== ch) {
          d.textContent = ch
          if (ch) { b.classList.remove('on'); void b.offsetWidth; b.classList.add('on') }
          else b.classList.remove('on')
        } else if (!ch) b.classList.remove('on')
      })
    }
    function setCopy(t, h, bad, instant) {
      if (instant || reduce()) {
        title.textContent = t
        help.textContent = h
        help.classList.toggle('bad', !!bad)
        title.style.opacity = help.style.opacity = 1
        return
      }
      if (title.textContent !== t) title.style.opacity = 0
      help.style.opacity = 0
      setTimeout(() => {
        if (!otp.isConnected) return
        title.textContent = t
        help.textContent = h
        help.classList.toggle('bad', !!bad)
        title.style.opacity = 1
        help.style.opacity = 1
      }, 90)
    }
    function lockHeight() { stage.style.height = stage.offsetHeight + 'px' }
    function fitHeight() {
      stage.style.height = 'auto'
      stage.style.height = stage.scrollHeight + 'px'
    }
    function reset() {
      clearTimeout(timer)
      timer = 0
      digits = ''
      mode = 'idle'
      input.value = ''
      input.disabled = false
      otp.classList.remove('fail', 'ok', 'shake')
      pill.classList.remove('ready')
      pill.style.width = ''
      title.textContent = 'Enter the 6-digit code'
      help.textContent = 'Open your authenticator app'
      help.classList.remove('bad')
      title.style.opacity = help.style.opacity = 1
      paint()
      lockHeight()
      fitHeight()
      snapFocus()
      input.focus()
    }
    function fail() {
      mode = 'fail'
      otp.classList.add('fail')
      setCopy('Enter the 6-digit code', "That code didn't work. Try again.", true)
      if (!reduce()) {
        otp.style.setProperty('--otp-box', boxes[0].getBoundingClientRect().width + 'px')
        otp.classList.remove('shake')
        void otp.offsetWidth
        otp.classList.add('shake')
      }
    }
    function success() {
      mode = 'ok'
      lockHeight()
      otp.classList.add('ok')
      setCopy('Your account is protected', 'A code for every new sign-in', false)
      const full = row.getBoundingClientRect().width
      pill.style.width = reduce() ? full + 'px' : '56px'
      const start = performance.now()
      function grow(now) {
        if (!otp.isConnected) return
        if (reduce()) { pill.style.width = full + 'px'; pill.classList.add('ready'); fitHeight(); return }
        const t = Math.min(1, (now - start) / 420)
        const e = 1 - Math.pow(1 - t, 3)
        const over = t < 1 ? Math.sin(t * Math.PI) * 8 : 0
        pill.style.width = Math.min(full, 56 + (full - 56) * e + over) + 'px'
        if (t < 1) requestAnimationFrame(grow)
        else { pill.style.width = full + 'px'; pill.classList.add('ready'); fitHeight() }
      }
      requestAnimationFrame(grow)
      input.disabled = true
    }
    function settle() {
      timer = setTimeout(() => {
        if (!otp.isConnected) return
        if (digits === CORRECT) success()
        else fail()
      }, 150)
    }
    function onValue(v) {
      if (mode === 'ok') return
      const next = v.replace(/\D/g, '').slice(0, 6)
      if (mode === 'fail') {
        if (next.length < digits.length) {
          mode = 'idle'
          otp.classList.remove('fail', 'shake')
          setCopy('Enter the 6-digit code', 'Open your authenticator app', false, true)
          digits = next
          input.value = digits
          paint()
          moveFocus(true)
        } else input.value = digits
        return
      }
      const grew = next.length > digits.length
      digits = next
      input.value = digits
      paint()
      moveFocus(!grew)
      if (digits.length === 6) { moveFocus(false); settle() }
    }
    input.addEventListener('input', () => onValue(input.value))
    input.addEventListener('paste', e => {
      const t = (e.clipboardData || window.clipboardData).getData('text') || ''
      if (/\d{6}/.test(t.replace(/\D/g, ''))) {
        e.preventDefault()
        onValue(t)
      }
    })
    input.addEventListener('keydown', e => {
      if (e.key === 'Backspace' && mode === 'fail') {
        e.preventDefault()
        onValue(digits.slice(0, -1))
      }
    })
    row.addEventListener('click', () => { if (mode !== 'ok') input.focus() })
    $('.back').onclick = reset
    $('.replay').onclick = reset
    addEventListener('resize', () => { if (mode !== 'ok' && row.isConnected) snapFocus() })
    paint()
    lockHeight()
    fitHeight()
    requestAnimationFrame(snapFocus)
  })
})()
