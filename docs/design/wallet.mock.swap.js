
// Wallet design study only. Charts, conversions and fills use the local fixtures.
let editing=false, picking='', marketPeriod=1, chosenChart='', savedScroll=0, swapVisible=false
let cancelRepeat=()=>{}, clearProjection=()=>{}, resetPreview=()=>{}, refreshSwap=()=>{}
const stable=s=>['USDC','USDT','pUSD'].includes(s)
const decimal=(n,p=6)=>Number(n.toFixed(p)).toString()
const moneyPrice=n=>n>=.01?money(n):'$'+decimal(n,8)
function chartSymbol(){
  const {from,to}=drafts.Swap
  if(stable(to))return from
  if(stable(from))return to
  return chosenChart===from?from:to
}
function marketSeries(symbol,period,value=price(symbol),quiet=stable(symbol)){
  const seed=tokens.get(symbol).id+period*17+(symbol==='JUP'?7:0)
  const change=(quiet ? .0004:.028)*Math.sin(seed*.43)
  const start=value/(1+change)
  const raw=Array.from({length:85},(_,i)=>Math.sin(i*.18+seed)+.6*Math.cos(i*.35+seed*.8)+.4*Math.sin(i*1.12+seed)+.24*Math.sin(i*4.25+seed))
  const values=raw.map((n,i)=>start+(value-start)*i/84+(n-raw[0]*(1-i/84)-raw[84]*i/84)*value*(quiet ? .00013:.0045))
  return {values,start,change}
}
function paintMarket(preview){
  const detail=mode==='Token'
  if(detail)preview=selectedToken
  const {from,to}=drafts.Swap
  const symbol=preview||chartSymbol(),token=tokens.get(symbol)
  const pair=!preview&&stable(from)&&stable(to)
  const value=pair?price(from)/price(to):price(symbol)
  const labels=['1H','1D','1W','1M','3M','1Y']
  const {values,start,change}=marketSeries(symbol,marketPeriod,value,pair||stable(symbol))
  const low=Math.min(...values),high=Math.max(...values)
  const span=Math.max(high-low,detail?value*.006:0)
  const pos=i=>[5+350*i/84,50-80*(values[i]-(high+low)/2)/span]
  const path='M'+values.map((v,i)=>pos(i).join(' ')).join('L')
  const tone=change<0?'var(--vermillion)':'var(--viridian)'
  const other=from===symbol?to:from
  $('market').style.setProperty('--tone',tone)
  $('marketName').innerHTML=mark(symbol)+`<b>${pair?from+' / '+to:symbol}</b>`+(detail?'':preview?'<small>Preview</small>':!stable(from)&&!stable(to)?`<button id="otherChart">View ${other}</button>`:'')
  if($('otherChart'))$('otherChart').onclick=()=>{chosenChart=other;paintMarket()}
  $('mLine').setAttribute('d',path)
  $('mArea').setAttribute('d',path+'L355 100H5Z')
  $('ranges').innerHTML=labels.map((l,i)=>`<button aria-pressed="${marketPeriod===i}">${l}</button>`).join('')
  $('ranges').onclick=e=>{if(e.target.tagName==='BUTTON'){marketPeriod=labels.indexOf(e.target.textContent);paintMarket()}}
  let index=84
  const svg=$('mGraph')
  function read(i){
    index=Math.max(0,Math.min(84,i))
    const [x,y]=pos(index),v=values[index],delta=(v/start-1)*100
    $('mDot').setAttribute('cx',x);$('mDot').setAttribute('cy',y)
    $('mCursor').setAttribute('d',index===84?'':`M${x} 0V100`)
    $('mPrice').textContent=pair?v.toFixed(5):detail&&stable(symbol)?'$'+v.toFixed(5):moneyPrice(v)
    $('mChange').textContent=(delta>=0?'+':'')+delta.toFixed(2)+'%'
    $('mChange').style.color=delta>=0?'var(--viridian)':'var(--vermillion)'
    const t=new Date(Date.now()-(84-index)/84*[1,24,168,720,2160,8760][marketPeriod]*3600000)
    $('mTime').textContent=index===84?labels[marketPeriod]:t.toLocaleString('en-US',marketPeriod<2?{hour:'numeric',minute:'2-digit'}:{month:'short',day:'numeric'})
    svg.setAttribute('aria-valuenow',index)
    svg.setAttribute('aria-valuetext',symbol+' '+$('mTime').textContent+' '+$('mPrice').textContent)
  }
  function scrub(e){const r=svg.getBoundingClientRect();read(Math.round(84*(e.clientX-r.left)/r.width))}
  svg.onpointerdown=e=>{svg.setPointerCapture(e.pointerId);scrub(e)}
  svg.onpointermove=e=>{if(svg.hasPointerCapture(e.pointerId))scrub(e)}
  svg.onblur=svg.onlostpointercapture=()=>read(84)
  svg.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();read(index+(e.key==='ArrowLeft'?-1:1))}}
  read(84)
}
function syncMarket(){
  const visible=(mode==='Swap'||mode==='Token')&&level>0
  $('phone').classList.toggle('swapping',level>0)
  if(visible!==swapVisible){
    if(visible)savedScroll=$('portfolio').scrollTop
    swapVisible=visible
    $('portfolio').hidden=visible
    $('market').hidden=!visible
    if(visible){paintMarket();if(mode==='Swap')refreshSwap()}
    else $('portfolio').scrollTop=savedScroll
  }
}
function resizeSwap(){
  if(drag||!level)return
  if(searching){
    const available=$('phone').clientHeight-($('letterKeys')?.offsetHeight||0)
    const phone=$('phone')
    phone.classList.toggle('tightSearch',available<searchTrayHeight+55)
    phone.classList.toggle('shortSearch',available<searchTrayHeight)
  }
  const room=$('workspace').clientHeight
  const compact=editing&&!searching
  const target=$('form').offsetHeight+(compact?31:75)
  const h=level===2&&!compact?room:Math.min(room, target)
  $('phone').style.setProperty('--open',Math.max(0,h-(compact?31:105))+'px')
  $('market').classList.toggle('covered',searching&&room-h<44)
  $('market').classList.toggle('short',room-h<187)
  $('market').classList.toggle('tiny',room-h<89)
}
function setEditing(on){
  editing=on
  grip.setAttribute('aria-label',on?'Dismiss keypad':level?'Collapse wallet actions':'Expand wallet actions')
  grip.setAttribute('aria-controls',on?'pad':'body')
  if(on)grip.removeAttribute('aria-expanded')
  else grip.setAttribute('aria-expanded',!!level)
  $('phone').classList.toggle('typing',on)
  if(!on){
    cancelRepeat();if(document.activeElement===$('qty'))$('qty').blur()}
  if($('pad'))$('pad').inert=!on
  resizeSwap()
}
function exitInput(){
  if(searching){endSearch();return true}
  if(picking){closePicker();return true}
  if(editing){setEditing(false);return true}
  return false
}

