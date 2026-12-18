'use strict'
const get = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const painter = makeBoon()
const stage = get('.stage')
const room = get('.room')
const duvet = get('.duvet')
const rig = get('.rig')
const signals = all('.signal')
const pages = all('.page')
const captions = all('.captions h2')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const mix = (a,b,k) => a+(b-a)*k
const clamp = n => Math.min(1,Math.max(n,0))
const smooth = k => k*k*(3-2*k)
const end = 9.5
let w,h,portrait,art,range,position,target,frame,previous,auto,lastScroll

for (let z=-13;z<=13;z+=2) {
  const rail = document.createElement('i')
  rail.style.transform = 'translateZ('+z+'px)'
  get('.rim').append(rail)
}

function words(el,enter,exit=0) {
  const alpha = enter-exit
  el.style.opacity = alpha
  el.style.translate = '0 '+((1-enter-exit)*30)+'px'
  if (el.inert !== (alpha<.1)) el.inert = alpha<.1
}

// All movement, including the grip and the screen gestures, shares one clock.
// Frame values are camera cues, independent of scroll speed and direction.
function draw(p) {
  const step = (a,b) => smooth(clamp((p-a)/(b-a)))
  const lift = step(1.02,1.93)
  const rest = step(7.98,8.91)
  const entry = step(2.05,2.46)-step(7.56,7.94)
  const orbit = step(2.46,2.98)-step(7.12,7.56)
  const push = step(1.81,2.51)-step(7.5,8.1)
  const rear = p>=2.46 && p<7.56
  const zoom = step(4.15,4.86)-step(7.04,7.49)
  const wake = step(.05,.82)
  const travel = step(1.25,2.48)-step(7.5,8.25)
  const size = (portrait ? Math.min(w*.81,art*.85) : Math.min(w*.402,h*.84))*(1+.19*travel+.65*push)
  const center = w*mix(portrait?.38:.57,portrait?.43:.53,travel)-.14*push*size
  const actor = {
    x:center-size*.5, y:h-.08*art-size*(.93+.06*wake)+push*(size*.22-h*(portrait?.195:.066)), s:size/627
  }
  const pull = lift*(1-rest)
  const reach = Math.sin(lift*Math.PI)
  const orbitHeight = portrait ? Math.min(h*.475,w*1.06) : h*.54
  const maxHeight = portrait ? Math.min(h*.69,w*1.88) : h*.79
  const idleHeight = portrait ? Math.min(art*.59,w*.59) : Math.min(h*.51,w*.25)
  const nearX = actor.x+456*actor.s
  const nearY = actor.y+346*actor.s
  const homeX = portrait ? .812*w : Math.min(.84*w,center+size*.71)
  const handX = mix(homeX,nearX,pull)
  const handY = mix(mix(h-art*.44,h+.06*art,rest),nearY,pull)-.115*art*reach
  const phone = {
    x:mix(handX,w*mix(portrait?.524:.54,portrait?.5:.675,zoom),orbit),
    y:mix(handY,h*mix(portrait?.6:.608,portrait?.631:.54,zoom),orbit),
    h:mix(mix(idleHeight*(1-.53*rest),202*actor.s,pull),mix(orbitHeight,maxHeight,zoom),orbit),
    roll:mix(.096-.19*reach+.6*rest,.04-.04*zoom,orbit),
    turn:mix(mix(-.32,-Math.PI+.2,lift)-.82*rest,-Math.PI*2+.09*(1-zoom),smooth(clamp(orbit*3.5)))
  }
  const scale = phone.h/650
  rig.classList.toggle('reading',zoom===1)
  rig.style.transform = 'translate3d('+(phone.x-155*scale)+'px,'+(phone.y-325*scale)+'px,0) scale('+scale+')'
  get('.device').style.transform = 'rotateZ('+phone.roll+'rad) rotateY('+phone.turn+'rad)'
  room.style.transform = duvet.style.transform = 'scale('+(1+.13*travel+.32*push)+')'
  get('.sun').style.opacity = .07+.3*wake
  get('.city').style.opacity = step(2.17,2.52)-step(7.52,7.87)
  duvet.style.opacity = 1-(step(2.27,2.48)-step(7.52,7.74))

  if (rear) painter.holding({phone,step})
  else painter.front({actor,phone,p,step})
  for (const layer of [get('#body'),get('#grip')]) {
    layer.style.translate = '0 '+zoom*27+'%'
  }
  get('#shoulder').hidden = entry===0
  if (entry) painter.shoulder({w,h,entry,orbit:1-(1-orbit)**2,portrait,zoom,nod:Math.sin(p*7)})

  const locations = portrait
    ? [[.27,.325],[.764,.395],[.27,.65],[.733,.795]]
    : [[.302,.34],[.76,.405],[.326,.61],[.796,.748]]
  signals.forEach((el,i)=>{
    const [x,y] = locations[i]
    const appear = step(2.78+.06*i,3.13+.06*i)
    const merge = step(3.48+.13*i,3.98+.13*i)
    const side = i%2 ? 1 : -1
    el.style.opacity = appear*(1-merge**3)
    el.style.left = mix(w*(x+side*(1-appear)*.09),phone.x,merge)+'px'
    el.style.top = mix(h*(y+Math.sin(p*6+i*2)*.009),phone.y+phone.h*(i===1?.3:.058),merge)-Math.sin(merge*Math.PI)*h*.08+'px'
    el.style.transform = 'rotate('+side*(4+merge*12)+'deg) scale('+(.68+appear*.32-.95*merge)+')'
  })
  get('.lock').style.transform = 'translateY('+(-102*step(3.56,4.18))+'%)'
  const slide = step(5.88,6.19)+step(6.54,6.86)
  pages.forEach((el,i)=>el.style.transform='translateX('+((i-slide)*100)+'%)')
  get('.stories').style.opacity = step(4.7,4.97)-step(5.22,5.46)
  get('.calendar').style.opacity = step(5.35,5.54)-step(5.78,5.96)
  words(get('.intro'),1,step(1.12,1.86))
  words(get('.together'),step(2.67,3.13),step(4.06,4.46))
  get('.captions').style.opacity=1
  const cues=[4.4,5.28,5.88,6.54,7.05]
  captions.forEach((el,i)=>words(el,step(cues[i],cues[i]+.2),step(cues[i+1]-.06,cues[i+1]+.12)))
  words(get('.end'),step(8,8.49))
}

