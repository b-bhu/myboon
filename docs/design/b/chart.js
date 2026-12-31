(() => {
  const styleURL=new URL('chart.css',document.currentScript.src || location.href).href;
  const instances=new WeakMap();

  function createTools(root,levels,levelsTitle,formatPrice,hasVolume){
    const shown=new Set(levels);
    const active=new Set(hasVolume?['Volume']:[]);
    const indicators={
      Volume:['Trade volume','#06d6a0'],
      SMA:['20 periods','#ffd166'],
      EMA:['12 periods','#90cdff'],
      Bollinger:['20 periods at 2σ','#b0a3ff'],
      VWAP:['Daily (UTC)','#ffb568'],
      Supertrend:['10 periods at 3×','#ef89cb'],
      RSI:['14 periods','#c1aeff',true],
      MACD:['12, 26, 9','#69dddc',true],
      'Stoch RSI':['14, 14, 3, 3','#ffd166',true],
      ATR:['14 periods','#ff9c88',true]
    };
    if(!hasVolume){delete indicators.Volume;delete indicators.VWAP;}
    const drawings={
      Trendline:'M4 19L20 5M3 17h4v4H3zM17 3h4v4h-4z',
      Horizontal:'M2 12h20M10 10h4v4h-4z',
      Vertical:'M12 2v20M10 10h4v4h-4z',
      Ray:'M4 19L21 4M3 17h4v4H3zM14 4h7v7',
      Rectangle:'M3 5h18v14H3z',
      Fibonacci:'M3 4h18M3 9h13M3 13h10M3 20h18',
      Measure:'M4 19L19 4M11 4h8v8M4 11v8h8'
    };
    const svg=path=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
    function preview(name,bars,step){
      const volume=name==='Volume';
      const paths=volume?[bars.slice(-32).map(b=>b.v)]:calculate(bars,step)[name].map(a=>a.slice(-32));
      const valid=paths.flat().filter(Number.isFinite);
      if(!valid.length)return '';
      const low=volume?0:Math.min(...valid),range=Math.max(...valid)-low||1;
      const traces=paths.map((a,i)=>{
        const coords=a.filter(Number.isFinite).map((v,j)=>[2+j*3,25-22*(v-low)/range]);
        if(!coords.length)return '';
        const d=volume?coords.map(([x,y])=>'M'+x+' 26V'+y).join(''):'M'+coords.join('L');
        return '<path opacity="'+(i?.65:1)+'" d="'+d+'"/>';
      });
      return '<svg class="mini" aria-hidden="true" viewBox="0 0 97 28">'+traces.join('')+'</svg>';
    }
    function menu(kind,choose,refresh,bars,step){
      const isDraw=kind==='Drawing', isLevels=kind==='Levels';
      const options=isDraw?Object.keys(drawings):isLevels?levels:Object.keys(indicators);
      const pane=name=>indicators[name]?.[2];
      const checked=name=>isLevels?shown.has(name):active.has(name);
      const title=isLevels?levelsTitle:kind;
      const hint=isDraw?'Tap a tool, then place it on the chart.':'Choose multiple overlays and one lower panel.';
      const dialog=root.querySelector('dialog');
      dialog.querySelector('h3').textContent=title;
      const list=dialog.querySelector('.choices');
      list.classList.toggle('levels',isLevels);
      list.replaceChildren();
      dialog.querySelector('small').textContent=isLevels?'':hint;
      dialog.querySelector('button').onclick=()=>dialog.close();
      dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
      dialog.showModal();
      options.forEach(name=>{
        const b=document.createElement('button');
        b.className='choice';
        if(isDraw) b.innerHTML=svg(drawings[name])+name;
        else if(isLevels){
          b.style.setProperty('--ink',name[2]);
          b.setAttribute('role','switch');
          b.innerHTML='<span></span><b></b><i aria-hidden="true"></i>';
          b.querySelector('span').textContent=name[3];
          b.querySelector('b').textContent=formatPrice(name[1]);
        }else{
          const [detail,ink]=indicators[name];
          b.style.setProperty('--ink',ink);
          b.innerHTML=`<span>${preview(name,bars,step)}${name}<small>${detail}</small></span>`;
        }
        b.onclick=()=>{
          if(isDraw){dialog.close();choose(name);return;}
          const set=isLevels?shown:active;
          if(set.has(name)) set.delete(name);
          else{
            if(!isLevels && pane(name)) for(const n of set) if(pane(n)) set.delete(n);
            set.add(name);
          }
          sync();refresh();
        };
        list.append(b);
      });
      function sync(){
        if(!isDraw) options.forEach((name,i)=>list.children[i].setAttribute(isLevels?'aria-checked':'aria-pressed',checked(name)));
      }
      sync();
    }

    // Compute once per interval from complete bars, including history before the visible window.
    const cache=new WeakMap();
    function calculate(bars,step){
      if(cache.has(bars))return cache.get(bars);
      const close=bars.map(b=>b.c);
      const mean=a=>a.reduce((sum,v)=>sum+v,0)/a.length;
      const rolling=(a,n,fn=mean)=>a.map((_,i)=>i<n-1?NaN:fn(a.slice(i-n+1,i+1)));
      function smooth(a,n,alpha=2/(n+1)){
        let value=NaN;
        return a.map((v,i)=>{
          if(!Number.isFinite(v))return NaN;
          if(Number.isFinite(value))value+=alpha*(v-value);
          else if(i>=n-1)value=mean(a.slice(i-n+1,i+1));
          return value;
        });
      }
      const sma=rolling(close,20);
      const deviation=rolling(close,20,a=>{
        const m=mean(a);
        return 2*Math.sqrt(mean(a.map(v=>(v-m)**2)));
      });
      const ema=smooth(close,12),slow=smooth(close,26);
      const macd=ema.map((v,i)=>v-slow[i]);
      const changes=close.map((v,i)=>v-close[i-1]);
      const gains=smooth(changes.map(v=>Math.max(0,v)),14,1/14);
      const losses=smooth(changes.map(v=>Math.max(0,-v)),14,1/14);
      const rsi=gains.map((v,i)=>v+losses[i]===0?50:100*v/(v+losses[i]));
      const stoch=rolling(rsi,14,a=>{
        const min=Math.min(...a),span=Math.max(...a)-min;
        return span===0?50:100*(a.at(-1)-min)/span;
      });
      const k=rolling(stoch,3);
      const tr=bars.map((b,i)=>Math.max(b.h,close[i-1]??b.h)-Math.min(b.l,close[i-1]??b.l));
      const atr=smooth(tr,10,.1);
      let upper,lower,rising=false;
      const trend=bars.map(({h,l,c},i)=>{
        if(!Number.isFinite(atr[i]))return NaN;
        const mid=(h+l)/2,u=mid+3*atr[i],d=mid-3*atr[i];
        upper=upper===undefined||close[i-1]>upper?u:Math.min(upper,u);
        lower=lower===undefined||close[i-1]<lower?d:Math.max(lower,d);
        rising=rising?c>=lower:c>upper;
        return rising?lower:upper;
      });
      let qty=0,cost=0;
      const vwap=bars.map((b,i)=>{
        if(!i || Math.floor(b.time/86400000)!==Math.floor(bars[i-1].time/86400000))qty=cost=0;
        qty+=b.v;cost+=b.v*(b.h+b.l+b.c)/3;
        return qty?cost/qty:b.c;
      });
      const result={SMA:[sma],EMA:[ema],VWAP:[vwap],Supertrend:[trend],
        Bollinger:[sma,sma.map((v,i)=>v+deviation[i]),sma.map((v,i)=>v-deviation[i])],
        RSI:[rsi],MACD:[macd,smooth(macd,9)],'Stoch RSI':[k,rolling(k,3)],ATR:[smooth(tr,14,1/14)]};
      cache.set(bars,result);
      return result;
    }
    return {shown,active,indicators,menu,calculate};
  }

  const icons = {
    Drawing:'M22.5 12a10.5 10.5 0 1 1-21 0 10.5 10.5 0 1 1 21 0ZM12 4.5v2M13.5 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0ZM11.3 9.5 7 19m5.7-9.5L17 19M9 15q3 1.5 6 0',
    Indicators:'M2 15l5-6 5 4 9-9M3 20v-2m5 2v-6m5 6v-3m5 3v-9',
    Levels:'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 4v4m9 2v4M6 16v4',
    Duplicate:'M9 9h12v12H9z M5 15H3V3h12v2',
    Delete:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    Done:'M4 12l5 5L20 6', Cancel:'M5 5l14 14M5 19L19 5',
    Reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6',
    Out:'M5 12h14', In:'M5 12h14M12 5v14'
  };
  function button(name,label='',title=name){
    return `<button data-action="${name}" aria-label="${title}" title="${title}"><svg viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>${label}</button>`;
  }

  function mount(host,options){
    const {candles,levels=[],levelsTitle='Levels',mode='candles',formatPrice=n=>n.toFixed(2),
      label='Market chart',onInspect}=options;
    if(!Array.isArray(candles))throw new TypeError('Expected a candle array');
    const raw=candles.map(({timeMs,open,high,low,close,volume,value})=>{
      const c=mode==='line'?close??value:close;
      return {time:timeMs,o:open??c,h:high??c,l:low??c,c,v:volume??0};
    });
    const end=raw.length;
    const hasVolume=candles.some(b=>b.volume!=null);
    const minutes=options.intervals??[end>1?(raw[1].time-raw[0].time)/60000:1];
    const steps=minutes.map(m=>m/minutes[0]);
    if(!steps.length || minutes[0]<=0 || steps.some((n,i)=>!Number.isInteger(n)||i && (n<=steps[i-1]||n%steps[i-1])))
      throw new RangeError('Intervals must be increasing nested multiples in minutes');
    if(raw.some((b,i)=>!Object.values(b).every(Number.isFinite)||b.v<0||b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c)||i && b.time<=raw[i-1].time))
      throw new TypeError('Expected ascending timestamps and finite OHLC values');
    if(steps.length>1 && raw.some((b,i)=>i && b.time-raw[i-1].time!==minutes[0]*60000))
      throw new RangeError('Automatic intervals require evenly spaced input candles');
    if(levels.some(l=>!Number.isFinite(l.value)))throw new TypeError('Expected finite level values');
    const initial=Math.max(0,minutes.indexOf(options.initialInterval));
    const intervals=minutes.map(m=>m%1440===0?m/1440+'d':m%60===0?m/60+'h':m+'m');
    const series=steps.map(step=>{
      const bars=[];
      for(let i=0;i<end;i+=step){
        const group=raw.slice(i,i+step);
        bars.push({time:group[0].time,o:group[0].o,c:group.at(-1).c,
          h:Math.max(...group.map(b=>b.h)),l:Math.min(...group.map(b=>b.l)),
          v:group.reduce((sum,b)=>sum+b.v,0)});
      }
      return bars;
    });
    instances.get(host)?.destroy();
    const root=host.shadowRoot || host.attachShadow({mode:'open'});
    if(!end){
      root.innerHTML='<div role="status">No market history</div>';
      const empty={destroy(){
        if(instances.get(host)!==empty)return;
        root.replaceChildren();
        instances.delete(host);
      }};
      instances.set(host,empty);
      return empty;
    }
    const tools=createTools(root,levels.map(({label,value,color='#ffd166',title})=>[label,value,color,title??label]),levelsTitle,formatPrice,hasVolume);
    let last=raw.at(-1).c, priceCaption='';
    root.innerHTML=`<link rel="stylesheet">
      <section class="embedded">
        <figure><canvas tabindex="0"></canvas><output hidden></output></figure>
        <footer></footer><p aria-live="polite"></p>
        <dialog aria-labelledby="menu-title"><div class="sheet">
          <div class="bar"><h3 id="menu-title"></h3><button aria-label="Close">×</button></div>
          <div class="choices"></div><small></small>
        </div></dialog>
      </section>`;
    root.querySelector('link').href=styleURL;
    root.querySelector('canvas').setAttribute('aria-label',label);
    const find = s => root.querySelector(s);
    const canvas = find('canvas'), ctx = canvas.getContext('2d');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const clamp = (n,a,b) => Math.max(a,Math.min(n,b));
    const mix = (a,b,t) => a+(b-a)*t;
    const colors = getComputedStyle(host);
    const color = key => colors.getPropertyValue('--'+key).trim();
    const up=color('viridian'), down=color('vermillion'), gold=color('gold');
    const dim=color('dim'), grid='rgba(156,184,194,.085)', bg=color('walletCore');
    const lineInk=options.lineColor||gold;
    const barCount=34;
    const initialSpan=Math.min(end,barCount*steps[initial]);
    const counts=[34,24,17,12,8];
    let splitTransition=null,intervalCeiling=initial;
    const lines = [], fingers = new Map();
    let holdTimer, inspected=null;
    const timeAt=t=>new Date(raw[t]?.time??raw.at(-1).time+minutes[0]*60000);
    const day=date=>date.toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
    let tool='Trendline';
    const single=kind=>kind==='Horizontal'||kind==='Vertical';
    let w,h,plot,axis,top,bottom,lo,hi,frame,animation,flash;
    let span=initialSpan, left=end-span, level=initial, selected=null, drawing=false, start=null, cursor=null, gesture=null;
    const x = t => (t-left)*plot/span;
    const y = p => bottom-(p-lo)*(bottom-top)/(hi-lo);
    const data = p => ({t:left+p.x*span/plot,p:lo+(bottom-p.y)*(hi-lo)/(bottom-top)});
    const screen = a => ({x:x(a.t),y:y(a.p)});
    const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
    // Keep bar spacing fixed during a pan. The gap belongs to the end of the
    // series, so earlier candles can occupy the full canvas up to the axis.
    const visibleEnd=()=>Math.min(end,left+span*axis/plot);
    const picker=`<label><select aria-label="Candle interval">${intervals.map((s,i)=>`<option value="${i}">${s}</option>`).join('')}</select></label>`;

    function controls(){
      if(options.toolbar===false){
        find('footer').style.display='none';
        requestPaint();
        return;
      }
      find('footer').innerHTML = drawing ? button('Cancel','Cancel') :
        selected ? button('Duplicate','Duplicate')+button('Delete')+button('Done','Done') :
        picker+button('Drawing')+button('Indicators')+(levels.length?button('Levels'):'')+
        button('Out','','Zoom out')+button('In','','Zoom in')+button('Reset','','Reset view');
      const select=find('select');
      if(select){
        select.selectedIndex=level;
        select.disabled=steps.length===1;
        select.onchange=()=>{
          animation=null;
          const anchored=left+span>=end-.01;
          const center=left+span*axis/(2*plot);
          level=intervalCeiling=select.selectedIndex;
          splitTransition=null;
          const size=bounded(steps[level]*barCount);
          view(size,anchored?end-size:center-size*axis/(2*plot));
        };
      }
      find('p').classList.toggle('guidance',drawing);
      if(!drawing && !selected){
        if(levels.length)find('[data-action=Levels]').classList.toggle('enabled',tools.shown.size>0);
        find('[data-action=Indicators]').classList.toggle('enabled',[...tools.active].some(n=>n!=='Volume'));
      }
      find('p').textContent = drawing ? (single(tool)?'Tap to place a '+tool.toLowerCase()+' line':start?'Tap the second point':'Tap twice or drag to draw') :
        selected ? 'Drag the line to move it or a handle to tilt it' : 'Flick to browse or pinch to split candles';
      canvas.classList.toggle('draw',drawing);
      requestPaint();
    }
    function requestPaint(){
      if(!frame) frame=requestAnimationFrame(paint);
    }
    function stroke(a,b,c,width=1){
      ctx.strokeStyle=c; ctx.lineWidth=width;
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
    }
    function bounded(size){
      return Math.min(end,clamp(size,steps[level]*counts.at(-1),steps[level]*barCount));
    }
    function view(size,origin){
      span=bounded(size);
      left=clamp(origin,0,end-span);
      requestPaint();
    }
    function zoom(size,anchor,ratio){
      const next=bounded(size);
      view(next,anchor-next*ratio);
    }
    function pinch(size,anchor,ratio){
      // Split only when the finer interval fits. Reverse at a different
      // threshold so a small change in finger spacing cannot flip it back.
      const old=level;
      while(level>0 && size<=steps[level-1]*barCount*.85) level--;
      while(level<intervalCeiling && size>steps[level]*barCount) level++;
      if(old!==level){
        splitTransition={old,start:performance.now()};
        const badge=find('output');
        badge.textContent=intervals[old]+' → '+intervals[level];
        badge.hidden=false;
        clearTimeout(flash);
        flash=setTimeout(()=>badge.hidden=true,750);
      }
      zoom(size,anchor,ratio);
    }
    function zoomButton(direction){
      const count=span/steps[level];
      const target=direction>0?counts.find(n=>n<count-.01):counts.findLast(n=>n>count+.01);
      if(target)resize(target*steps[level],left+span>=end-.01?1:axis/(2*plot));
    }
    function paint(now){
      frame=0;
      if(!canvas.isConnected || !w) return;
      if(animation) animation(now);
      ctx.clearRect(0,0,w,h);
      // Interpolate between aligned parent and child candles over a short zoom range.
      let fine=level,blend=0;
      if(splitTransition){
        const {old,start}=splitTransition;
        const t=clamp((now-start)/180,0,1);
        if(t===1 || reduced.matches || Math.abs(old-level)!==1) splitTransition=null;
        else{
          fine=Math.min(old,level);
          blend=old>level?1-t:t;
          requestPaint();
        }
      }
      const select=find('select');
      if(select && select.selectedIndex!==level)select.selectedIndex=level;
      const out=find('[data-action=Out]'), inside=find('[data-action=In]');
      if(out)out.disabled=span>=bounded(Infinity)-.01;
      if(inside)inside.disabled=span<=steps[level]*counts.at(-1)+.01;
      const step=steps[fine], parent=blend?steps[fine+1]:step;
      const bars=series[fine], first=Math.floor(left/parent)*parent;
      const right=visibleEnd();
      const stop=Math.min(end,Math.ceil(right/parent)*parent);
      let low=Infinity, high=-Infinity, volume=0;
      for(let t=first;t<stop;t+=step){
        const b=bars[t/step];
        low=Math.min(low,b.l); high=Math.max(high,b.h); volume=Math.max(volume,b.v);
      }
      const levels=[...tools.shown];
      if(high===low){const pad=Math.max(Math.abs(low)*.005,.0001);low-=pad;high+=pad;}
      // Fit nearby levels at the opening density. On closer views, let the
      // visible candles determine the scale instead of distant position exits.
      const room=(high-low)*.65*clamp((span/steps[level]-22)/12,0,1);
      const prices=levels.map(([,value])=>value);
      low=Math.max(low-room,Math.min(low,...prices));
      high=Math.min(high+room,Math.max(high,...prices));
      const pane=[...tools.active].find(n=>tools.indicators[n][2]);
      const volumeOn=tools.active.has('Volume');
      const paneHeight=pane?Math.min(88,h*.21):0;
      bottom=h-24-paneHeight-h*.06;
      // Leave room for volume and off-screen labels when examining a few bars.
      const closeup=clamp((barCount-span/steps[level])/17,0,1);
      bottom-=closeup*Math.min(44,(bottom-top)*.17);
      if(lo===undefined || reduced.matches){lo=low;hi=high;}
      if(!drawing && !gesture?.line){
        lo=Math.min(low,mix(lo,low,.24)); hi=Math.max(high,mix(hi,high,.24));
        if(Math.abs(lo-low)+Math.abs(hi-high)>.001) requestPaint();
      }
      ctx.font='11px ui-monospace, monospace'; ctx.textBaseline='middle';
      ctx.fillStyle=dim; ctx.textAlign='left';
      const showLast=right>=end-.01;
      const current=last>=series[level].at(-1).o?up:down;
      const labels=layoutPrices(levels,showLast,current,h-paneHeight-24);
      const target=(hi-lo)*48/Math.max(1,bottom-top);
      const unit=10**Math.floor(Math.log10(target));
      const tick=unit*([1,2,2.5,5,10].find(n=>n*unit>=target)??10);
      const firstTick=Math.ceil(lo/tick);
      for(let i=0;i<=Math.ceil(h/48);i++){
        const p=(firstTick+i)*tick;
        if(p>hi)break;
        stroke({x:0,y:y(p)},{x:axis,y:y(p)},grid);
        if(!labels.some(label=>Math.abs(label.py-y(p))<(priceCaption?28:18)))
          ctx.fillText(formatPrice(p),axis+7,y(p));
      }
      const gap=[3,6,12,24,36,72,144,288,576].find(n=>n*plot/span>68)||1152;
      ctx.textAlign='center';
      for(let t=Math.ceil(left/gap)*gap;t<=right;t+=gap){
        if(x(t)<20 || x(t)>axis-18 && !showLast) continue;
        stroke({x:x(t),y:0},{x:x(t),y:h-22},grid);
        const date=timeAt(t);
        ctx.fillText(date.getUTCHours()||date.getUTCMinutes()?date.toISOString().slice(11,16):day(date),x(t),h-10);
      }
      ctx.save(); ctx.beginPath();ctx.rect(0,0,axis,h-20-paneHeight);ctx.clip();
      if(mode==='line' && options.area && stop>first){
        const base=h-23-paneHeight;
        const fade=ctx.createLinearGradient(0,top,0,base);
        fade.addColorStop(0,lineInk);
        fade.addColorStop(1,'transparent');
        ctx.save();
        ctx.globalAlpha=.29;
        ctx.fillStyle=fade;
        ctx.beginPath();
        ctx.moveTo(x(first+step/2),base);
        for(let t=first;t<stop;t+=step)ctx.lineTo(x(t+step/2),y(bars[t/step].c));
        ctx.lineTo(x(stop-step/2),base);
        ctx.fill();
        ctx.restore();
      }
      for(let t=first;t<stop;t+=step){
        const b=bars[t/step], base=Math.floor(t/parent)*parent, a=series[fine+1]?.[base/parent]||b;
        const size=Math.min(step,end-t),groupSize=Math.min(parent,end-base);
        const mid=x(mix(t+size/2,base+groupSize/2,blend));
        const width=Math.max(1,mix(size,groupSize,blend)*plot/span*.74);
        const o=y(mix(b.o,a.o,blend)), c=y(mix(b.c,a.c,blend));
        const ink=c<=o?up:down;
        ctx.fillStyle=ink;
        if(volumeOn && volume>0){
          const baseY=h-23-paneHeight;
          ctx.globalAlpha=.22;
          const height=b.v/volume*(baseY-top)*.155;
          ctx.beginPath();
          ctx.roundRect(mid-width/2,baseY-height,width,height,[2,2,0,0]);
          ctx.fill();
          ctx.globalAlpha=1;
        }
        if(mode==='line'){
          const prev=bars[t/step-1];
          if(prev)stroke({x:x(t-step/2),y:y(prev.c)},{x:x(t+size/2),y:y(b.c)},lineInk,options.area?2.6:2);
          else{ctx.fillStyle=lineInk;ctx.fillRect(mid-1,c-1,2,2);}
          if(options.area && t+size===end){
            ctx.beginPath();ctx.arc(mid,c,4,0,Math.PI*2);ctx.fillStyle=lineInk;ctx.fill();
          }
          continue;
        }
        stroke({x:mid,y:y(mix(b.h,a.h,blend))},{x:mid,y:y(mix(b.l,a.l,blend))},ink);
        ctx.fillRect(mid-width/2,Math.min(o,c),width,Math.max(1.3,Math.abs(c-o)));
      }
      ctx.restore();
      if((tools.active.size>1 || !volumeOn && tools.active.size)) drawIndicators(pane,paneHeight);
      ctx.save();ctx.beginPath();ctx.rect(0,0,axis,h-20-paneHeight);ctx.clip();
      function handle(point){
        ctx.beginPath();ctx.arc(point.x,point.y,6,0,Math.PI*2);
        ctx.fillStyle=bg;ctx.fill();ctx.strokeStyle=gold;ctx.lineWidth=2;ctx.stroke();
      }
      for(const line of lines){
        const [a,b]=line.map(screen);
        drawShape(line.kind,a,b);
        if(line===selected){if(!single(line.kind))handle(a);handle(b);}
      }
      if(start){
        if(cursor) drawShape(tool,screen(start),cursor);
        handle(screen(start));
      }
      ctx.restore();
      stroke({x:axis+.5,y:0},{x:axis+.5,y:h-22},color('border'));
      drawLevels(labels);
      if(inspected)drawCrosshair();
    }

    function inspect(p){
      const step=steps[level];
      const index=clamp(Math.floor(data(p).t/step),Math.floor(left/step),Math.ceil(visibleEnd()/step)-1);
      if(inspected?.index===index)return;
      const bar=series[level][index];
      inspected={bar,index,t:index*step};
      const detail={timeMs:bar.time,open:bar.o,high:bar.h,low:bar.l,close:bar.c,
        volume:hasVolume?bar.v:null,interval:minutes[level]};
      onInspect?.(detail);
      requestPaint();
    }
    function stopInspection(){
      clearTimeout(holdTimer);
      holdTimer=null;
      if(!inspected)return;
      inspected=null;
      onInspect?.(null);
      requestPaint();
    }
    function drawCrosshair(){
      const {bar,t}=inspected;
      const cx=clamp(x(t+Math.min(steps[level],end-t)/2),0,axis), cy=y(bar.c);
      ctx.save();
      ctx.setLineDash([3,3]);
      stroke({x:cx,y:0},{x:cx,y:h-22},gold);
      ctx.setLineDash([]);
      ctx.beginPath();ctx.arc(cx,cy,4.5,0,Math.PI*2);
      ctx.fillStyle=gold;ctx.fill();ctx.lineWidth=2;ctx.strokeStyle=bg;ctx.stroke();
      const date=timeAt(t);
      const text=day(date)+'  '+date.toISOString().slice(11,16)+' UTC';
      ctx.font='bold 11px monospace';
      const width=ctx.measureText(text).width+14;
      const center=clamp(cx,width/2,w-width/2);
      ctx.fillStyle=bg;ctx.fillRect(0,h-21,w,21);
      ctx.fillStyle=gold;ctx.beginPath();ctx.roundRect(center-width/2,h-20,width,19,5);ctx.fill();
      ctx.fillStyle=bg;ctx.textAlign='center';ctx.fillText(text,center,h-10);
      ctx.restore();
    }

    function animate(duration,update){
      const began=performance.now();
      animation=now=>{
        const t=reduced.matches?1:clamp((now-began)/duration,0,1);
        update(t);
        if(t===1) animation=null;
        else requestPaint();
      };
      requestPaint();
    }
    function resize(size,ratio=.5){
      const initial=span, anchor=left+ratio*span;
      animate(300,t=>zoom(mix(initial,size,1-(1-t)**3),anchor,ratio));
    }
    function layoutPrices(levels,showLast,current,limit){
      const rows=levels.slice();
      if(inspected)rows.push(['',inspected.bar.c,gold]);
      else if(showLast)rows.push(['',last,mode==='line' && options.lineColor?lineInk:current]);
      rows.sort((a,b)=>b[1]-a[1]);
      const gap=Math.min(22,(limit-22)/Math.max(1,rows.length-1));
      let floor=11;
      return rows.map(([name,value,ink],i)=>{
        const cy=y(value);
        const extra=priceCaption && !inspected && !name ? 14 : 0;
        const py=clamp(cy,floor,limit-11-extra-gap*(rows.length-i-1));
        floor=py+gap;
        const arrow=cy<0?'↑':cy>limit?'↓':'';
        return {name,value,ink,cy,py,arrow,extra};
      });
    }
    function drawLevels(labels){
      labels.forEach(({name,value,ink,cy,py,arrow,extra})=>{
        const text=arrow+(name?name+' ':'')+formatPrice(value);
        ctx.font='bold 11px monospace';
        const width=Math.max(name?0:56,ctx.measureText(text).width+10);
        const left=w-width-2;
        if(!arrow){
          ctx.setLineDash(name?[4,4]:[3,4]);
          stroke({x:0,y:cy},{x:left-7,y:cy},ink);
          ctx.setLineDash([]);
          stroke({x:left-7,y:cy},{x:left,y:py},ink);
        }
        const radius=name?9:11;
        ctx.fillStyle=name?bg:ink;ctx.beginPath();ctx.roundRect(left,py-radius,width,2*radius+extra,5);ctx.fill();
        if(name){ctx.strokeStyle=ink;ctx.lineWidth=1;ctx.stroke();}
        ctx.fillStyle=name?ink:bg;ctx.textAlign='center';ctx.fillText(text,left+width/2,py);
        if(extra)ctx.fillText(priceCaption,left+width/2,py+14);
      });
    }
    function drawIndicators(pane,height){
      const interval=steps[level], values=tools.calculate(series[level],interval);
      const from=Math.max(0,Math.floor(left/interval)-1);
      const lastIndex=Math.ceil(visibleEnd()/interval)-1;
      const to=Math.min(series[level].length,lastIndex+2);
      function trace(name,position){
        values[name].forEach((arr,index)=>{
          ctx.strokeStyle=index===1 && name!=='Bollinger'?gold:tools.indicators[name][1];
          ctx.lineWidth=1.45;
          ctx.beginPath();
          for(let i=from;i<to;i++){
            if(Number.isFinite(arr[i]))ctx.lineTo(x((i+.5)*interval),position(arr[i]));
          }
          ctx.stroke();
        });
      }
      ctx.save();
      ctx.beginPath();ctx.rect(0,0,axis,bottom+10);ctx.clip();
      for(const n of tools.active)if(n!=='Volume' && n!==pane)trace(n,y);
      ctx.restore();
      if(!pane)return;
      const base=h-23-height;
      ctx.fillStyle=bg;ctx.fillRect(0,base,w,height);
      stroke({x:0,y:base},{x:w,y:base},grid);
      const bounded=pane.includes('RSI');
      const numbers=values[pane].flatMap(a=>a.slice(from,to)).filter(Number.isFinite);
      const min=bounded?0:Math.min(0,...numbers);
      const max=bounded?100:Math.max(0,...numbers);
      const pos=v=>base+height-4-(v-min)/(max-min||1)*(height-21);
      ctx.save();ctx.beginPath();ctx.rect(0,base,axis,height);ctx.clip();
      for(const v of bounded?[30,70]:[0])stroke({x:0,y:pos(v)},{x:axis,y:pos(v)},grid);
      trace(pane,pos);
      ctx.restore();
      ctx.fillStyle=tools.indicators[pane][1];ctx.textAlign='left';
      ctx.fillText(pane,4,base+10);
      const value=values[pane][0][lastIndex];
      if(Number.isFinite(value))ctx.fillText(value.toFixed(2),axis+5,base+height*.55);
    }
    function segment(kind,a,b){
      if(kind==='Horizontal')return [{x:0,y:b.y},{x:axis,y:b.y}];
      if(kind==='Vertical')return [{x:b.x,y:0},{x:b.x,y:bottom}];
      if(kind==='Ray'){
        const scale=1+Math.hypot(axis,h)/Math.max(.001,distance(a,b));
        return [a,{x:mix(a.x,b.x,scale),y:mix(a.y,b.y,scale)}];
      }
      return [a,b];
    }
    function drawShape(kind,a,b){
      if(kind==='Rectangle'||kind==='Fibonacci'){
        ctx.fillStyle='#ffd16616';ctx.fillRect(a.x,a.y,b.x-a.x,b.y-a.y);
        ctx.strokeStyle=gold;ctx.lineWidth=1.5;ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);
        if(kind==='Fibonacci'){
          ctx.fillStyle=gold;ctx.textAlign='left';
          for(const ratio of [.236,.382,.5,.618,.786]){
            const py=mix(b.y,a.y,ratio);
            stroke({x:a.x,y:py},{x:b.x,y:py},gold);
            if(Math.abs(b.y-a.y)>96)ctx.fillText(String(ratio),Math.min(a.x,b.x)+2,py-5);
          }
        }
      }else{
        stroke(...segment(kind,a,b),gold,2);
        if(kind==='Measure'){
          const delta=data(b).p-data(a).p;
          ctx.fillStyle=gold;ctx.textAlign='center';
          const base=data(a).p;
          const relative=base?' ('+(100*delta/base).toFixed(2)+'%)':'';
          ctx.fillText(formatPrice(delta)+relative,clamp((a.x+b.x)/2,55,axis-55),(a.y+b.y)/2-12);
        }
      }
    }
    function hit(p){
      for(const line of [...lines].reverse()){
        const [u,v]=line.map(screen);
        const [a,b]=segment(line.kind,u,v);
        const dx=b.x-a.x,dy=b.y-a.y;
        const k=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
        const box=['Rectangle','Fibonacci'].includes(line.kind);
        const inside=box && p.x>=Math.min(a.x,b.x)-10 && p.x<=Math.max(a.x,b.x)+10 &&
          p.y>=Math.min(a.y,b.y)-10 && p.y<=Math.max(a.y,b.y)+10;
        if(inside || distance(p,{x:a.x+k*dx,y:a.y+k*dy})<18){
          return {line,index:single(line.kind)?-1:distance(p,u)<20?0:distance(p,v)<20?1:-1,original:line.slice()};
        }
      }
    }
    function point(e){
      const r=canvas.getBoundingClientRect();
      return {x:clamp(e.clientX-r.left,0,axis),y:clamp(e.clientY-r.top,0,h-22)};
    }
    function panStart(p,time){
      return {from:p,origin:left,prev:p,time,v:0};
    }
    canvas.oncontextmenu=e=>e.preventDefault();
    canvas.setAttribute('aria-description','Hold and slide to inspect candle prices and volume.');
    canvas.onpointerdown=e=>{
      if(e.button!==0 || fingers.size>=2) return;
      animation=null;
      canvas.setPointerCapture(e.pointerId);
      const p=point(e);
      fingers.set(e.pointerId,p);
      if(fingers.size===2){
        stopInspection();
        const [a,b]=fingers.values();
        const ratio=(a.x+b.x)/(2*plot);
        gesture={size:span,anchor:left+span*ratio,gap:Math.max(10,distance(a,b))};
        if(drawing){drawing=false;start=cursor=null;controls();}
        return;
      }
      if(drawing){
        gesture={from:p};
        start ||= data(p);
      }else{
        gesture={...panStart(p,e.timeStamp),...hit(p)};
        selected=gesture.line||null;
        if(!selected && p.x<axis && p.y<h-22){
          holdTimer=setTimeout(()=>{
            holdTimer=null;
            inspect(fingers.get(e.pointerId));
          },320);
        }
        controls();
      }
      requestPaint();
    };
    canvas.onpointermove=e=>{
      if(!fingers.has(e.pointerId)) return;
      const p=point(e), g=gesture;
      fingers.set(e.pointerId,p);
      if(inspected){inspect(p);return;}
      if(holdTimer){
        if(distance(p,g.from)<8)return;
        stopInspection();
      }
      if(fingers.size===2){
        const [a,b]=fingers.values();
        pinch(g.size*g.gap/Math.max(10,distance(a,b)),g.anchor,(a.x+b.x)/(2*plot));
      }else if(drawing){
        cursor=p;
      }else if(g.line){
        const dt=(p.x-g.from.x)*span/plot, dp=(g.from.y-p.y)*(hi-lo)/(bottom-top);
        g.original.forEach((a,i)=>{
          if(g.index<0 || i===g.index) g.line[i]={t:a.t+dt,p:a.p+dp};
        });
      }else{
        const dt=e.timeStamp-g.time;
        if(dt>0){
          g.v=mix(g.v,(p.x-g.prev.x)/dt,dt>60?1:.55);
          g.time=e.timeStamp;g.prev=p;
        }
        view(span,g.origin-(p.x-g.from.x)*span/plot);
      }
      requestPaint();
    };
    function release(e){
      if(!fingers.delete(e.pointerId)) return;
      const wasInspecting=!!inspected;
      stopInspection();
      if(fingers.size){
        gesture=panStart([...fingers.values()][0],e.timeStamp);
        return;
      }
      const g=gesture;
      gesture=null;
      if(wasInspecting)return;
      if(e.type!=='pointerup'){
        if(drawing){start=cursor=null;controls();}
        return;
      }
      if(drawing){
        const p=point(e);
        if(single(tool) || distance(screen(start),p)>15){
          selected=[start,data(p)];
          selected.kind=tool;
          lines.push(selected);
          start=null; drawing=false;
        }
        cursor=null;
        controls();
      }else if(!g.line && !reduced.matches && e.timeStamp-g.time<75 && Math.abs(g.v)>.15){
        const origin=left, travel=clamp(g.v,-3,3)*230*span/plot;
        animate(1050,t=>view(span,origin-travel*(1-Math.exp(-4.6*t))));
      }
      requestPaint();
    }
    canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=release;
    canvas.onwheel=e=>{
      e.preventDefault();
      if(fingers.size) return;
      animation=null;
      const ratio=point(e).x/plot;
      if(Math.abs(e.deltaX)>Math.abs(e.deltaY)) view(span,left+e.deltaX*span/plot);
      else zoom(span*Math.exp(e.deltaY*.003),left+span*ratio,ratio);
    };
    canvas.onkeydown=e=>{
      if(fingers.size)return;
      animation=null;
      if(e.key==='ArrowLeft') view(span,left-span*.15);
      if(e.key==='ArrowRight') view(span,left+span*.15);
      if(e.key==='+' || e.key==='=') zoomButton(1);
      if(e.key==='-') zoomButton(-1);
      if(e.key==='Escape'){drawing=false;start=cursor=selected=null;controls();}
    };
    // A browser can suppress the next synthetic click after a fast fling.
    find('section').addEventListener('touchend',e=>{
      const b=e.target.closest('button');
      if(!b || e.touches.length || !e.cancelable) return;
      const r=b.getBoundingClientRect(), t=e.changedTouches[0];
      e.preventDefault();
      if(t.clientX>=r.left && t.clientX<=r.right && t.clientY>=r.top && t.clientY<=r.bottom) b.click();
    },{passive:false});
    find('section').addEventListener('click',e=>{
      const b=e.target.closest('button');
      if(!b?.dataset.action || fingers.size) return;
      animation=null;
      switch(b.dataset.action){
        case 'Drawing':case 'Indicators':case 'Levels':
          tools.menu(b.dataset.action,name=>{tool=name;drawing=true;controls();},controls,series[level],steps[level]);
          return;
        case 'In': return zoomButton(1);
        case 'Out': return zoomButton(-1);
        case 'Reset': level=intervalCeiling=initial;splitTransition=null;view(initialSpan,end-initialSpan);break;
        case 'Delete': lines.splice(lines.indexOf(selected),1);break;
        case 'Duplicate': {
          const original=selected.slice();
          const middle=(y(original[0].p)+y(original[1].p))/2;
          const offset=(middle>h*.45?1:-1)*.14*(hi-lo);
          const copy=original.slice();
          copy.kind=selected.kind;
          selected=copy;
          lines.push(copy);
          animate(245,t=>{
            const amount=1+(t-1)**2*(2.5*(t-1)+1.5);
            original.forEach((a,i)=>copy[i]=copy.kind==='Vertical'
              ?{t:a.t+(x(a.t)>plot/2?-1:1)*span*.12*amount,p:a.p}
              :{t:a.t,p:a.p+offset*amount});
          });
          controls();return;
        }
      }
      drawing=false;start=cursor=selected=null;controls();
    });
    const observer=new ResizeObserver(()=>{
      const scale=Math.min(3,devicePixelRatio);
      w=canvas.clientWidth;h=canvas.clientHeight;
      axis=Math.max(1,w-60);
      // Width occupied by the opening range, excluding the trailing gap.
      plot=Math.max(1,axis-clamp(axis*.17,44,56));
      top=h*.08;bottom=h*.78-15;
      if(!w || !h)return;
      const width=Math.round(w*scale),height=Math.round(h*scale);
      if(canvas.width===width && canvas.height===height)return;
      if(canvas.width!==width)canvas.width=width;
      if(canvas.height!==height)canvas.height=height;
      ctx.setTransform(scale,0,0,scale,0,0);
      // Changing the backing store clears it. Redraw before this frame is presented.
      cancelAnimationFrame(frame);
      paint(performance.now());
    });
    observer.observe(canvas);
    controls();
    const api={
    setPriceCaption(text){
      if(priceCaption===text)return;
      priceCaption=text;
      requestPaint();
    },
    // A live close on a single-interval line can move without resetting the user's zoom.
    updateLineEnd(timeMs,value){
      if(mode!=='line'||steps.length!==1||raw.at(-1).time!==timeMs||!Number.isFinite(value))return false;
      if(value===last)return true;
      last=value;
      const point={time:timeMs,o:value,h:value,l:value,c:value,v:0};
      raw[end-1]=point;
      series[0][end-1]=point;
      requestPaint();
      return true;
    },
    destroy(){
      if(instances.get(host)!==api)return;
      observer.disconnect();
      stopInspection();
      clearTimeout(flash);
      cancelAnimationFrame(frame);
      root.replaceChildren();
      instances.delete(host);
    }};
    instances.set(host,api);
    return api;
  }
  window.MarketChart={mount};
})();