// The real Pay/Receive button travels above the scrolling grid, so it can
// cross the search strip without clipping or duplicating focus targets.
function animatePicker(panel,side,symbol,opening){
  const token=$(side),grid=panel.querySelector('#results')
  const pill=grid.querySelector(`[data-asset="${symbol}"]`)
  const still=reduced()
  const fade=panel.animate(opening?[{opacity:0},{opacity:1}]:[{opacity:1},{opacity:0}],
    {duration:still?130:opening?110:160,delay:still||opening?0:160,easing:'ease-in-out'})
  if(!opening)fade.onfinish=()=>panel.remove()
  if(still)return

  for(const b of document.querySelectorAll('.swap .token'))b.getAnimations().forEach(a=>a.cancel())
  const bounds=grid.getBoundingClientRect()
  const target=pill?.getBoundingClientRect()
  const home=token.getBoundingClientRect()
  const duration=opening?440:390
  const ease='cubic-bezier(.26,.56,.26,1)'
  if(target&&target.bottom>bounds.top&&target.top<bounds.bottom){
    const dx=target.left-home.left+(target.width-home.width)/2
    const dy=target.top-home.top+(target.height-home.height)/2
    const dock=`translate(${dx}px,${dy}px) scale(${target.width/home.width},${target.height/home.height})`
    const path=[
      {transform:'none',opacity:1},
      {transform:`translate(${dx*.55}px,${dy*.55-12}px) scale(.96)`,opacity:1,offset:.45},
      {transform:dock,opacity:1,offset:.8,borderColor:'var(--gold)',color:'var(--gold)'},
      {transform:dock,opacity:0}
    ]
    if(!opening)path.reverse().forEach(frame=>{if(frame.offset!=null)frame.offset=1-frame.offset})
    token.animate(path.map(frame=>({...frame,zIndex:5})),{duration,easing:ease})
    pill.animate(opening?[{opacity:0,offset:0},{opacity:0,offset:.56},{opacity:1}]:[{opacity:1},{opacity:0,offset:.18},{opacity:0}],
      {duration})
  }
  const visible=Array.from(grid.querySelectorAll('[data-asset]')).filter(el=>{
    const box=el.getBoundingClientRect()
    return el!==pill&&box.bottom>bounds.top&&box.top<bounds.bottom
  })
  visible.forEach((el,i)=>{
    const box=el.getBoundingClientRect()
    const x=(home.left-box.left)*.28,y=(home.top-box.top)*.35
    const tucked={opacity:0,transform:`translate(${x}px,${y}px) scale(.68)`}
    const fitted={opacity:1,transform:'none'}
    el.animate(opening?[tucked,{opacity:1,transform:'scale(1.035)',offset:.77},fitted]:[fitted,tucked],
      {duration:opening?305:185,delay:opening?85+i*18:i*7,easing:ease,fill:'backwards'})
  })
  panel.querySelector('.pillTools').animate(
    [{opacity:0,transform:'translateY(-12px)'},{opacity:1,transform:'none'}],
    {duration:opening?240:140,delay:opening?90:0,fill:'backwards',direction:opening?'normal':'reverse',easing:ease})
}