function read() {
  const p = end*clamp(scrollY/range)
  if (!reduced.matches) return p
  // Avoid both camera sweeps and moving overlays when motion is reduced.
  const poses = [0,.84,1.94,3.32,4.95,5.64,6.3,6.97,8.32,9.5]
  return poses.reduce((a,b)=>Math.abs(p-a)<Math.abs(p-b)?a:b)
}
function tick(now) {
  frame = 0
  const dt = Math.min(80,Math.max(1,now-previous))
  previous = now
  const fraction = reduced.matches ? 1 : 1-Math.exp(-dt/66)
  position = Math.abs(target-position)<.0004 ? target : mix(position,target,fraction)
  draw(position)
  if (position!==target) frame = requestAnimationFrame(tick)
}
function follow() {
  // Browsers can clamp scrollY to the shorter page before reporting a rotation.
  if (stage.clientWidth!==w || stage.clientHeight!==h) return
  lastScroll=scrollY
  target = read()
  if (!frame && target!==position) {
    previous = performance.now()-16
    frame = requestAnimationFrame(tick)
  }
}
function layout() {
  const oldRange=range
  w=stage.clientWidth
  h=stage.clientHeight
  art=room.offsetHeight
  portrait=matchMedia('(max-aspect-ratio: 6/5)').matches
  range=get('#morning').offsetHeight-h
  if (oldRange && oldRange!==range) {
    const mapped = lastScroll>oldRange
      ? range+(lastScroll-oldRange)
      : range*lastScroll/oldRange
    scrollTo(0,mapped)
  }
  lastScroll=scrollY
  painter.resize(w,h)
  position=target=read()
  draw(position)
}
// Ease through the pickup and camera move, then slow down at each readable screen.
// Each cue gives elapsed seconds, position and speed in timeline units per second.
const playback = [
  [0,0,0], [3.7,1.93,.38], [5.16,3.14,.34], [6.38,3.47,.3],
  [8.84,4.93,.18], [10.03,5.14,.2], [11.2,5.62,.14], [12.05,5.76,.2],
  [13.08,6.23,.18], [14.03,6.45,.2], [15.04,6.91,.13], [16.05,7.04,.2],
  [17.47,8.02,.42], [19.24,8.88,.28], [21,9.5,0]
]
function sample(seconds) {
  const next = playback.findIndex(cue=>cue[0]>seconds)
  if (next<0) return end
  const [a,x,v]=playback[next-1], [b,y,u]=playback[next]
  const k=(seconds-a)/(b-a)
  return mix(x,y,smooth(k)) + (b-a)*k*(1-k)*(v*(1-k)-u*k)
}
function stop() { cancelAnimationFrame(auto) }
function catchUp() {
  stop()
  if (reduced.matches) {
    scrollTo(0,range*4.95/end)
    return
  }
  let offset=0
  while (sample(offset)<read()) offset+=.01
  const start=performance.now()
  function advance(now) {
    const p=sample(offset+Math.max(0,now-start)/1000)
    scrollTo(0,range*p/end)
    if(p<end) auto=requestAnimationFrame(advance)
  }
  auto=requestAnimationFrame(advance)
}
get('#start').addEventListener('click',catchUp)
get('#replay').addEventListener('click',()=>{
  stop()
  scrollTo(0,0)
  layout()
  get('#start').focus({preventScroll:true})
})
get('.about').addEventListener('click',()=>get('dialog').showModal())
for (const event of ['wheel','touchstart','pointerdown','keydown']) {
  addEventListener(event,stop,{passive:true})
}
addEventListener('scroll',follow,{passive:true})
reduced.addEventListener('change',()=>{stop();layout()})
new ResizeObserver(layout).observe(stage)
layout()
