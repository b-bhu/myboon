(() => {
  const $ = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const stage = $('.stage')
  const pages = all('.copy section')
  const markers = all('.track button')
  const labels = ['Catch me up', 'Show me the story', 'What’s next?', 'Check the wallet', 'Finish the story']
  const next = $('.next')
  const end = $('.end')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const room = $('.room')
  const set = $('.set')
  const quilt = $('.quilt')
  const boon = $('.boon')
  const drawBoon = smooth ? makeBoon(boon) : null
  let position, lastTime
  const sprites = all('.cel')
  const light = $('.light')
  const steam = $('.steam')
  const sun = $('.sunlight')
  const chatter = all('.chatter span')
  const phone = $('.phone')
  const device = $('.device')
  const screens = all('.phone button')
  let step, chapter = -1, cel = -1, queued = false

  const clamp = v => Math.max(0, Math.min(v, 1))
  function ease(v) {
    const t = clamp(v)
    return t * t * (3 - 2 * t)
  }
  function swapCopy(index) {
    const wasFocused = next.matches(':focus') || end.contains(document.activeElement)
    const reverse = index < chapter
    chapter = index
    pages.forEach((page, i) => { page.hidden = index !== i })
    markers.forEach((button, i) => {
      if (index === i) button.setAttribute('aria-current', 'step')
      else button.removeAttribute('aria-current')
    })
    next.hidden = index === pages.length - 1
    end.hidden = !next.hidden
    if (!next.hidden) next.querySelector('span').textContent = labels[index]
    if (wasFocused) (next.hidden ? end.firstElementChild : next).focus({preventScroll:true})

    // During the push into the phone, the Feed must be visible before its copy arrives.
    const screen = Math.min(2, Math.max(0, index - 2))
    device.inert = index < 2 || index > 4
    screens.forEach((button, i) => { button[smooth?'inert':'hidden'] = i !== screen })
    if (!motion.matches) {
      const frames = [{opacity:.25,transform:'translateY(' + (reverse ? -12 : 12) + 'px)'}, {opacity:1,transform:'none'}]
      pages[index].animate(frames, {duration:280,easing:'ease-out'})
      if (!smooth && !device.inert) screens[screen].animate(frames, {duration:260,easing:'ease-out'})
    }
  }

  function pose(frame) {
    if (frame === cel) return
    cel = frame
    const sheet = Math.floor(frame / 4)
    sprites.forEach((sprite, i) => { sprite.hidden = i !== sheet })
    sprites[sheet].style.backgroundPosition = (frame % 2 * 100) + '% ' + (Math.floor(frame / 2) % 2 * 100) + '%'
  }

  function render(now) {
    queued = false
    const target = Math.min(5, Math.max(0, scrollY / step))
    // Time-based damping smooths a wheel or a thumb flick equally at 60 and 120 Hz.
    const dt = Math.min(40, now - (lastTime ?? now))
    lastTime = now
    if (!smooth || position == null || motion.matches || Math.abs(target-position)<.0006) {
      position = target
    } else {
      const delta = (target-position) * (1 - Math.exp(-dt / 75))
      position += Math.sign(delta) * Math.min(Math.abs(delta), dt * .005)
      requestRender()
    }
    const index = Math.round(position)
    if (index !== chapter) swapCopy(index)
    const p = motion.matches ? index : position
    if (!smooth) boon.classList.toggle('asleep', p < .01)
    const between = (a,b) => ease((p - a) / (b - a))
    const wake = between(0,1)
    const enter = between(1.22,1.84)
    const leave = smooth ? between(3.99,4.36) : between(4.08,4.52)
    const closeup = enter - leave
    const dawn = between(4.34,5)
    const settle = between(4.68,5)

    if (smooth) drawBoon(p)
    else {
      // Hold a drawing as the camera moves, then cut on a gesture like a printed flipbook.
      const frame = [.18,.43,.76,2.45,4.58,4.72,4.88].filter(at => p >= at).length
      pose(frame)
      light.style.opacity = (between(.03,.24) - between(.53,.97)) * .82
      steam.style.opacity = settle
    }
    const rise = wake * 2.5 - settle * .5
    const sip = between(4.47,4.66) - settle
    boon.style.transform = `translateY(${4 - rise - sip * 2}%) scale(${1 + .085*wake + .14*closeup - .11*dawn})`
    sun.style.opacity = .13 + wake * .28 + dawn * .59
    room.style.transform = `scale(${1.018 + .046*wake + .08*closeup - .058*dawn})`
    quilt.style.transform = `translateY(${.3*wake + 3*closeup - .6*dawn}%) scale(${1.018 + .04*wake})`
    set.style.opacity = 1 - closeup * .79

    chatter.forEach((bubble, i) => {
      const show = between(.48 + i*.13, .72 + i*.13)
      const gone = between(1.1 + i*.05, 1.52 + i*.05)
      const tilt = [-7,8,4][i]
      bubble.style.opacity = show - gone
      bubble.style.transform = `translateY(${55*(1-show)-80*gone}%) rotate(${tilt}deg) scale(${.65+.35*show-.24*gone})`
    })

    // Camera travels from the illustrated handset to the original app screens.
    if (smooth) {
      const slide = between(2.16,2.84) + between(3.16,3.84)
      screens.forEach((screen,i) => {
        screen.style.transform = `translate3d(${(i-slide)*100}%,0,0)`
      })
      const tilt = motion.matches ? 0 : Math.sin(slide*Math.PI)
      device.style.opacity = between(1.27,1.48) - between(4.1,4.32)
      phone.style.transform = `translate3d(${(1-closeup)*(32+leave*6)}%,${(1-closeup)*(2+leave*9)}%,0)
        rotateY(${(1-closeup)*-88 + tilt*5}deg) rotateZ(${(1-closeup)*10 - tilt*.7}deg)
        scale(${.23 + closeup*.77 - tilt*tilt*.04})`
    } else {
      const tilt = motion.matches ? 0 : Math.sin((p-2)*Math.PI)
      device.style.opacity = between(1.28,1.57) - between(4.23,4.49)
      phone.style.transform = `translate3d(${(1-closeup)*9}%,${(1-closeup)*12}%,0)
        rotateY(${(1-closeup)*-72 + tilt*14}deg) rotateZ(${(1-closeup)*13 - tilt*2}deg)
        scale(${.23 + closeup*.77 - tilt*tilt*.04})`
    }
  }

  function requestRender() {
    if (queued) return
    queued = true
    requestAnimationFrame(render)
  }
  function measure() {
    step = ($('#story').offsetHeight - stage.offsetHeight) / (pages.length - 1)
    requestRender()
  }
  // Only the chapter buttons drive scrolling. A finger, wheel or key immediately takes over.
  let travel
  function stopTravel() {
    cancelAnimationFrame(travel)
  }
  function jump(index) {
    stopTravel()
    const from = scrollY / step
    if (motion.matches || Math.abs(from-index) < .04) {
      window.scrollTo(0, step * index)
      return
    }
    const start = performance.now()
    const duration = smooth ? (index === 5 ? 2400 : index === 1 ? 1650 : 980) : (index === 5 ? 1700 : index === 1 ? 1260 : 860)
    function tick(now) {
      const elapsed = clamp((now - start) / duration)
      window.scrollTo(0, step * (from + (index-from) * ease(elapsed)))
      if (elapsed < 1) travel = requestAnimationFrame(tick)
    }
    travel = requestAnimationFrame(tick)
  }
  for (const event of ['pointerdown','wheel','touchstart','keydown']) {
    document.addEventListener(event, stopTravel, {passive:true})
  }
  for (const button of all('[data-jump]')) button.onclick = () => jump(Number(button.dataset.jump))
  next.onclick = () => jump(chapter + 1)
  $('.about').onclick = () => $('#about').showModal()
  document.addEventListener('scroll',requestRender,{passive:true})
  motion.addEventListener('change',() => { stopTravel(); requestRender() })
  // Decode the second sheet before the first coffee gesture.
  const coffee = new Image()
  if (!smooth) coffee.src = 'coffee.webp'
  new ResizeObserver(measure).observe(stage)
  measure()
})()