// Touch devices use their native keyboard. The desktop phone preview has
// working keys so the same layout can be explored with a mouse.
function previewKeys(input){
  const keys=document.createElement('div')
  keys.id='letterKeys'
  $('phone').append(keys)
  function render(numbers){
    const rows=numbers?['1234567890','-/:;()$&@','.,?!_']:['QWERTYUIOP','ASDFGHJKL','ZXCVBNM']
    keys.replaceChildren()
    for(const letters of [...rows,'']){
      const row=document.createElement('div')
      keys.append(row)
      const labels=letters?[...letters]:[numbers?'ABC':'123','Space','⌫','Done']
      for(const label of labels){
        const key=document.createElement('button')
        key.textContent=label
        if(!letters)key.className=label==='Space'?'wide space':'wide'
        key.onpointerdown=e=>e.preventDefault()
        key.onclick=()=>{
          if(label==='Done')return endSearch()
          if(label==='123'||label==='ABC')return render(!numbers)
          const del=label==='⌫',a=input.selectionStart,b=input.selectionEnd
          input.setRangeText(del?'':label==='Space'?' ':label,del&&a===b?Math.max(0,a-1):a,b,'end')
          input.dispatchEvent(new Event('input'))
        }
        row.append(key)
      }
    }
  }
  render(false)
}
let searching=false,searchTrayHeight=0
function fitSearch(){
  const vv=window.visualViewport
  if(vv&&vv.scale===1)$('phone').style.setProperty('--visibleRoom',vv.height+'px')
  resizeSwap()
}
function startSearch(){
  if(searching)return
  searching=true
  const phone=$('phone')
  // Freeze the picker before a mobile keyboard changes viewport breakpoints.
  phone.style.setProperty('--pairHeight',document.querySelector('.pair.swap').offsetHeight+'px')
  phone.style.setProperty('--pickerTail',($('catalog').offsetHeight-document.querySelector('.pair.swap').offsetHeight)+'px')
  phone.classList.remove('typing')
  phone.style.setProperty('--quoteHeight',$('facts').offsetHeight+'px')
  phone.style.setProperty('--confirmHeight',$('hold').offsetHeight+'px')
  phone.classList.add('searching')
  searchTrayHeight=$('form').offsetHeight+75
  grip.setAttribute('aria-label','Dismiss search keyboard')
  if(matchMedia('(pointer:fine)').matches&&!navigator.maxTouchPoints)previewKeys($('search'))
  window.visualViewport?.addEventListener('resize',fitSearch)
  fitSearch()
}
function endSearch(){
  if(!searching)return
  searching=false
  window.visualViewport?.removeEventListener('resize',fitSearch)
  $('search').blur()
  $('letterKeys')?.remove()
  $('phone').classList.remove('searching','tightSearch','shortSearch')
  $('phone').classList.toggle('typing',editing)
  grip.setAttribute('aria-label','Cancel asset selection')
  resizeSwap()
}

