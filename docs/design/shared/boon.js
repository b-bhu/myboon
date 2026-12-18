// Boon is drawn in a 627-unit square, with a neck pivot, shoulder/elbow chains,
// and hand targets attached to the two objects. No sampled pose frames.
function boonDrawing(ctx, extendArm = false) {
  const ink = '#021e27', honey = '#ffcf5b', paper = '#fff1ca'
  const blue = '#077489', navy = '#034054', deep = '#032e3e'
  const mix = (a,b,t) => a + (b-a)*t
  const limit = v => Math.min(1,Math.max(0,v))
  function paint(path, color, outline = 0) {
    if (typeof path === 'string') path = new Path2D(path)
    if (color) {
      ctx.fillStyle = color
      ctx.fill(path)
    }
    if (outline) {
      ctx.lineWidth = outline
      ctx.strokeStyle = ink
      ctx.stroke(path)
    }
    return path
  }
  function oval(x,y,w,h,color,outline=0,angle=0) {
    const path = new Path2D()
    path.ellipse(x,y,w,h,angle,0,Math.PI*2)
    return paint(path,color,outline)
  }
  function gradient(x1,y1,x2,y2,...colors) {
    const g = ctx.createLinearGradient(x1,y1,x2,y2)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function local(x,y,angle,draw) {
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(angle)
    draw()
    ctx.restore()
  }
  function inside(path,draw) {
    ctx.save()
    ctx.clip(path)
    draw()
    ctx.restore()
  }

  // Tiny repeatable screenprint tiles, fixed to the drawing to avoid sparkling on scroll.
  function pattern(size,draw) {
    const tile = document.createElement('canvas')
    tile.width = tile.height = size
    draw(tile.getContext('2d'))
    return ctx.createPattern(tile,'repeat')
  }
  const dots = pattern(7, pen => {
    pen.fillStyle = '#001d29a0'
    for (const x of [0,7,3.5]) for (const y of x === 3.5 ? [3.5] : [0,7]) {
      pen.beginPath()
      pen.arc(x,y,1.46,0,Math.PI*2)
      pen.fill()
    }
  })
  const grain = pattern(192, pen => {
    let seed = 127
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
    for(let i=0; i<24000; i++) {
      pen.fillStyle = rand()>.54 ? '#fff9d742' : '#0118203a'
      pen.fillRect(rand()*192,rand()*192,rand()*1.7,rand()*1.8)
    }
  })
  const shade = (path,alpha=.6) => {
    ctx.save()
    ctx.globalAlpha *= alpha
    paint(path,dots)
    ctx.restore()
  }
  // Draw the shell and coat. Their shoulder sockets are behind the movable sleeves.
  function jacket() {
    const shell = paint('M45 531 Q-6 410 65 293 Q104 222 209 218 L248 516 Q183 639 75 565Z',
      gradient(32,321,168,409,honey,'#8dac58','#31674b',deep),8)
    inside(shell,()=>{
      paint('M38 535 Q0 397 84 300 Q123 242 208 239 L150 212 L-20 240 L0 550Z',honey,5)
      paint('M55 555 Q25 411 100 314 Q132 270 198 268 M64 361 Q94 386 146 379 M39 479 Q74 489 95 468 M107 323 L70 296 M50 433 L10 403',null,7)
      shade(shell,.78)
      paint('M43 373 Q52 309 106 274 Q65 312 43 373',paper)
    })
    paint('M142 293 Q108 229 161 192 Q187 136 268 147 Q368 148 468 258 Q520 279 482 331 Q553 358 540 483 L556 646 H96 L102 446 Q88 384 142 293',gradient(211,193,352,563,blue,navy,blue,deep),8)
    paint('M184 190 Q217 139 307 177 L477 292 L378 339 Q206 271 184 190',ink)
    paint('M147 259 Q108 245 173 195 Q197 155 234 161 Q165 197 251 235 Q343 269 377 322 Q424 286 488 285 L488 324 Q426 327 380 359 Q228 269 147 259',gradient(280,214,249,309,'#63b9c7',blue,navy),5)
    paint('M149 232 Q176 208 268 263 Q183 231 149 247 M240 243 Q342 278 378 334 Q314 282 240 243 M389 337 Q467 266 493 304 Q445 296 389 337 M243 343 Q310 421 373 384 Q331 464 268 459 Q356 493 408 396 Q402 480 289 504Z',ink)
    paint('M200 175 Q143 225 291 257 Q156 205 214 165 M453 286 Q489 280 487 309 L501 297 L463 264Z',paper)
    shade('M151 230 Q263 208 382 381 L445 569 H122Z')
    for (const [x,y,d] of [[313,310,1],[429,329,-1]]) {
      oval(x,y,14,13,paper,4)
      oval(x,y,8,8,ink)
      local(x,y,0,()=>{
        ctx.scale(d,1)
        paint('M-5 0 Q5 45 -5 91 L6 95 Q18 60 6 0 Q1 -8 -5 0',paper,3)
        oval(1,99,10,10,paper,3)
        paint('M-4 106 L5 105 L7 123 Q1 130 -5 124Z',paper,3)
      })
    }
  }

  // The two lid curves meet along a resting arc. The gaze is clipped by the lids.
  function eye(x,y,rx,ry,open,gaze,vertical,angle,brow) {
    local(x,y,angle,()=>{
      const a = open
      const side = (1-a)*ry*.21
      const top = ry*mix(.92,-1.33,a)
      const bottom = ry*mix(.92,1.32,a)
      const shift = (1-a)*rx*.31
      const lid = new Path2D()
      lid.moveTo(-rx,side)
      lid.bezierCurveTo(-rx+shift,top,rx-shift,top,rx,side)
      lid.bezierCurveTo(rx-shift,bottom,-rx+shift,bottom,-rx,side)
      const edge = new Path2D()
      edge.moveTo(-rx,side)
      edge.bezierCurveTo(-rx+shift,top,rx-shift,top,rx,side)
      if (a>.001) {
        paint(lid,paper,3.2)
        inside(lid,()=>{
          const px = gaze*(rx-9), py = vertical*ry*.76
          oval(px,py,rx>30?12:10,20,ink,0,-.08)
          oval(px+2,py-11,2.2,2.4,paper)
        })
      }
      paint(edge,null,6.2-a*1.5)
      local(-rx,-ry-14-brow*11,-.08,()=>{
        const width = 2*rx
        paint(`M0 5 C${width*.34} -21 ${width*.88} -27 ${width} 2 Q${width*.68} -14 0 5`,ink)
      })
    })
  }
  function face(open,lookUp,smile,surprise,brow,focus,reach=0) {
    const head=paint('M227 188 C227 99 297 57 370 72 C443 85 481 145 486 202 C494 263 451 303 388 306 C339 305 292 267 254 245 Q229 228 227 188Z',
      gradient(232,213,475,104,'#6fa873','#b3d98d','#a5d68a','#92bc73'),0)
    inside(head,()=>{
      paint('M332 68 Q480 98 481 236 L514 237 L460 54Z',honey)
      paint('M356 76 Q438 94 463 162 Q430 103 356 76',paper)
      paint('M228 203 Q249 162 320 212 Q354 244 402 234 Q441 229 480 233 L491 321 H224Z',
        gradient(264,199,427,303,'#b5d88a',honey,'#ffdc78','#ffea9c'))
      shade('M218 242 L220 63 H402 Q306 82 298 159 Q291 224 371 316Z',.28)
      shade('M371 75 Q453 126 467 224 L481 244 L461 54Z',.24)
      for (const [x,y,w,h] of [[258,132,5,9],[278,115,6,9],[299,98,6,9],[319,113,5,8],[292,139,6,10],[265,164,4,6],[249,171,5,8],[337,94,6,9]]) {
        oval(x,y,w,h,'#307e5d',0,.68)
      }
      for(const [x,y,r] of [[260,203,4],[273,214,3],[278,194,3],[284,205,3],[293,221,2.5],[299,208,2.6],[306,225,2]]) oval(x,y,r,r,'#386952')
      const vertical = .88 - lookUp*1.55 - focus*.17 - reach*.47
      eye(349,202,42,41,open,.55+.23*focus+.21*lookUp+.18*reach,vertical,.12,brow)
      eye(450,215,24,37,open,-.68+lookUp*1.4+.32*focus+reach*1.39,vertical,.11,brow)
      oval(398,251,2.8,3.7,ink,0,-.5)
      oval(418,254,2.5,3.5,ink,0,.46)
      const edge=288-16*smile-6*surprise
      const wide=10+8*smile+2*surprise
      const curve=11*smile-3
      paint(`M${383-wide} ${edge} Q383 ${edge+curve} ${383+wide} ${edge+2}
        Q383 ${edge+curve+surprise*39} ${383-wide} ${edge}`,ink,3)
      oval(380,edge+curve*.5+surprise*13,8*surprise,4*surprise,'#f6996b')
    })
    paint(head,null,7)
  }

  // Sleeve sections are drawn between joint centres. The elbow bends outwards
  // using a two-link solution and can move in depth as the wrist approaches.
  function arm(left, hand) {
    const side=left ? 1 : -1
    const shoulder={x:left?198:450,y:left?357:394}
    const wrist={x:hand.x-side*(left?38:24), y:hand.y+24}
    const dx=wrist.x-shoulder.x, dy=wrist.y-shoulder.y
    const distance=Math.max(1,Math.hypot(dx,dy))
    const bend=Math.sqrt(Math.max(0,172**2 - (distance/2)**2))
    const elbow={
      x:mix(left?155:536, (shoulder.x+wrist.x)*.5 - side*dy/distance*bend, .36),
      y:mix(518, (shoulder.y+wrist.y)*.5 + side*dx/distance*bend,.56)
    }
    // The far elbow rests against the pillow as Boon turns the phone.
    if (!left) {
      // Keep the wrist in front of the elbow even when the phone passes it in height.
      elbow.x=527+7*Math.tanh((elbow.x-523)/46)
      elbow.y=522+23*Math.tanh((elbow.y-485)/48)
      const extension=extendArm ? limit((hand.x-497)/100) : 0
      wrist.x=mix(451+30*Math.tanh((hand.x-424)/42),hand.x-25,extension)
      elbow.x+=extension*(hand.x-526)*.38
      elbow.y-=extension*30
    }
    const section=(start,end,draw)=>{
      const angle=Math.atan2(end.y-start.y,end.x-start.x)
      local(start.x,start.y,angle,()=>{ ctx.scale(1,side); draw(Math.hypot(end.y-start.y,end.x-start.x)) })
    }
    ctx.save()
    if (!left) {
      ctx.translate(475,400)
      ctx.scale(.94,.95)
      ctx.translate(-475,-400)
    }
    section(shoulder,elbow,d=>{
      const shoulderPath=paint(`M-5 -79 Q${d*.54} -90 ${d} -77 Q${d+93} -58 ${d+78} 20 Q${d+68} 106 ${d-22} 84 Q${d*.54} 86 -30 69 Q-100 36 -82 -25 Q-68 -77 -5 -79Z`,
        gradient(0,-75,0,80,deep,blue,'#03768d',navy),6)
      inside(shoulderPath,()=>{
        paint('M-79 25 Q-31 -47 38 -55 Q-3 -66 -22 -62 Q-78 -49 -79 25 M-29 86 Q27 1 58 12 Q37 41 34 59 Q110 -36 173 -61 Q37 -37 1 43Z',ink)
        paint('M-65 53 Q-93 -4 -14 -72 Q-71 -48 -76 -14Z','#8accc6')
        shade('M-44 -67 L285 -94 L253 75 Q74 -18 -44 -67',.86)
      })
    })
    ctx.restore()
    section(elbow,wrist,d=>{
      const shape=paint(`M-19 -63 Q${d*.33} -102 ${d-12} -62 Q${d+47} -35 ${d+25} 36 Q${d} 87 ${d*.43} 72 Q-32 97 -64 46 Q-96 -33 -19 -63Z`,
        gradient(0,-72,0,83,'#74b7b5',blue,'#045b71','#023247',deep),6)
      inside(shape,()=>{
        paint(`M-72 54 Q-7 34 ${d*.54} 26 Q${d*.14} 43 -20 72 Q37 71 ${d*.67} 47 L${d} 92 H-90Z
          M-64 6 Q-26 -58 ${d*.52} -39 Q${d*.17} -31 -64 6`,ink)
        shade(`M-92 -26 Q${d*.4} 14 ${d} -23 V96 H-92Z`)
        paint(`M-51 -47 Q${d*.38} -108 ${d-8} -53 Q${d*.42} -82 -51 -47`,left?'#95d2ce':honey)
      })
      local(d-25,0,-.05,()=>{
        const cuff=paint('M-13 -62 Q-48 -42 -42 16 Q-37 67 -3 65 L30 58 Q5 18 28 -47 L17 -61Z',
          gradient(0,-62,0,61,'#96cec4',blue,navy,deep),5)
        shade(cuff,.64)
        paint('M-16 -51 Q-42 -1 -15 50 M-10 -48 Q-36 -1 -8 51',null,1.4)
      })
    })
  }
  function fingers(point,left,angle=0) {
    local(point.x,point.y,angle,()=>{
      if(!left) ctx.scale(-1,1)
      const hand=paint('M-35 16 C-48 -26 -20 -53 13 -46 Q37 -43 29 -28 Q51 -21 39 0 Q46 14 35 25 Q33 41 10 44 Q-23 48 -35 16Z',
        gradient(-41,35,12,-43,'#6eaa72','#a9d387','#bddf93','#ffe499'),5)
      inside(hand,()=>{
        shade('M-31 -36 Q-39 14 33 47 H-43 V-46',.53)
        paint('M-16 -39 Q-12 -46 25 -44 L32 -39Z',paper)
      })
      paint('M28 -29 Q8 -32 -10 -22 Q16 -27 34 -22 M40 -4 Q24 -9 1 -3 Q23 -3 38 2 M34 21 Q16 25 3 17 Q25 23 36 16',ink)
    })
  }
  function mug(cup,pitch) {
    local(cup.x,cup.y,cup.a,()=>{
      const lip=8-13*pitch
      paint('M-39 5 C-106 -12 -103 80 -38 78 L-38 62 C-83 59 -82 9 -39 23Z',honey,4)
      const side=paint(`M-46 0 Q-46 ${lip*2} 46 0 L44 87 Q44 104 0 104 Q-44 104 -44 87Z`,
        gradient(-47,0,46,0,'#d69027','#ffe181','#ffcb4e','#edab36'),5)
      inside(side,()=>{
        shade('M22 0 Q29 69 9 100 H56 V-4Z',.48)
        paint('M-30 6 Q-28 55 -24 69 L-21 6Z',paper)
      })
      oval(0,0,46,Math.abs(lip)+1,honey,3)
      oval(0,0,40,Math.max(.1,lip*.77),'#493426')
      oval(0,89,38,3+pitch*10,'#d19530',2)
    })
  }
  // Transform a grip on a rigid object into the wrist target used by the arm.
  function grip(object,x,y) {
    return {x:object.x + x*Math.cos(object.a)-y*Math.sin(object.a),
      y:object.y + y*Math.cos(object.a)+x*Math.sin(object.a)}
  }
  function blend(a,b,t) {
    return {x:mix(a.x,b.x,t), y:mix(a.y,b.y,t)}
  }

  return {ink, honey, paper, blue, navy, deep, mix, limit, paint, oval, gradient, local, inside, grain, shade, jacket, face, arm, fingers, mug, grip, blend, layer(pen) {ctx=pen}}
}
