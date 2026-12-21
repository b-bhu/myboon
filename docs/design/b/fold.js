(() => {
  const clamp = (x, max=1) => Math.max(0, Math.min(max,x))
  const repeat = (n, draw) => Array.from({length:n},(_,i)=>draw(i)).join('')
  function scene(root, css, markup) {
    root.innerHTML = `<style>
      *{box-sizing:border-box}
      section{height:202px;display:grid;place-items:center;position:relative;user-select:none;-webkit-user-select:none}
      button{font:inherit;color:inherit;padding:0;background:none;border:0;cursor:pointer;position:relative;-webkit-tap-highlight-color:transparent}
      button:focus-visible{outline:2px solid var(--bone);outline-offset:5px}
      svg{display:block}
      ${css}
      @media(prefers-reduced-motion:reduce){*,*::after{transition:none!important;animation:none!important}}
    </style><section>${markup}</section>`
    return root.querySelector('button')
  }

  registerB('BPeel', root=>{
    const ticket=scene(root,`
      button{width:min(260px,94%);height:134px;background:linear-gradient(125deg,#2a5774,#123747 72%);border-radius:13px;
        box-shadow:inset 0 1px 1px #9be1ff69,0 10px 20px #00162277;touch-action:pan-y;cursor:grab;transform:rotate(-3deg)}
      button:active{cursor:grabbing}
      header,footer{position:absolute;left:18px;right:18px;display:flex;justify-content:space-between;align-items:center;font:700 10px var(--mono);letter-spacing:.12em}
      header{top:14px;color:#fff1cc}footer{bottom:13px;color:#adcdd7}
      header b{font:800 17px Display,var(--sans);letter-spacing:0}
      footer i{width:83px;height:13px;background:repeating-linear-gradient(90deg,currentColor 0 1px,transparent 1px 3px,currentColor 3px 6px,transparent 6px 7px,currentColor 7px 9px,transparent 9px 13px)}
      .well{position:absolute;inset:45px 17px 37px;background:#092636;box-shadow:inset 0 2px 6px #001520,0 1px #82b4bb55;border-radius:6px;display:grid;place-items:center;font:700 23px var(--mono);letter-spacing:.1em;color:#fff2bc}
      .foil,.curl{position:absolute;inset:0;border-radius:6px;background:repeating-linear-gradient(55deg,#fffcdd30 0 1px,transparent 1px 5px),linear-gradient(115deg,#d59232,#ffda7e 28%,#fff1b3 46%,#f8bd51 70%,#ffde8f);color:#563719;
        box-shadow:inset 0 1px #fff4cf,inset 0 -1px #aa6e26;display:flex;align-items:center;justify-content:center;gap:9px;font:800 12px var(--mono);letter-spacing:.13em}
      .foil::after{content:"";position:absolute;right:22px;height:100%;border-left:1px dashed #66432a70}
      .curl{left:auto;right:0;border-radius:0 5px 5px 0;background:linear-gradient(90deg,#b5742d,#e2ac59 29%,#ffe195 64%,#ffffd3 93%,#c58b41);box-shadow:-6px 2px 6px #66370055,3px 2px 4px #0003;transform-origin:right center}
    `,`<button aria-label="Reveal sample code"><header><b>Guest pass</b> Nº 0048</header>
      <span class="well"><span class="code" aria-hidden="true">K7M–94A</span><span class="foil"><svg width="26" height="16" viewBox="0 0 26 16"><path d="M25 8H2L9 1M2 8L9 15" stroke="currentColor" stroke-width="2" fill="none"/></svg>PEEL</span><i class="curl"></i></span>
      <footer><i></i>ONE ENTRY</footer></button>`)
    const foil=root.querySelector('.foil'),curl=root.querySelector('.curl')
    let progress=0, open=false, frame, start
    function draw(p) {
      progress=p
      foil.style.clipPath=`inset(0 ${p*100}% 0 0)`
      curl.style.right=p*100+'%'
      curl.style.width=Math.min(1,(1-p)*5)*(12+38*Math.sin(p*Math.PI))+'px'
      curl.style.transform=`skewY(${-6-13*Math.sin(p*Math.PI)}deg) scaleY(${1+p*.12})`
      curl.style.opacity=clamp((1-p)*10)
    }
    function settle(next) {
      cancelAnimationFrame(frame)
      open=next
      ticket.setAttribute('aria-label',open?'Sample code K7M–94A. Reseal':'Reveal sample code')
      const from=progress, now=performance.now()
      function tick(t){
        const u=clamp((t-now)/(180+280*Math.abs(+open-from)))
        draw(from+(+open-from)*(1-(1-u)**3))
        if(u<1 && ticket.isConnected) frame=requestAnimationFrame(tick)
      }
      if(matchMedia('(prefers-reduced-motion:reduce)').matches) draw(+open)
      else frame=requestAnimationFrame(tick)
    }
    ticket.onpointerdown=e=>{
      if(e.button || !e.isPrimary)return
      cancelAnimationFrame(frame)
      start={x:e.clientX,at:progress,id:e.pointerId}
      ticket.setPointerCapture(e.pointerId)
    }
    ticket.onpointermove=e=>{
      if(e.pointerId!==start?.id)return
      const p=clamp(start.at+(start.x-e.clientX)/foil.offsetWidth)
      draw(p-.02*Math.sin(10*Math.PI*p)/Math.PI)
    }
    ticket.onpointerup=e=>{
      if(e.pointerId!==start?.id)return
      settle(Math.abs(start.x-e.clientX)<5?!open:progress>(open ? .6 : .4))
      start=null
    }
    ticket.onlostpointercapture=()=>{if(start){start=null;settle(open)}}
    ticket.onclick=e=>{if(!e.detail)settle(!open)}
    draw(0)
  })

  registerB('BStack',root=>{
    const prints=[
      ['Orbit','#ff977d','#722a42',repeat(9,i=>`<ellipse cx="50" cy="66" rx="46" ry="19" transform="rotate(${i*20} 50 66)"/>`)],
      ['Tide','#65dfcf','#095168',repeat(15,i=>`<path d="M-4 ${28+i*5}q27 -34 54 0t54 0"/>`)],
      ['Sol','#ffdc77','#ad3b23',`<circle cx="50" cy="65" r="20" fill="currentColor"/>`+repeat(36,i=>`<path d="M50 40Q54 32 50 22" transform="rotate(${10*i} 50 65)"/>`)],
      ['Echo','#c3b4ff','#453590',repeat(10,i=>`<circle cx="50" cy="${65+i*2}" r="${43-i*4}"/>`)],
      ['Dune','#ecf299','#186556',repeat(14,i=>`<path d="M0 ${104-i*3} Q${65-i*3} ${-12+i*5} 100 ${86-i*4}"/>`)]
    ]
    const fan=scene(root,`
      button{width:min(100%,298px);height:178px;touch-action:pan-y;cursor:grab;container-type:inline-size}
      button:active{cursor:grabbing}
      span{position:absolute;left:34.5%;width:31%;top:calc(50% - 20cqw);border-radius:9%;box-shadow:inset 0 1px #fff9,0 3px 2px #051a2340,0 7px 14px #00111e66;overflow:hidden;
        transition:transform .38s cubic-bezier(.19,1.38,.42,1),filter .18s;transform-origin:50% 100%}
      svg{width:100%}
      text{font:700 10px var(--mono);letter-spacing:1px}
    `,`<button role="slider" aria-label="Print" aria-valuemin="1" aria-valuemax="5">${prints.map(([name,paper,ink,art],i)=>`<span style="background:${paper};color:${ink}" data-i="${i}">
        <svg viewBox="0 0 100 132" aria-hidden="true"><g fill="currentColor"><text x="9" y="16">0${i+1}</text><text x="50" y="123" text-anchor="middle">${name.toUpperCase()}</text></g><g stroke="currentColor" fill="none" stroke-width="1.65">${art}</g></svg></span>`).join('')}</button>`)
    let index=2, start
    function select(i,press=false){
      index=clamp(i,4)
      fan.setAttribute('aria-valuenow',index+1)
      fan.setAttribute('aria-valuetext',prints[index][0])
      Array.from(fan.children).forEach((card,j)=>{
        const d=j-index, tilt=j-2
        card.style.zIndex=5-Math.abs(d)
        card.style.filter=d?'brightness(.91)':'none'
        card.style.transform=`translate(${tilt*26+Math.sign(d)*8}%,${d?9+tilt*tilt:press?-27:-19}%) rotate(${tilt*(d?12:5)}deg)`
      })
    }
    fan.onpointerdown=e=>{
      if(e.button||!e.isPrimary)return
      const target=e.target.closest('span')
      if(!target)return
      fan.setPointerCapture(e.pointerId)
      start={id:e.pointerId,x:e.clientX,i:+target.dataset.i,prev:index}
      select(start.i,true)
    }
    fan.onpointermove=e=>{
      if(e.pointerId===start?.id) select(start.i+Math.round((e.clientX-start.x)/(fan.offsetWidth*.17)),true)
    }
    fan.onpointerup=e=>{if(e.pointerId===start?.id){select(index);start=null}}
    fan.onlostpointercapture=()=>{if(start){select(start.prev);start=null}}
    fan.onkeydown=e=>{
      const next={ArrowLeft:index-1,ArrowRight:index+1,ArrowUp:index+1,ArrowDown:index-1,Home:0,End:4}[e.key]
      if(next!==undefined){e.preventDefault();select(next)}
    }
    select(2)
  })


  registerB('BOrigin',root=>{
    const reactions=[
      ['Bloom','#ff9364',repeat(8,i=>`<ellipse cx="24" cy="12" rx="6.7" ry="11" transform="rotate(${i*45} 24 24)"/>`)+ '<circle cx="24" cy="24" r="8" fill="#ffe98e"/>'],
      ['Love','#ff5474','<path d="M24 43Q1 27 2 16C3 2 18 2 24 12C30 2 45 2 46 16Q47 27 24 43"/>'],
      ['Spark','#a294ff','<path d="M24 0Q26 22 48 24Q26 26 24 48Q22 26 0 24Q22 22 24 0"/>'],
      ['Smile','#ffd04a','<circle cx="24" cy="24" r="22"/><path d="M17 15v5m14-5v5M13 27Q24 42 35 27" fill="none" stroke="#502f38" stroke-linecap="round" stroke-width="3.8"/>'],
      ['Bolt','#13c494','<path d="M30 0L6 27H21L17 48L43 18H28Z"/>']
    ]
    const trigger=scene(root,`
      div{position:relative;display:grid;place-items:center;width:258px;height:92px}
      div::before{content:"";position:absolute;border-radius:42px;width:74px;height:74px;background:linear-gradient(#fff,#e7eef2);box-shadow:0 3px 0 #95b5c2,0 12px 24px #00121e80,inset 0 -2px 2px #fff;transition:width .46s cubic-bezier(.25,1.32,.36,1),height .36s}
      div.open::before{width:252px;height:63px}
      button{position:absolute;display:grid;place-items:center;width:48px;height:48px;border-radius:100%;transform:translateX(var(--x,0)) scale(var(--s,1));opacity:var(--a,1);transition:transform .4s cubic-bezier(.2,1.34,.32,1),opacity .14s}
      button:focus-visible{outline-color:#135377;outline-offset:-1px}
      svg{width:36px;filter:drop-shadow(0 2px 1px #64271827);transition:transform .36s cubic-bezier(.2,1.5,.32,1)}
      div:not(.open) button{width:72px;height:72px}
      div:not(.open) svg{transform:scale(1.43) rotate(-45deg)}
      div.open button:is(:hover,:focus-visible) svg{transform:translateY(-10px) scale(1.35) rotate(9deg)}
      div button:active svg{scale:.84}
    `,`<div>${reactions.map(([name,color,art])=>`<button aria-label="${name}"><svg viewBox="0 0 48 48" fill="${color}" aria-hidden="true">${art}</svg></button>`).join('')}</div>`)
    const wrap=trigger.parentElement,buttons=[...wrap.children]
    let current=0
    function show(open){
      wrap.classList.toggle('open',open)
      buttons.forEach((b,i)=>{
        const active=i===current, visible=open||active
        b.inert=!visible
        b.style.zIndex=active?2:1
        b.style.setProperty('--x',(open?(i-2)*48:0)+'px')
        b.style.setProperty('--a',+visible)
        b.style.setProperty('--s',visible?1:.2)
        b.style.transitionDelay=open && !active?Math.abs(i-current)*19+'ms':'0ms'
        b.setAttribute('aria-label',reactions[i][0]+(open?'':'. Choose reaction'))
        if(open)b.removeAttribute('aria-expanded')
        else b.setAttribute('aria-expanded','false')
      })
    }
    buttons.forEach((b,i)=>{
      b.onclick=()=>{
        current=i
        show(!wrap.classList.contains('open'))
        b.focus({preventScroll:true})
      }
    })
    wrap.onkeydown=e=>{
      if(wrap.classList.contains('open') && ['ArrowRight','ArrowLeft'].includes(e.key)){
        e.preventDefault()
        const step=e.key==='ArrowRight'?1:-1
        buttons[(buttons.indexOf(e.target)+step+buttons.length)%buttons.length].focus()
      }
      if(e.key==='Escape'&&wrap.classList.contains('open')){
        e.preventDefault()
        e.stopPropagation()
        show(false)
        buttons[current].focus()
      }
    }
    wrap.onfocusout=e=>{if(!wrap.contains(e.relatedTarget))show(false)}
    show(false)
  })
})()