function closePicker(symbol){
  endSearch()
  grip.setAttribute('aria-label',editing?'Dismiss keypad':'Collapse wallet actions')
  const side=picking,d=drafts[mode]
  const panel=$('catalog'),results=$('results'),scroll=results.scrollTop
  results.cleanup()
  resetPreview();picking=''
  panel.remove()
  document.querySelectorAll('#form [data-locked]').forEach(el=>{
    el.inert=false
    delete el.dataset.locked
  })
  if(symbol&&symbol!==d[side]){
    const resume=editing
    if(mode!=='Swap'){
      d[side]=symbol;d.reverseDraft=null
      if(side==='from')d.qty='0'
    }else if(side==='from')changePay(symbol)
    else {d.to=symbol;d.reverseDraft=null}
    chosenChart=''
    form()
    if(resume)setEditing(true)
  }
  $(side).focus({preventScroll:true})
  // Keep the outgoing grid at its scroll position over the newly quoted pair.
  panel.inert=true
  panel.classList.add('leaving')
  document.querySelector('.pair.swap').append(panel)
  results.scrollTop=scroll
  animatePicker(panel,side,d[side],false)
}
function tokenBrowser(side,draw){
  stopHold();cancelRepeat()
  picking=side
  grip.setAttribute('aria-label','Cancel asset selection')
  const pair=document.querySelector('.pair.swap')
  pair.querySelector('.leaving')?.remove()
  for(const el of [...pair.children,$('track'),$('facts'),$('pad'),$('hold')]){
    if(!el.inert){el.inert=true;el.dataset.locked=''}
  }
  const label=mode==='Move'?(side==='from'?'From':'To'):mode==='Send'?'Send':side==='from'?'Pay with':'Receive'
  pair.insertAdjacentHTML('beforeend',`<section id="catalog" aria-label="${label}">
    <div class="pillTools">
      <strong>${label}</strong>
      <label class="assetSearch"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" id="search" placeholder="${mode==='Move'?'Search app or token':'Search tokens or mint'}" aria-label="${mode==='Move'?'Search app or token':'Search by name, symbol or mint'}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"></label>
      <button id="cancelPick" aria-label="Cancel asset selection">×</button>
    </div><div id="results"></div></section>`)
  $('cancelPick').onclick=()=>closePicker()
  const results=$('results')
  let pending,active=false,down,ignore=false
  function preview(s){
    if(!s||!down||s===down.symbol)return
    down.symbol=s
    results.querySelector('.preview')?.classList.remove('preview')
    results.querySelector('[data-asset="'+s+'"]')?.classList.add('preview')
    paintMarket(s)
  }
  resetPreview=()=>{
    clearTimeout(pending)
    if(active){
      results.querySelector('.preview')?.classList.remove('preview')
      paintMarket()
    }
    active=false;down=null
  }
  results.onpointerdown=e=>{
    const row=e.target.closest('[data-asset]')
    ignore=false
    if(mode!=='Swap'||!row||!e.isPrimary||e.button)return
    down={x:e.clientX,y:e.clientY}
    pending=setTimeout(()=>{
      active=ignore=true
      row.setPointerCapture(e.pointerId)
      preview(row.dataset.asset)
    },330)
  }
  results.onpointermove=e=>{
    if(!down)return
    if(!active&&Math.hypot(down.x-e.clientX,down.y-e.clientY)>7)return resetPreview()
    if(active)preview(document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-asset]')?.dataset.asset)
  }
  results.ontouchmove=e=>{if(active&&e.cancelable)e.preventDefault()}
  results.oncontextmenu=e=>e.preventDefault()
  results.onpointerup=results.onpointercancel=resetPreview
  results.addEventListener('click',e=>{if(ignore&&e.detail){e.stopImmediatePropagation();ignore=false}},{capture:true})
  const cue=()=>results.classList.toggle('moreBelow',results.scrollHeight-results.scrollTop>results.clientHeight+2)
  results.onscroll=()=>{
    if(results.scrollHeight-results.scrollTop-results.clientHeight<90)results.querySelector('#more')?.click()
    cue()
  }
  results.addEventListener('click',()=>requestAnimationFrame(cue))
  const gridObserver=new ResizeObserver(cue)
  gridObserver.observe(results)
  results.cleanup=()=>gridObserver.disconnect()
  const update=()=>{resetPreview();draw($('search').value.trim());results.scrollTop=0;cue()}
  $('search').oninput=update
  $('search').onfocus=startSearch
  $('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();endSearch()}}
  update()
  const current=results.querySelector('[aria-pressed="true"]')
  ;(current||$('cancelPick')).focus({preventScroll:true})
  animatePicker($('catalog'),side,drafts[mode][side],true)
}

const stops=[25,50,75,100]
function swapStretch(){
  return `<div class="stretch compareTrack pinned" id="track">
    <div id="fill"><b id="percent"></b><div class="landmarks ink" aria-hidden="true">${stops.map(n=>`<span style="--stop:${n/100}">${n===100?'Max':n}</span>`).join('')}</div></div>
    <input type="range" min="0" max="100" step="1" id="share" aria-label="Percentage of spendable balance">
    <div class="landmarks">${stops.map(n=>`<button type="button" data-stop="${n}" aria-label="${n===100?'Max':n+'%'}" style="--stop:${n/100}">${n===100?'Max':n}</button>`).join('')}</div>
    <span class="endpoint" aria-hidden="true">100%</span>
  </div>`
}
function bindStretch(share,d,getMax,update,project){
  const track=$('track'),marks=track.querySelector('.landmarks:not(.ink)')
  function select(p){
    const max=getMax()
    if(!max)return
    share.value=p
    d.qty=decimal(max*p/100)
    update('slide')
  }
  share.oninput=()=>select(+share.value)
  share.onchange=()=>project(true)
  marks.onclick=e=>{
    if(!e.detail&&e.target.dataset.stop){select(+e.target.dataset.stop);project(true)}
  }
  let gesture
  track.onpointerdown=e=>{
    if(!getMax()||!e.isPrimary||e.button||gesture)return
    e.preventDefault()
    stopHold()
    const rect=track.getBoundingClientRect()
    const span=rect.width-104
    gesture={id:e.pointerId,x:e.clientX,origin:rect.left+76,span,start:+share.value,qty:d.qty,
      target:e.target.dataset.stop,dragged:false}
    track.setPointerCapture(e.pointerId)
    track.classList.add('tracking')
  }
  function at(x){
    const {origin,span}=gesture
    const p=Math.round(100*(x-origin)/span)
    return stops.find(n=>Math.abs(n-p)<=2)??Math.min(100,Math.max(0,p))
  }
  track.onpointermove=e=>{
    if(e.pointerId!==gesture?.id)return
    const g=gesture
    if(!g.dragged&&Math.abs(e.clientX-g.x)<3)return
    g.dragged=true
    const p=at(e.clientX)
    if(p!==+share.value||d.qty===g.qty)select(p)
  }
  track.onlostpointercapture=track.onpointercancel=track.onpointerup=e=>{
    if(e.pointerId!==gesture?.id)return
    const g=gesture
    track.classList.remove('tracking')
    if(e.type!=='pointerup'){
      d.qty=g.qty;update()
    }else{
      const tappedStop=!g.dragged&&g.target
      if(tappedStop)select(+g.target)
      else if(g.dragged||Math.abs(e.clientX-g.origin-g.start*g.span/100)>12)select(at(e.clientX))
      project(true)
    }
    gesture=null
  }
}
function showShare(n,max,share,sliding){
  share.disabled=!max
  $('track').querySelector('.landmarks:not(.ink)').inert=!max
  const exact=sliding?+share.value:max?100*n/max:0
  const bounded=Math.min(100,exact),rounded=Math.round(bounded)
  const near=Math.abs(exact-rounded)>.000001
  const label=!max?'0%':exact>100?'Over':exact>0&&exact<1?'<1%':exact<100&&rounded===100?'>99%':(near?'≈':'')+rounded+'%'
  share.value=rounded
  share.setAttribute('aria-valuetext',label==='Over'?'Above available balance':label)
  $('fill').style.setProperty('--p',bounded/100)
  $('percent').textContent=label
  const track=$('track')
  track.classList.toggle('nearStop',stops.some(s=>Math.abs(s-bounded)<10))
  track.classList.toggle('nearEnd',bounded>76)
  for(const b of track.querySelectorAll('[data-stop]')){
    const selected=!near&&rounded===+b.dataset.stop&&exact<=100
    b.setAttribute('aria-pressed',selected)
    track.querySelector('.ink').children[stops.indexOf(+b.dataset.stop)].classList.toggle('selected',selected)
  }
}

function transactionForm(){
  const d=drafts[mode],move=mode==='Move',send=mode==='Send'
  const rate=move?moveRate:price
  const balance=id=>move?endpoint(id).cash:balances[id]||0
  const unit=id=>move?endpoint(id).unit:id
  const capsule=id=>move?moveLabel(id):mark(id)+id+icon('chevron')
  let replaceOnKey=false,max=balance(d.from),ratio=send?1:rate(d.from)/rate(d.to)
  let fiat=false,projection,repeat,notice
  let canFlip=!stable(unit(d.from))&&unit(d.from)!=='pUSD'
  function row(pay){
    if(send&&!pay)return `<div class="swapRow recipient"><label><span id="pasteStatus" role="status">To</span><input id="address" aria-label="Solana recipient" placeholder="Paste a Solana address" autocomplete="off" autocapitalize="off" spellcheck="false"></label><button id="paste" class="preset">Paste</button></div>`
    const s=pay?d.from:d.to
    return `<div class="swapRow">
      <div class="amountBox"><small id="${pay?'payLabel':'receiveLabel'}">${pay?'Pay':move?'To':'Receive'}</small>
      <div class="digits"><span class="rolling" id="${pay?'payRoll':'out'}"></span>${pay?'<input id="qty" aria-label="Pay amount" inputmode="none" autocomplete="off" type="text" maxlength="17">':''}</div>
      ${pay?'<button class="equivalent" id="convert"></button>':'<small class="equivalent" id="usdOut"></small>'}</div>
      <div class="assetBox"><button class="token" id="${pay?'from':'to'}" aria-label="${pay?'Pay with':'Receive'} ${s}">${capsule(s)}</button>
      <small id="${pay?'beforePay':'beforeReceive'}"></small></div>
    </div>`
  }
  const keys=['1','2','3','4','5','6','7','8','9','.','0','⌫']
  $('form').innerHTML=`<div id="swapTitle" class="split"><h2>${mode}</h2>
    <button class="link" id="back">Close</button></div>
    <div class="pair swap ${mode.toLowerCase()}Panel">${row(true)}<div class="exchangeLine" aria-hidden="true"></div>
    <button id="flip" ${send?'hidden':''} aria-label="Reverse pair">
      <svg class="pivot" viewBox="0 0 24 24"><path d="M3 8h17l-5-5M21 16H4l5 5"/></svg>
    </button>${row(false)}</div>
    ${swapStretch()}<button id="facts"></button>
    <div id="pad" inert>${keys.map(k=>`<button ${k==='⌫'?'aria-label="Backspace"':''}>${k}</button>`).join('')}</div>
    <button id="hold" class="primary hold"><strong id="intent"></strong><small id="terms"></small><span class="lit" aria-hidden="true"><strong id="litIntent"></strong><small id="litTerms"></small></span></button>`
  const input=$('qty'),share=$('share'),button=$('hold')
  const display=()=>fiat?decimal(+d.qty*rate(d.from),2):d.qty
  const balanceText=(s,n,after)=>hidden?'••••':units(n)+(after?' → '+units(n+after):s===d.from?' available':' balance')
  function project(show){
    const n=Number(d.qty),valid=show&&n>0&&n<=max
    $('beforePay').textContent=balanceText(d.from,max,valid?-n:0)
    $('beforePay').classList.toggle('projected',!!valid)
    if(send)return
    $('beforeReceive').textContent=balanceText(d.to,balance(d.to),valid?n*ratio:0)
    $('beforeReceive').classList.toggle('projected',!!valid)
  }
  clearProjection=()=>{clearTimeout(projection);clearTimeout(notice)}
  function update(source=''){
    if(source==='slide'||source==='type'){d.reverseDraft=null;replaceOnKey=false}
    clearProjection()
    stopHold()
    button.classList.remove('success')
    const n=Number(d.qty),out=n*ratio,valid=n>0&&n<=max&&out*.995>=.000001
    showShare(n,max,share,source==='slide')
    if(source!=='type')input.value=display()
    const [whole,fraction]=input.value.split('.')
    const formatted=Number(whole||0).toLocaleString('en-US')+(fraction===undefined?'':'.'+fraction)
    roll($('payRoll'),(fiat?'$':'')+(!editing&&!n?'0.00':formatted))
    if(!send)roll($('out'),out>0?decimal(out):n?'—':'0.00')
    $('convert').textContent=(fiat?units(n)+' '+unit(d.from):money(n*rate(d.from)))+(canFlip?' ⇅':'')
    if(!send)$('usdOut').textContent=money(out*rate(d.to))
    $('payLabel').textContent=fiat?'In USD':move?'From':send?'Send':'Pay'
    project(false)
    if(valid&&source!=='slide')projection=setTimeout(()=>project(true),360)
    button.disabled=(!!n&&!valid)||(send&&!!n&&!d.address.trim())
    button.classList.toggle('empty',!n)
    $('intent').textContent=n>max?'Insufficient '+unit(d.from):!n?'Enter an amount':!valid?'Amount too small':send&&!d.address.trim()?'Enter a recipient':'Hold to '+mode.toLowerCase()
    $('terms').textContent=n>max&&!hidden?units(n-max)+' '+unit(d.from)+' short':
      !valid?hidden?'Demo only':units(max)+' '+unit(d.from)+' available':
      move?units(out)+' '+unit(d.to)+' → '+endpoint(d.to).place+' · Demo':
      send?d.address.trim()?'To '+d.address.trim():'Solana only':
      'Min '+units(Math.floor(out*995000)/1000000)+' '+d.to+' · $0.01 fee'
    $('litIntent').textContent=$('intent').textContent
    $('litTerms').textContent=$('terms').textContent
  }
  function startEntry(){
    if(editing)return
    replaceOnKey=false
    setEditing(true)
    input.focus({preventScroll:true})
    input.setSelectionRange(input.value.length,input.value.length)
    update()
  }
  function typed(text){
    const places=fiat?2:6
    if(!new RegExp('^\\d{0,10}(?:\\.\\d{0,'+places+'})?$').test(text))return false
    text=text.replace(/^0+(?=\d)/,'')
    if(text.startsWith('.'))text='0'+text
    input.value=text
    d.qty=fiat?decimal(Math.floor((Number(text)||0)/rate(d.from)*1e6)/1e6):text||'0'
    update('type')
    return true
  }
  function press(k){
    const v=replaceOnKey?'':input.value
    if(k==='⌫')typed(v.slice(0,-1))
    else typed(v+k)
  }
  input.onfocus=startEntry
  input.onclick=startEntry
  input.oninput=()=>{
    const cursor=input.selectionStart
    if(!typed(input.value))input.value=display()
    input.setSelectionRange(cursor,cursor)
  }
  input.onpaste=e=>{
    const v=e.clipboardData.getData('text').trim()
    e.preventDefault()
    if(!(/^\$?(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d*)?$/.test(v)&&typed(v.replace(/[$,]/g,''))))
      $('terms').textContent='Check the pasted number'
  }
  input.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();exitInput()}
    if(!e.ctrlKey&&!e.metaKey&&/^[0-9.]$/.test(e.key)){e.preventDefault();press(e.key)}
    if(e.key==='Backspace'){e.preventDefault();press('⌫')}
  }
  cancelRepeat=()=>{clearTimeout(repeat);clearInterval(repeat)}
  for(const key of $('pad').children){
    const k=key.textContent
    key.onpointerdown=e=>{
      if(e.button||!e.isPrimary)return
      e.preventDefault();key.setPointerCapture(e.pointerId)
      press(k)
      if(k==='⌫')repeat=setTimeout(()=>{repeat=setInterval(()=>press(k),85)},400)
    }
    key.onpointerup=key.onpointercancel=key.onlostpointercapture=cancelRepeat
    key.onclick=e=>{if(!e.detail)press(k)}
  }
  $('convert').onclick=()=>{
    replaceOnKey=false
    fiat=!fiat
    input.value=display()
    input.setAttribute('aria-label',fiat?'Pay amount in dollars':'Pay amount')
    startEntry();update();input.focus({preventScroll:true})
    if(!reduced())$('payRoll').animate([{transform:'translateY(12px)',opacity:.35},{transform:'none',opacity:1}],{duration:190})
  }
  bindStretch(share,d,()=>max,update,project)
  $('back').onclick=()=>{if(!exitInput())settle(0)}
  const choose=move?moveOptions:chooseToken
  $('from').onclick=()=>choose('from')
  if(send){
    const address=$('address')
    address.value=d.address
    address.onfocus=()=>setEditing(false)
    const status=$('pasteStatus')
    address.oninput=()=>{status.textContent='To';d.address=address.value;update()}
    $('paste').onclick=async()=>{
      const previous=address.value
      let text
      try{text=(await navigator.clipboard.readText()).trim()}catch{}
      if(!address.isConnected||address.value!==previous||!level||picking||button.classList.contains('success'))return
      if(!text){
        status.textContent=text===''?'Clipboard is empty':'Paste directly into this field'
        address.focus({preventScroll:true})
        return
      }
      address.value=text
      address.oninput()
    }
  }else $('to').onclick=()=>choose('to')

  const flip=$('flip')
  flip.onpointerdown=e=>e.preventDefault()
  function pairLabels(){
    $('facts').innerHTML=send?'Solana · '+d.from:move?moveRoute(d).label+' '+icon('chevron'):`1 ${d.from} ≈ ${decimal(ratio,8)} ${d.to} ${icon('chevron')}`
    flip.disabled=move&&(!balance(d.to)||!moveApps[d.from]&&!['USDC','SOL','Polygon'].includes(d.from))
    if(move)for(const side of ['from','to'])$(side).setAttribute('aria-label',(side==='from'?'From ':'To ')+endpoint(d[side]).place+' '+unit(d[side]))
    input.setAttribute('aria-label',fiat?'Pay amount in dollars':'Pay amount')
    $('convert').disabled=!canFlip
    $('convert').setAttribute('aria-label',canFlip?'Switch token and dollar entry':'Dollar equivalent')
  }
  pairLabels()
  function exchangeCapsules(){
    const buttons=[$('from'),$('to')]
    const start=buttons.map(b=>b.getBoundingClientRect()).reverse()
    for(const [i,b] of buttons.entries()){
      b.getAnimations().forEach(a=>a.cancel())
      const symbol=i?d.to:d.from
      b.innerHTML=capsule(symbol)
      if(!move)b.setAttribute('aria-label',(i?'Receive ':'Pay with ')+symbol)
    }
    if(reduced())return
    for(const [i,b] of buttons.entries()){
      const finish=b.getBoundingClientRect()
      const x=start[i].left-finish.left,y=start[i].top-finish.top
      b.animate([
        {transform:`translate(${x}px,${y}px)`},
        {transform:`translate(${i?5:-62}px,${y*.5}px) scale(.86)`,offset:.5},
        {transform:'none'}
      ],{duration:370,easing:'cubic-bezier(.35,0,.18,1)'})
    }
    const moving=flip.querySelector('.pivot')
    const angle=90
    moving.getAnimations().forEach(a=>a.cancel())
    moving.animate([{transform:`rotate(${angle-180}deg)`},{transform:`rotate(${angle}deg)`}],{duration:380,easing:'cubic-bezier(.2,.7,.2,1)'})

  }
  flip.onclick=()=>{
    if($('track').classList.contains('tracking'))return
    stopHold();cancelRepeat()
    const prior=d.reverseDraft
    const symbol=chartSymbol()
    const receive=$('out').dataset.value
    const restore=prior&&prior.from===d.to&&prior.to===d.from
    const next=restore?prior.qty:Number(receive)>0?receive:'0'
    d.reverseDraft={from:d.from,to:d.to,qty:d.qty,fiat}
    ;[d.from,d.to]=[d.to,d.from]
    d.qty=next
    max=balance(d.from)
    ratio=rate(d.from)/rate(d.to)
    canFlip=!stable(unit(d.from))&&unit(d.from)!=='pUSD'
    fiat=canFlip&&(restore?prior.fiat:fiat)
    if(!move)chosenChart=symbol
    pairLabels()
    exchangeCapsules()
    update('reverse')
    if(!move&&stable(d.from)&&stable(d.to))paintMarket()
    if(editing){
      input.focus({preventScroll:true})
      input.setSelectionRange(input.value.length,input.value.length)
      replaceOnKey=true
    }
  }

  if(send)$('facts').disabled=true
  $('facts').onclick=()=>{
    stopHold()
    if(move)return showRoute(d)
    $('title').textContent='Swap details'
    $('sheet').innerHTML=detail('Pay',units(+d.qty)+' '+d.from)+detail('Estimated receipt',units(+d.qty*ratio)+' '+d.to)+detail('Sample slippage','0.5%')+detail('Network fee','$0.01')+'<p>Static sample rates. No real funds move.</p>'
    document.querySelector('dialog').showModal()
  }
  refreshSwap=()=>{if(input.isConnected)update()}
  button.onclick=()=>{if(!+d.qty)startEntry()}
  update()
  hold(()=>{
    const n=+d.qty
    if(!n)return
    if(move||send){
      recordActivity(move?moveEvent(d.from,d.to,n):{
        kind:'Transfers',title:'Sent '+d.from,app:'Solana',logo:d.from,value:'−'+units(n)+' '+d.from,
        details:[['Recipient',d.address],['Network','Solana'],['Sent',units(n)+' '+d.from]]
      })
      d.qty='0';d.reverseDraft=null
      setEditing(false);form()
      const result=$('hold')
      result.classList.add('success')
      $('intent').textContent='✓ '+mode+' simulated'
      $('terms').textContent='No funds moved'
      setTimeout(()=>{if(result.isConnected&&result.classList.contains('success'))refreshSwap()},3000)
      return
    }
    const received=n*ratio
    balances[d.from]=+(max-n).toFixed(6)
    balances[d.to]=+((balances[d.to]||0)+received).toFixed(6)
    updateSolanaHolding()
    recordActivity(swapEvent(d.from,d.to,n,received))
    d.reverseDraft=null;d.qty='0';list();setEditing(false);form()
    const result=$('hold')
    result.classList.add('success')
    $('intent').textContent='✓ Received '+units(received)+' '+d.to
    $('terms').textContent='Swap simulated · No real funds moved'
    setTimeout(()=>{if(result.isConnected&&result.classList.contains('success'))refreshSwap()},3000)
  })
  if(level){if(mode==='Swap')paintMarket();resizeSwap()}
}

document.addEventListener('pointerdown',e=>{
  if(editing&&!picking&&e.target.closest('#market'))setEditing(false)
})

// Preserve the marker's shape as the tray changes the chart aspect ratio.
new ResizeObserver(([entry])=>{
  const {width,height}=entry.contentRect
  if(width&&height)$('mDot').setAttribute('ry',5*width/360*100/height)
}).observe(document.getElementById('mGraph'))
