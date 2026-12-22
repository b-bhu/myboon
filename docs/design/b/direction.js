// Shared by the gallery and Phoenix. All depth and fills are illustrative.
function renderDirectionTicket(root,options={}){
  const {symbol='SOL',mid=150,step=.05,max=20,isolatedOnly=false,checkSize}=options
  const digits=Math.max(0,Math.ceil(-Math.log10(step)))
  const round=n=>Number((Math.round(n/step)*step).toFixed(digits))
  const quote=i=>Number((mid+i*step).toFixed(digits))
  const usd=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})
  const tickLimit=options.tickLimit??60
  const tickIndex=value=>(Number(value)-mid)/step
  const unit=Number((150/mid).toPrecision(2))
  const $ = s => root.querySelector(s)
  const pair = (id,a,b) => '<div class="pair" id="'+id+'"><button aria-pressed="true">'+a+'</button><button aria-pressed="false">'+b+'</button></div>'
  root.innerHTML = `<style>
    *{box-sizing:border-box}
    :host{display:block;color:var(--bone);font:14px/1.3 var(--sans);font-variant-numeric:tabular-nums}
    main{display:grid;gap:7px;--accent:var(--viridian);--red:#ff8196}
    main.short{--accent:var(--red)}
    input,button{min-width:0;font:inherit;color:inherit;border:0;background:none;padding:0}
    button{cursor:pointer;min-height:38px;font-weight:650;touch-action:manipulation}
    :focus-visible{outline:2px solid var(--gold);outline-offset:-2px}
    .row,.pair{display:flex;justify-content:space-between;align-items:center;gap:6px}
    .pair{flex:1;border-radius:25px;background:var(--walletCore);padding:2px;gap:0}
    .pair button{flex:1;min-height:29px;border-radius:23px;font-size:12px;color:var(--dim);transition:background .22s,color .22s}
    .pair [aria-pressed=true]{background:var(--lift);color:var(--gold)}
    #side button{font-size:15px;min-height:31px}
    #side [aria-pressed=true],#hold{background:var(--accent);color:var(--walletCore)}
    small,label{font-size:12px;color:var(--dim)}
    .quote{border-radius:18px;background:var(--walletCore);overflow:hidden}
    #edit{width:100%;text-align:left;padding:6px 12px;position:relative;isolation:isolate}
    #edit b{display:block;font:800 26px/1.1 Display,var(--sans);letter-spacing:-1px}
    #edit em{font:650 13px var(--sans);color:var(--gold)}
    #trace{position:absolute;right:0;height:100%;width:43%;z-index:-1;display:flex;flex-direction:column;justify-content:center;align-items:end;gap:2px;opacity:.18;transition:opacity .25s}
    #trace i{height:3px}
    .open #trace{opacity:0}
    .fold{display:grid;grid-template-rows:0fr;transition:grid-template-rows .35s cubic-bezier(.22,.8,.25,1)}
    .open .fold{grid-template-rows:1fr}
    .fold>div{overflow:hidden}
    #lens{position:relative;margin:0 12px;height:166px;overflow:hidden;touch-action:none;user-select:none;cursor:ns-resize;mask-image:linear-gradient(transparent,#000 14% 86%,transparent)}
    .axis{padding:0 12px 4px;font-size:11px;color:var(--dim)}
    #lens i{position:absolute;right:61px;left:52px;height:12px;display:flex;align-items:center;font:11px var(--mono);color:var(--dim)}
    #lens i:before{content:'';width:var(--bar);height:8px;border-radius:0 6px 6px 0;background:var(--tone);opacity:.56}
    #lens i:after{position:absolute;content:'';right:0;width:8px;height:1px;background:var(--faint)}
    #lens i.major:after{width:16px;background:var(--dim)}
    #lens span{position:absolute;left:-52px}
    #lens em{position:absolute;right:-61px;font-style:normal}
    #lens i.hot:before{opacity:1}
    #lens i.hot{color:var(--gold)}
    #lens:after{content:'';position:absolute;top:50%;left:52px;right:61px;border-top:2px solid var(--gold)}
    .exact{padding:7px 12px 12px}
    .exact button{width:40px;background:var(--lift);color:var(--gold);font-size:20px;border-radius:50%}
    .exact input{text-align:center;width:100%;font-size:18px;background:var(--ground);border-radius:12px;padding:9px;color:var(--gold)}
    #detail{text-align:center;display:block;margin:4px 0 10px}
    .amount,.protection{background:var(--walletCore);border-radius:15px;padding:5px 12px}
    .amount label,.exits label{flex:1;min-width:0}
    .amount div{text-align:right}
    #margin,#size{display:block;font:700 20px/1.35 var(--sans);color:var(--bone);width:100%}
    .protection{padding:0 12px}
    #protect{width:100%;min-height:33px;font-size:13px}
    #summary{color:var(--gold);font-size:12px;text-align:right}
    .exits{align-items:start;gap:8px;padding-bottom:6px}
    .exits span{gap:2px;margin:2px 0;border-radius:10px;background:var(--ground);padding:0 2px 0 8px;font-size:14px}
    .exits input{height:34px;font-size:16px;font-weight:650;width:100%;color:var(--bone)}
    .exits output{font-size:12px;color:var(--viridian)}
    .exits>div:last-child output,.exits input[aria-invalid=true]{color:var(--red)}
    #rail{--stretch-height:35px}
    .exits>div{flex:1;min-width:0}
    .exits button{color:var(--gold);background:var(--lift);border-radius:9px;min-height:30px;min-width:32px}
    .exits span:focus-within,.amount:focus-within{box-shadow:0 0 0 1px var(--gold)}
    .amount input:focus,.exits input:focus{outline:none}
    #pad{display:grid;grid-template-columns:repeat(3,1fr);gap:3px 7px}
    #pad button{font-size:25px;font-weight:530;line-height:1;height:clamp(33px,4.95dvh,46.5px);min-height:0;border-radius:13px;background:var(--surface2);user-select:none;touch-action:manipulation;-webkit-touch-callout:none}
    #pad button:active{background:var(--border);transform:scale(.94);color:var(--gold)}
    #pad button:last-child{font-size:21px;color:var(--gold)}
    #hidePad{color:var(--gold);min-height:26px;min-width:40px}
    #hidePad svg{display:block;margin:auto}
    .typing #hold,.typing #account,.typing .axis,.typing #lens,.typing #detail{display:none}
    .typing #pad{animation:keysIn .2s ease-out}
    @media(max-height:740px){
      main.typing{gap:4px}
      .typing #protect[aria-expanded=true],.typing #basis{display:none}
      .typing #protect[aria-expanded=true]+.fold{padding-top:5px}
    }
    @keyframes keysIn{from{opacity:0;transform:translateY(8px)}}
    #hold small{line-height:1.4}
    #hold{border-radius:30px;padding:10px 8px;background:linear-gradient(90deg,#ffffff69 var(--fill,0%),transparent 0),var(--accent);touch-action:none;user-select:none;font-size:16px}
    #hold small{display:block;color:inherit;margin-top:2px}
    #hold:disabled{background:var(--lift);color:var(--dim)}
    [hidden]{display:none!important}
    @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
  </style>
  <main>
    <div class="row"><b id="symbol"></b><small id="account">Demo · $1,000 free</small><button hidden id="hidePad" aria-label="Hide keypad"><svg width="24" height="23" viewBox="0 0 24 23" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="2" y="2" width="20" height="13" rx="3"/><path d="M6 6h.3m3.6 0h.3m3.6 0h.3m3.6 0h.3M8 11h8M9 19l3 2.5 3-2.5"/></svg></button></div>
    ${pair('side','↗ Long','↘ Short')}
    <div class="row">${pair('type','Limit','Market')}${pair('mode','Isolated','Cross')}</div>
    <div class="quote">
      <button id="edit" class="row" aria-expanded="false"><span><small id="label"></small><b id="price"></b></span><span id="trace"></span><em></em></button>
      <div class="fold" inert><div>
        <div class="row axis"><span>Price</span><span>vs mid · ${usd(mid)}</span></div>
        <div id="lens" role="slider" tabindex="0" aria-orientation="vertical" aria-label="Limit price" aria-valuemin="${quote(-tickLimit)}" aria-valuemax="${quote(tickLimit)}"></div>
        <small id="detail"></small>
        <div class="row exact"><button aria-label="Lower by one tick">−</button><input id="exact" inputmode="decimal" aria-label="Exact limit price"><button aria-label="Raise by one tick">+</button></div>
      </div></div>
    </div>
    <div class="amount row"><label><small>Margin · USDC</small><input id="margin" inputmode="decimal" maxlength="8" value="100"></label><div><small>Position size</small><b id="size"></b></div></div>
    <div class="row"><small>Leverage</small><small id="backing">Isolated margin</small></div>
    <div id="rail"></div>
    <div class="protection">
      <button id="protect" class="row" aria-expanded="false" aria-controls="exits"><span>TP / SL</span><span id="summary"></span></button>
      <div class="fold" inert><div>
        <small id="basis"></small>
        <div class="row exits" id="exits">
          <div><label for="tp">Take profit</label><span class="row"><input id="tp" maxlength="16"><button data-unit="tp">%</button></span><output for="tp"></output></div>
          <div><label for="sl">Stop loss</label><span class="row"><input id="sl" maxlength="16"><button data-unit="sl">%</button></span><output for="sl"></output></div>
        </div>
      </div></div>
    </div>
    <div id="pad" role="group" aria-label="Numeric keypad" hidden></div>
    <button id="hold"><span></span><small></small></button>
  </main>`
  const lens=$('#lens'), exact=$('#exact'), hold=$('#hold')
  let short=false,market=false,open=false,leverage=Math.min(5,max),anchor=-1,protecting=false
  const limits=[-1,1]
  $('#symbol').textContent=symbol+' / USDC'
  if(isolatedOnly){
    $('#mode button:last-child').disabled=true
    $('#mode button:last-child').style.opacity='.38'
    $('#backing').textContent='Isolated only'
  }
  const depth=i=>i?[1,4,2,6,10,3,8,2,5,1,7][Math.abs(i*7+(i<0?4:0))%11]:0
  const tone=i=>i>0?'var(--red)':'var(--viridian)'
  $('#trace').innerHTML=Array.from({length:13},(_,j)=>'<i style="width:'+depth(6-j)*10+'%;background:'+tone(6-j)+'"></i>').join('')
  const stop=bindBConfirm(hold,()=>!open&&!hold.disabled,()=>{
    $('#hold span').textContent='Simulated '+(short?'short':'long')+' ✓'
  })
  const dollars={tp:false,sl:false}
  const exitState={}
  function percentFor(entry,price,sign){
    const pct=Math.abs(price/entry-1)*100
    for(let d=2;d<=10;d++){
      const n=Number(pct.toFixed(d))
      if(n>0&&round(entry*(1+sign*n/100))===price)return String(n)
    }
    return String(+pct.toFixed(10))
  }
  for(const toggle of root.querySelectorAll('[data-unit]')){
    const id=toggle.dataset.unit,input=$('#'+id)
    toggle.onpointerdown=e=>e.preventDefault()
    toggle.onclick=()=>{
      const state=exitState[id]
      if(input.value&&state.valid){
        input.value=dollars[id]?state.percent:state.price.toFixed(digits)
      }else input.value=''
      dollars[id]=!dollars[id]
      paint()
      input.focus({preventScroll:true});input.select()
    }
  }
  function paint(){
    stop()
    const side=+short, direction=short?-1:1, tick=limits[side]
    const margin=Number($('#margin').value), total=margin*leverage
    const valid=/^\d*\.?\d{0,2}$/.test($('#margin').value)&&margin>0&&margin<=1000
    const fills=new Set()
    let rest=valid?total:0, units=0
    for(let j=1;rest>.00001&&j<=30;j++){
      const i=j*direction, taken=Math.min(rest/quote(i),depth(i)*unit)
      rest-=taken*quote(i);units+=taken;fills.add(i)
    }
    const entry=market?(units&&rest<.00001?total/units:0):quote(tick)
    const warning=valid&&(!entry?'Insufficient sample depth':checkSize?.(entry,total,leverage))
    const price=entry?usd(entry):'—'
    const crosses=tick*direction>=1
    $('main').classList.toggle('short',short)
    $('#label').textContent=market?'Estimated fill':tick===-direction?(short?'Limit · Best ask':'Limit · Best bid'):'Limit price'
    $('#price').textContent=price
    const lines={}
    if(!market)lines.limit={value:entry,label:'Limit '+price,low:quote(tick-60),high:quote(tick+60),
      increment:step,moveTo(value){set(tickIndex(value))}}
    $('#size').textContent=valid?'$'+total.toLocaleString('en-US',{maximumFractionDigits:2}):'—'
    const triggers=[]
    let invalidExit=false
    $('#basis').textContent='From '+(market?'est. fill ':'entry ')+price
    for(const id of ['tp','sl']){
      const input=$('#'+id),raw=input.value,sign=id==='tp'?direction:-direction
      const absolute=dollars[id],name=id==='tp'?'Take profit':'Stop loss'
      const switcher=$('[data-unit="'+id+'"]')
      switcher.textContent=absolute?'$':'%'
      switcher.setAttribute('aria-label',name+' · switch to '+(absolute?'percent':'price'))
      input.setAttribute('aria-label',name+(absolute?' price':' percent'))
      const trigger=absolute?round(Number(raw)):round(entry*(1+sign*Number(raw)/100))
      const offTick=absolute&&Math.abs(trigger-Number(raw))>step*1e-6
      const bad=!!raw&&(!/^(?:\d+|\d*\.\d+)$/.test(raw)||Number(raw)<=0||!entry||trigger<=0||(trigger-entry)*sign<=0||offTick)
      const percent=raw&&!bad?(absolute?percentFor(entry,trigger,sign):raw):''
      exitState[id]={price:trigger,percent,valid:!bad}
      input.setAttribute('aria-invalid',bad)
      invalidExit||=bad
      $('output[for='+id+']').textContent=!raw?'—':bad?(offTick?'Tick '+usd(step):absolute?(sign>0?'Above entry':'Below entry'):'Check %'):absolute?(sign>0?'+':'−')+percent+'%':usd(trigger)
      if(raw&&!bad){
        const label=id.toUpperCase()+' '+usd(trigger)
        triggers.push(label)
        lines[id]={value:trigger,label,sign,room:Math.abs(trigger-entry)*.25,increment:absolute?step:Math.max(step,entry/10000),moveTo(value){
          const next=round(value)
          const target=(next-entry)*sign>0?Math.max(step,next):round(entry)+sign*step
          input.value=absolute?target.toFixed(digits):percentFor(entry,target,sign)
          paint()
        }}
      }
    }
    options.onDraftChange?.(lines)
    $('#summary').textContent=protecting?'Done':invalidExit?'Check exits':triggers.join(' · ')||'Add +'
    $('#edit em').textContent=open?'Done':market?'Inspect ↗':'Edit ↗'
    $('#edit').setAttribute('aria-expanded',open)
    $('.quote').classList.toggle('open',open)
    $('.fold').inert=!open
    hold.disabled=open||!valid||invalidExit||!!warning
    $('#hold span').textContent=open?'Editing '+(market?'market':'limit')+' order':'Hold to '+(short?'Short':'Long')
    $('#hold small').textContent=!valid?'Enter $0.01–$1,000 margin':warning?warning:invalidExit?'Check TP / SL':market?'Market · Est. '+price:'Limit '+price+(crosses?' · May fill now':'')
    if(!open)return
    $('.exact').hidden=market
    lens.setAttribute('aria-disabled',market)
    lens.setAttribute('aria-valuenow',quote(anchor))
    lens.style.cursor=market?'default':'ns-resize'
    lens.style.touchAction=market?'pan-y':'none'
    $('#detail').textContent=market?'Sample fills · '+fills.size+' levels · before fees':(depth(tick)?Number((depth(tick)*unit).toPrecision(4))+' '+symbol+' at this level':'Midpoint')+' · '+usd(step)+' tick'
    let bars=''
    for(let i=anchor+7;i>=anchor-7;i--){
      const offset=i-anchor,major=!offset||Math.abs(offset)>1&&i%2===0
      const distance=(i>0?'+':'')+(100*(quote(i)/quote(0)-1)).toFixed(3)+'%'
      bars+='<i class="'+(major?'major ':'')+((market?fills.has(i):!offset)?'hot':'')+'" style="top:'+(77-offset*12)+'px;--bar:'+depth(i)*8+'%;--tone:'+tone(i)+'">'+(major?'<span>'+quote(i).toFixed(digits)+'</span><em>'+distance+'</em>':'')+'</i>'
    }
    lens.innerHTML=bars
  }
  function set(n){
    if(market)return
    anchor=limits[+short]=Math.max(-tickLimit,Math.min(tickLimit,Math.round(n)))
    exact.value=quote(anchor).toFixed(digits)
    exact.setCustomValidity('')
    paint()
  }
  function commit(){
    if(!open||market)return true
    const n=tickIndex(exact.value)
    if(!Number.isFinite(n)||Math.abs(n)>tickLimit||Math.abs(n-Math.round(n))>1e-6){
      exact.setCustomValidity('Use '+usd(quote(-tickLimit))+'–'+usd(quote(tickLimit))+' in '+usd(step)+' steps.')
      exact.reportValidity();return false
    }
    set(n);return true
  }
  function sync(){
    anchor=market?0:limits[+short]
    exact.value=quote(anchor).toFixed(digits)
    paint()
  }
  for(const id of ['side','type','mode']){
    const group=$('#'+id)
    Array.from(group.children).forEach((b,i)=>b.onclick=()=>{
      if(!commit())return
      for(const el of group.children)el.setAttribute('aria-pressed',el===b)
      if(id==='side')short=!!i
      if(id==='type')market=!!i
      if(id==='mode')$('#backing').textContent=i?'Initial margin · $1,000 shared':'Isolated margin'
      sync()
    })
  }
  function showExits(show){
    protecting=show
    $('.protection').classList.toggle('open',show)
    $('.protection .fold').inert=!show
    $('#protect').setAttribute('aria-expanded',show)
  }
  $('#protect').onclick=()=>{
    if(!commit())return
    open=false
    showExits(!protecting)
    sync()
  }
  $('#tp').oninput=$('#sl').oninput=paint
  $('#edit').onclick=()=>{if(commit()){showExits(false);open=!open;sync()}}
  exact.onfocus=()=>exact.select()
  exact.oninput=()=>{
    exact.setCustomValidity('')
    const n=tickIndex(exact.value)
    if(Math.abs(n)<=tickLimit&&Math.abs(n-Math.round(n))<1e-6){
      anchor=limits[+short]=Math.round(n)
      paint()
    }
  }
  exact.onkeydown=e=>{if(e.key==='Enter')$('#edit').click()}
  root.querySelectorAll('.exact button').forEach((b,i)=>b.onclick=()=>{if(commit())set(anchor+(i?1:-1))})
  let start
  lens.onpointerdown=e=>{
    if(market||!e.isPrimary||e.button)return
    lens.setPointerCapture(e.pointerId);start={tick:anchor,y:e.clientY}
  }
  lens.onpointermove=e=>{if(lens.hasPointerCapture(e.pointerId))set(start.tick+(e.clientY-start.y)/12)}
  lens.onpointerup=e=>{
    if(lens.hasPointerCapture(e.pointerId)&&Math.abs(e.clientY-start.y)<4)
      set(start.tick+(lens.getBoundingClientRect().top+83-e.clientY)/12)
  }
  lens.onkeydown=e=>{
    if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();set(anchor+(e.key==='ArrowUp'?1:-1))}
  }
  $('#margin').oninput=paint
  mountBStretch($('#rail'),{value:leverage,max,onChange:n=>{leverage=n;paint()}})
  const pad=$('#pad'),hide=$('#hidePad'),main=$('main')
  let active,repeat
  function stopRepeat(){clearTimeout(repeat);clearInterval(repeat)}
  function dismiss(){
    if(!active)return
    stopRepeat()
    const field=active
    active=null
    field.blur()
    main.classList.remove('typing')
    pad.hidden=hide.hidden=true
    root.host.removeAttribute('data-typing')
  }
  function showPad(field){
    active=field
    main.classList.add('typing')
    pad.hidden=hide.hidden=false
    root.host.setAttribute('data-typing','')
    $('#pad button:nth-child(10)').disabled=field===leverageInput
    requestAnimationFrame(()=>{
      if(active===field&&pad.getBoundingClientRect().bottom>window.innerHeight)
        pad.scrollIntoView({block:'nearest'})
    })
  }
  function press(k){
    if(!active)return
    const field=active,v=field.value,a=field.selectionStart,b=field.selectionEnd
    const from=k==='⌫'&&a===b?Math.max(0,a-1):a
    const insert=k==='⌫'?'':k==='.'&&from===0?'0.':k
    const next=v.slice(0,from)+insert+v.slice(b)
    if(!/^\d*\.?\d*$/.test(next)||next.length>(field.maxLength>0?field.maxLength:16))return
    field.setRangeText(insert,from,b,'end')
    field.dispatchEvent(new Event('input',{bubbles:true}))
  }
  const leverageInput=$('#rail').shadowRoot.querySelector('input')
  for(const field of [...root.querySelectorAll('input'),leverageInput]){
    field.inputMode='none'
    field.addEventListener('pointerdown',e=>{if(e.isPrimary&&!e.button)field.setPointerCapture(e.pointerId)})
    field.addEventListener('focus',()=>showPad(field))
    field.addEventListener('keydown',e=>{
      if(['Escape','Enter'].includes(e.key)){
        e.preventDefault();e.stopPropagation();dismiss()
      }
    })
  }
  for(const k of '123456789.0⌫'){
    const key=document.createElement('button')
    pad.append(key);key.textContent=k
    if(k==='⌫')key.setAttribute('aria-label','Backspace')
    key.onpointerdown=e=>{
      if(e.button||!e.isPrimary)return
      e.preventDefault();key.setPointerCapture(e.pointerId);press(k)
      if(k==='⌫')repeat=setTimeout(()=>{repeat=setInterval(()=>press(k),85)},400)
    }
    key.onpointerup=key.onpointercancel=key.onlostpointercapture=stopRepeat
    key.onclick=e=>{if(!e.detail)press(k)}
  }
  hide.onclick=dismiss
  main.addEventListener('click',e=>{
    if(active&&!e.composedPath().includes(active)&&!e.target.closest('#pad,[data-unit],.exact button')&&!e.composedPath().includes($('#rail')))dismiss()
  })
  main.addEventListener('focusout',()=>requestAnimationFrame(()=>{
    if(active&&!root.activeElement)dismiss()
  }))
  sync()
}
window.mountDirectionTicket=(host,options)=>renderDirectionTicket(host.attachShadow({mode:'open'}),options)
if(window.registerB)window.registerB('Direction Ticket',renderDirectionTicket)
