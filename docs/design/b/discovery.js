(() => {
  const paths = {
    plus: 'M5 12h14M12 5v14', down: 'm6 9 6 6 6-6',
    ask: 'M12 2c1 6 4 9 10 10-6 1-9 4-10 10-1-6-4-9-10-10 6-1 9-4 10-10Z',
    copy: 'M8 8h12v13H8zM4 16V3h12',
    up: 'M12 20V4m-7 7 7-7 7 7', close: 'm5 5 14 14M19 5 5 19',
    check: 'm4 13 5 5L20 6', chart: 'M3 4v16h18M6 15l5-6 4 3 6-8',
    wallet: 'M20 8H4V5l13-2v5M4 8v12h16V8m0 4h-6v4h6',
    news: 'M3 4h18v16H3zM7 8h10M7 12h10M7 16h5',
  }
  const icon = name => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="${paths[name]}"/></svg>`
  function mount(root, css, html) {
    root.innerHTML = `<style>
      * {box-sizing:border-box}
      section {color:var(--bone);font:15px/1.35 system-ui;width:100%}
      button,input {font:inherit;color:inherit;background:none;border:0;padding:0;min-width:0}
      button {display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;min-height:44px;border-radius:6px}
      button:hover {background:var(--lift)}
      :focus-visible {outline:2px solid var(--gold);outline-offset:-2px}
      svg {flex:none;display:block}
      small {font:11px var(--mono);letter-spacing:1px;text-transform:uppercase;color:var(--dim)}
      ${css}
      [hidden] {display:none}
      @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
    </style><section>${html}</section>`
    return selector => root.querySelector(selector)
  }

  window.registerB('BScrubber', root => {
    const values = [18,22,20,24,23,25,31,28,30,25,26,20,14,18,9,12,18,16,23,29,27,32,36,33,34,43,47,53,49,50,57,62,66,58,60,51,49,52,48,44,48,53,58,56,61,65,62,68,77,74,78,72,76,71,64,66,60,62,57,65,63,67,69,67,73]
    // Ten-minute samples begin at 06:40 UTC, with the noon rally at index 32.
    const events = [[0,'SOL opens above $142'],[14,'SOL tests support at $141'],[32,'Buyers push SOL past $147'],[48,'SOL touches a session high']]
    const x = i => i / (values.length - 1) * 100
    const y = i => 92 - values[i]
    const line = values.map((v,i) => `${x(i)},${y(i)}`).join(' ')
    const $ = mount(root, `
      header,footer {display:flex;align-items:center;gap:8px}
      header small {margin-left:auto}
      b {font:700 20px var(--mono)}
      .plot {position:relative;height:116px;margin:8px;cursor:ew-resize;touch-action:pan-y;user-select:none}
      svg {width:100%;height:100%}
      i {position:absolute;top:0;bottom:0;border-left:1px dashed var(--dim);pointer-events:none}
      em,span {position:absolute;transform:translate(-50%,-50%);width:10px;height:10px;border:2px solid var(--gold);background:var(--ground);border-radius:50%}
      em {width:14px;height:14px;background:var(--viridian);border:3px solid var(--bone)}
      footer {font-size:14px;min-height:44px}
      button {width:44px;flex:none;color:var(--gold);background:var(--surface2)}
    `, `<header>SOL <b></b><small></small></header>
      <div class="plot" tabindex="0" role="slider" aria-label="SOL price by time" aria-valuemin="0" aria-valuemax="64">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="var(--viridian)" stop-opacity=".35"/><stop offset="1" stop-color="var(--viridian)" stop-opacity="0"/></linearGradient></defs>
          <path d="M0 20H100M0 50H100M0 80H100" stroke="var(--border)" stroke-dasharray="1 2" vector-effect="non-scaling-stroke"/>
          <polygon points="0,100 ${line} 100,100" fill="url(#fade)"/>
          <polyline points="${line}" stroke="var(--viridian)" stroke-linejoin="round" stroke-width="2.4" vector-effect="non-scaling-stroke" fill="none"/>
        </svg>
        ${events.map(([i])=>`<span style="left:${x(i)}%;top:${y(i)}%"></span>`).join('')}
        <i></i><em></em>
      </div>
      <footer><button aria-label="Next event">${icon('news')}</button><div></div></footer>`)
    const plot = $('.plot')
    let index, current
    function show(i) {
      index = Math.max(0, Math.min(values.length-1,i))
      current = events.findLastIndex(([start]) => start <= index)
      $('b').textContent = '$' + (140.2 + values[index] / 9).toFixed(2)
      $('small').textContent = String(Math.floor((400 + index*10)/60)).padStart(2,'0') + ':' + String((400 + index*10)%60).padStart(2,'0') + ' UTC'
      $('footer div').textContent = events[current][1]
      $('i').style.left = $('em').style.left = x(index)+'%'
      $('em').style.top = y(index)+'%'
      plot.setAttribute('aria-valuenow',index)
      plot.setAttribute('aria-valuetext',[$('small'),$('b'),$('footer div')].map(el=>el.textContent).join(', '))
    }
    function scrub(e) {
      const rect = plot.getBoundingClientRect()
      show(Math.round((e.clientX-rect.left)/rect.width*64))
    }
    plot.onpointerdown = e => {plot.setPointerCapture(e.pointerId);scrub(e)}
    plot.onpointermove = e => {if(plot.hasPointerCapture(e.pointerId)) scrub(e)}
    plot.onkeydown = e => {
      const target = {ArrowLeft:index-1,ArrowDown:index-1,ArrowUp:index+1,ArrowRight:index+1,Home:0,End:64}[e.key]
      if(target !== undefined) {e.preventDefault();show(target)}
    }
    $('button').onclick = () => show(events[(current+1)%events.length][0])
    show(48)
  })

  window.registerB('BTimeline', root => {
    const stories = [
      ['15:20','SOL holds above $147','The afternoon rally cooled as trading volume eased.'],
      ['12:00','Buyers return','SOL gained 4.5% from its morning low, crossing $147 at noon.'],
      ['09:00','Morning low','SOL bounced off $141.20 after a brief wave of selling.']
    ]
    const $ = mount(root, `
      section {position:relative}
      section:before {content:"";position:absolute;left:60px;top:24px;bottom:24px;width:1px;background:var(--border)}
      article {position:relative}
      button {width:100%;min-height:48px;text-align:left;padding-right:8px;justify-content:start;font-weight:600;gap:12px}
      small {width:44px}
      i {width:9px;height:9px;border-radius:50%;border:2px solid var(--dim);background:var(--ground);transition:.25s}
      svg {margin-left:auto;color:var(--gold);transition:transform .25s}
      div {display:grid;grid-template-rows:0fr;transition:grid-template-rows .3s ease}
      p {margin:0;overflow:hidden;color:var(--dim);font-size:14px}
      span {display:block;padding:0 8px 8px 77px}
      [aria-expanded=true] + div {grid-template-rows:1fr}
      [aria-expanded=true] svg {transform:rotate(180deg)}
      [aria-expanded=true] i {background:var(--gold);border-color:var(--gold);outline:1px solid var(--gold);outline-offset:3px}
    `,stories.map(([time,title,body],i)=>`<article><button aria-expanded="${i===1}" aria-controls="story${i}"><small>${time}</small><i></i>${title}${icon('down')}</button>
        <div id="story${i}" aria-hidden="${i!==1}"><p><span>${body}</span></p></div></article>`).join(''))
    $('section').onclick = e => {
      const clicked = e.target.closest('button')
      if(!clicked) return
      for(const button of root.querySelectorAll('button')){
        const active = clicked===button && button.getAttribute('aria-expanded')!=='true'
        button.setAttribute('aria-expanded',active)
        button.nextElementSibling.setAttribute('aria-hidden',!active)
      }
    }
  })

  window.registerB('BReveal', root => {
    const address = 'Demo7K4sJ8rV2tNmQ9xP6aW3hY5gC8bE4uS7pZ2d'
    const $ = mount(root, `
      section {text-align:center}
      button {margin:auto}
      .address {flex-direction:column;width:100%;gap:0;padding:8px;border:1px solid var(--border);background:var(--surface)}
      .short {display:flex;align-items:center;gap:12px;font:700 18px var(--mono)}
      .short svg {transition:transform .3s;color:var(--gold)}
      .fold {display:grid;grid-template-rows:0fr;transition:.32s ease}
      code {display:grid;grid-template-columns:repeat(5,1fr);gap:4px;overflow:hidden;font:14px var(--mono);transition:.32s ease;transform:perspective(320px) rotateX(-75deg);transform-origin:top;opacity:0}
      b {padding:4px;background:var(--walletCore);border-radius:4px;font-weight:400;user-select:all}
      b:first-child,b:last-child {color:var(--gold)}
      [aria-expanded=true] .fold {grid-template-rows:1fr;padding-top:8px}
      [aria-expanded=true] code {transform:none;opacity:1}
      [aria-expanded=true] .short svg {transform:rotate(180deg)}
      .copy {color:var(--gold);font-size:14px;padding:0 12px}
      .seal {display:grid;grid-template-columns:repeat(7,5px);gap:1px;margin:0 auto 8px;width:max-content}
      i {height:5px;border-radius:1px}
      i.on {background:var(--dim)}
      small {display:block;margin-bottom:8px}
      input {width:100%;font:12px var(--mono);padding:8px}
    `,`<div class="seal" aria-hidden="true">${Array.from({length:49},(_,i)=>{
      const col=i%7
      return `<i class="${address.charCodeAt(Math.floor(i/7)*4+Math.min(col,6-col))%2?'on':''}"></i>`
    }).join('')}</div>
      <small>Solana · Demo wallet</small>
      <button class="address" aria-expanded="false" aria-controls="digits">
        <span class="short">${address.slice(0,4)} ···· ${address.slice(-4)} ${icon('down')}</span>
        <span class="fold" id="digits" aria-hidden="true"><code>${address.match(/.{4}/g).map(chunk=>`<b>${chunk}</b>`).join('')}</code></span>
      </button>
      <button class="copy" aria-live="polite">${icon('copy')} Copy address</button>
      <input hidden readonly aria-label="Select and copy demo address" value="${address}">`)
    $('.address').onclick = () => {
      const open = $('.address').getAttribute('aria-expanded')==='true'
      $('.address').setAttribute('aria-expanded',!open)
      $('#digits').setAttribute('aria-hidden',open)
    }
    const copy = $('.copy')
    let timer
    copy.onclick = async () => {
      clearTimeout(timer)
      try {
        await navigator.clipboard.writeText(address)
        copy.innerHTML = icon('check')+' Address copied'
        $('input').hidden = true
        timer = setTimeout(()=>copy.innerHTML=icon('copy')+' Copy address',1800)
      } catch {
        copy.textContent = 'Select address to copy'
        $('input').hidden = false
        $('input').select()
      }
    }
  })

  window.registerB('BComposer', root => {
    const topics = [
      ['chart','Market','SOL · $148.31','What moved SOL?', 'SOL bounced from $141.20 to $148.31 as buyers returned at noon.'],
      ['wallet','Wallet','3 SOL · $444.93','How much did I gain?', 'Your 3 SOL gained $18.33 since the $142.20 open.'],
      ['news','News','Noon rally · SOL','What happened at noon?', 'SOL crossed $147 at noon, up 4.5% from its morning low.']
    ]
    const $ = mount(root,`
      section {display:grid;gap:12px}
      article {display:grid;gap:8px;padding:0 8px;align-content:center;min-height:88px}
      strong {font:700 18px var(--mono)}
      p {margin:0;font-size:14px}
      form {display:flex;align-items:center;border:1px solid var(--border);background:var(--surface);border-radius:12px;padding:4px}
      nav {display:flex;flex:1;min-width:0;overflow:hidden;transition:flex .3s ease, opacity .2s}
      button {min-width:44px;color:var(--dim)}
      nav button {flex:1}
      [aria-pressed=true] {background:var(--lift);color:var(--bone)}
      .ask,.send {color:var(--gold)}
      .ask {padding:0 8px;font-size:14px;white-space:nowrap}
      input {flex:0;width:0;transition:flex .3s ease;font-size:16px}
      input::placeholder {color:var(--dim);font-size:14px}
      .open nav {flex:0;opacity:0}
      .open input {flex:1;padding:8px}
      .open .ask span {display:none}
      .open .ask {color:var(--dim)}
      .send {background:var(--lift)}
    `,`<article aria-live="polite"><small></small><strong></strong><p></p></article>
      <form><nav>${topics.map(([glyph,title])=>`<button type="button" aria-label="${title}" title="${title}">${icon(glyph)}</button>`).join('')}</nav>
        <button type="button" class="ask">${icon('ask')}<span>Ask Boon</span></button>
        <input disabled aria-label="Ask Boon" autocomplete="off">
        <button hidden class="send" aria-label="Ask suggested question or submit">${icon('up')}</button>
      </form>`)
    let topic
    const input = $('input')
    const tabs = [...root.querySelectorAll('nav button')]
    function select(i){
      topic = topics[i]
      tabs.forEach((button,j)=>button.setAttribute('aria-pressed',i===j))
      $('small').textContent = topic[1]+' · Demo'
      $('strong').textContent = topic[2]
      $('p').textContent = topic[3]
      input.placeholder = topic[3]
    }
    tabs.forEach((button,i)=>button.onclick=()=>select(i))
    select(0)
    function expand(open){
      $('form').classList.toggle('open',open)
      $('nav').inert = open
      $('.ask').innerHTML = open ? icon('close') : icon('ask')+'<span>Ask Boon</span>'
      $('.ask').setAttribute('aria-label',open?'Close question':'Ask Boon')
      $('.send').hidden = input.disabled = !open
      if(open) input.focus()
      else $('.ask').focus()
    }
    $('.ask').onclick = ()=>expand(input.disabled)
    $('form').onkeydown = e=>{if(e.key==='Escape') expand(false)}
    $('form').onsubmit = e=>{
      e.preventDefault()
      const question = input.value.trim() || topic[3]
      const answer = /wallet|hold|gain|balance|my /i.test(question) ? topics[1] :
        /noon|news|headline/i.test(question) ? topics[2] : topic
      $('small').textContent = 'Boon · Demo reply'
      $('strong').textContent = ''
      $('p').textContent = answer[4]
      input.value = ''
      expand(false)
    }
  })
})()
