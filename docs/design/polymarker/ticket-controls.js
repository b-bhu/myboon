// MyBoon gallery studies adapted to the shared ticket. Quotes and order-book
// liquidity always come from the selected outcome. Only the ticket can submit.
const ticketControls=(()=>{
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n))
  const metric=(label,value)=>'<div class="tcMetric"><span>'+label+'</span><b>'+value+'</b></div>'
  function inputs(order,max){
    const depth=order.kind==='limit'?`<details class="tcDepth">
      <summary>Depth ruler<span></span>${icon('down')}</summary>
      <div class="tcRuler" tabindex="0" role="slider" aria-label="Limit price in cents"
        aria-orientation="vertical" aria-valuemin="1" aria-valuemax="99"></div>
      <div class="tcDepthActions"><button data-level="bid"></button><button data-level="ask"></button></div>
    </details>`:''
    const size=order.mode==='sell'&&max>0?`<div class="tcStretch" data-max="${max}" role="slider" tabindex="0"
      aria-label="Percent of available shares to sell" aria-valuemin="0" aria-valuemax="100">
      <span>${qty(max)} available</span><b></b></div>`:''
    return depth+size
  }
  const preview=()=>`<details class="tcExecution" hidden>
    <summary>Execution preview<span></span>${icon('down')}</summary><div></div></details>`

  // The ledger has already priced, charged and rounded the trade. Walk only
  // the quoted shares through eligible levels to show the distribution.
  function breakdown(book,q){
    if(!q||q.error||q.resting)return []
    const sell=q.mode==='sell'
    let remaining=q.shares
    const levels=[]
    for(const {price,size} of sell?book.bids:book.asks){
      if(q.limit!=null&&(sell?price<q.limit:price>q.limit))break
      const available=Math.round(size*100),used=Math.min(available,remaining)
      if(!used)break
      levels.push({price,available,used})
      remaining-=used
    }
    return remaining?[]:levels
  }
  function paintPreview(panel,book,q){
    const levels=breakdown(book,q)
    panel.hidden=!levels.length
    if(panel.hidden){panel.open=false;return}
    const sell=q.mode==='sell',top=levels[0].price
    const impact=Math.abs(q.average-top)
    const title=levels.length===1?'1 level':levels.length+' levels'
    panel.querySelector('summary span').textContent=title
    const rows=levels.map(l=>`<div class="tcLevel">
      <b>${cents(l.price)}</b>
      <i aria-hidden="true"><i style="width:${100*l.used/l.available}%"></i></i>
      <span>${qty(l.used)} / ${qty(l.available)}</span></div>`).join('')
    const remainder=sell?q.amount-q.shares:q.unspent
    panel.querySelector('div').innerHTML=`<div class="tcLevels">
      <div class="tcLevelHeading"><span>${sell?'Bid':'Ask'}</span><span>Shares filled / offered</span></div>
      ${rows}
      ${metric('Impact vs best '+(sell?'bid':'ask'),!impact?'0¢':(impact<0.01?'&lt;0.01¢':cents(impact))+(sell?' lower':' higher'))}
      ${metric('Fee included',money(q.fee))}
      ${remainder>0?metric(sell?'Unsold shares':'Unspent',sell?qty(remainder):money(remainder)):''}
    </div>`
  }
  function paintRuler(panel,order,book){
    const current=clamp(order.limit||1,1,99)
    const ruler=panel.querySelector('.tcRuler')
    const peak=Math.max(1,...book.asks.concat(book.bids).map(l=>l.size))
    const best=[]
    for(const k of ['bid','ask']){
      const btn=panel.querySelector('[data-level="'+k+'"]')
      const level=book[k+'s'][0]
      btn.disabled=!level
      btn.dataset.price=level?.price||''
      btn.textContent=level?'Best '+k+' '+cents(level.price):'No '+k+'s'
      if(level)best.push((k==='bid'?'Bid ':'Ask ')+cents(level.price))
    }
    panel.querySelector('summary span').textContent=best.join('  ')||'No orders'
    ruler.setAttribute('aria-valuenow',current)
    const ticks=[]
    for(let price=current+3;price>=current-3;price--){
      if(price>99||price<1)continue
      const ask=book.asks.find(l=>l.price===price),bid=book.bids.find(l=>l.price===price)
      const level=ask||bid
      const label=level?(ask?'Ask ':'Bid ')+qty(Math.round(level.size*100)):''
      const selected=price===current
      const bar=level?'<i style="width:'+100*level.size/peak+'%"></i>':''
      if(selected)ruler.setAttribute('aria-valuetext',cents(price)+', '+(label?label+' shares':'no orders at this price'))
      ticks.push(`<div class="tcTick ${selected?'tcCenter':''} ${ask?'tcAsk':''}" data-price="${price}" style="top:calc(50% + ${20*(current-price)}px)">
        <span>${cents(price)}</span><b>${bar}</b><span>${label}</span></div>`)
    }
    ruler.innerHTML=ticks.join('')
  }
  const percent=(value,max)=>value>=max?100:value<=0?0:clamp(Math.round(100*value/max),1,99)
  const sharesFor=(n,max)=>Math.floor(clamp(n,0,100)*max/100)
  function paintStretch(rail,order){
    const max=Number(rail.dataset.max)
    const shares=Math.round(Number(order.value)*100)||0
    const n=percent(shares,max)
    rail.style.setProperty('--portion',n/100)
    rail.querySelector('span').hidden=n>42
    rail.querySelector('b').textContent=shares>max?'Over max':n+'%'
    rail.setAttribute('aria-valuenow',n)
    rail.setAttribute('aria-valuetext',qty(shares)+' of '+qty(max)+' available shares')
  }
  function refresh(root,order,q){
    if(!root.nodeType)return
    const depth=root.querySelector('.tcDepth')
    const slider=root.querySelector('.tcStretch')
    const book=ledger.book(order.g,order.i)
    if(slider)paintStretch(slider,order)
    if(depth)paintRuler(depth,order,book)
    paintPreview(root.querySelector('.tcExecution'),book,q)
  }

  function arrowKey(el,current,min,max,move){
    el.onkeydown=e=>{
      const value=current()
      const n={ArrowUp:value+1,ArrowRight:value+1,ArrowDown:value-1,ArrowLeft:value-1,
        PageUp:value+10,PageDown:value-10,Home:min,End:max}[e.key]
      if(typeof n==='number'){e.preventDefault();move(clamp(n,min,max))}
    }
  }
  function bindDepth(panel,order,choose){
    const ruler=panel.querySelector('.tcRuler')
    panel.querySelectorAll('[data-level]').forEach(btn=>btn.onclick=()=>choose(+btn.dataset.price))
    arrowKey(ruler,()=>order.limit||1,1,99,choose)
    let drag
    ruler.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return
      ruler.setPointerCapture(e.pointerId)
      drag={price:order.limit||1,tick:e.target.closest('[data-price]')?.dataset.price,y:e.clientY}
    }
    ruler.onpointermove=e=>{
      if(!drag||!ruler.hasPointerCapture(e.pointerId))return
      const dy=e.clientY-drag.y
      if(drag.tick&&Math.abs(dy)<4)return
      drag.tick=null
      const rect=ruler.getBoundingClientRect()
      // Drag on the right for larger moves; the left edge advances by one cent.
      const speed=1+3*clamp((e.clientX-rect.left)/rect.width-.45,0,.55)
      drag.price=clamp(drag.price+dy*speed/20,1,99)
      drag.y=e.clientY
      if(Math.round(drag.price)!==order.limit)choose(Math.round(drag.price))
    }
    ruler.onpointerup=e=>{
      if(drag?.tick&&e.isPrimary)choose(+drag.tick)
      drag=null
    }
    ruler.onlostpointercapture=ruler.onpointercancel=()=>{drag=null}
  }
  function bindStretch(rail,order,max,choose,hideKeys){
    const move=n=>choose(String(sharesFor(n,max)/100))
    const value=()=>Number(rail.getAttribute('aria-valuenow'))
    arrowKey(rail,value,0,100,n=>{
      const current=Math.round(Number(order.value)*100)
      // For positions below one share a one-percent change can round to zero.
      if(n!==value()&&sharesFor(n,max)===current)choose(String(clamp(current+Math.sign(n-value()),0,max)/100))
      else move(n)
      hideKeys()
    })
    let drag
    rail.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return
      const rect=rail.getBoundingClientRect()
      const span=rect.width-76
      const onGrip=e.clientX>rail.querySelector('b').getBoundingClientRect().right-35&&e.target===rail.querySelector('b')
      drag={span,x:e.clientX,n:value(),original:order.value,left:rect.left+62,onGrip,moved:false}
      rail.setPointerCapture(e.pointerId)
      rail.classList.add('tcDragging')
    }
    function set(x){
      const n=drag.onGrip?drag.n+100*(x-drag.x)/drag.span:100*(x-drag.left)/drag.span
      move(clamp(Math.round(n),0,100))
    }
    rail.onpointermove=e=>{
      if(!drag||!rail.hasPointerCapture(e.pointerId)||Math.abs(e.clientX-drag.x)<3&&!drag.moved)return
      drag.moved=true
      set(e.clientX)
    }
    rail.onpointerup=rail.onpointercancel=rail.onlostpointercapture=e=>{
      if(!drag||!e.isPrimary)return
      const old=drag
      if(e.type==='pointerup'){
        if(!drag.onGrip||drag.moved)set(e.clientX)
        hideKeys()
      }
      else if(drag.moved)choose(old.original)
      rail.classList.remove('tcDragging')
      drag=null
    }
  }
  function bind(root,order,max,price,amount,hideKeys){
    if(!root.nodeType)return
    const depth=root.querySelector('.tcDepth')
    const rail=root.querySelector('.tcStretch')
    if(depth)bindDepth(depth,order,price)
    if(rail)bindStretch(rail,order,max,amount,hideKeys)
    root.querySelectorAll('.tcDepth,.tcExecution').forEach(el=>el.ontoggle=()=>{
      if(!el.open||!el.isConnected)return
      hideKeys()
      if(el.classList.contains('tcExecution'))root.scrollTop=root.scrollHeight
      else el.scrollIntoView({block:'nearest'})
    })
  }
  return {inputs,preview,bind,refresh,breakdown,sharesFor}
})()
