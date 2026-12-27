// One diagram for the MarketChart reference and the Meteora pool frames.
const marketChart=(()=>{
const W=390;
const SAMPLE=(()=>{ // 45 candles, last close 59.88, last candle up
  const n=45,cs=[];let p=59.1;
  for(let i=0;i<n;i++){
    const o=p;let c=59.88+0.95*Math.sin(i*.31+.4)+0.45*Math.cos(i*.13+1)+0.18*Math.sin(i*1.7);
    if(i===n-1)c=59.88,p=59.62;
    const wick=.14+.14*Math.abs(Math.sin(i*1.9)),hi=Math.max(o,c)+wick,lo=Math.min(o,c)-wick*(.8+.4*Math.abs(Math.cos(i*1.3)));
    cs.push({o:i===n-1?59.62:o,h:hi,l:lo,c,v:300+900*Math.abs(Math.sin(i*.9+1))*(1+.6*Math.abs(Math.sin(i*.37)))});
    p=c;
  }
  return cs;
})();
const T0=Date.UTC(2026,11,11,15,0), STEP=3600e3;
const fmtT=i=>{const d=new Date(T0+i*STEP);return d.toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});};
const fmtV=v=>v.toLocaleString('en-US',{notation:'compact',maximumFractionDigits:1});
const r=x=>Math.round(x*10)/10;

