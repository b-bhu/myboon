(function(){
  const base = `
    *,*::before,*::after{box-sizing:border-box}
    button,input{font:inherit;color:inherit;border:0;background:none;padding:0}
    button{cursor:pointer;min-height:44px}
    :focus-visible{outline:2px solid var(--bone);outline-offset:3px}
    :host{font-variant-numeric:tabular-nums}
    @media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
  `;
  const clamp = (x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
  const motion=()=>!matchMedia('(prefers-reduced-motion:reduce)').matches;

  const artwork=new URL('boon-shock.png',document.currentScript.src).href;
  // The gallery supplies no options. Embedded tickets can use leverage alone.
  function renderStretch(root,options){

    const modes=[
      {label:'Leverage',lo:1,hi:20,value:5,unit:'×',detail:n=>'$100 margin  ·  $'+(100*n).toLocaleString('en-US')+' exposure'},
      {label:'Days',lo:1,hi:7,value:2,unit:' days',detail:n=>n===1?'Last 24 hours':'Last '+n*24+' hours'},
      {label:'Share',lo:0,hi:100,value:40,unit:'%',detail:n=>n*5+' of 500 USDC'}
    ];
    if(options)Object.assign(modes[0],{hi:options.max,value:options.value,unit:options.unit??modes[0].unit,label:options.label??modes[0].label});
    root.innerHTML=`<style>${base}
      section{margin:auto;max-width:352px;text-align:center}
      .rail{margin:0 0 17px;position:relative;background:var(--walletCore);border-radius:40px;padding:5px;height:62px;touch-action:pan-y;user-select:none;cursor:ew-resize;box-shadow:inset 0 1px 4px #031f2c80}
      .max,.bar,.number{display:flex;align-items:center;height:52px}
      .max{position:absolute;right:20px;color:var(--dim);font-weight:650;font-size:17px}
      .bar{position:relative;background:linear-gradient(180deg,#fff3,transparent 55%),var(--gold);box-shadow:0 3px 12px #031f2caa,inset 0 1px 0 #fff6;border-radius:36px;color:var(--walletCore);width:calc(94px + (100% - 94px)*var(--p));transition:width .32s cubic-bezier(.22,1.36,.36,1)}
      .drag .bar{transition:none}
      .bar::after{content:'';position:absolute;right:15px;height:18px;width:4px;border-radius:4px;background:var(--walletCore);opacity:.58;transition:transform .18s}
      .drag .bar::after{transform:scaleY(1.35);opacity:1}
      .number{padding:0 0 0 17px;font-size:20px;letter-spacing:-.65px;font-weight:750;white-space:pre;overflow:hidden}
      .number:focus-visible{outline-color:var(--walletCore);outline-offset:-4px;border-radius:30px}
      .digit{display:inline-block;position:relative}
      input{display:block;width:56px;margin-left:12px;font-size:19px;font-weight:700;border-bottom:1px solid currentColor;outline:none!important}
      input[hidden],button[hidden]{display:none}
      p{margin:0 0 15px;font:12px var(--mono);color:var(--dim)}
      footer{display:flex;justify-content:center;gap:6px}
      footer button{font-size:13px;padding:0 12px;color:var(--dim);border-radius:24px;font-weight:600}
      [aria-pressed=true]{background:var(--lift);color:var(--bone)}
      .reaction{height:62px;display:flex;align-items:center}
      .switch{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;color:var(--dim)}
      .switch::before{content:'';height:19px;width:33px;border-radius:20px;background:radial-gradient(circle 6.5px at 10px center,var(--dim) 95%,transparent),var(--walletCore)}
      .switch[aria-checked=true]::before{background:radial-gradient(circle 6.5px at 23px center,var(--walletCore) 95%,transparent),var(--gold)}
      /* Anchor the artwork to the full rail. Only the pill's clipping edge moves. */
      .rail{container-type:inline-size}
      .bar{overflow:hidden}
      .peek{display:none;position:absolute;inset:0 auto 0 0;width:100cqw;pointer-events:none;z-index:1}
      .bar.has-boon .peek{display:block}
      .peek img{position:absolute;bottom:0;right:1px;width:52px;height:43px}
      .bar.has-boon::after{clip-path:inset(0 clamp(0px,calc(34px - (100cqw - 94px)*(1 - var(--p))),4px) 0 0)}
      .limit{position:absolute;right:66px;display:none;pointer-events:none;font-size:13px;font-weight:700}
      .bar.has-boon.at-max .limit{display:block}
    </style><section><div class="reaction"><button class="switch" role="switch" aria-checked="true">Boon reaction</button></div><div class="rail">
      <div class="max"></div><div class="bar"><div class="peek" aria-hidden="true"><img alt="" draggable="false" src="${artwork}"></div><span class="limit" aria-hidden="true">Max leverage</span><button class="number"><span></span><span></span></button><input hidden inputmode="numeric" maxlength="3"></div>
      <div tabindex="0" role="slider" style="position:absolute;inset:0;border-radius:40px;pointer-events:none"></div>
    </div><p></p><footer>${modes.map(m=>'<button>'+m.label+'</button>').join('')}</footer></section>`;
    const $=s=>root.querySelector(s);
    const rail=$('.rail'),bar=$('.bar'),slider=$('[role=slider]'),number=$('.number'),input=$('input');
    let m=modes[0], drag, last='';
    const toggle=$('.switch');
    function react(){
      const max=m===modes[0] && m.value===m.hi;
      bar.classList.toggle('has-boon',m===modes[0] && toggle.getAttribute('aria-checked')==='true');
      bar.classList.toggle('at-max',max);
      slider.setAttribute('aria-valuetext',m.value+(m.unit===' days' && m.value===1?' day':m.unit)+(max?(m.unit==='%'?', full close':', maximum leverage'):''));
    }
    toggle.onclick=()=>{
      toggle.setAttribute('aria-checked',toggle.getAttribute('aria-checked')!=='true');
      react();
    };
    function draw(raw=m.value){
      const p=(raw-m.lo)/(m.hi-m.lo);
      const n=m.value=Math.round(raw);
      bar.style.setProperty('--p',p);
      $('.max').style.opacity=clamp((.79-p)*5);
      const str=String(n);
      const unit=m.unit===' days' && n===1?' day':m.unit;
      if(str!==last){
        const digits=Array.from(str,(d,i)=>{
          const cell=document.createElement('span');
          cell.className='digit';cell.textContent=d;
          const old=last.at(i-str.length);
          if(old!==d && last && motion()){
            const y=+last<n?1:-1;
            if(old){
              const ghost=document.createElement('span');
              ghost.textContent=old;
              ghost.setAttribute('aria-hidden','true');
              ghost.style.cssText='position:absolute;left:0;top:0';
              cell.append(ghost);
              const fade=ghost.animate([{transform:'translateY('+(-y*9)+'px)',opacity:1},{transform:'translateY('+(-y*22)+'px)',opacity:0}],{duration:120,fill:'forwards'});
              fade.onfinish=()=>ghost.remove();
            }
            cell.animate([{transform:'translateY('+y*9+'px)',opacity:.25,filter:'blur(2px)'},{transform:'none',opacity:1,filter:'none'}],{duration:155,easing:'ease-out'});
          }
          return cell;
        });
        number.firstElementChild.replaceChildren(...digits);
        last=str;
      }
      number.lastElementChild.textContent=unit;
      number.setAttribute('aria-label','Edit '+n+unit);
      slider.setAttribute('aria-valuenow',n);
      react();
      if(options)options.onChange(n);else $('p').textContent=m.detail(n);
    }
    function choose(i){
      m=modes[i];last='';toggle.hidden=i!==0;
      for(const [k,v] of Object.entries({valuemin:m.lo,valuemax:m.hi,label:m.label}))slider.setAttribute('aria-'+k,v);
      input.setAttribute('aria-label',m.label+' from '+m.lo+' to '+m.hi);
      $('.max').textContent=m.hi+m.unit;
      root.querySelectorAll('footer button').forEach((b,j)=>b.setAttribute('aria-pressed',i===j));
      draw();
    }
    root.querySelectorAll('footer button').forEach((b,i)=>b.onclick=()=>choose(i));
    function edit(){
      number.hidden=true;input.hidden=false;
      input.value=m.value;input.focus();input.select();
    }
    input.onblur=()=>{
      if(/^\d+$/.test(input.value))draw(clamp(+input.value,m.lo,m.hi));
      input.hidden=true;number.hidden=false;
    };
    input.onkeydown=e=>{
      if(e.key==='Escape')input.value='';
      if(['Enter','Escape'].includes(e.key)){e.preventDefault();input.blur();number.focus()}
    };
    number.onclick=e=>{if(!e.detail)edit()};
    slider.onkeydown=e=>{
      const n={ArrowRight:m.value+1,ArrowUp:m.value+1,ArrowLeft:m.value-1,ArrowDown:m.value-1,Home:m.lo,End:m.hi}[e.key];
      if(n!==undefined){e.preventDefault();draw(clamp(n,m.lo,m.hi))}
      if(e.key==='Enter')edit();
    };
    rail.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0||e.target===input||drag)return;
      input.blur();
      const rect=rail.getBoundingClientRect();
      drag={id:e.pointerId,x:e.clientX,start:m.value,span:rect.width-104,left:rect.left+82,
        track:!bar.contains(e.target),edit:number.contains(e.target),moved:false};
      rail.setPointerCapture(e.pointerId);
      rail.classList.add('drag');
    };
    rail.onpointermove=e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const dx=e.clientX-drag.x;
      if(!drag.moved && Math.abs(dx)<3)return;
      drag.moved=true;
      const f=drag.track?(e.clientX-drag.left)/drag.span:(drag.start-m.lo)/(m.hi-m.lo)+dx/drag.span;
      draw(m.lo+clamp(f)*(m.hi-m.lo));
    };
    rail.onpointerup=rail.onlostpointercapture=rail.onpointercancel=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const d=drag;drag=null;rail.classList.remove('drag');
      if(e.type!=='pointerup')draw(d.start);
      else if(d.moved)draw();
      else if(d.edit)edit();
      else if(d.track)draw(Math.round(m.lo+clamp((e.clientX-d.left)/d.span)*(m.hi-m.lo)));
    };
    if(options){
      const style=document.createElement('style');
      style.textContent=`
        section{max-width:none}
        .reaction,p,footer{display:none}
        .rail{margin:0;height:var(--stretch-height,46px);padding:4px}
        .max,.bar,.number{height:calc(var(--stretch-height,46px) - 8px);min-height:0}
        .number{font-size:18px}
        .peek img{width:44px;height:36px}
        .limit{right:55px}
      `;
      root.append(style);
    }
    if(options?.unit==='%')$('.limit').textContent='Full close';
    choose(0);
    return draw;
  }
  window.mountBStretch=(host,options)=>renderStretch(host.attachShadow({mode:'open'}),options);
  if(!window.registerB)return;
  window.registerB('BStretch',renderStretch);

  window.registerB('BLens',root=>{
    const data=[15,25,20,30,12,32,46,19,26,30,50,72,45,59,35,29,41,38,32,57,62,78,82,61,49,45,55,62,52,33,27];
    root.innerHTML=`<style>${base}
    .lens{height:198px;position:relative;touch-action:pan-y;cursor:crosshair;user-select:none;margin:0 10px}
    .lens:focus-visible{border-radius:16px}
    .bars{position:absolute;inset:60px 0 29px}
    i{position:absolute;bottom:0;background:var(--primary);border-radius:8px;transform:translateX(-50%);transition:width .15s,background .15s,left .15s}
    output{position:absolute;top:4px;left:0;transform:translateX(-50%);padding:7px 13px;border-radius:14px;background:var(--viridian);color:var(--walletCore);font:700 14px var(--mono);text-align:center;line-height:1.35;transition:left .14s}
    small{display:block;font:600 11px var(--sans)}
    footer{position:absolute;bottom:0;width:100%;display:flex;justify-content:space-between;font:11px var(--mono);color:var(--dim)}
    </style><div class="lens" role="slider" tabindex="0" aria-label="Day in May" aria-valuemin="1" aria-valuemax="31"><output></output><div class="bars"></div><footer><span>May 1</span><span>May 31</span></footer></div>`;
    const rail=root.querySelector('.lens'),label=root.querySelector('output');
    const bars=data.map(n=>{const b=document.createElement('i');b.style.height=n+'%';root.querySelector('.bars').append(b);return b});
    let day=19;
    function show(v){
      day=clamp(Math.round(v),0,30);
      // Magnify the local neighborhood, compress the rest without losing a day.
      const weights=bars.map((_,i)=>1+2.1*Math.exp(-((i-day)**2)/2.6));
      const total=weights.reduce((a,b)=>a+b);
      let x=0;
      bars.forEach((b,i)=>{
        const w=100*weights[i]/total;
        b.style.left=x+w/2+'%';b.style.width=w*.68+'%';
        b.style.background=i===day?'var(--viridian)':Math.abs(i-day)<2?'var(--dim)':'var(--primary)';
        if(i===day)label.style.left='clamp(41px,'+(x+w/2)+'%,100% - 41px)';
        x+=w;
      });
      label.innerHTML='$'+data[day]+'.0K<small>May '+(day+1)+'</small>';
      rail.setAttribute('aria-valuenow',day+1);
      rail.setAttribute('aria-valuetext','May '+(day+1)+', $'+data[day]+'K');
    }
    function scrub(e){const r=rail.getBoundingClientRect();show((e.clientX-r.left)/r.width*31-.5)}
    rail.onpointerdown=e=>{if(e.button||!e.isPrimary)return;rail.setPointerCapture(e.pointerId);scrub(e)};
    rail.onpointermove=e=>{if(rail.hasPointerCapture(e.pointerId))scrub(e)};
    rail.onkeydown=e=>{const n={ArrowLeft:day-1,ArrowRight:day+1,Home:0,End:30}[e.key];if(n!=null){e.preventDefault();show(n)}};
    show(day);
  });

  window.registerB('BPay',root=>{
    root.innerHTML=`<style>${base}
    section{display:grid;place-items:center;height:180px}
    .pill{display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative;border-radius:36px;background:var(--bone);color:var(--walletCore);height:62px;width:148px;transition:width .44s cubic-bezier(.2,1.32,.3,1),background .28s}
    button{display:flex;align-items:center;justify-content:center;white-space:nowrap;gap:8px;font-weight:700;min-height:46px;border-radius:30px}
    button:focus-visible{outline:2px solid var(--primary);outline-offset:-3px}
    button:last-child{width:100%}
    .open{width:min(100%,306px);padding:0 8px}
    .open button:first-child{flex:1;font-size:14px;animation:enter .25s}
    .open button:last-child{width:82px;background:var(--walletCore);color:var(--gold);animation:enter .24s}
    .done{background:var(--viridian)}
    i{width:27px;height:20px;border-radius:5px;background:linear-gradient(155deg,var(--primary),var(--walletCore));position:relative}
    i::after{content:'';position:absolute;top:6px;left:5px;height:5px;width:7px;background:var(--gold);border-radius:1px}
    b{height:16px;width:16px;border:2px solid var(--lift);border-top-color:var(--gold);border-radius:50%;animation:spin .7s linear infinite}
    @keyframes enter{from{filter:blur(5px);opacity:.1;transform:translateY(8px)}}
    @keyframes spin{to{transform:rotate(360deg)}}
    </style><section><div class="pill" aria-live="polite"></div></section>`;
    const box=root.querySelector('.pill');
    let account=0;
    function start(){
      box.className='pill';box.innerHTML='<button>Purchase</button>';box.firstChild.onclick=()=>open(true);
    }
    function open(focus){
      box.className='pill open';
      box.innerHTML='<button aria-label="Change sample card"><i></i> •• '+(account?'2196':'5634')+' ⌄</button><button>Pay $8</button>';
      const [card,pay]=box.children;
      card.onclick=()=>{account=1-account;open(true)};
      if(focus)card.focus({preventScroll:true});
      pay.onclick=()=>{
        card.disabled=pay.disabled=true;pay.innerHTML='<b></b>';pay.setAttribute('aria-label','Processing');
        setTimeout(()=>{
          if(!root.host.isConnected)return;
          box.className='pill done';box.innerHTML='<button aria-label="Done, replay">✓ Done</button>';
          box.firstChild.onclick=start;
        },1450);
      };
    }
    box.onkeydown=e=>{if(e.key==='Escape'&&box.classList.contains('open')&&box.querySelector('button:enabled')){e.stopPropagation();start()}};
    start();
  });

  window.registerB('BGlass',root=>{
    root.innerHTML=`<style>${base}
    .track{margin:auto;position:relative;max-width:344px;isolation:isolate;height:78px;border-radius:45px;background:var(--walletCore);overflow:hidden;box-shadow:inset 0 0 0 1px var(--border);display:grid;place-items:center}
    .track::before{content:'';position:absolute;inset:0;background:radial-gradient(ellipse 110px 74px at var(--spot,38px) 70%,var(--primary),transparent),repeating-linear-gradient(120deg,transparent 0 8px,#118ab21f 8px 10px);z-index:-1}
    .fill{position:absolute;inset:0;background:linear-gradient(90deg,var(--primary),var(--viridian));clip-path:inset(0 var(--cut,100%) 0 0 round 38px);transition:clip-path .32s ease}
    span{position:relative;font-weight:650;padding-left:50px;pointer-events:none}
    button{position:absolute;top:7px;left:7px;width:64px;height:64px;display:grid;place-items:center;border-radius:50%;touch-action:pan-y;cursor:grab;backdrop-filter:blur(7px);background:linear-gradient(148deg,#f5fafc66,#f5fafc06 45%,#118ab244 64%,#f5fafc55);box-shadow:inset 1px 2px 2px #f5fafccc,inset -1px -2px 3px #f5fafc88,0 4px 12px #031f2c77;transition:left .34s cubic-bezier(.24,1.27,.48,1)}
    button:active{cursor:grabbing}
    .drag *{transition:none}
    .done span{color:var(--walletCore);padding:0 53px 0 0}
    .done button{color:var(--walletCore)}
    </style><div class="track"><div class="fill"></div><span aria-live="polite">Slide to unlock</span><button aria-label="Unlock preview"><svg width="28" height="28" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-width="2" fill="none" d="M5 12H19M12 5L19 12L12 19"/></svg></button></div>`;
    const track=root.querySelector('.track'),b=root.querySelector('button'),label=root.querySelector('span');
    let drag,done=false;
    function draw(p){
      const left='calc(7px + (100% - 78px)*'+p+')';
      b.style.left=left;
      track.style.setProperty('--spot','calc('+left+' + 32px)');
      track.style.setProperty('--cut',p===0?'100%':'calc((100% - 78px)*'+(1-p)+')');
      label.style.opacity=done?1:clamp(1-3*p);
    }
    function finish(v){
      done=v;track.classList.toggle('done',v);
      label.textContent=v?'Unlocked':'Slide to unlock';
      b.setAttribute('aria-label',v?'Reset preview':'Unlock preview');
      b.querySelector('path').setAttribute('d',v?'M5 12L10 17L20 7':'M5 12H19M12 5L19 12L12 19');
      draw(+v);
    }
    b.onpointerdown=e=>{
      if(e.button||!e.isPrimary||done)return;
      b.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX};track.classList.add('drag');
    };
    b.onpointermove=e=>{if(drag?.id===e.pointerId)draw(clamp((e.clientX-drag.x)/(track.clientWidth-78)))};
    b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>{
      if(drag?.id!==e.pointerId)return;
      track.classList.remove('drag');
      finish(e.type==='pointerup' && (e.clientX-drag.x)/(track.clientWidth-78)>.9);
      drag=null;
    };
    b.onclick=e=>{if(e.detail===0)finish(!done)};
    label.parentElement.addEventListener('pointerdown',e=>{if(done&&e.isPrimary&&!e.button){finish(false);e.stopPropagation()}},true);
  });

})();
