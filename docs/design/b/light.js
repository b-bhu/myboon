(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const icon = (d, size=22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
  function setup(root, css, markup) {
    root.innerHTML = `<style>
      *{box-sizing:border-box}
      section{height:182px;width:100%;max-width:316px;position:relative;margin:auto;display:grid;place-items:center}
      button,span{display:flex;align-items:center;justify-content:center;gap:9px}
      button{font:650 16px var(--sans);padding:0;border:0;cursor:pointer;position:relative;border-radius:99px;background:transparent;color:var(--bone);touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
      button:focus-visible{outline:2px solid var(--bone);outline-offset:4px}
      ${css}
      @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}.ring{background:var(--gold)}}
    </style><section>${markup}</section>`
    return selector => root.querySelector(selector)
  }

  // Family Values — use the same indicator for local and background work.
  window.registerB('BBeacon', root => {
    const $ = setup(root,`
      .send{position:absolute;top:23px;background:var(--gold);color:var(--walletCore);width:192px;height:56px;transition:width .32s cubic-bezier(.55,0,.18,1),background .25s}
      .send span{white-space:nowrap;transition:opacity .14s,transform .2s}
      .send:active{transform:scale(.96)}
      .send:disabled{cursor:default;width:56px}
      .send:disabled span{opacity:0;transform:scale(.75)}
      .activity{position:absolute;bottom:8px;right:6px;height:48px;width:126px;justify-content:start;padding-left:15px;font-size:14px;border:1px solid var(--border);background:var(--ground);transition:width .38s cubic-bezier(.24,.92,.25,1.15),border-color .2s}
      .activity:disabled{cursor:default;color:var(--dim)}
      .activity svg{position:absolute;right:13px;transition:opacity .2s}
      .flight .send,.arrived .send{background:transparent}
      .flight svg,.arrived svg{opacity:0}
      .ring{display:none;pointer-events:none;position:absolute;top:38px;left:calc(50% - 13px);width:26px;height:26px;border-radius:50%;background:conic-gradient(transparent 4%,currentColor 95%);mask:radial-gradient(closest-side,transparent 68%,black 72%);animation:spin .82s linear infinite;color:var(--walletCore)}
      .send:disabled ~ .ring{display:block}
      @keyframes spin{to{rotate:360deg}}
      .flight .ring,.arrived .ring{color:var(--gold)}
      .arrived .ring{left:calc(100% - 43px);top:137px;transform:scale(.77)}
      .arrived .activity{border-color:var(--gold)}
      .expanded .activity{width:calc(100% - 12px)}
      .expanded .activity:before{content:'';display:block;width:7px;height:7px;background:var(--gold);border-radius:50%}
    `,`<button class="send"><span>Send $24.00 ${icon('M5 19 19 5M6 5h13v13')}</span></button>
      <button class="activity" disabled aria-live="polite"><span>Activity</span>${icon('M2 12h5l3-8 4 16 3-8h5')}</button><i class="ring"></i>`)
    const stage=$('section'), send=$('.send'), activity=$('.activity'), ring=$('.ring')
    send.onclick = async () => {
      const keyboard=send.matches(':focus-visible')
      send.disabled=true
      await new Promise(done=>setTimeout(done, reduced.matches ? 0 : 560))
      if (!root.host.isConnected) return
      stage.className='flight'
      if (!reduced.matches) {
        const x=stage.clientWidth/2-30
        await ring.animate([
          {transform:'translate(0,0)',color:'var(--walletCore)'},
          {transform:`translate(${x*.7}px,8px) scale(1.15)`,offset:.45},
          {transform:`translate(${x}px,99px) scale(.77)`}
        ],{duration:610,easing:'cubic-bezier(.33,0,.16,1)'}).finished
      }
      stage.className='arrived'
      activity.disabled=false
      $('.activity span').textContent='Pending'
      activity.setAttribute('aria-expanded','false')
      activity.setAttribute('aria-label','Pending transfer, open activity')
      if (keyboard && document.activeElement===document.body) activity.focus({preventScroll:true})
      if (!reduced.matches) activity.animate([{transform:'scale(1)'},{transform:'scale(1.07)'},{transform:'scale(1)'}],320)
    }
    activity.onclick=()=>{
      const expanded=stage.classList.toggle('expanded')
      const text=expanded?'$24.00 · Pending':'Pending'
      activity.setAttribute('aria-expanded',expanded)
      activity.setAttribute('aria-label',expanded?'$24.00 pending, collapse activity':'Pending transfer, open activity')
      $('.activity span').textContent=text
    }
  })

  window.registerB('BMask', root => {
    const finger=icon('M3 9a9.4 9.4 0 0 1 18 0M5 17c1-2 1-4 1-6a6 6 0 0 1 12 0c0 3-.3 6-1.3 9M8 19c1-3 1-5 1-8a3 3 0 0 1 6 0c0 4-.2 7-1.7 11M12 11c0 4-.4 7-1.8 10M3 12l-.3 2M21 12l-.4 4',42)
    const $=setup(root,`
      button{width:140px;height:140px;background:radial-gradient(circle at 50% 25%,var(--lift),var(--ground));color:var(--gold);touch-action:none;-webkit-touch-callout:none}
      button:before{content:'';position:absolute;inset:-12px;background:repeating-conic-gradient(var(--faint) 0 1deg,transparent 1deg 6deg);border-radius:50%;mask:radial-gradient(closest-side,transparent 91%,black 92%);opacity:.7}
      button[aria-pressed=true]:before{background:var(--gold);opacity:1}
      span{position:absolute;inset:0;flex-direction:column;font-size:14px;border-radius:50%;border:1px solid var(--border)}
      svg{stroke-width:1.45}
      .light{background:radial-gradient(circle at var(--origin),#fff4bb,var(--gold) 65%,var(--app-brand));color:var(--walletCore);clip-path:circle(0 at var(--origin));--origin:50% 50%;border:0}
    `,`<button aria-pressed="false" aria-label="Hold to unlock"><span>${finger}Hold to unlock</span><span class="light" aria-hidden="true">${finger}Hold to unlock</span></button>`)
    const b=$('button'), light=$('.light'), initial=light.innerHTML
    let progress=0, owner=null, frame, radius=70, previous
    function render(){
      if(reduced.matches){
        light.style.opacity=progress
        light.style.clipPath='none'
      } else {
        light.style.opacity=1
        light.style.clipPath=`circle(${progress*radius}px at var(--origin))`
      }
    }
    function tick(now){
      if(!root.host.isConnected) return
      progress=Math.max(0, Math.min(1,progress+(now-previous)/(owner===null?-320:1120)))
      previous=now
      render()
      if(progress===1 && owner!==null){
        b.setAttribute('aria-pressed','true')
        b.setAttribute('aria-label','Unlocked, tap to lock')
        light.innerHTML=icon('M7 10V7a5 5 0 0 1 10 0M5 10h14v11H5ZM12 14v3',42)+'Unlocked'
        owner=null
      } else if(progress>0 || owner!==null) frame=requestAnimationFrame(tick)
    }
    function start(id,x=70,y=70){
      if(owner!==null) return
      if(b.getAttribute('aria-pressed')==='true'){
        b.setAttribute('aria-pressed','false')
        b.setAttribute('aria-label','Hold to unlock')
        light.innerHTML=initial
      }else{
        owner=id
        if(progress===0){
          radius=71+Math.hypot(x-70,y-70)
          light.style.setProperty('--origin',x+'px '+y+'px')
        }
      }
      cancelAnimationFrame(frame)
      previous=performance.now()
      frame=requestAnimationFrame(tick)
    }
    b.onpointerdown=e=>{
      if(e.button!==0 || !e.isPrimary) return
      const r=b.getBoundingClientRect()
      b.setPointerCapture(e.pointerId)
      start(e.pointerId,e.clientX-r.left,e.clientY-r.top)
    }
    b.onpointermove=e=>{
      if(owner!==e.pointerId) return
      const r=b.getBoundingClientRect()
      if(Math.hypot(e.clientX-r.left-70,e.clientY-r.top-70)>86) owner=null
    }
    b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>{if(owner===e.pointerId) owner=null}
    b.onkeydown=e=>{
      if(['Enter',' '].includes(e.key)){
        e.preventDefault()
        if(!e.repeat) start(e.key)
      }
      if(e.key==='Escape') owner=null
    }
    b.onkeyup=e=>{if(owner===e.key) owner=null}
    b.onblur=()=>{owner=null}
    b.oncontextmenu=e=>e.preventDefault()
  })

  window.registerB('BCode', root => {
    const digits='284917'
    const $=setup(root,`
      button{width:100%;height:80px;isolation:isolate;gap:1.6%;--ease:cubic-bezier(.23,1.35,.32,1)}
      button:before,span{content:'';position:absolute;width:196px;height:58px;border-radius:99px;color:var(--walletCore);transition:transform .44s var(--ease),opacity .22s .16s}
      button:before{background:var(--viridian);box-shadow:inset 0 1px 1px #ffffff55,0 5px 18px #06d6a013}
      b{display:grid;place-items:center;width:15%;aspect-ratio:1;background:var(--viridian);color:var(--walletCore);border-radius:50%;font:700 clamp(21px,6vw,26px) var(--mono);opacity:0;transform:translateX(calc((2.5 - var(--i))*90%)) scale(.64);transition:transform .43s var(--ease),opacity .14s;transition-delay:calc((5 - var(--i))*24ms)}
      [aria-expanded=true]:before,[aria-expanded=true] span{transform:scale(.3,.72);opacity:0;transition-delay:0s}
      [aria-expanded=true] b{opacity:1;transform:none;transition-delay:calc(60ms + var(--i)*38ms)}
      button:active{scale:.97}
    `,`<button aria-label="Show payment code" aria-expanded="false"><span>${icon('M3 8V4h4M17 4h4v4M3 16v4h4m10 0h4v-4M6 10v4m4-5v6m4-5v4m4-5v6')}Payment code</span>${[...digits].map((n,i)=>`<b aria-hidden="true" style="--i:${i}">${n}</b>`).join('')}</button>`)
    const b=$('button')
    b.onclick=()=>{
      const open=b.getAttribute('aria-expanded')==='false'
      b.setAttribute('aria-expanded',open)
      b.setAttribute('aria-label',open?'Hide payment code '+[...digits].join(' '):'Show payment code')
    }
  })
})()
