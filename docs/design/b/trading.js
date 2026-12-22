// Local interaction studies. All prices and quantities are synthetic.
(() => {
  const clamp = (x,lo,hi) => Math.max(lo, Math.min(x,hi))
  const usd = n => '$'+n.toFixed(2)
  const signed = n => (n>0?'+':n<0?'−':'') + usd(Math.abs(n))
  const base = `
    *{box-sizing:border-box}
    :host{display:block;font:14px/1.35 var(--sans);font-variant-numeric:tabular-nums;color:var(--bone);user-select:none}
    button,input{font:inherit;font-weight:650;font-variant-numeric:tabular-nums;background:none;color:inherit;border:0;padding:0;min-width:0}
    button{cursor:pointer;min-height:40px;touch-action:manipulation;transition:background .18s,color .18s,transform .16s}
    button:active{transform:scale(.95)}
    :focus-visible{outline:2px solid var(--gold);outline-offset:-2px}
    input{user-select:text}
    .line,.tabs{display:flex;align-items:center;justify-content:space-between;gap:6px}
    .tabs{background:var(--walletCore);padding:3px;border-radius:24px;gap:0}
    .tabs button,.chip{border-radius:22px;padding:0 12px;min-height:35px;color:var(--dim);font-size:13px}
    button[aria-pressed=true],.chip{background:var(--lift);color:var(--gold)}
    small{font-size:12px;color:var(--dim)}
    strong{font-size:18px;letter-spacing:-.5px}
    .box{background:var(--walletCore);border-radius:18px;padding:12px}
    .gold{color:var(--gold)}.up{color:var(--viridian)}.down{color:#ff8196}
    .hero{font:800 30px/1.1 Display,var(--sans);letter-spacing:-1px}
    .mono{font:12px var(--mono)}
    .padTop{margin-top:12px}
    svg{display:block;width:100%;height:100%;overflow:visible}
    @keyframes appear{from{opacity:0;transform:translateY(5px)}}
    @media(prefers-reduced-motion:reduce){*,*::after,*::before{transition:none!important;animation:none!important}}
  `
  function setup(root,css,body){
    root.innerHTML='<style>'+css+base+'</style>'+body
    return s=>root.querySelector(s)
  }
  function tabs(labels){
    return '<div class="tabs">'+labels.map((label,i)=>'<button aria-pressed="'+!i+'">'+label+'</button>').join('')+'</div>'
  }
  function switching(root,fn){
    const buttons=root.querySelectorAll('.tabs button')
    buttons.forEach((b,i)=>b.onclick=()=>{
      buttons.forEach(x=>x.setAttribute('aria-pressed',x===b))
      fn(i)
    })
  }
  function drag(node,start,move,end){
    let id
    node.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0||id!=null)return
      id=e.pointerId
      node.setPointerCapture(id)
      start(e)
    }
    node.onpointermove=e=>{if(id===e.pointerId)move(e)}
    node.onlostpointercapture=node.onpointercancel=node.onpointerup=e=>{
      if(id!==e.pointerId)return
      id=null
      end?.(e.type!=='pointerup')
    }
  }
  // Fixed price scale keeps the plotted candles still while orders move.
  registerB('Position preview',root=>{
    const candles=[143,146,145,143,148,150,148,151,154,151,149,146,147,146,149,151,150,153,152,149,150]
    const y=v=>(164-v)/28*100
    const $=setup(root,`
      .plot{position:relative;height:168px;margin:12px 0;background:var(--walletCore);border-radius:14px}
      .plot svg{width:69%;margin-left:6px}
      .zone{position:absolute;inset-inline:0;opacity:.12}
      .level{height:0;border-top:1px dashed currentColor;position:absolute;width:100%;left:0;transition:top .18s;z-index:1}
      .level span,.level button{position:absolute;right:3px;top:0;translate:0 -50%;font:600 11px var(--mono)}
      .level span,.level b{padding:5px 6px;background:var(--ground);border-radius:7px;white-space:nowrap}
      .level button{touch-action:none;cursor:ns-resize;min-width:82px}
      .level.active{z-index:2;border-top-style:solid;transition:none}
      .level.active b{background:currentColor}
      .level.active em{color:var(--walletCore)}
      em{font-style:normal}
      .fields{display:flex;gap:8px}
      label{background:var(--walletCore);border-radius:12px;padding:9px 11px;flex:1;min-width:0}
      label:focus-within{box-shadow:0 0 0 1px var(--gold)}
      input{width:100%;font-size:17px;color:var(--bone);margin-top:4px}
      input:focus-visible{outline:0}
      .msg{min-height:16px;display:block;text-align:center;margin-top:8px}
    `,`
      <div class="line"><strong>SOL <small>· 1 SOL</small></strong>${tabs(['Long','Short'])}</div>
      <div class="plot">
        <div class="zone" id="win"></div><div class="zone" id="loss"></div>
        <svg viewBox="0 0 210 100" preserveAspectRatio="none">${candles.map((c,i)=>{
          const o=candles[i-1]??141
          return '<g stroke="'+(o>c?'#ff8196':'#06d6a0')+'" transform="translate('+(i*10+5)+' 0)"><path d="M0 '+(Math.min(y(o),y(c))-3-i%4)+' V'+(Math.max(y(o),y(c))+3+i%3)+'"/><path stroke-width="6" d="M0 '+y(o)+' V'+y(c)+'"/></g>'
        }).join('')}</svg>
        <div class="level" style="top:50%;color:var(--dim)"><span>Entry 150</span></div>
        <div class="level up" id="tp"><button role="slider" aria-label="Take profit price"><b><em></em></b></button></div>
        <div class="level down" id="sl"><button role="slider" aria-label="Stop loss price"><b><em></em></b></button></div>
      </div>
      <div class="fields">${['Take profit','Stop loss'].map((t,i)=>`<label><div class="line"><small>${t}</small><b class="${i?'down':'up'}"></b></div><input aria-label="${t}" inputmode="decimal"></label>`).join('')}</div>
      <small class="msg"></small>`)
    let side=1
    const levels=[9,6]
    const fields=[...root.querySelectorAll('input')]
    function render(){
      $('.msg').textContent='Gross change · before fees'
      levels.forEach((v,i)=>{
        const sign=side*(i?-1:1),price=150+v*sign, pos=y(price)
        const bar=$(i?'#sl':'#tp'),handle=bar.querySelector('button'),zone=$(i?'#loss':'#win')
        bar.style.top=pos+'%'
        bar.querySelector('em').textContent=(i?'SL ':'TP ')+price.toFixed(2)
        handle.setAttribute('aria-valuenow',price)
        handle.setAttribute('aria-valuemin',sign>0?151:138)
        handle.setAttribute('aria-valuemax',sign>0?162:149)
        zone.style.cssText='top:'+Math.min(pos,50)+'%;height:'+Math.abs(pos-50)+'%;background:'+(i?'#ef476f':'#06d6a0')
        if(root.activeElement!==fields[i])fields[i].value=usd(price)
        fields[i].parentElement.querySelector('b').textContent=signed(i?-v:v)
      })
    }
    fields.forEach((field,i)=>{
      const bar=$(i?'#sl':'#tp'),handle=bar.querySelector('button')
      const sign=()=>side*(i?-1:1)
      const set=n=>{levels[i]=clamp(Math.round(n*100)/100,1,12);render()}
      field.onfocus=()=>{field.value=field.value.slice(1);field.select()}
      field.oninput=()=>{
        const v=(Number(field.value)-150)*sign()
        if(v>=1&&v<=12)set(v)
        else $('.msg').textContent=sign()>0?'Choose $151 to $162':'Choose $138 to $149'
      }
      field.onblur=()=>{field.value=usd(150+levels[i]*sign());render()}
      field.onkeydown=e=>{if(e.key==='Enter')field.blur()}
      handle.onkeydown=e=>{
        if(!['ArrowUp','ArrowDown'].includes(e.key))return
        e.preventDefault();set(levels[i]+(e.key==='ArrowUp'?.25:-.25)*sign())
      }
      let origin,initial
      drag(handle,e=>{origin=e.clientY;initial=levels[i];bar.classList.add('active')},
        e=>set(initial+(origin-e.clientY)*sign()*28/$('.plot').clientHeight),
        cancelled=>{bar.classList.remove('active');if(cancelled)set(initial)})
    })
    switching(root,i=>{side=i?-1:1;render()})
    render()
  })

  registerB('Morphing field',root=>{
    const $=setup(root,`
      #field{width:100%;text-align:left;color:var(--gold);margin:4px 0;font-size:28px;letter-spacing:-1px}
      .fold{display:grid;grid-template-rows:0fr;transition:grid-template-rows .35s cubic-bezier(.2,.8,.2,1)}
      .fold.open{grid-template-rows:1fr}
      .fold>div{min-height:0;overflow:hidden}
      .ruler{height:65px;position:relative;touch-action:pan-y;cursor:ew-resize;mask-image:linear-gradient(90deg,transparent,#000 15% 85%,transparent)}
      .ticks{position:absolute;left:50%;top:0;width:1px}
      .ticks i{position:absolute;height:10px;background:var(--faint);width:1px;top:21px}
      .ticks i.major{height:21px;top:10px}
      .ticks span{position:absolute;top:25px;transform:translateX(-50%);font:11px var(--mono);color:var(--dim)}
      .ruler:after{content:'';position:absolute;left:50%;top:2px;width:3px;height:31px;border-radius:3px;background:var(--gold)}
      input{width:62%;font-size:25px;color:var(--gold)}
      .preset button{background:var(--surface);border-radius:14px;flex:1;font-size:12px}
      #editor{padding-top:8px}
      .save{background:var(--gold);color:var(--walletCore);padding:0 20px;border-radius:23px}
      .save:disabled{opacity:.4}
      [hidden]{display:none!important}
    `,`
      <div class="line"><strong>Limit order</strong><small>SOL / USDC</small></div>
      <div class="box padTop">
        <div class="line"><small>Limit price</small><small>Mark $150.00</small></div>
        <button id="field" class="line" aria-expanded="false"><span></span><small>Edit ↗</small></button>
        <div class="fold" inert><div>
          <div class="line" id="editor"><input inputmode="decimal" aria-label="Limit price"><button class="chip" id="mark">Use mark</button></div>
          <div class="ruler" role="slider" tabindex="0" aria-label="Price ruler" aria-valuemin="120" aria-valuemax="180"><div class="ticks"></div></div>
          <div class="line preset">${[-2,-1,1,2].map(n=>'<button>'+(n>0?'+':'')+n+'%</button>').join('')}</div>
          <div class="line padTop"><button id="cancel">Cancel</button><button class="save">Done</button></div>
        </div></div>
      </div><div class="line padTop"><small id="relative"></small><small>Tick $0.05</small></div>`)
    let saved=14825, price=saved, start, last
    const input=$('input'),ruler=$('.ruler')
    function update(cents,typing=false){
      price=clamp(Math.round(cents/5)*5,12000,18000)
      if(!typing)input.value=(price/100).toFixed(2)
      $('.save').disabled=false
      $('#field span').textContent=usd(price/100)
      $('#relative').textContent=price===15000?'At mark':(Math.abs(price-15000)/150).toFixed(2)+'% '+(price<15000?'below':'above')+' mark'
      ruler.setAttribute('aria-valuenow',price/100)
      const whole=Math.floor(price/100)
      if(whole!==last){
        $('.ticks').innerHTML=Array.from({length:81},(_,i)=>{
          const c=whole*100+(i-40)*5
          return c<12000||c>18000?'':'<i style="left:'+((i-40)*9)+'px" class="'+(c%50?'':'major')+'">'+(c%50?'':'<span>'+(c/100).toFixed(2)+'</span>')+'</i>'
        }).join('')
        last=whole
      }
      $('.ticks').style.transform='translateX('+(-(price%100)*1.8)+'px)'
    }
    function open(on){
      $('#field').hidden=on;$('#field').setAttribute('aria-expanded',on)
      $('.fold').inert=!on;$('.fold').classList.toggle('open',on)
      update(saved)
      if(!on)$('#field').focus({preventScroll:true})
    }
    $('#field').onclick=()=>open(true)
    $('.save').onclick=()=>{saved=price;open(false)}
    $('#cancel').onclick=()=>open(false)
    $('#mark').onclick=()=>update(15000)
    root.querySelectorAll('.preset button').forEach(b=>b.onclick=()=>update(15000+150*parseInt(b.textContent)))
    input.onfocus=()=>input.select()
    input.oninput=()=>{
      const c=Number(input.value)*100
      if(!Number.isFinite(c)||c<12000||c>18000||Math.abs(c-Math.round(c/5)*5)>.0001){
        $('.save').disabled=true;$('#relative').textContent='Use $120–180 in $0.05 steps'
      }else update(c,true)
    }
    root.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&$('#field').hidden){e.preventDefault();open(false)}
      if(e.key==='Enter'&&e.target===input)$('.save').click()
    })
    drag(ruler,e=>start=[price,e.clientX],e=>update(start[0]+(start[1]-e.clientX)/1.8),cancel=>{if(cancel)update(start[0])})
    ruler.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight'].includes(e.key))return
      e.preventDefault();update(price+(e.key==='ArrowLeft'?-5:5))
    }
    update(saved)
  })

  registerB('Contextual keypad',root=>{
    const specs=[
      ['Margin','$','',['25%','50%','75%','Max'],[125,250,375,500],500],
      ['Leverage','','×',['2×','5×','10×','Max'],[2,5,10,20],20],
      ['Take profit','+','%',['+5%','+10%','+20%','+50%'],[5,10,20,50],99],
      ['Stop loss','−','%',['−2%','−5%','−10%','−20%'],[2,5,10,20],99]
    ]
    const $=setup(root,`
      .inputs,.strip,.keys{display:grid;gap:4px;grid-template-columns:repeat(4,minmax(0,1fr))}
      .inputs button{height:54px;border-radius:12px;background:var(--walletCore)}
      .inputs small{display:block;font-size:11px;margin-bottom:3px}
      .inputs [aria-pressed=true]{box-shadow:inset 0 0 0 1px var(--gold);color:var(--gold)}
      .strip{margin:9px 0}
      .strip button{border-radius:18px;background:var(--lift);color:var(--gold);font-size:13px;min-height:34px;animation:appear .2s backwards}
      .keys{grid-template-columns:repeat(3,1fr)}
      .keys button{font-size:19px;border-radius:10px;background:var(--walletCore);height:40px}
      .keys button:disabled{opacity:.4}
      .keys button:active{background:var(--lift)}
      .inputs b{font-size:clamp(12px,3vw,14px)}
      .info{height:24px;margin-top:7px}
    `,`<div class="inputs">${specs.map(([name])=>'<button><small>'+name+'</small><b></b></button>').join('')}</div>
      <div class="line info"><small id="desc"></small><small class="gold" id="total"></small></div>
      <div class="strip"></div>
      <div class="keys">${'123456789.0⌫'.split('').map(k=>'<button>'+k+'</button>').join('')}</div>`)
    const draft=['100','5','10','5']
    let active=0,replace=true
    function render(){
      root.querySelectorAll('.inputs button').forEach((b,i)=>{
        b.setAttribute('aria-pressed',active===i)
        b.lastChild.textContent=draft[i]?specs[i][1]+draft[i]+specs[i][2]:'—'
      })
      $('#desc').textContent=['$500 available','1× to 20×','Upside · price move','Downside · price move'][active]
      $('#total').textContent=+draft[0]&&+draft[1]?usd(draft[0]*draft[1])+' size':'—'
    }
    function select(i){
      active=i;replace=true;render()
      $('.strip').replaceChildren(...specs[i][3].map((name,j)=>{
        const b=document.createElement('button')
        b.textContent=name;b.style.animationDelay=j*30+'ms'
        b.onclick=()=>{draft[i]=String(specs[i][4][j]);replace=true;render()}
        return b
      }))
      $('.keys').children[9].disabled=i===1
    }
    function key(k){
      const val=draft[active]
      let next=k==='⌫'?val.slice(0,-1):(replace?'':val)+k
      if(next==='.')next='0.'
      next=next.replace(/^0+(?=\d)/,'')
      if(!/^\d*(\.\d{0,2})?$/.test(next)||+next>specs[active][5]||(active===1&&next&&(!+next||next.includes('.')))){
        $('#desc').textContent='Max '+specs[active][5]+specs[active][2]+' · '+(active===1?'whole only':'2 decimals');return
      }
      draft[active]=next;replace=false;render()
    }
    root.querySelectorAll('.inputs button').forEach((b,i)=>b.onclick=()=>select(i))
    root.querySelectorAll('.keys button').forEach(b=>b.onclick=()=>key(b.textContent))
    root.addEventListener('keydown',e=>{
      if(/^[0-9.]$/.test(e.key)||e.key==='Backspace'){e.preventDefault();key(e.key==='Backspace'?'⌫':e.key)}
    })
    select(0)
  })

  registerB('What-if scrubber',root=>{
    const $=setup(root,`
      .scene{height:120px;position:relative;background:var(--walletCore);border-radius:16px;touch-action:pan-y;cursor:ew-resize;overflow:hidden;margin-top:10px}
      .cursor{position:absolute;top:0;bottom:0;width:1px;background:var(--gold);transition:left .32s cubic-bezier(.22,1.24,.3,1)}
      .dot{width:12px;height:12px;border-radius:50%;position:absolute;background:var(--gold);box-shadow:0 0 0 5px #ffd16626;translate:-50% -50%;transition:top .28s}
      .active *{transition:none}
      .track{height:7px;background:var(--viridian);border-radius:10px;overflow:hidden;margin:12px 0 6px}
      .track div{height:100%;background:var(--gold);transition:width .2s}
      .result{min-height:47px}
      .hero{font-size:25px}
      .axis{display:flex;justify-content:space-between;margin-top:6px}
    `,`<div class="line"><strong>SOL <small>· $150</small></strong>${tabs(['Long','Liquidity'])}</div>
      <div class="line padTop"><div><small id="when"></small><div class="hero" id="price"></div></div><strong id="value"></strong></div>
      <div class="scene" role="slider" tabindex="0" aria-label="Hypothetical price" aria-valuemin="120" aria-valuemax="180">
        <svg viewBox="0 0 300 120" preserveAspectRatio="none"></svg>
        <div class="cursor"><div class="dot"></div></div>
      </div>
      <div class="axis mono"><small>$120</small><small>Now · $150</small><small>$180</small></div>
      <div class="result"></div>`)
    let pool=false
    const scene=$('.scene')
    function show(n,active=false){
      const weight=clamp((n-135)/30,0,1)
      const result=$('#value')
      scene.classList.toggle('active',active)
      scene.setAttribute('aria-valuenow',n)
      scene.setAttribute('aria-valuetext',usd(n))
      $('#when').textContent=active?'What if SOL hits':'Current price'
      $('#price').textContent=usd(n)
      result.textContent=pool?(n<135||n>165?'Out of range':'In range'):signed(n-150)
      result.className=pool?(n<135||n>165?'gold':'up'):(n<150?'down':n>150?'up':'')
      $('.cursor').style.left=clamp((n-120)/60*100,1.8,98.2)+'%'
      $('.dot').style.top=(pool?95-weight*70:105-(n-120)*1.5)/1.2+'%'
      if(pool){
        const base=Math.round((1-weight)*100)
        $('.track div').style.width=base+'%'
        $('#base').textContent=base+'% SOL';$('#quote').textContent=100-base+'% USDC'
      }else $('#pct').textContent=((n-150)/1.5).toFixed(1)+'%'
    }
    function draw(){
      $('svg').innerHTML='<path d="M0 60H300 M150 0V120" stroke="#547684" stroke-dasharray="3 4"/>'+
        (pool?'<path d="M75 0H225V120H75Z" fill="#06d6a015"/><path d="M75 0V120 M225 0V120" stroke="#06d6a0" stroke-dasharray="4 4"/><path d="M0 95H75L225 25H300" fill="none" stroke="#06d6a0" stroke-width="3"/>':
          '<path d="M0 105L150 60H0Z" fill="#ef476f35"/><path d="M150 60L300 15V60Z" fill="#06d6a035"/><path d="M0 105L150 60" stroke="#ff8196" stroke-width="3"/><path d="M150 60L300 15" stroke="#06d6a0" stroke-width="3"/>')
      $('.result').innerHTML=pool?'<div class="track"><div></div></div><div class="line"><small id="base" class="gold"></small><small>Illustrative split</small><small id="quote" class="up"></small></div>':'<div class="line padTop"><small>1 SOL · before fees</small><b id="pct"></b></div>'
      show(150)
    }
    const read=e=>{const r=scene.getBoundingClientRect();show(120+Math.round(60*clamp((e.clientX-r.left)/r.width,0,1)),true)}
    drag(scene,read,read,()=>show(150))
    scene.onkeydown=e=>{
      if(e.key==='Escape')show(150)
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();show(clamp(+scene.getAttribute('aria-valuenow')+(e.key==='ArrowLeft'?-1:1),120,180),true)
      }
    }
    scene.onblur=()=>show(150)
    switching(root,i=>{pool=!!i;draw()});draw()
  })

  registerB('Expanding choice',root=>{
    const sets=[['Market','Limit','Stop'],['Isolated','Cross'],['USDC','SOL']]
    const $=setup(root,`
      .choices{position:relative;display:flex;align-items:center;gap:5px;min-height:54px}
      .pill{flex:1;min-width:0;overflow:hidden;white-space:nowrap;transition:flex .32s,opacity .2s,background .25s;border-radius:28px;background:var(--walletCore)}
      .pill.wide{flex:1;background:var(--lift)}
      .choices.open{gap:0}
      .choices.open .pill:not(.wide){flex:0;opacity:0}
      .pill button{font-size:13px;width:100%;height:46px}
      .pill button i{color:var(--dim);font-style:normal;margin-left:5px}
      .options{display:flex;gap:2px;padding:3px;min-width:218px}
      .options button{height:40px;border-radius:24px;animation:appear .23s backwards}
      .options button[aria-pressed=true]{color:var(--walletCore);background:var(--gold)}
      .preview{min-height:123px;display:grid;align-content:center;gap:8px}
      .preview>div{animation:appear .22s}
      .mini{height:4px;background:var(--lift);position:relative;border-radius:4px;margin:13px 0}
      .mini:before{content:'';position:absolute;left:50%;height:18px;width:1px;background:var(--dim);top:-7px}
      .mini:after{content:'';position:absolute;left:var(--at);height:12px;width:12px;border-radius:50%;background:var(--gold);top:-4px;transform:translateX(-50%);transition:left .35s cubic-bezier(.24,1.36,.38,1)}
    `,`<div class="line"><strong>SOL / USDC</strong><small>Buy preview</small></div>
      <div class="choices padTop"></div>
      <div class="preview box padTop"><div class="line"><small id="type"></small><strong id="price"></strong></div>
      <div class="mini"></div><div class="line"><small id="mode"></small><b class="gold" id="amount"></b></div></div>`)
    let active=-1
    const choices=$('.choices'),value=[0,0,0]
    const pills=sets.map(()=>{
      const p=document.createElement('div');p.className='pill';choices.append(p);return p
    })
    function paint(next){
      const last=active;active=next;choices.classList.toggle('open',next!==-1)
      pills.forEach((p,i)=>{
        p.classList.toggle('wide',i===next)
        p.inert=next!==-1&&i!==next
        if(i===next){
          p.innerHTML='<div class="options">'+sets[i].map((s,j)=>'<button style="animation-delay:'+j*35+'ms" aria-pressed="'+(value[i]===j)+'">'+s+'</button>').join('')+'</div>'
          p.querySelectorAll('button').forEach((b,j)=>b.onclick=()=>{value[i]=j;paint(-1)})
          p.querySelector('[aria-pressed=true]').focus({preventScroll:true})
        }else{
          p.innerHTML='<button aria-expanded="false">'+sets[i][value[i]]+'<i>⌄</i></button>'
          p.firstChild.onclick=()=>paint(i)
        }
      })
      if(next===-1&&last!==-1)pills[last].firstChild.focus({preventScroll:true})
      const price=[150,145,155][value[0]]
      $('#type').textContent=['Mark price','Limit price','Stop trigger'][value[0]]
      $('#price').textContent=usd(price)
      $('.mini').style.setProperty('--at',[50,20,80][value[0]]+'%')
      $('#mode').textContent=value[1]?'Shared collateral':'Isolated margin'
      $('#amount').textContent=value[2]?'1 SOL':price+' USDC'
    }
    root.addEventListener('keydown',e=>{if(active!==-1&&e.key==='Escape'){e.preventDefault();paint(-1)}})
    root.host.addEventListener('focusout',()=>queueMicrotask(()=>{if(active!==-1&&!root.activeElement)paint(-1)}))
    root.addEventListener('pointerdown',e=>{if(active!==-1&&!choices.contains(e.target))paint(-1)})
    paint(-1)
  })
})()
