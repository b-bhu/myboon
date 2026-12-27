// Offline atlas. All coordinates below are longitude and latitude, in degrees.
const {worldMap,wireWorldMap,worldMini}=(()=>{
  const anchors={
    IN:[79,22],US:[-99,39],GB:[-3,54],FR:[2,46],BR:[-53,-11],CN:[104,35],JP:[138,37],
    EG:[30,27],SA:[45,23],AU:[134,-25],ZA:[24,-29],DE:[10,51],UA:[32,49],CA:[-109,57]
  }
  // Initial longitude, latitude and zoom. Reset restores the current region.
  const views={
    all:[0,5,1],Asia:[98,30,2.15],Americas:[-91,12,1.36],Europe:[12,50,5.8],
    'Middle East':[44,28,4.5],Africa:[18,0,1.99],Oceania:[139,-22,2.55]
  }
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
  const geography=Object.entries(worldGeography)
  const grid='M0 1800H7200 '+Array.from({length:11},(_,i)=>'M'+(i+1)*600+' 0v3600').join(' ')+
    ' M0 600h7200 M0 1200h7200 M0 2400h7200 M0 3000h7200'
  function land(active,selected){
    return '<path class="wm-grid" d="'+grid+'"/>'+geography.map(([code,d])=>
      '<path class="wm-land'+(active.includes(code)?' wm-active':'')+(selected===code?' wm-selected':'')+'" d="'+d+'"/>'
    ).join('')
  }
  const transform=(x0,y0,sx,sy)=>'translate('+(x0-sx*180)+' '+(y0-sy*90)+') scale('+sx/20+' '+sy/20+')'
  const makeControl=(op,name,d)=>'<button type="button" data-wm-op="'+op+'" aria-label="'+name+'" title="'+name+'"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+d+'"/></svg></button>'
  function worldMap(selectedCode,region,counts){
    const codes=Object.keys(anchors).filter(code=>counts[code]>0&&worldCountries[code]&&
      (region==='all'||region===worldCountries[code][1]))
    const pins=codes.map(code=>{
      const label=worldCountries[code][0]+' · '+counts[code]+' '+(counts[code]===1?'story':'stories')
      return '<button type="button" class="wm-pin" data-country="'+code+'" data-action="place:'+code+'" title="'+label+'" aria-label="'+label+'" aria-pressed="'+(selectedCode===code)+'"><span>'+code+'</span></button>'
    }).join('')
    return '<section class="wm-atlas" data-region="'+region+'" aria-label="World stories by country">'+
      '<div class="wm-field" tabindex="0" role="group" aria-label="Interactive map. Pan with the arrow keys, zoom with plus and minus, and press Home to reset.">'+
      '<svg viewBox="0 0 360 244" preserveAspectRatio="none" aria-hidden="true"><g class="wm-geometry"><g id="wm-earth">'+land(codes,selectedCode)+'</g><use href="#wm-earth" x="-7200"/><use href="#wm-earth" x="7200"/></g><g class="wm-stems"></g></svg>'+pins+
      '</div><span class="wm-hint">Drag to explore</span><div class="wm-controls">'+
      makeControl('home','Reset map','M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6')+
      makeControl('out','Zoom out','M5 12h14')+makeControl('in','Zoom in','M5 12h14M12 5v14')+
      '</div></section>'
  }

  // Offset the compact labels over the surrounding ocean when pins share a coast.
  const offsets={GB:[-30,-32],FR:[-32,6],DE:[1,-36],UA:[18,-29],EG:[-10,25],SA:[13,33],
    IN:[10,18],CN:[-5,-27],JP:[16,-24],US:[10,18],CA:[-13,-19],BR:[16,11],ZA:[10,18],AU:[12,-20]}
  function labelPositions(list,z){
    const weight=clamp((4-z)/3,0,1)
    for(const p of list){
      const [dx,dy]=offsets[p.code]
      p.left=p.x+dx*weight
      p.top=p.y+dy*weight-19*(1-weight)
    }
    // Relax collisions without moving the actual geographic anchors.
    for(let pass=0;pass<12;pass++){
      for(let i=0;i<list.length;i++){
        const a=list[i]
        for(const b of list.slice(i+1)){
          const dx=a.left-b.left,dy=a.top-b.top
          const ox=38-Math.abs(dx),oy=32-Math.abs(dy)
          if(ox<=0||oy<=0)continue
          if(ox<oy){
            const move=(dx<0?-1:1)*ox/2
            a.left+=move;b.left-=move
          }else{
            const move=(dy<0?-1:1)*oy/2
            a.top+=move;b.top-=move
          }
        }
        a.left=clamp(a.left,20,340)
        a.top=clamp(a.top,17,225)
        if(a.left>209||a.left<125)a.top=Math.min(a.top,184)
      }
    }
  }
  let camera,restorePin
  function wireWorldMap(){
    const root=document.querySelector('.wm-atlas')
    if(!root||root.dataset.ready)return
    root.dataset.ready='true'
    const field=root.querySelector('.wm-field'),geometry=root.querySelector('.wm-geometry'),stems=root.querySelector('.wm-stems')
    const pins=Array.from(field.querySelectorAll('.wm-pin'))
    const region=root.dataset.region
    const initial=()=>{const [lng,lat,z]=views[region]||views.all;return {region,lng,lat,z}}
    if(!camera||camera.region!==region)camera=initial()
    const c=camera
    const wrap=lng=>((lng+180)%360+360)%360-180
    const project=([lng,lat])=>[180+wrap(lng-c.lng)*c.z,115+(c.lat-lat)*1.26*c.z]
    const unproject=([x,y])=>[c.lng+(x-180)/c.z,c.lat-(y-115)/(1.26*c.z)]
    const point=e=>{
      const box=field.getBoundingClientRect()
      return [(e.clientX-box.left)*360/box.width,(e.clientY-box.top)*244/box.height]
    }
    function draw(){
      c.lng=wrap(c.lng)
      c.lat=clamp(c.lat,-82+87/c.z,90-85/c.z)
      const x=180-c.lng*c.z,y=115+c.lat*1.26*c.z
      geometry.setAttribute('transform',transform(x,y,c.z,1.26*c.z))
      const visible=[]
      for(const pin of pins){
        const code=pin.dataset.country
        const [x,y]=project(anchors[code])
        pin.hidden=x<0||x>360||y<0||y>244
        if(!pin.hidden)visible.push({code,x,y,pin})
      }
      labelPositions(visible,c.z)
      stems.innerHTML=visible.map(({x,y,left,top,pin})=>{
        pin.style.left=left*100/360+'%'
        pin.style.top=top*100/244+'%'
        return '<path d="M'+x+' '+y+'L'+left+' '+top+'"/><circle cx="'+x+'" cy="'+y+'" r="2.4"/>'
      }).join('')
      root.querySelector('.wm-hint').textContent=c.z===1?'Drag to explore':c.z.toFixed(1)+'×'
      root.querySelector('[data-wm-op="out"]').disabled=c.z<=1
      root.querySelector('[data-wm-op="in"]').disabled=c.z>=10
    }
    function moveTo([lng,lat],[x,y],zoom){
      c.z=clamp(zoom,1,10)
      c.lng=lng-(x-180)/c.z;c.lat=lat+(y-115)/(c.z*1.26)
      draw()
    }
    function adjust(op){
      if(op==='home')Object.assign(c,initial())
      else c.z=clamp(c.z*(op==='in'?1.55:1/1.55),1,10)
      draw()
    }
    root.querySelector('.wm-controls').onclick=e=>{
      const op=e.target.closest('button')?.dataset.wmOp
      if(op)adjust(op)
    }
    field.onkeydown=e=>{
      const op={'+':'in','=':'in','-':'out',Home:'home'}[e.key]
      const shift={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key]
      if(!op&&!shift)return
      e.preventDefault()
      if(op)adjust(op)
      else{
        c.lng+=shift[0]*40/c.z;c.lat+=shift[1]*30/c.z
        draw()
      }
    }
    const fingers=new Map()
    let origin,moved=false
    function gesture(){
      const [a,b]=fingers.values()
      const center=b?[(a[0]+b[0])/2,(a[1]+b[1])/2]:a
      const length=b?Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1])):1
      return {center,length,anchor:unproject(center),z:c.z}
    }
    field.onpointerdown=e=>{
      if(e.button!==0||fingers.size>=2)return
      e.target.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId,point(e))
      moved=fingers.size>1
      origin=gesture()
    }
    field.onpointermove=e=>{
      if(!fingers.has(e.pointerId))return
      fingers.set(e.pointerId,point(e))
      const {center,length}=gesture()
      if(!moved&&Math.hypot(center[0]-origin.center[0],center[1]-origin.center[1])<5)return
      moved=true
      moveTo(origin.anchor,center,origin.z*length/origin.length)
    }
    field.onpointerup=field.onpointercancel=field.onlostpointercapture=e=>{
      if(!fingers.delete(e.pointerId))return
      if(fingers.size)origin=gesture()
    }
    field.onclick=e=>{
      if(moved&&e.detail!==0){e.preventDefault();e.stopPropagation();return}
      if(e.detail===0)restorePin=e.target.closest('.wm-pin')?.dataset.country
    }
    const selected=pins.find(p=>p.getAttribute('aria-pressed')==='true')
    if(selected){
      const pos=anchors[selected.dataset.country],[x,y]=project(pos)
      if(x<0||x>360||y<0||y>244)[c.lng,c.lat]=pos
    }
    draw()
    if(restorePin===selected?.dataset.country)selected?.focus({preventScroll:true})
    restorePin=null
  }

  function worldMini(a,b){
    if(!anchors[a]||!anchors[b])return ''
    const [[lngA,latA],[lngB,latB]]=[anchors[a],anchors[b]]
    const s=Math.min(5,218/Math.abs(lngA-lngB),44/Math.abs(latA-latB))
    const x=165-(lngA+lngB)*s/2,y=53+(latA+latB)*s/2
    const ax=x+lngA*s,ay=y-latA*s,bx=x+lngB*s,by=y-latB*s
    const curve=Math.abs(ax-bx)<40?'235 48':'165 -14'
    const pointMark=(code,x,y)=>'<g transform="translate('+x+' '+y+')"><circle r="8"/><circle r="4"/><text y="23">'+code+'</text></g>'
    return '<svg class="wm-mini" viewBox="0 0 330 105" aria-hidden="true" preserveAspectRatio="xMidYMid slice"><g transform="'+transform(x,y,s,s)+'">'+land([a,b])+'</g><path class="wm-arc" d="M'+ax+' '+ay+'Q'+curve+' '+bx+' '+by+'"/>'+
      pointMark(a,ax,ay)+pointMark(b,bx,by)+'</svg>'
  }
  return {worldMap,wireWorldMap,worldMini}
})()
