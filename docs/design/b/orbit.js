(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  function control(root, css, attrs, html) {
    root.innerHTML = `<style>
      section{position:relative;margin:auto;touch-action:none;cursor:grab;user-select:none;
        -webkit-user-select:none;color:var(--bone);font:500 14px var(--sans);font-variant-numeric:tabular-nums}
      section:active{cursor:grabbing}
      :focus-visible{outline:2px solid var(--gold);outline-offset:4px}
      svg{display:block}
      ${css}
    </style><section ${attrs}>${html}</section>`;
    return root.querySelector('section');
  }
  function drag(el,start,move,end=()=>{}) {
    let id;
    el.onpointerdown = e => {
      if (id != null || e.button) return;
      id=e.pointerId;
      el.setPointerCapture(id);
      start(e);
    };
    el.onpointermove = e => { if(e.pointerId===id) move(e); };
    el.onlostpointercapture = e => {
      if(e.pointerId===id) { id=null; end(e); }
    };
  }
  function keys(el,read,write,min,max,vertical=1) {
    el.onkeydown = e => {
      const delta={ArrowUp:vertical,ArrowDown:-vertical,ArrowLeft:-1,ArrowRight:1,
        PageUp:10,PageDown:-10,Home:min-read(),End:max-read()}[e.key];
      if(delta==null) return;
      e.preventDefault();
      write(clamp(read()+delta,min,max));
    };
  }

  window.registerB('BOrbit',root=>{
    const el=control(root,`
      section{width:222px;height:208px;border-radius:50%}
      svg{overflow:visible}
      line{stroke-linecap:round}
      .read{position:absolute;top:108px;left:50%;transform:translate(-50%,-50%);text-align:center}
      b{font-size:39px;font-weight:550;letter-spacing:-2px}
      small{display:block;color:var(--dim);font:11px var(--mono);letter-spacing:1px}
      .pearl{filter:drop-shadow(0 0 6px #06d6a075);transition:transform .18s}
      section:active .pearl{transform:scale(${reduced.matches?1:1.24})}
    `, 'role="slider" tabindex="0" aria-label="Share of balance" aria-valuemin="0" aria-valuemax="100"',`
      <svg width="222" height="208" aria-hidden="true"><g transform="translate(111 111)">
      <circle r="88" fill="none" stroke="var(--border)" pathLength="360" stroke-dasharray="288 72" transform="rotate(126)"/>
      <circle class="arc" r="88" fill="none" stroke-width="3" stroke="var(--viridian)" pathLength="360" transform="rotate(126)"/>
      ${Array.from({length:101},(_,i)=>`<line transform="rotate(${-144+i*2.88})" y1="-79" y2="${i%5?-73:-65}" stroke-width="${i%5?1.5:2.4}"/>`).join('')}
      <g class="arm"><g transform="translate(0 -88)"><g class="pearl">
        <circle r="12" fill="var(--walletCore)"/><circle r="10" fill="var(--viridian)"/><circle r="4" fill="var(--walletCore)"/>
      </g></g></g>
      <g fill="var(--dim)" text-anchor="middle" font-size="11"><text x="-28" y="86">0</text><text x="28" y="86">100</text></g>
      </g></svg>
      <div class="read"><b></b><small>OF BALANCE</small></div>`);
    let value;
    const ticks=[...el.querySelectorAll('line')];
    function set(n) {
      value=n;
      el.setAttribute('aria-valuenow',n);
      el.setAttribute('aria-valuetext',n+'%');
      el.querySelector('b').textContent=n+'%';
      el.querySelector('.arc').setAttribute('stroke-dasharray',n*2.88+' 360');
      el.querySelector('.arm').setAttribute('transform',`rotate(${n*2.88-144})`);
      ticks.forEach((t,i)=>{
        const distance=Math.abs(i-n);
        t.style.stroke=i<=n?'var(--viridian)':i%5?'var(--border)':'var(--faint)';
        t.setAttribute('y2', (i%5?-73:-65)+Math.max(0,10-distance*3));
      });
    }
    function track(e,initial=false) {
      const r=el.getBoundingClientRect(),x=e.clientX-r.left-111,y=e.clientY-r.top-111;
      if(Math.hypot(x,y)<42) return;
      const n=clamp(Math.round((Math.atan2(x,-y)*180/Math.PI+144)/2.88),0,100);
      if(n!==value && (initial || Math.abs(n-value)<60)) set(n);
    }
    set(64);
    drag(el,e=>track(e,true),track);
    keys(el,()=>value,set,0,100);
  });

  window.registerB('BWheel',root=>{
    const el=control(root,`
      section{width:232px;height:210px;overflow:hidden;border-radius:20px}
      .band{position:absolute;inset:82px 0;border-radius:16px;background:linear-gradient(90deg,#ffd16606,#ffd1661a,#ffd16606);
          border-block:1px solid #ffd16635;display:flex;align-items:center;justify-content:space-between;color:var(--gold)}
      i{position:absolute;inset:0;display:grid;place-items:center;font:550 31px var(--sans);
        font-variant-numeric:tabular-nums;letter-spacing:-1px;pointer-events:none}
      small{position:absolute;left:151px;top:98px;font:13px var(--mono);color:var(--gold)}
    `, 'role="spinbutton" tabindex="0" aria-label="Duration in minutes" aria-valuemin="1" aria-valuemax="90"',`
      <div class="band" aria-hidden="true"><span>▶</span><span>◀</span></div><small>min</small>${'<i aria-hidden="true"></i>'.repeat(9)}`);
    const rows=[...el.querySelectorAll('i')];
    let p=15,goal=p,frame,y,origin,last,time,speed,moved;
    function paint(pos) {
      p=pos;
      const center=Math.round(p);
      el.setAttribute('aria-valuenow',clamp(center,1,90));
      rows.forEach((row,i)=>{
        const val=center+i-4,angle=(val-p)*.415;
        row.textContent=val<1||val>90?'':String(val).padStart(2,'0');
        row.style.transform=`translateY(${108*Math.sin(angle)}px) rotateX(${-angle}rad) scale(${1-.15*Math.abs(angle)})`;
        row.style.opacity=Math.max(0,1-Math.abs(angle)*.76);
        row.style.color=val===center?'var(--gold)':'var(--dim)';
      });
    }
    function settle(to){
      cancelAnimationFrame(frame);
      goal=clamp(Math.round(to),1,90);
      const start=performance.now(),from=p,duration=250+Math.abs(goal-from)*23;
      function glide(now){
        const t=reduced.matches?1:clamp((now-start)/duration,0,1);
        paint(goal+(from-goal)*(1-t)**3);
        if(t<1 && el.isConnected) frame=requestAnimationFrame(glide);
      }
      glide(start);
    }
    drag(el,e=>{
      cancelAnimationFrame(frame);
      last=y=e.clientY; time=e.timeStamp; origin=p; moved=false; speed=0;
    },e=>{
      const delta=y-e.clientY;
      if(!moved && Math.abs(delta)<4) return;
      moved=true;
      const value=origin+delta/45;
      const edge=clamp(value,1,90);
      paint(edge+.62*Math.tanh((value-edge)*.45));
      speed=.42*speed+.58*(last-e.clientY)/Math.max(5,e.timeStamp-time);
      last=e.clientY; time=e.timeStamp;
    },e=>{
      const offset=y-el.getBoundingClientRect().top-105;
      const momentum=reduced.matches||e.timeStamp-time>85?0:clamp(speed*3,-12,12);
      settle(p+(moved?momentum:Math.asin(clamp(offset/108,-1,1))/.415));
    });
    el.onwheel=e=>{
      if(!e.deltaY || !el.matches(':focus')) return;
      e.preventDefault();
      settle(goal+Math.sign(e.deltaY));
    };
    keys(el,()=>goal,settle,1,90,-1);
    paint(p);
  });

  window.registerB('BLiquid',root=>{
    const icons=[
      ['Overview','M3 10 12 3 21 10V20H15V14H9V20H3Z'],
      ['Markets','M2 17 9 10 13 14 22 5M15 5H22V12'],
      ['Swap','M4 8H20L15 3M20 16H4L9 21'],
      ['Favorites','M12 2 15 8.8 22 9.6 16.8 14.6 18 22 12 18.5 6 22 7.2 14.6 2 9.6 9 8.8Z'],
      ['Account','M16 7A4 4 0 1 1 8 7A4 4 0 1 1 16 7M4 21C4 11 20 11 20 21Z']
    ];
    const el=control(root,`
      section{display:flex;max-width:314px;border-radius:50px;box-shadow:inset 0 0 0 1px var(--border),0 9px 20px #00182355;
        background:linear-gradient(var(--surface),var(--ground));height:68px;align-items:center}
      button{position:relative;width:20%;height:80%;border-radius:50%;background:none;border:0;
        color:var(--dim);display:grid;place-items:center;cursor:inherit;padding:0;touch-action:pan-y}
      button svg{height:23px;width:23px}
      .drop{position:absolute;inset:0;width:100%;height:100%;overflow:visible;filter:drop-shadow(0 2px 9px #06d6a035)}
      section{touch-action:pan-y}
    `,'role="radiogroup" aria-label="Destination"',`
      <svg class="drop" viewBox="0 0 300 68" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="gloss" x2="0" y2="1">
          <stop stop-color="#acffe6"/><stop offset=".34" stop-color="#42e8c4"/><stop offset="1" stop-color="var(--viridian)"/>
        </linearGradient></defs>
        <path fill="url(#gloss)" stroke="#cefff580"/>
      </svg>
      ${icons.map(([name,d])=>`<button aria-label="${name}" role="radio"><svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="${d}" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
      </svg></button>`).join('')}`);
    const buttons=[...el.querySelectorAll('button')],drop=el.querySelector('path');
    let selected=1,head=1,tail=1,velocity=0,goal=1,frame,time,held=false;
    function draw(){
      const a=30+60*Math.min(head,tail),b=30+60*Math.max(head,tail);
      const r=25-Math.min(5,(b-a)*.11),pinch=Math.min(17,(b-a)*.4);
      const mid=(a+b)/2,top=34-r,bottom=34+r;
      drop.setAttribute('d',`M${a} ${top} Q${mid} ${top+pinch} ${b} ${top}
        a${r} ${r} 0 0 1 0 ${2*r} Q${mid} ${bottom-pinch} ${a} ${bottom} a${r} ${r} 0 0 1 0 ${-2*r}Z`);
      buttons.forEach((btn,i)=>{
        const distance=Math.max(0,a-(30+i*60),(30+i*60)-b);
        const strength=clamp(1-distance/40,0,1);
        btn.style.color=distance<r*.78?'var(--walletCore)':'var(--dim)';
        btn.firstElementChild.style.transform=`scale(${1+strength*.13})`;
      });
    }
    function animate(now){
      const dt=clamp(now-time,1,32)/1000;
      time=now;
      velocity+=((goal-head)*490-velocity*36)*dt;
      head=clamp(head+velocity*dt,-.035,4.035);
      tail+=(head-tail)*(1-Math.exp(-16*dt));
      if(reduced.matches || (Math.abs(head-goal)+Math.abs(tail-goal)+Math.abs(velocity)<.003)){
        head=tail=goal;velocity=0;frame=null;
      }else frame=requestAnimationFrame(animate);
      draw();
    }
    function target(n){
      goal=n;
      if(frame==null) {time=performance.now();animate(time);}
    }
    function choose(n){
      selected=n;
      buttons.forEach((btn,i)=>{
        btn.tabIndex=i===n?0:-1;
        btn.setAttribute('aria-checked',i===n);
      });
      target(n);
    }
    function follow(e){
      const r=el.getBoundingClientRect();
      target(clamp((e.clientX-r.left)*5/r.width-.5,0,4));
    }
    drag(el,e=>{held=true;follow(e)},follow,()=>{
      if(held) choose(Math.round(goal));
      held=false;
    });
    el.onpointercancel=()=>{held=false;choose(selected)};
    buttons.forEach((btn,i)=>btn.onclick=e=>{if(!e.detail) choose(i)});
    keys(el,()=>selected,n=>{choose(n);buttons[n].focus()},0,4,-1);
    choose(selected);
  });
})();
