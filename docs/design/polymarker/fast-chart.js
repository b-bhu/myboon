// The x-axis covers the whole round. Only elapsed seconds get samples.
const {fastChart, wireFastCharts} = (() => {
  const charts = new WeakMap()
  const W = 360
  let sequence = 0
  const clamp = (x,a,b) => Math.min(b,Math.max(a,x))
  const px = n => Math.round(n*100)/100
  const time = (ms,seconds=false) => new Date(ms).toISOString().slice(11,seconds?19:16)
  const tone = index => index ? 'negative' : 'positive'

  function fastChart(g,mode='price',compact=false){
    const name = mode==='odds'?'Up and Down probabilities':'reference price'
    return `<div class="fastPlot${compact?' fp-compact':''}" data-fast-chart="${g.id}" data-view="${mode}" role="slider" tabindex="0" aria-label="${g.asset} ${name} over time, UTC" aria-valuemin="0">
      <div class="fp-field" aria-hidden="true"></div>
      <div class="fp-caption" aria-hidden="true"></div>
    </div>`
  }

  function timeline(g,progress){
    const n = g.mins%4===0 ? 4 : g.mins%3===0 ? 3 : 2
    return Array.from({length:n+1},(_,i)=>{
      const t = g.start+(g.end-g.start)*i/n
      return `<span style="left:${100*i/n}%" class="${i/n>progress?'fp-future':''}">${time(t,t%60000!==0)}</span>`
    }).join('')
  }
  function create(root){
    const field=root.querySelector('.fp-field')
    const caption=root.querySelector('.fp-caption')
    const odds=root.dataset.view==='odds'
    const compact=root.classList.contains('fp-compact')
    const h=compact?76:178
    const pad=compact?8:14
    const uid='fp'+(++sequence)
    let g,elapsed,readAt,x,y,inspect=null
    const marker=(X,Y,color,pulse=false)=>
      `<i class="fp-dot${pulse?' fp-live':''}" style="left:${X/W*100}%;top:${Y}px;color:var(--${color})"></i>`
    const label=(Y,color,html)=>
      `<span class="fp-value" style="top:${Y}px;color:var(--${color})">${html}</span>`
    const guide=(Y,cls='')=>`<path class="fp-grid ${cls}" d="M0 ${Y}H${W}"/>`
    const value=(at,v)=>time(at,true)+' UTC  '+(odds?`Up ${v}% / Down ${100-v}%`:usdPrice(g.asset,v))

    // Split a single trace exactly at the target, so a crossing never draws
    // the wrong tone, even when consecutive samples jump across the line.
    function trace(points,baseline,tip){
      const up='var(--positive)',down='var(--negative)'
      return `<defs>
        <linearGradient id="${uid}area" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="${h}">
          <stop stop-color="${up}" stop-opacity=".29"/>
          <stop offset="${baseline/h}" stop-color="${up}" stop-opacity=".025"/>
          <stop offset="${baseline/h}" stop-color="${down}" stop-opacity=".025"/>
          <stop offset="1" stop-color="${down}" stop-opacity=".29"/>
        </linearGradient>
        <linearGradient id="${uid}line" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="${h}">
          <stop offset="${baseline/h}" stop-color="${up}"/>
          <stop offset="${baseline/h}" stop-color="${down}"/>
        </linearGradient>
      </defs>
      <polygon stroke="none" fill="url(#${uid}area)" points="0,${baseline} ${points} ${tip},${baseline}"/>
      <polyline vector-effect="non-scaling-stroke" stroke="url(#${uid}line)" points="${points}"/>`
    }

    function update(market,stamp,positions){
      g=market
      if(stamp<g.start){
        inspect=null
        elapsed=-1
        root.setAttribute('aria-disabled','true')
        root.setAttribute('aria-valuemax',0)
        root.setAttribute('aria-valuenow',0)
        root.setAttribute('aria-valuetext','Round opens at '+time(g.start)+' UTC')
        field.innerHTML=`<div class="fp-wait">Starts at ${time(g.start)} UTC</div>`
        caption.innerHTML=timeline(g,-1)
        return
      }
      root.removeAttribute('aria-disabled')
      const span=(g.end-g.start)/1000
      elapsed=clamp(Math.floor((stamp-g.start)/1000),0,span)
      const progress=elapsed/span, running=elapsed<span
      x=second=>px(W*second/span)
      // Match the ticket's 10-second order-book refreshes. USD stays at 1 Hz.
      readAt=second=>odds?roundOdds(g,g.start+10000*Math.floor(second/10)):refAt(g.asset,g.start+1000*second)
      // A fixed sampling grid prevents older points from shifting each tick.
      const step=Math.max(1,Math.ceil(span/(compact?180:360)))
      const samples=[]
      for(let i=0;i<elapsed;i+=step)samples.push([x(i),readAt(i)])
      const current=readAt(elapsed),tip=x(elapsed)
      samples.push([tip,current])
      const target=odds?50:samples[0][1]
      const delta=Math.max(Math.abs(target)*1e-6,...samples.map(([,v])=>Math.abs(v-target)))
      const lo=odds?0:Math.min(target-delta*.34,...samples.map(([,v])=>v))
      const hi=odds?100:Math.max(target+delta*.34,...samples.map(([,v])=>v))
      y=v=>px(pad+(hi-v)*(h-2*pad)/(hi-lo))
      const points=other=>samples.map(([X,v])=>X+','+y(other?100-v:v)).join(' ')
      let svg='',dots='',axis=''
      if(odds){
        svg=[25,50,75].map(v=>guide(y(v))).join('')
        for(const i of [0,1]){
          const side=i?'Down':'Up',color=tone(i),price=i?100-current:current
          const holding=positions.find(p=>p.id===g.id&&p.index===i&&p.shares>0)
          const avg=holding?100*holding.cost/holding.shares:null
          if(avg!==null)svg+=guide(y(clamp(avg,0,100)),'fp-entry fp-'+color)
          svg+=`<polyline stroke="var(--${color})" vector-effect="non-scaling-stroke" points="${points(i)}"/>`
          dots+=marker(tip,y(price),color,running)
          const space=compact?11:23
          const top=(current>=50)===(i===0)
          const Y=top?clamp(y(price),space,h/2-space):clamp(y(price),h/2+space,h-space)
          axis+=label(Y,color,`${side} <b>${price}%</b>${avg===null||compact?'':`<small>Avg ${avg.toFixed(1)}¢</small>`}`)
        }
      }else{
        svg=guide(y(hi))+guide(y(lo))+trace(points(false),y(target),tip)+guide(y(target),'fp-target')
        dots=marker(tip,y(current),current>=target?'positive':'negative',running)
        axis=label(y(target),'accent',`<b>${usdPrice(g.asset,target)}</b>`)
        if(!compact&&elapsed>0)axis+=label(y(hi),'dim',usdPrice(g.asset,hi))+label(y(lo),'dim',usdPrice(g.asset,lo))
      }
      field.innerHTML=`<svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="none">${svg}</svg>
        ${running?`<div class="fp-now" style="left:${progress*100}%"></div>`:''}
        ${axis}${dots}<div class="fp-cursor"></div>`
      root.setAttribute('aria-valuemax',elapsed)
      root.style.setProperty('--fp-progress',progress*100+'%')
      display(inspect)
    }
    function display(second){
      if(!(elapsed>=0))return
      inspect=second===null?null:clamp(second,0,elapsed)
      const k=inspect??elapsed, v=readAt(k)
      const text=value(g.start+k*1000,v)
      root.setAttribute('aria-valuenow',k)
      root.setAttribute('aria-valuetext',text)
      const cursor=field.querySelector('.fp-cursor')
      cursor.hidden=inspect===null
      if(inspect===null){
        caption.innerHTML=timeline(g,elapsed*1000/(g.end-g.start))
        return
      }
      caption.innerHTML=`<strong>${text}</strong>`
      cursor.innerHTML=`<i style="left:${x(k)*100/W}%"></i>`+marker(x(k),y(v),'ink')+(odds?marker(x(k),y(100-v),'ink'):'')
    }
    function scrub(e){
      if(!(elapsed>=0))return
      const box=field.getBoundingClientRect()
      const ratio=clamp((e.clientX-box.left)/box.width,0,1)
      display(Math.round((g.end-g.start)*ratio/1000))
    }
    const finish=()=>display(null)
    root.onpointerdown=e=>{root.setPointerCapture(e.pointerId);scrub(e)}
    root.onpointermove=e=>{if(root.hasPointerCapture(e.pointerId)||e.pointerType==='mouse')scrub(e)}
    root.onpointerleave=e=>{if(!root.hasPointerCapture(e.pointerId))finish()}
    root.onpointerup=root.onpointercancel=root.onblur=finish
    root.onkeydown=e=>{
      const k=inspect??elapsed
      const next={ArrowLeft:k-1,ArrowRight:k+1,Home:0,End:null,Escape:null}[e.key]
      if(next===undefined)return
      e.preventDefault()
      display(next)
    }
    return update
  }

  function wireFastCharts(){
    const nodes=document.querySelectorAll('[data-fast-chart]')
    if(!nodes.length)return
    const stamp=fastNow(),positions=typeof ledger==='undefined'?[]:ledger.positions()
    for(const node of nodes){
      const g=get(node.dataset.fastChart)
      if(!g)continue
      if(!charts.has(node))charts.set(node,create(node))
      charts.get(node)(g,stamp,positions)
    }
  }
  return {fastChart,wireFastCharts}
})()
