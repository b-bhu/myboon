(() => {
  const paths = {
    send: 'M5 19 19 5M6 5h13v13',
    back: 'M20 12H4m7-7-7 7 7 7',
    check: 'm4 12 5 5L20 6',
    down: 'm6 9 6 6 6-6',
    star: 'm12 2 3.1 6.5 7 .9-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-.9Z',
    lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5ZM12 14v3',
    replay: 'M4 10a8.3 8.3 0 1 1 .8 7M4 4v6h6',
    wave: 'M2 12h5l3-8 4 16 3-8h5',
    chain: 'm9 15 6-6m-8 2-2 2a4 4 0 0 0 6 6l2-2m-2-10 2-2a4 4 0 0 1 6 6l-2 2'
  }
  const icon = name => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="${paths[name]}"/></svg>`
  const setup = (root, css, html) => {
    root.innerHTML = `<style>
      *,*::before,*::after{box-sizing:border-box}
      section{color:var(--bone);font-variant-numeric:tabular-nums;width:100%;max-width:350px;margin:auto}
      button{font:inherit;font-weight:650;background:none;padding:0;cursor:pointer;color:inherit;border:0;min-height:44px;border-radius:30px}
      button:focus-visible{outline:2px solid var(--bone);outline-offset:-3px}
      button:active{filter:brightness(.91)}
      button:disabled{cursor:default}
      .row,button{display:flex;align-items:center;justify-content:center;gap:8px}
      .split{justify-content:space-between}
      .gold{background:var(--gold);color:var(--walletCore)}
      .gold:focus-visible{outline-color:var(--walletCore)}
      small{font-size:12px;color:var(--dim)}
      strong{font-size:24px;letter-spacing:-.7px}
      [hidden]{display:none!important}
      @keyframes rise{from{transform:translateY(8px);opacity:0}}
      @media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}
      ${css}
    </style><section>${html}</section>`
    return sel => root.querySelector(sel)
  }
  const focus = el => el.focus({preventScroll:true})

  window.registerB('BTray', root => {
    const $ = setup(root, `
      section{background:var(--walletCore);border-radius:24px;padding:12px}
      .avatar{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;background:var(--lift);color:var(--gold);font-weight:700}
      header small{display:block;margin-top:2px}
      header>b{color:var(--viridian)}
      main{display:grid;grid-template-rows:0fr;transition:grid-template-rows .36s cubic-bezier(.2,.8,.25,1)}
      main.open{grid-template-rows:1fr}
      main div{overflow:hidden;min-height:0}
      p{margin:6px 0 0;font-size:13px}
      nav{margin-top:10px}
      nav button{flex:1;background:var(--surface2)}
      nav [aria-pressed=true]{color:var(--gold);box-shadow:inset 0 0 0 1px}
      footer{margin-top:10px}
      .gold{flex:1}
      #back{width:44px;background:var(--lift)}
    `, `
      <header class="row split"><div class="row"><span class="avatar">MK</span><div><b>Mira K.</b><small>Solana · 7kh…F9s</small></div></div><b>USDC</b></header>
      <nav class="row" aria-label="Amount in USDC"><button>$10</button><button>$25</button><button>$50</button></nav>
      <main inert><div><p class="row split"><small>Network fee</small>Sponsored</p><p class="row split"><small>Total</small><b></b></p></div></main>
      <footer class="row"><button id="back" aria-label="Back" hidden>${icon('back')}</button><button class="gold"></button></footer>
    `)
    let stage = 0, amount = 25
    const update = () => {
      $('nav').hidden = stage === 2
      $('nav').querySelectorAll('button').forEach(el => {
        const value = Number(el.textContent.slice(1))
        el.setAttribute('aria-pressed', value === amount)
        el.onclick = () => { amount = value; stage = 0; update() }
      })
      $('main').classList.toggle('open', stage === 1)
      $('main').inert = stage !== 1
      $('main b').textContent = amount + ' USDC'
      $('#back').hidden = stage !== 1
      $('.gold').innerHTML = [`Review $${amount} ${icon('send')}`, `Send ${amount} USDC`, `${icon('check')} $${amount} sent · Reset`][stage]
    }
    $('.gold').onclick = () => { stage = (stage + 1) % 3; update() }
    $('#back').onclick = () => { stage = 0; update(); focus($('.gold')) }
    $('section').onkeydown = e => { if (e.key === 'Escape' && stage === 1) $('#back').click() }
    update()
  })

  window.registerB('BAction', root => {
    const $ = setup(root, `
      section{background:var(--surface);padding:16px;border-radius:18px}
      .coin{width:36px;height:36px;display:grid;place-items:center;border-radius:50%;background:var(--app-brand);color:var(--walletCore);font-size:23px;font-weight:bold;transform:rotate(12deg)}
      em{color:var(--viridian);font:600 13px var(--mono)}
      small{display:block;margin-top:2px}
      footer{margin-top:16px;position:relative;height:46px;display:flex;align-items:center;justify-content:flex-end}
      footer span{position:absolute;left:0;color:var(--dim);font-size:13px}
      aside{overflow:hidden;position:relative;background:var(--walletCore);width:46px;border-radius:24px;transition:width .34s cubic-bezier(.2,.8,.2,1)}
      aside.open{width:100%}
      button{height:46px;font-size:14px}
      aside div{animation:rise .26s;min-width:200px}
      aside div button{flex:1}
      .toggle{width:46px;color:var(--gold)}
      [aria-pressed=true] svg{fill:currentColor}
    `, `
      <header class="row split"><div class="row"><div class="coin">₿</div><div><b>Bitcoin</b><small>BTC</small></div></div><em>+3.82%</em></header>
      <footer><span role="status"></span><aside>
      <button class="toggle" aria-expanded="false" aria-label="Watch Bitcoin">${icon('star')}</button>
      <div class="row" hidden><button>Cancel</button><button class="gold"></button></div></aside></footer>
    `)
    let watched = true
    function render(open) {
      $('span').textContent = open ? '' : watched ? 'On your watchlist' : 'Add to watchlist'
      $('.toggle').setAttribute('aria-pressed', watched)
      $('.toggle').setAttribute('aria-expanded', open)
      $('.toggle').hidden = open
      $('aside').classList.toggle('open', open)
      $('aside div').hidden = !open
      $('.gold').textContent = watched ? 'Remove' : 'Add BTC'
    }
    function close() { render(false); focus($('.toggle')) }
    $('.toggle').onclick = () => { render(true); focus($('aside div button')) }
    $('aside div button').onclick = close
    $('.gold').onclick = () => { watched = !watched; close() }
    $('aside').onkeydown = e => { if (e.key === 'Escape') close() }
    render(false)
  })
  window.registerB('BConfirm', root => {
    const $ = setup(root, `
      section{text-align:center}
      strong{display:block;margin:4px 0 20px}
      .hold{position:relative;width:100%;height:64px;overflow:hidden;isolation:isolate;border:1px solid var(--gold);background:var(--walletCore);color:var(--gold);touch-action:none;user-select:none;-webkit-touch-callout:none;--fill:0%}
      .hold::before{content:'';position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,color-mix(in srgb,var(--gold) 17%,transparent),transparent 70%);animation:sweep 3.2s infinite}
      @keyframes sweep{from{transform:translateX(-100%)}65%,to{transform:translateX(100%)}}
      .hold span{position:absolute;inset:0}
      .lit{color:var(--walletCore);background:linear-gradient(95deg,var(--gold) calc(var(--fill) - 18%),var(--bone) var(--fill));clip-path:inset(0 calc(100% - var(--fill)) 0 0)}
      .done{background:var(--viridian);border-color:var(--viridian);color:var(--walletCore)}
      .done::before{display:none}
      footer button{margin:4px auto 0;font-size:13px;color:var(--dim);padding:0 14px}
    `, `<small>Send to Mira K.</small><strong>25.00 USDC</strong>
      <button class="hold"></button><footer><button></button></footer>`)
    const hold = $('.hold'), option = $('footer button')
    let mode
    const stop = bindBConfirm(hold, () => mode === 'hold', () => show('sent'))
    function show(next) {
      stop()
      mode = next
      const label = icon('lock') + 'Hold to confirm'
      hold.classList.toggle('done', mode === 'sent')
      hold.innerHTML = mode === 'sent' ? icon('check') + 'Sent · Reset' :
        mode === 'tap' ? 'Confirm 25 USDC' :
        `<span class="row">${label}</span><span class="row lit" aria-hidden="true">${label}</span>`
      option.hidden = mode === 'sent'
      option.textContent = mode === 'tap' ? 'Cancel' : 'Use two taps'
      hold.setAttribute('aria-label', mode === 'hold' ? 'Hold to confirm or activate for two-step confirmation' : hold.textContent)
    }
    // Ignore the click generated when a hold ends, even after its label changes.
    let held = false
    hold.addEventListener('pointerdown', e => { if (e.isPrimary) held = mode === 'hold' })
    hold.onclick = e => {
      if (e.detail && held) return
      show(mode === 'hold' ? 'tap' : mode === 'tap' ? 'sent' : 'hold')
    }
    option.onclick = () => { show(mode === 'tap' ? 'hold' : 'tap'); focus(hold) }
    $('section').onkeydown = e => {
      if (e.key === 'Escape' && mode !== 'sent') { show('hold'); focus(hold) }
    }
    show('hold')
  })

  window.registerB('BProgress', root => {
    const $ = setup(root, `
      section{text-align:center}
      button{margin:auto;position:relative;width:76px;height:76px;border-radius:50%;color:var(--gold);background:var(--walletCore);transition:background .4s,color .4s}
      button svg{width:27px;height:27px;animation:rise .26s}
      button::after{position:absolute;content:'';inset:5px;border:2px dashed currentColor;border-radius:50%}
      button:disabled::after{animation:spin 6s linear infinite}
      @keyframes spin{to{transform:rotate(360deg)}}
      .done{background:var(--viridian);color:var(--walletCore)}
      b{display:block;margin:10px 0 3px;font-size:18px}
      ol{list-style:none;padding:0;margin:18px auto 0;max-width:260px;display:flex;gap:6px}
      li{flex:1;height:5px;background:var(--lift);border-radius:8px;transition:flex .4s}
      .active{flex:3;background:var(--gold)}
      .passed{background:var(--viridian)}
    `, `<button></button><div role="status"><b></b><small></small></div><ol aria-hidden="true"><li></li><li></li><li></li></ol>`)
    const steps = [
      ['send','Send 25 USDC','Mira K. · Solana'],
      ['lock','Signing','Approving your transfer'],
      ['wave','Broadcasting','Sending to Solana'],
      ['chain','Confirming','Waiting for finality'],
      ['replay','25 USDC sent','Confirmed · Replay']
    ]
    const button = $('button')
    function step(i) {
      const [symbol,label,detail] = steps[i]
      button.innerHTML = icon(symbol)
      button.classList.toggle('done', i === 4)
      button.disabled = i > 0 && i < 4
      button.setAttribute('aria-label', i === 4 ? 'Replay transfer' : label)
      $('b').textContent = label
      $('small').textContent = detail
      Array.from($('ol').children).forEach((li,j) => {
        li.className = j + 1 === i ? 'active' : j + 1 < i ? 'passed' : ''
      })
      if (button.disabled) setTimeout(() => { if (root.host.isConnected) step(i + 1) }, 1100)
    }
    button.onclick = () => step(1)
    step(0)
  })

  window.registerB('BReceipt', root => {
    const $ = setup(root, `
      section{max-width:310px}
      button,article{width:100%;display:block;text-align:left;background:var(--bone);color:var(--walletCore);padding:14px 18px;border-radius:14px}
      button{position:relative;z-index:1}
      button:focus-visible{outline-color:var(--primary)}
      .badge{background:var(--viridian);border-radius:50%;width:24px;height:24px}
      .badge svg{width:16px}
      i{background:var(--walletCore);height:32px;width:32px;border-radius:50%;color:var(--bone);transition:transform .4s}
      [aria-expanded=true] i{transform:rotate(180deg)}
      strong{display:block;margin-top:5px}
      main{display:grid;grid-template-rows:0fr;transition:grid-template-rows .45s cubic-bezier(.2,.75,.25,1);perspective:600px}
      .fold{min-height:0;overflow:hidden}
      article{transform-origin:top;transform:rotateX(-87deg);transition:transform .45s,filter .45s;filter:brightness(.6);font-size:13px;padding-top:0;background:linear-gradient(var(--bone),color-mix(in srgb,var(--bone) 90%,var(--dim)))}
      article::before{content:'';display:block;border-top:2px dashed var(--dim);margin-bottom:8px}
      [aria-expanded=true]+main{grid-template-rows:1fr}
      [aria-expanded=true]+main article{transform:none;filter:none}
      article div{line-height:22px}
      code{font:600 12px var(--mono)}
      .bars{height:17px;margin-top:8px;background:repeating-linear-gradient(90deg,var(--walletCore) 0 2px,transparent 2px 5px,var(--walletCore) 5px 6px,transparent 6px 8px,var(--walletCore) 8px 12px,transparent 12px 14px,var(--walletCore) 14px 15px,transparent 15px 19px)}
    `, `
      <button aria-expanded="false" aria-controls="details"><span class="row split">
        <span><span class="row" style="justify-content:flex-start"><span class="row badge">${icon('check')}</span>Received</span><strong>+25.00 USDC</strong></span>
        <i class="row">${icon('down')}</i>
      </span></button>
      <main id="details" inert><div class="fold"><article>
        <div class="row split">From <b>Mira K.</b></div>
        <div class="row split">Network <b>Solana</b></div>
        <div class="row split">Signature <code>3Tp4…7a5Q</code></div>
        <div class="bars" aria-hidden="true"></div>
      </article></div></main>`)
    $('button').onclick = () => {
      $('main').inert = !$('main').inert
      $('button').setAttribute('aria-expanded', !$('main').inert)
    }
  })
})()