/* geometry copied from market-chart.geometry.ts: plotLeft 8, plotTop 8, price axis 48, time axis 24, volume = min(64, 18% of height), gap 6 */
function geo(H,vol){
  const left=8,top=8,right=W-48,contentBottom=H-24,vh=vol?Math.min(64,H*.18):0;
  const volTop=vol?contentBottom-vh:contentBottom, priceBottom=vol?volTop-6:contentBottom;
  return {left,top,right,contentBottom,volTop,priceBottom,vh,timeY:H-6};
}
function chart(o){
  o=o||{};const H=o.h||260,mode=o.mode||'candles',vol=o.volume!==false,g=geo(H,vol),cs=o.candles || SAMPLE,slots=cs.length+3;
  const price=o.formatPrice || (v=>v.toFixed(2)), time=o.formatTime || fmtT;
  const slot=(g.right-g.left)/slots, cw=Math.min(10,Math.max(1.2,(g.right-g.left)/slots*.7));
  const included=o.includePrices||[];
  const lo0=Math.min(...cs.map(c=>c.l),...included),hi0=Math.max(...cs.map(c=>c.h),...included),pad=(hi0-lo0)*.06,lo=lo0-pad,hi=hi0+pad;
  const y=v=>g.top+(hi-v)/(hi-lo)*(g.priceBottom-g.top), x=i=>g.left+(i+.5)*slot;
  o.onPriceScale?.(y);
  const maxV=Math.max(...cs.map(c=>c.v));
  const last=cs[cs.length-1], lc=last.c>=last.o?'var(--up)':'var(--down)';
  let s='';
  s+=`<rect x="${g.right}" y="${g.top}" width="${W-g.right}" height="${g.contentBottom-g.top}" fill="var(--toolbar)" opacity=".46"/>`;
  for(let k=0;k<5;k++){const yy=g.top+(g.priceBottom-g.top)*k/4;s+=`<line x1="${g.left}" x2="${g.right}" y1="${r(yy)}" y2="${r(yy)}" stroke="var(--grid)" stroke-opacity=".13"/>`;}
  const tix=[0,Math.floor(cs.length/2),cs.length-1];
  tix.forEach(i=>{s+=`<line x1="${r(x(i))}" x2="${r(x(i))}" y1="${g.top}" y2="${g.contentBottom}" stroke="var(--grid)" stroke-opacity=".08"/>`;});
  if(vol)cs.forEach((c,i)=>{const h=c.v/maxV*g.vh,col=c.c>=c.o?'var(--up)':'var(--down)',bw=Math.max(1,Math.min(cw,8));s+=`<rect x="${r(x(i)-bw/2)}" y="${r(g.contentBottom-h)}" width="${r(bw)}" height="${r(h)}" fill="${col}" opacity=".38"/>`;});
  if(mode==='candles'){
    cs.forEach((c,i)=>{const col=c.c>=c.o?'var(--up)':'var(--down)',top=y(Math.max(c.o,c.c)),bh=Math.max(1,Math.abs(y(c.o)-y(c.c)));
      s+=`<line x1="${r(x(i))}" x2="${r(x(i))}" y1="${r(y(c.h))}" y2="${r(y(c.l))}" stroke="${col}"/><rect x="${r(x(i)-cw/2)}" y="${r(top)}" width="${r(cw)}" height="${r(bh)}" fill="${col}" stroke="${col}"/>`;});
  }else{
    s+=`<polyline points="${cs.map((c,i)=>r(x(i))+','+r(y(c.c))).join(' ')}" fill="none" stroke="${lc}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${r(x(cs.length-1))}" cy="${r(y(last.c))}" r="3" fill="${lc}" stroke="var(--canvas)" stroke-width="1.5"/>`;
  }
  s+=`<line x1="${g.left}" x2="${g.right}" y1="${r(y(last.c))}" y2="${r(y(last.c))}" stroke="${lc}" stroke-dasharray="4 3"/>`;
  let ro='';
  if(o.sel!=null){const c=cs[o.sel],sx=x(o.sel),sy=y(c.c);
    s+=`<line x1="${r(sx)}" x2="${r(sx)}" y1="${g.top}" y2="${g.contentBottom}" stroke="var(--selection)" stroke-opacity=".7" stroke-dasharray="4 4"/><line x1="${g.left}" x2="${g.right}" y1="${r(sy)}" y2="${r(sy)}" stroke="var(--selection)" stroke-opacity=".7" stroke-dasharray="4 4"/><circle cx="${r(sx)}" cy="${r(sy)}" r="3" fill="var(--ink)" stroke="${lc}" stroke-width="2"/>`;
    const f=price;
    ro=`<div class="rd" style="right:${48+8}px;left:auto;max-width:${W-48-8-12}px"><span class="a">${time(o.sel)}</span><span class="b">O ${f(c.o)}  H ${f(c.h)}  L ${f(c.l)}  C ${f(c.c)}</span></div>`;}
  s+=`<line x1="${g.right+.5}" x2="${g.right+.5}" y1="${g.top}" y2="${g.contentBottom}" stroke="var(--divider)"/><line x1="${g.left}" x2="${g.right}" y1="${g.contentBottom+.5}" y2="${g.contentBottom+.5}" stroke="var(--divider)"/>`;
  for(let k=0;k<5;k++){const yy=g.top+(g.priceBottom-g.top)*k/4,v=hi-(hi-lo)*k/4;s+=`<text x="${W-4}" y="${r(yy+3)}" fill="var(--axis)" font-size="10" text-anchor="end">${price(v)}</text>`;}
  tix.forEach((i,k)=>{s+=`<text x="${r(x(i))}" y="${g.timeY}" fill="var(--axis)" font-size="10" text-anchor="${k===0?'start':k===2?'end':'middle'}">${time(i)}</text>`;});
  const ly=Math.min(Math.max(y(last.c)-10,g.top),g.priceBottom-20);
  s+=`<rect x="${g.right+4}" y="${r(ly)}" width="${W-g.right-4}" height="20" rx="5" fill="${lc}"/><text x="${W-4}" y="${r(Math.min(Math.max(y(last.c)+3,g.top+12),g.priceBottom-3))}" fill="var(--canvas)" font-size="10" font-weight="700" text-anchor="end">${price(last.c)}</text>`;
  return `<div class="mc" style="height:${H}px"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price chart, ${mode} mode, sample">${s}</svg>${ro}</div>`;
}
const stateBox=(h,inner)=>`<div class="mc state" style="height:${h}px">${inner}</div>`;
const IC_C='<svg viewBox="0 0 24 24" width="18" height="18" style="stroke:currentColor;fill:none;stroke-width:2"><path d="M8 4v16M16 4v16"/><rect x="5.5" y="8" width="5" height="7" fill="currentColor"/><rect x="13.5" y="6" width="5" height="9"/></svg>';
const IC_L='<svg viewBox="0 0 24 24" width="18" height="18" style="stroke:currentColor;fill:none;stroke-width:2"><path d="M3 17l5-6 4 3 8-9"/></svg>';
const CHK='<svg viewBox="0 0 24 24" width="17" height="17" style="stroke:#118AB2;fill:none;stroke-width:2.25"><path d="M5 12l5 5 9-10"/></svg>';
const DD='<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:#9CB8C2;fill:none;stroke-width:2"><path d="M6 9l6 6 6-6"/></svg>';
const TFS=['5m','1h','4h'];
const panel=(inner,o)=>{o=o||{};const tf=o.tf||'1h',mode=o.mode||'candles',price=o.price||'59.88';
  return `<div class="pnl"><div class="pt"><div class="px">${price}</div><div class="cs"><div class="tfb"><span>${tf}</span>${DD}</div><div class="mt"><span class="${mode==='candles'?'on':''}">${IC_C}</span><i></i><span class="${mode==='line'?'on':''}">${IC_L}</span></div></div></div>${inner}${o.menu?`<div class="menu">${TFS.map(x=>`<div class="${x===tf?'on':''}"><span>${x}</span>${x===tf?CHK:''}</div>`).join('')}</div>`:''}</div>`;};

  return {chart, panel, stateBox, geo, W};
})();
