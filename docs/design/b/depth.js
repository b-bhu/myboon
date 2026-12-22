// Self-contained SOL examples. Quantities are synthetic and expressed in SOL.
;(() => {
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const cash=x=>'$'+x.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const sizes=[2,4,1,8,3,2,11,4,5,2,8,1,4,7,3,6,9,2,3,5]
const qty=i=>sizes[(Math.abs(i)*7+(i<0?3:0))%sizes.length]
const price=i=>150+i*.05
const btn=(text,key,active=false)=>`<button data-k="${key}" aria-pressed="${active}">${text}</button>`
const tabs=(labels,key,selected)=>'<div class="tabs">'+labels.map((s,i)=>btn(s,key+i,i===selected)).join('')+'</div>'
const head=(label,value,aside)=>`<div class="row"><div><small>${label}</small><strong>${value}</strong></div>${aside}</div>`
const css=`
*{box-sizing:border-box}
:host{display:block;color:var(--bone);font:14px/1.35 var(--sans);font-variant-numeric:tabular-nums;user-select:none;container-type:inline-size}
button,input{font:inherit;font-weight:650;min-width:0;color:inherit;background:none;padding:0;border:none}
button{cursor:pointer;min-height:38px;border-radius:24px;touch-action:manipulation;font-size:13px}
button:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--gold);outline-offset:-2px}
.row,.tabs,.actions,.field,.metric{display:flex;align-items:center;justify-content:space-between;gap:6px}
.tabs{padding:3px;background:var(--walletCore);border-radius:30px;gap:0}
.tabs button{padding:0 11px;flex:1;min-width:34px;min-height:34px;color:var(--dim)}
.tabs [aria-pressed=true],.actions button:hover{background:var(--lift);color:var(--gold)}
small{display:block;color:var(--dim);font-size:12px;font-weight:450}
strong{display:block;font:800 26px/1.25 Display,var(--sans);letter-spacing:-.7px}
b{font-size:15px}
.panel{background:var(--walletCore);border-radius:17px;padding:12px;margin:10px 0}
.gold,.field em{color:var(--gold)}
#quote{display:block}
.controls{margin-top:8px}
em{font-style:normal;font-size:13px}
.row+.row{margin-top:10px}
.actions{margin-top:8px;gap:3px}
.actions button{flex:1;color:var(--dim)}
.actions .done{background:var(--gold);color:var(--walletCore);padding:0 10px}
.actions .done:hover{background:var(--gold);color:var(--walletCore)}
.depth{height:190px;position:relative;overflow:hidden;touch-action:none;cursor:ns-resize;mask-image:linear-gradient(transparent,#000 10% 90%,transparent)}
.depth i{position:absolute;left:0;right:0;height:14px;display:flex;align-items:center;font:11px var(--mono);color:var(--dim)}
.depth i:before{content:'';width:10px;height:1px;background:var(--faint)}
.depth i.major:before{width:22px;background:var(--dim)}
.depth i span{position:absolute;left:29px}
.depth i b{position:absolute;height:10px;left:84px;background:var(--side);opacity:.36;border-radius:1px 4px 4px 1px}
.depth i.center{color:var(--gold);z-index:1}
.depth i.center:before{width:25px;height:3px;background:var(--gold)}
.depth i.center b{opacity:.95;background:var(--gold)}
.depth:after{content:'';position:absolute;top:50%;left:82px;right:0;border-top:1px dashed var(--gold)}
.depth i.mark span{color:var(--bone)}
.depth i.mark b{height:1px;background:var(--bone)}
.metric{font-size:12px;color:var(--dim);min-height:26px}
.metric b{font:600 12px var(--mono);color:var(--bone)}
input[type=range]{width:100%;accent-color:var(--gold);height:35px;cursor:ew-resize;margin:4px 0;appearance:none;background:transparent}
input[type=range]::-webkit-slider-runnable-track{height:5px;background:linear-gradient(to right,var(--gold) var(--pct),var(--lift) var(--pct));border-radius:9px}
input[type=range]::-webkit-slider-thumb{appearance:none;background:var(--gold);width:19px;height:19px;border-radius:50%;margin-top:-7px;box-shadow:0 0 0 4px #ffd16621}
.liquidity{display:flex;gap:5px;height:112px;align-items:flex-end;margin:12px 0}
.liquidity div{position:relative;flex:1;background:var(--lift);border-radius:5px;overflow:hidden;transition:height .28s}
.liquidity i{position:absolute;bottom:0;left:0;right:0;background:var(--side);transition:height .12s}
.reserve{display:flex;gap:3px;height:49px;margin:18px 0;align-items:center}
.reserve i{flex:1;height:100%;background:var(--lift);border-radius:4px;transition:background .28s,height .28s}
.reserve i.on{background:var(--gold)}
.reserve i.shared{height:72%;background:var(--viridian)}
.field{border-radius:14px;background:var(--walletCore);padding:10px 12px;width:100%;text-align:left;margin-top:7px}
.field b{display:block;font-size:18px}
.field:hover{background:var(--lift)}
.pill{background:var(--walletCore);color:var(--bone);flex:1}
.pill svg{vertical-align:middle;margin-left:7px}
.row>.tabs:only-child{width:100%}
@container(max-width:300px){strong{font-size:22px}.tabs button{padding:0 7px}.panel,.fused{padding:9px}.actions button{font-size:12px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`
function mount(root,kind){
 const $=s=>root.querySelector(s)
 let draft=-3,side=0,amount=3000,margin=100,cross=false
 root.innerHTML='<style>'+css+'</style><div id="body"></div>'
 const body=$('#body')

 const range=(key,label,min,max,step,val)=>`<input type="range" aria-label="${label}" data-range="${key}" min="${min}" max="${max}" step="${step}" value="${val}">`
 function ruler(){
  return head('Limit price','<span class="gold" id="quote"></span>','<small>Mark $150.00</small>')+
   '<div class="depth" role="slider" tabindex="0" aria-label="Limit price ruler" aria-orientation="vertical" aria-valuemin="147" aria-valuemax="153"></div>'+
   '<div class="metric" id="size"></div><div class="actions">'+btn('Best bid','bid')+btn('Mid','mid')+btn('Best ask','ask')+btn('Reset','reset')+'</div>'
 }
 function paintDepth(){
  const d=$('.depth')
  $('#quote').textContent=cash(price(draft))
  d.setAttribute('aria-valuenow',price(draft).toFixed(2))
  let rows=''
  for(let i=draft+8;i>=draft-8;i--){
   if(Math.abs(i)>60)continue
   const delta=i-draft
   const label=!delta||Math.abs(delta)>1&&i%2===0
   rows+=`<i class="${label?'major':''} ${!delta?'center':''} ${!i?'mark':''}" style="top:calc(50% - ${delta*14+7}px);--side:${i>0?'#ff8196':'var(--viridian)'}"><span>${label?price(i).toFixed(2):''}</span><b style="width:calc((100% - 84px)*${i?qty(i)/11:1})"></b></i>`
  }
  d.innerHTML=rows
  $('#size').innerHTML=(draft>0?'Ask':draft<0?'Bid':'Midpoint')+' · '+(draft?qty(draft)+' SOL':'No orders')+'<b>'+(draft>0?'+':'')+(draft/30).toFixed(3)+'%</b>'
 }
 function bindDepth(){
  paintDepth()
  const d=$('.depth')
  let start
  function move(n){draft=clamp(n,-60,60);paintDepth()}
  d.onpointerdown=e=>{if(!e.isPrimary||e.button)return;d.setPointerCapture(e.pointerId);start={y:e.clientY,n:draft}}
  d.onpointermove=e=>{
   if(!start||!d.hasPointerCapture(e.pointerId))return
   const rect=d.getBoundingClientRect()
   const speed=1+3*clamp((e.clientX-rect.left)/rect.width-.45,0,.55)
   start.n=clamp(start.n+(e.clientY-start.y)*speed/14,-60,60)
   start.y=e.clientY;move(Math.round(start.n))
  }
  d.onkeydown=e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();move(draft+(e.key==='ArrowUp'?1:-1))}}
 }
 function execution(){
  return head('Est. fill · SOL','<span id="fill"></span>',tabs(['Buy','Sell'],'side',side))+
   '<div class="liquidity">'+Array.from({length:10},()=>'<div><i></i></div>').join('')+'</div><div class="metric" id="impact"></div>'+
   ('<div class="row"><b>Order size</b><b class="gold" id="amount"></b></div>'+range('amount','Order size',100,7500,100,amount))
 }
 function paintExec(){
  const sign=side?-1:1,total=amount
  let left=total,units=0
  $('.liquidity').style.setProperty('--side',side?'#ff8196':'var(--viridian)')
  Array.from($('.liquidity').children).forEach((bar,j)=>{
   const i=sign*(j+1),count=qty(i),p=price(i),take=Math.min(left/p,count)
   left=Math.max(0,left-p*take);units+=take
   bar.style.height=count/11*100+'%';bar.firstChild.style.height=take/count*100+'%'
  })
  const avg=(total-left)/units
  $('#fill').textContent=left>.01?'Partial':cash(avg)
  $('#impact').innerHTML=left>.01?'Depth exhausted<b>'+cash(left)+' unfilled</b>':'Impact vs. mid<b>'+Math.abs((avg/150-1)*100).toFixed(3)+'%</b>'
  if($('#amount'))$('#amount').textContent=cash(total)
 }
 function collateral(){
  return tabs(['Isolated','Cross'],'cross',+cross)+'<div class="reserve">'+Array.from({length:20},()=>'<i></i>').join('')+'</div><div id="coverage"></div>'+
   (range('margin','Initial margin',50,1000,50,margin))
 }
 function paintMargin(){
  Array.from($('.reserve').children).forEach((el,i)=>{
   el.className=i<margin/50?'on':cross?'shared':'';el.style.transitionDelay=i*12+'ms'
  })
  $('#coverage').innerHTML='<div class="metric">Initial margin<b>'+cash(margin)+'</b></div><div class="metric">'+(cross?'Also shared':'Outside this position')+'<b>'+cash(1000-margin)+'</b></div><small>'+(cross?'All $1,000 backs this position.':'Only the assigned margin backs this position.')+'</small>'
 }
 function render(){
  body.innerHTML=kind==='depth'?ruler():kind==='exec'?execution():collateral()
  body.querySelectorAll('input').forEach(fillTrack)
  if($('.depth'))bindDepth()
  if($('.liquidity'))paintExec()
  if($('.reserve'))paintMargin()
 }
 function fillTrack(input){input.style.setProperty('--pct',100*(input.value-input.min)/(input.max-input.min)+'%')}
 body.oninput=e=>{
  fillTrack(e.target)
  const k=e.target.dataset.range,v=+e.target.value
  if(k==='amount'){amount=v;paintExec()}
  if(k==='margin'){margin=v;paintMargin()}
 }
 body.onclick=e=>{
  const k=e.target.closest('button')?.dataset.k
  if(!k)return
  if(['bid','mid','ask','reset'].includes(k)){
   draft={bid:-1,mid:0,ask:1,reset:-3}[k];paintDepth();return
  }
  if(k.startsWith('cross')||k.startsWith('side')){
   const isCross=k.startsWith('cross')
   if(isCross)cross=k.endsWith('1');else side=+k.at(-1)
   e.target.parentElement.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b===e.target))
   if(isCross)paintMargin();else paintExec()
   return
  }
 }
 render()
}
function ticket(root){
 const $=s=>root.querySelector(s)
 const style=`
 .ticket{display:grid;gap:10px}
 .field,.panel{margin:0}
 .book{background:var(--walletCore);border-radius:17px;padding:10px 12px}
 .bookRow{position:relative;display:flex;align-items:center;justify-content:space-between;width:100%;height:26px;min-height:26px;border-radius:5px;font:600 13px var(--mono);color:var(--side);padding:0 6px;isolation:isolate}
 .bookRow:before{content:'';background:var(--side);position:absolute;left:0;width:var(--depth);height:82%;opacity:.25;border-radius:4px;z-index:-1}
 .bookRow span{color:var(--bone);font-size:12px}
 .bookRow[aria-pressed=true]{box-shadow:inset 0 0 0 1px var(--gold);color:var(--gold);background:#ffd16610}
 .levels{touch-action:none}
 .market .levels{touch-action:pan-y}
 .spread{border-block:1px solid var(--border);margin:3px 0;color:var(--dim);font-size:11px;padding:5px}
 .spread b{font-size:12px;color:var(--bone)}
 .entry{display:flex;align-items:center;gap:6px;background:var(--walletCore);border-radius:14px;padding:9px 12px}
 .book .entry{background:var(--ground);margin-top:8px;padding:6px 10px}
 .entry:focus-within{box-shadow:inset 0 0 0 1px var(--gold)}
 .entry label{flex:1;min-width:0}
 .entry input{width:100%;font-size:20px;user-select:text}
 .entry button{background:var(--gold);color:var(--walletCore);padding:0 15px}
 .hold{background:var(--side);color:var(--walletCore);flex:1;min-height:56px;font-weight:750;position:relative;isolation:isolate;overflow:hidden;touch-action:none;border-radius:18px}
 .hold:before{content:'';position:absolute;inset:0 auto 0 0;width:var(--fill,0%);background:#ffffff75;z-index:-1}
 .hold small{color:inherit;font-size:11px;font-weight:600}
 .hold:disabled{opacity:.45}
 .ticket .metric{min-height:20px}
 .ticket .metric b{font-size:13px}
 .notice{color:var(--gold);text-align:center;font-size:12px}
 .notice:empty{display:none}
 .entry button:disabled{opacity:.45;cursor:default}
 .ticket .row .tabs{flex:1;min-width:0}
 .ticket .tabs button{padding:0 3px;min-height:36px;font-size:12px}
 .ticket .tabs button:first-child{flex:1.12}
 .ticket .bookRow em{font:600 11px var(--sans);position:absolute;right:82px}
 .ticket .entry .auto{color:var(--gold);background:transparent;padding:0 6px}
 .ticket .entry .auto:disabled{display:none}
 .ticket .entry input::placeholder{font-size:15px;color:var(--dim)}
 .ticket .pair{display:flex;gap:16px}
 .ticket .pair b{font-size:16px}
 .ticket .pair span:first-child b{color:var(--viridian)}
 .ticket .pair span:last-child b{color:#ff8196}
 .ticket .hold{min-height:61px}
 .ticket .hold small{font-size:11px}
 @container(max-width:300px){.ticket .tabs button{font-size:11px}.ticket .pair{gap:10px}.ticket .pair b{font-size:14px}}
 .lever{display:grid;gap:5px}
 @media(prefers-reduced-motion:no-preference){
 .book{animation:open .23s ease-out}
 @keyframes open{from{opacity:.3;transform:translateY(-5px)}}
 }
 `
 let market=false,cross=false,open=false,limit=null,margin='100',lev=5
 const bid=price(-1),ask=price(1)
 const orderPrice=i=>limit===null?(i?ask:bid):number(limit)
 const number=(s)=>/^\d*\.?\d{0,2}$/.test(s)?Number(s):0
 function input(key,title){
  return '<div class="entry"><label><small>'+title+'</small><input inputmode="decimal" autocomplete="off" maxlength="12" id="'+key+'"></label>'+(key==='limit'?'<button class="auto" data-k="auto">Auto</button>':'')+(key==='limit'||open&&market?'<button data-k="done">Done</button>':'<small>USDC</small>')+'</div>'
 }
 function book(){
  let rows=''
  for(let i=4;i>=-4;i--){
   if(!i){rows+='<div class="spread row"><b>Mid $150.00</b>Spread $0.10</div>';continue}
   const tag=market?'div':'button'
   rows+='<'+tag+' class="bookRow" data-price="'+price(i).toFixed(2)+'" style="--side:'+(i>0?'#ff8196':'var(--viridian)')+';--depth:'+qty(i)*6+'%"><span>'+qty(i).toFixed(2)+'</span>'+(Math.abs(i)===1?'<em>Best '+(i>0?'ask':'bid')+'</em>':'')+cash(price(i))+'</'+tag+'>'
  }
  return '<div class="book '+(market?'market':'')+'"><div class="row"><b>'+(market?'Market order':'Limit price')+'</b><small>SOL / USDC</small></div><div class="metric"><span>Size · SOL</span>Price · USD</div><div class="levels">'+rows+'</div>'+(market?input('margin','Margin · USDC'):input('limit','Limit price · USD'))+'</div>'
 }
 function fill(total,dir){
  let left=total,units=0
  for(let i=1;i<=10&&left>0;i++){
   const p=price(dir*i),take=Math.min(left/p,qty(dir*i))
   left-=take*p;units+=take
  }
  return left>.001?null:total/units
 }
 let stops=[]
 function update(){
  stops.forEach(stop=>stop())
  const dollars=number(margin),total=dollars*lev,px=number(limit)
  const valid=limit===null||(px>0&&Math.abs(px*20-Math.round(px*20))<1e-7)
  if($('.auto'))$('.auto').disabled=limit===null
  const error=!market&&!valid?'Use a positive price in $0.05 steps.':!(dollars>0&&dollars<=1000)?'Enter margin up to $1,000.':''
  $('#total').textContent=cash(total)
  $('.notice').textContent=error
  if($('[data-k=done]'))$('[data-k=done]').disabled=market?!(dollars>0&&dollars<=1000):!valid
  root.querySelectorAll('button.bookRow').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.price)===px))
  root.querySelectorAll('.hold').forEach((b,i)=>{
   const value=market?fill(total,i?-1:1):orderPrice(i)
   const crosses=!market&&(i?value<=bid:value>=ask)
   b.disabled=!!error||!value
   b.lastChild.textContent=error?'Check input':!value?'Low depth':market?'Est. '+cash(value):limit===null?(i?'Ask ':'Bid ')+cash(value):cash(value)+(crosses?' · May fill now':' limit')
  })
 }
 function render(){
  const controls=tabs(['Market','Limit'],'type',+!market)+tabs(['Isolated','Cross'],'mode',+cross)
  const pair='<span class="pair"><span><small>Long · Bid</small><b>'+cash(bid)+'</b></span><span><small>Short · Ask</small><b>'+cash(ask)+'</b></span></span>'
  const single='<span><small>'+(market?'Market · mid':'Limit price')+'</small><b>'+cash(market?150:number(limit))+'</b></span>'
  const collapsed='<button class="field" data-k="price">'+(!market&&limit===null?pair:single)+'<em>'+(market?'Inspect':'Edit')+' ↗</em></button>'
  root.innerHTML='<style>'+css+style+'</style><div class="ticket"><div class="row"><b>SOL / USDC</b><small>Demo · $1,000 free</small></div><div class="row">'+controls+'</div>'+
   (open?book():collapsed)+(open&&market?'':input('margin','Margin'))+
   '<div class="lever"><div class="metric"><span>Leverage</span><span>Size <b id="total"></b></span></div><div id="stretch"></div></div>'+
   '<div class="row"><button class="hold" style="--side:var(--viridian)">Hold to Long<small></small></button><button class="hold" style="--side:#ff8196">Hold to Short<small></small></button></div><div class="notice" role="status"></div></div>'
  stops=[]
  mountBStretch($('#stretch'),{max:20,value:lev,onChange:n=>{lev=n;update()}})
  root.querySelectorAll('.hold').forEach((b,i)=>stops.push(bindBConfirm(b,()=>!b.disabled,()=>{
   stops.forEach(stop=>stop())
   $('.notice').textContent='Simulated '+(i?'short':'long')+' · '+cash(number(margin)*lev)+' · '+(market?'Market':'Limit '+cash(orderPrice(i)))
  })))
  $('#margin').value=margin
  $('#margin').oninput=e=>{margin=e.target.value;update()}
  if($('#limit')){
   $('#limit').placeholder='Best by side'
   $('#limit').value=limit??''
   $('#limit').oninput=e=>{limit=e.target.value;update()}
   const levels=$('.levels')
   const glide=e=>{
    const row=[...levels.querySelectorAll('button')].find(b=>{const r=b.getBoundingClientRect();return e.clientY>=r.top&&e.clientY<=r.bottom})
    if(row)select(row)
   }
   levels.onpointerdown=e=>{if(e.isPrimary&&!e.button){levels.setPointerCapture(e.pointerId);glide(e)}}
   levels.onpointermove=e=>{if(levels.hasPointerCapture(e.pointerId))glide(e)}
  }
  function select(row){limit=row.dataset.price;$('#limit').value=limit;update()}
  $('.ticket').onclick=e=>{
   const b=e.target.closest('button')
   if(!b)return
   if(b.dataset.price){select(b);return}
   const k=b.dataset.k
   if(!k)return
   if(k==='auto'){limit=null;$('#limit').value='';update();return}
   if(k==='type0'||k==='type1'){market=k==='type0';if(!market&&limit!==null&&!number(limit))open=true}
   if(k==='mode0'||k==='mode1')cross=k==='mode1'
   if(k==='price')open=true
   if(k==='done')open=false
   render()
   if(!e.detail)$('[data-k="'+k+'"]')?.focus({preventScroll:true})
  }
  update()
 }
 render()
}
for(const [title,kind] of [['Depth Ruler','depth'],['Execution Preview','exec'],['Margin Choice','margin'],['Morphing Form','form']]){
 registerB(title,root=>kind==='form'?ticket(root):mount(root,kind))
}
})()
