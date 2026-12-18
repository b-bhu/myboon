function makeBoon() {
  let ctx
  const layers = ['body','grip','shoulder'].map(id => document.getElementById(id).getContext('2d'))
  ctx = layers[0]
  const {ink, honey, paper, blue, navy, deep, mix, limit, paint, oval, gradient, local, inside, grain, shade, jacket, face, arm, fingers, mug, grip, blend, layer:selectLayer} = boonDrawing(ctx, true)
  let ratio = 1
  function resize(w,h) {
    ratio = Math.min(window.devicePixelRatio || 1, 2.25, 1850 / Math.max(w,h))
    for (const pen of layers) {
      pen.canvas.width = Math.round(w*ratio)
      pen.canvas.height = Math.round(h*ratio)
      pen.canvas.style.width = w+'px'
      pen.canvas.style.height = h+'px'
      pen.lineJoin = pen.lineCap = 'round'
    }
  }
  function begin(layer,x,y,scale) {
    ctx=layers[layer]
    selectLayer(ctx)
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height)
    ctx.setTransform(ratio*scale,0,0,ratio*scale,x*ratio,y*ratio)
  }
  function print(x,y,w,h) {
    ctx.save()
    ctx.globalCompositeOperation='source-atop'
    ctx.globalAlpha=.37
    ctx.fillStyle=grain
    ctx.fillRect(x,y,w,h)
    ctx.restore()
  }

  // Resolve contacts against the projected handset, including the edge-on part of its turn.
  function front({actor,phone,p,step}) {
    const {x,y,s}=actor
    const wake=step(.02,.72)
    const focus=step(.54,1.72)-step(7.9,8.5)
    const surprise=step(.4,1.64)-step(1.94,2.47)
    const reach=step(.23,.66)-step(1.1,1.88)
    const relax=step(8.96,9.5)
    const sip=step(8.35,8.82)-step(8.99,9.38)
    const tilt=step(8.76,8.93)-step(9,9.1)
    const open=(.48*step(.07,.32)+.52*step(.46,.8)-.36*(step(.32,.395)-step(.395,.52)))
      *(1-step(8.46,8.77)+step(9.02,9.43))
    const eyeUp=step(9,9.4)
    const pivot={x:358-17*wake+15*reach, y:259-27*wake-10*surprise-7*relax,
      a:.2*(1-wake)-.13*reach-.06*surprise-.14*relax+.09*sip-.14*tilt}
    const mouth=grip(pivot,37,47)
    const cup={...blend({x:336+39*relax,y:689-299*step(7.92,8.46)},mouth,sip),a:-.04*sip+.25*tilt}
    const prop={x:(phone.x-x)/s,y:(phone.y-y)/s,a:phone.roll}
    const width=phone.h*310/650/s
    const projected=Math.cos(phone.turn)
    const hook=step(.48,1.02)
    const second=step(1.28,1.95)
    const release=step(7.87,8.28)
    const returnHand=step(8.87,9.49)
    const left=blend(blend({x:315,y:610},grip(prop,-width*.51,34),second),grip(cup,-68,47),release)
    const pickup=grip(prop,-width*.48*projected,phone.h*.16/s)
    const right=blend(blend({x:490,y:614},pickup,hook),grip(cup,65,48),returnHand)
    right.y-= Math.sin(hook*Math.PI)*38
    left.y-=Math.sin(second*Math.PI)*20
    begin(0,x,y,s)
    jacket()
    paint('M273 198 L382 230 L435 272 L378 324 Q319 273 273 198Z','#527f53',5)
    arm(false,right)
    local(pivot.x,pivot.y,pivot.a,()=>{
      ctx.translate(-346,-237)
      face(open,eyeUp,.15*wake+.73*surprise+.85*relax,surprise,surprise+.2*relax,focus,reach)
    })
    arm(true,left)
    const glow=ctx.createRadialGradient(prop.x-37,prop.y-52,0,prop.x-37,prop.y-52,190)
    glow.addColorStop(0,'#aaffd6')
    glow.addColorStop(1,'#90ffcb00')
    ctx.save()
    ctx.globalCompositeOperation='source-atop'
    ctx.globalAlpha=.38*(step(.12,.28)-step(7.92,8.32))
    ctx.fillStyle=glow
    ctx.fillRect(0,0,780,635)
    ctx.restore()
    print(0,0,860,660)
    begin(1,x,y,s)
    mug(cup,tilt)
    fingers(left,true,prop.a*(1-release)+cup.a*release-.08*second)
    fingers(right,false,prop.a*(1-returnHand)+cup.a*returnHand)
    print(0,0,865,700)
    local(cup.x,cup.y,0,()=>{
      ctx.globalAlpha=.68*(step(8.08,8.37)-step(8.46,8.65)+step(9.06,9.48))
      ctx.strokeStyle=paper
      ctx.lineWidth=2.8
      for (const dx of [-10,8]) {
        ctx.beginPath()
        ctx.moveTo(dx,-13)
        ctx.bezierCurveTo(dx+14*Math.sin(20*p+dx),-33,dx-22,-39,dx,-67)
        ctx.stroke()
      }
    })
  }
  // From behind, the left palm cradles the chassis while the right thumb swipes.
  function holding({phone,step}) {
    const s=phone.h/490
    begin(0,phone.x,phone.y,s)
    local(0,0,phone.roll,()=>{
      const palm=paint('M-320 534 Q-199 308 -190 228 Q-211 169 -171 76 L-162 -25 Q-155 -48 -131 -37 L-64 38 L-7 193 Q-12 262 -54 309 L-96 524Z',
        gradient(-194,109,-61,130,'#558c5a','#a4d38c','#ffd166'),6)
      shade(palm,.34)
      for (let i=0;i<3;i++) oval(110,50+i*45,30-i*2,27,'#a0c384',4)
      const sleeve=paint('M-176 227 Q-74 207 -24 299 L-45 352 Q-14 410 -49 580 H-490 L-328 356 Q-287 286 -221 282Z',
        gradient(-231,280,-122,465,'#8dd5c6',blue,navy,deep),6)
      shade(sleeve,.62)
      paint('M-238 277 Q-105 274 -51 356 Q-147 286 -240 297 M-245 320 Q-133 335 -94 392 L-225 352Z',ink)
    })
    print(-470,-60,680,660)
    begin(1,phone.x,phone.y,s)
    local(0,0,phone.roll,()=>{
      const flick=(a,b,c)=>step(a,b)-step(b,c)
      const swipe=flick(3.57,4.13,4.48)+flick(4.45,4.7,4.93)+flick(5.13,5.33,5.54)
      const tap=flick(6,6.32,6.55)+flick(6.65,6.94,7.17)
      const tx=106-51*swipe-35*tap, ty=141-167*swipe+18*tap
      const thumb=paint(`M304 456 Q213 360 171 326 Q111 296 105 230 L${tx-20} ${ty+14}
        C${tx-40} ${ty-40} ${tx+13} ${ty-45} ${tx+39} ${ty+5}
        Q172 ${ty+40} 198 145 Q256 213 249 253 L439 410Z`,
        gradient(86,117,211,80,'#ffe187','#b3dd8c','#699b66'),5)
      shade(thumb,.2)
      const cuff=paint('M137 321 Q195 234 275 248 L333 300 Q399 297 533 538 H158 Q104 445 173 389Z',
        gradient(173,292,325,360,'#4dabb5',blue,navy,deep),6)
      shade(cuff)
      paint('M153 351 Q245 285 291 282 Q232 276 153 351 M174 391 Q254 299 336 304 Q234 331 174 402Z',ink)
    })
    print(-200,-290,800,850)
  }

  function shoulder({w,h,entry,orbit,portrait,zoom,nod}) {
    // The near silhouette passes across the lens as the viewpoint changes sides.
    const span=mix(Math.max(w,h)*1.18,Math.min(w*.68,h*.94),orbit)
    const edge=mix(1.02,portrait?.165:.285,orbit) - zoom*.38 - 1.85*(1-entry)
    begin(2,w*edge,h*(.48+orbit*.20+zoom*.14+nod*.02),span/420)
    local(0,0,nod*.06,()=>{
      const shell=paint('M-533 373 C-467 182 -195 68 -13 134 Q126 211 173 456 L-468 657Z',
        gradient(-190,141,-252,399,honey,'#568d63',deep),7)
      shade(shell)
      paint('M-459 172 L-192 329 L-213 565 M-192 329 L-35 219 L-73 98',null,9)
      const head=paint('M-437 77 C-512 -198 -379 -269 -198 -243 C-32 -221 47 -48 -15 44 Q-99 160 -278 147Z',
        gradient(-321,55,10,-145,'#375e53','#73a973','#b1d98c',honey),7)
      inside(head,()=>{
        for(const [x,y,r] of [[-65,-140,10],[-87,-123,17],[-130,-154,9],[-106,-164,7],[-88,-77,9],[-41,-106,6],[-68,-97,11]]) {
          oval(x,y,r*1.04,r*.74,'#347b60',0,.61)
        }
        paint('M-80 96 C37 4 -10 -130 -135 -211 L59 -165 L75 70Z',honey)
        shade('M-435 -295 Q-72 -206 -78 97 L-363 174Z',.63)
      })
      const hood=paint('M-511 138 Q-415 -12 -315 8 Q-172 56 -18 17 Q66 23 45 104 Q160 131 228 442 L-232 521 Q-366 180 -511 138Z',
        gradient(-95,4,-196,210,'#6ebebf',blue,navy,deep),7)
      shade(hood,.56)
      paint('M28 98 Q-110 82 -214 172 Q-122 65 28 98 M63 124 Q-52 152 -81 224 Q-28 165 63 124 M48 175 Q6 261 -93 290 Q46 274 48 175Z',ink)
      paint('M-142 48 Q-4 -12 34 53 Q-12 18 -142 48',paper)
    })
    print(-558,-297,810,900)
  }
  return {resize, front, holding, shoulder}
}
