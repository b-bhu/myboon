function makeBoon(canvas) {
  const ctx = canvas.getContext('2d')
  const {ink, honey, paper, blue, navy, deep, mix, limit, paint, oval, gradient, local, inside, grain, shade, jacket, face, arm, fingers, mug, grip, blend} = boonDrawing(ctx)
  function handset(phone) {
    local(phone.x,phone.y,phone.a,()=>{
      // Perspective of the far edge, keeping both hands on the near face.
      ctx.transform(1,0,-.26,1,0,0)
      const body = new Path2D()
      body.roundRect(-53,-83,106,164,14)
      paint(body,gradient(-54,-75,47,67,'#435155',ink,'#07161f',ink),6)
      paint('M-50 48 L-50 -68 Q-50 -81 -38 -81 H41 L-30 -77 Q-47 -76 -47 -62Z',paper)
      for (const [x,y,r] of [[-34,-62,8],[-34,-42,8],[-17,-54,3]]) {
        oval(x,y,r,r,'#01202d')
        oval(x-2,y-3,r*.4,r*.29,'#b7beb1')
      }
      for(let i=-1;i<=1;i++) local(0,i*12-17,0,()=>{
        ctx.scale(i ? 1 : -1,1)
        paint('M-20 4 L-13 -4 H20 L13 4Z','#69edbd')
      })
    })
  }

  function draw(p) {
    const step=(a,b)=>{
      const t=limit((p-a)/(b-a))
      return t*t*(3-2*t)
    }
    const pulse=(a,b,c)=>step(a,b)-step(b,c)
    const lift=step(.16,1.12)
    const wake=step(.05,1)
    const interest=pulse(.46,1.08,1.93)
    const putDown=step(4.19,4.72)
    const sip=step(4.34,4.64)-step(4.73,4.99)
    const tilt=step(4.63,4.7)-step(4.73,4.81)
    const relax=step(4.77,5)
    const open=(.45*step(.08,.34)+.55*step(.51,.9)-.36*pulse(.33,.43,.55))
      * (1-step(4.4,4.65)+step(4.78,4.97))
    const gaze=step(4.78,4.95)
    const nod=step(.05,.64)
    const focus=step(.28,1.02)-step(4.2,4.6)
    const headAngle=.18*(1-nod) - interest*.07 - relax*.165 + sip*.075 - tilt*.11 + .09*pulse(4,4.44,4.66)
    const pivot={x:346+13*(1-nod)-8*interest+4*sip, y:237+22*(1-wake)-11*interest-9*relax, a:headAngle}
    const mouth=grip(pivot,37,46)
    const phone={
      x:403+50*lift+14*step(2.18,3.35)-30*putDown,
      y:526-193*lift-14*interest+61*step(2.35,3.63)+300*putDown,
      a:.075-.12*lift+.11*putDown
    }
    // The rim stays on the mouth throughout the actual tilt of the cup.
    const cup={...blend({x:342+27*relax,y:685-293*step(3.32,4.32)},mouth,sip),
      a:-.035*sip+.24*tilt}
    const release=step(2.34,3.2)
    const grab=step(4.7,4.99)
    const left=blend(grip(phone,-62,23),grip(cup,-70,48),release)
    const right=blend(grip(phone,38,32),grip(cup,66,49),grab)

    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.scale(canvas.width / 627,canvas.height / 627)
    ctx.lineCap='round'
    ctx.lineJoin='round'
    jacket()
    paint('M273 198 L382 230 L435 272 L378 324 Q319 273 273 198Z','#527f53',5)
    arm(false,right)
    local(pivot.x,pivot.y,pivot.a,()=>{
      ctx.translate(-346,-237)
      face(open,gaze,.15*lift+.78*interest+.85*relax,interest,interest + .2*relax,focus)
    })
    arm(true,left)
    // The phone light lands on the fabric and chin, behind the device.
    const glow=ctx.createRadialGradient(phone.x-27,phone.y-62,0,phone.x-27,phone.y-62,146)
    glow.addColorStop(0,'#aaffd6')
    glow.addColorStop(1,'#90ffcb00')
    ctx.save()
    ctx.globalCompositeOperation='source-atop'
    ctx.globalAlpha=.39*(step(.005,.2)-step(3.98,4.5))
    ctx.fillStyle=glow
    ctx.fillRect(0,0,627,627)
    ctx.restore()
    handset(phone)
    mug(cup,tilt)
    fingers(left,true,phone.a*(1-release)+cup.a*release-.09*lift)
    fingers(right,false,phone.a*(1-grab)+cup.a*grab)
    ctx.save()
    ctx.globalCompositeOperation='source-atop'
    ctx.globalAlpha=.36
    ctx.fillStyle=grain
    ctx.fillRect(0,0,627,627)
    ctx.restore()
    local(cup.x,cup.y,0,()=>{
      ctx.globalAlpha=.66*(step(4,4.31)-step(4.35,4.54)+step(4.81,5))
      ctx.strokeStyle='#ffe9bb'
      ctx.lineWidth=2.8
      for (const dx of [-10,8]) {
        const wave=13*Math.sin(31*p+dx)
        ctx.beginPath()
        ctx.moveTo(dx,-13)
        ctx.bezierCurveTo(dx+wave,-33,dx-22,-39,dx+wave,-67)
        ctx.stroke()
      }
    })
  }
  return draw
}
