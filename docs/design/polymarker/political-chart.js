// Compare Yes probabilities across markets. When viewing one market, chart
// the exact outcome opened from a position, save, or search result.
const {politicalChart, wirePoliticalCharts} = (() => {
  const spans = {'1D':1, '1W':7, '1M':30, '1Y':365, All:540}
  const worldSpans = {'1H':1/24, '6H':1/4, '1D':1, '1W':7, '1M':30, All:90}
  const tones = ['accent','positive','dim']
  const preferences = new Map()
  const DAY = 86400000, W = 360, H = 128
  const clamp = (v,min,max) => Math.min(max,Math.max(min,v))
  const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
  const round = n => Math.round(n*10)/10
  const sign = n => (n>0?'+':n<0?'−':'') + Math.abs(n)

  function politicalChart(list,sideIndex=0) {
    if(!list.length)return ''
    const world=!!list[0].storyId
    return `<div class="pol-compare${list.length===1?' pol-single':''}${world?' pol-world':''}" data-pol-side="${list.length===1&&sideIndex===1?1:0}" data-pol-lines="${escape(list.map(g=>g.id).join('|'))}">
      <div class="pol-key"></div>
      <div class="pol-plot" role="slider" aria-label="Historical market chances in UTC" aria-valuemin="0" tabindex="0"></div>
      <div class="pol-basis"></div>
      <div class="pol-ranges" role="group" aria-label="Chart history">
        ${Object.keys(world?worldSpans:spans).map(r=>`<button type="button" data-pol-range="${r}">${r}</button>`).join('')}
        ${list.length>3?`<button type="button" data-pol-compare aria-expanded="false">Compare <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></button>`:''}
      </div>
      <div class="pol-choices" hidden></div>
    </div>`
  }

  // Deterministic illustrative history, pinned to the current price and its
  // actual day move in this demo stage. Changing ranges keeps the same samples.
  function series(g){
    const current=chance(g,0), prior=clamp(current-(g.liveMove??g.moves[day]),0,100)
    const seed=[...g.id].reduce((n,c)=>(n*31+c.charCodeAt(0))%10007,1)
    function noise(n){
      const x=Math.sin(n*52.111+seed*19.437)*8937.63
      return x-Math.floor(x)-.5
    }
    const scales=[[180,19],[26,11],[4,6],[.45,3],[.08,1.9],[.017,1.5],[.005,1.1]]
    if(g.storyId)scales.push([1/720,.85],[1/2880,.42])
    function fluctuations(days){
      let total=0
      for(const [period,scale] of scales){
        const k=days/period+period
        const a=Math.floor(k)
        total+=scale*(noise(a)+(noise(a+1)-noise(a))*(k-a))
      }
      return total
    }
    const start=fluctuations(-1),end=fluctuations(0)
    return t=>{
      const p=clamp(t+1,0,1)
      const wiggle=fluctuations(t)-(start+p*(end-start))
      return round(clamp(prior+p*(current-prior)+wiggle,0,100))
    }
  }

  function init(root){
    const key=root.dataset.polLines
    const markets=key.split('|').map(get)
    const binary=markets.length===1
    const world=!!markets[0].storyId
    const debate=!world && !binary && markets[0].group==='winner'
    const index=Number(root.dataset.polSide)
    const entries=markets.map(g=>({g,side:index,name:binary?side(g,index):g.choice}))
    const names=entries.map(({name})=>name)
    const samples=markets.map(g=>{
      const yes=series(g)
      return index?t=>round(100-yes(t)):yes
    })
    const defaults=entries.slice(0,3).map((_,i)=>i)
    if(!preferences.has(key))preferences.set(key,{range:'1D',active:defaults.slice(),only:null})
    const view=preferences.get(key)
    const plot=root.querySelector('.pol-plot')
    const legend=root.querySelector('.pol-key')
    const basis=root.querySelector('.pol-basis')
    const choices=root.querySelector('.pol-choices')
    const menu=root.querySelector('[data-pol-compare]')
    const stamp=now()
    const finished=markets.every(g=>closed(g))
    const when=(t,style)=>new Date(stamp+t*DAY).toLocaleDateString('en-US',{timeZone:'UTC',...style})
    const clock=(t,seconds=false)=>new Date(stamp+Math.round(t*DAY)).toISOString().slice(11,seconds?19:16)
    const month={month:'short',day:'numeric'}
    const year={month:'short',year:'2-digit'}
    function shortName(i){
      const name=names[i]
      if(binary||world)return name
      if(markets[0].group==='laws')return name.replace(/^Will (the )?/,'').split(' ')[0].replace(/^./,c=>c.toUpperCase())
      if(markets[0].eventId==='india' && debate)return markets[i].party||name
      if(!debate||!name.includes(' '))return name
      const last=name.split(' ').at(-1)
      return names.some((n,j)=>i!==j&&n.split(' ').at(-1)===last)?name:last
    }
    const shown=i=>view.only===null || i===view.only
    let dates,lines,at,x,y
    function draw(){
      const duration=(world?worldSpans:spans)[view.range]
      dates=Array.from({length:121},(_,i)=>(i-120)*duration/120)
      x=t=>round(W*(1+t/duration))
      lines=view.active.flatMap((i,slot)=>{
        if(i===null)return []
        const data=dates.map(t=>samples[i](t))
        return [{i,data,color:tones[slot]}]
      })
      const visible=lines.filter(line=>shown(line.i))
      const positions=visible.flatMap(({i,color})=>{
        const {g,side}=entries[i]
        return (binary?[side]:[0,1]).flatMap(s=>{
          const p=held(g,s)
          if(!p?.shares)return []
          const name=shortName(i)+(binary?'':s?' No':' Yes')
          return [{name,color,avg:100*p.cost/p.shares,plotted:world&&s===side}]
        })
      })
      const all=visible.flatMap(line=>line.data)
      // Multi-market traces are Yes only. A No entry belongs in the legend,
      // never on a Yes curve, even if the two prices are nearly complementary.
      const guides=positions.filter(p=>p.plotted&&p.avg>=0&&p.avg<=100)
      guides.forEach(p=>all.push(p.avg))
      const low=Math.min(...all),high=Math.max(...all)
      const step=[5,10,20,25].find(s=>(high-low)<=4*s)
      const floor=Math.max(0,Math.floor((low-2)/step)*step)
      const ceiling=Math.min(100,Math.ceil((high+2)/step)*step)
      y=v=>round(12+(ceiling-v)*(H-22)/(ceiling-floor))
      const grid=[],ticks=[]
      for(let n=floor;n<=ceiling;n+=step){
        grid.push(`<path d="M0 ${y(n)}H${W}" class="pol-grid"/>`)
        ticks.push(`<span class="pol-tick" style="top:${y(n)}px">${n}%</span>`)
      }
      const paths=visible.map(({data,color})=>{
        const points=data.map((v,j)=>x(dates[j])+','+y(v)).join(' ')
        return `<polyline points="${points}" stroke="var(--${color})" vector-effect="non-scaling-stroke"/>`
      })
      for(const {avg,color} of guides)grid.push(`<path class="pol-entry" d="M0 ${y(avg)}H${W}" stroke="var(--${color})"/>`)
      const labels=[-duration,-duration/2,0].map((t,k)=>{
        const caption=duration<1?clock(t)+(k===2?' UTC':''):k===2?(finished?'Closed':'Now'):duration===1&&k===1?clock(t):when(t,duration>=365?year:month)
        return `<span>${caption}</span>`
      }).join('')
      legend.innerHTML=lines.map(({i,color})=>
        `<button type="button" style="--line:var(--${color})" data-pol-key="${i}" aria-label="${escape(names[i])}" aria-pressed="${view.only===i}" class="${shown(i)?'':'muted'}" ${lines.length===1?'disabled':''}>
          <span class="pol-name">${escape(shortName(i))}</span>
          <span class="pol-value"><b></b><small></small></span>
        </button>`
      ).join('')
      plot.innerHTML=`<div class="pol-trace" aria-hidden="true">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid.join('')}${paths.join('')}</svg>
        ${ticks.join('')}<div class="pol-guide"></div><div class="pol-dots"></div>
        <div class="pol-time">${labels}</div><time></time></div>`
      plot.setAttribute('aria-valuemax',dates.length-1)
      basis.innerHTML=positions.map(({name,color,avg})=>
        `<span style="--line:var(--${color})">${escape(name)} avg ${avg.toFixed(1)}¢</span>`
      ).join('')
      root.querySelectorAll('[data-pol-range]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.polRange===view.range))
      inspect(dates.length-1)
    }
    function inspect(k){
      at=k
      const t=dates[k],active=k!==dates.length-1
      const text=when(t,{...month,year:'numeric'})+' '+clock(t,world&&worldSpans[view.range]<1)+' UTC'
      plot.classList.toggle('reading',active)
      plot.style.setProperty('--position',x(t)/W*100+'%')
      plot.setAttribute('aria-valuenow',k)
      plot.setAttribute('aria-valuetext',text+', '+lines.filter(l=>shown(l.i)).map(l=>names[l.i]+' '+l.data[k]+'%').join(', '))
      plot.querySelector('time').textContent=text
      plot.querySelector('.pol-dots').innerHTML=lines.map(({i,color,data},j)=>{
        const node=legend.children[j],v=data[k],delta=round(v-data[0])
        node.querySelector('b').textContent=v+'%'
        node.querySelector('small').textContent=sign(delta)+' pt'+(Math.abs(delta)===1?'':'s')
        return shown(i)?`<i style="top:${y(v)}px;background:var(--${color})"></i>`:''
      }).join('')
    }
    function edit(){
      const count=view.active.filter(n=>n!==null).length
      choices.innerHTML=`<div><span>Compare up to three</span><button type="button" data-pol-reset>Reset</button></div>`+
        entries.map(({name},i)=>{
          const on=view.active.includes(i)
          return `<div><button type="button" data-pol-toggle="${i}" aria-pressed="${on}" ${on?count===1?'disabled':'':count===3?'disabled':''}>
            <span class="pol-check">${on?'✓':''}</span>${escape(name)}</button>
            <button type="button" data-pol-only="${i}" aria-label="Only ${escape(name)}">Only</button></div>`
        }).join('')+'<button type="button" data-pol-close>Done</button>'
    }
    function showMenu(open){
      choices.hidden=!open
      menu.setAttribute('aria-expanded',open)
      if(open)edit()
      else menu.focus({preventScroll:true})
    }
    root.onclick=e=>{
      const b=e.target.closest('button')
      if(!b)return
      const data=b.dataset
      if('polCompare' in data)return showMenu(choices.hidden)
      if('polClose' in data)return showMenu(false)
      if('polRange' in data)view.range=data.polRange
      if('polKey' in data)view.only=view.only===+data.polKey?null:+data.polKey
      if('polToggle' in data){
        const i=+data.polToggle,slot=view.active.indexOf(i)
        view.only=null
        if(slot!==-1)view.active[slot]=null
        else view.active[view.active.indexOf(null)]=i
      }
      if('polOnly' in data||'polReset' in data){
        view.only=null
        view.active='polOnly' in data?[+data.polOnly,null,null]:defaults.slice()
      }
      draw()
      if(!choices.hidden)edit()
      if(!b.isConnected){
        const target=[...root.querySelectorAll('button')].find(n=>Object.keys(data).every(k=>n.dataset[k]===data[k]))
        const next=target&&!target.disabled?target:menu
        next?.focus({preventScroll:true})
      }
    }
    function scrub(e){
      const rect=plot.querySelector('.pol-trace').getBoundingClientRect()
      const point=(e.clientX-rect.left)*W/rect.width
      const k=dates.reduce((best,t,i)=>Math.abs(x(t)-point)<Math.abs(x(dates[best])-point)?i:best,0)
      if(k!==at)inspect(k)
    }
    const finish=()=>inspect(dates.length-1)
    plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);scrub(e)}
    plot.onpointermove=e=>{if(e.pointerType==='mouse'||plot.hasPointerCapture(e.pointerId))scrub(e)}
    plot.onpointerleave=e=>{if(!plot.hasPointerCapture(e.pointerId))finish()}
    plot.onpointerup=plot.onpointercancel=plot.onblur=finish
    plot.onkeydown=e=>{
      const end=dates.length-1,k={Home:0,End:end,ArrowLeft:at-1,ArrowRight:at+1}[e.key]
      if(k===undefined)return
      e.preventDefault()
      inspect(clamp(k,0,end))
    }
    draw()
  }
  function wirePoliticalCharts(){
    for(const root of document.querySelectorAll('[data-pol-lines]')){
      if(!root.querySelector('.pol-trace'))init(root)
    }
  }
  return {politicalChart,wirePoliticalCharts}
})()
