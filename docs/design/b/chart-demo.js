(() => {
  const end=4032;
  let seed = 42, price = 140;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const raw = Array.from({length:end}, (_,i) => {
    const o = price;
    price += (random() - .5) * .54 + .048 * Math.sin(i / 14);
    return {timeMs:Date.UTC(2026,11,11,0,i*5),open:o,close:price,high:Math.max(o,price)+random()*.17,low:Math.min(o,price)-random()*.17,
      volume:random()*30 + Math.abs(price-o)*180};
  });
  const examples=[
    {name:'Price',label:'SOL / USD',candles:raw,formatPrice:n=>n.toFixed(2),prefix:'$'},
    {name:'Liquidity',label:'SOL / USDC',candles:raw.map(b=>({...b,volume:Math.round(b.volume*2.4)})),
     formatPrice:n=>n.toFixed(2),prefix:'$',levelsTitle:'Liquidity range',
     levels:[{label:'Upper',value:154.50,color:'#06d6a0'},{label:'Lower',value:150.50,color:'#90cdff'}]},
    {name:'Prediction',label:'Yes probability',mode:'line',formatPrice:n=>(n*100).toFixed(1)+'%',
     candles:raw.map(({timeMs},i)=>({timeMs,value:.54+.07*Math.cos(i/61)+.04*Math.sin(i/19)+.014*Math.sin(i/4)})),
     levelsTitle:'Reference levels',levels:[{label:'Even',value:.5,color:'#90cdff'}]}
  ];

  function demo(root,full=false){
    root.innerHTML=`
      <style>
        *{box-sizing:border-box}
        :host{display:block;color:var(--bone);font:14px var(--sans)}
        .demo{display:flex;flex-direction:column;height:${full?'100%':'430px'};gap:10px;container-type:inline-size}
        nav{display:flex;border-radius:12px;background:var(--surface);padding:3px}
        button{flex:1;color:var(--dim);font:600 13px var(--sans);height:38px;border:0;border-radius:9px;cursor:pointer;background:transparent}
        button[aria-pressed=true]{color:var(--bone);background:var(--lift)}
        .quote{display:flex;justify-content:space-between;align-items:center;height:42px;flex:none;gap:4px}
        .quote b{font-size:24px;letter-spacing:-.6px}
        .quote span,.stats span{color:var(--dim);font-size:12px}
        .quote strong,.stats strong{display:block;font:600 clamp(11px,3.75cqw,14px) var(--mono);color:var(--bone)}
        .chart{border:1px solid var(--border);border-radius:12px;overflow:hidden;min-height:0;flex:1}
        chart-split{flex:1;min-height:380px}
        .stats{border:1px solid var(--border);background:var(--ground);border-radius:12px;overflow:auto;padding:14px}
        .stats div{display:flex;justify-content:space-between;gap:12px}
        .stats p{font-size:13px;line-height:1.45;color:var(--dim);margin:14px 0 0}
        a{align-self:center;text-decoration:none;color:var(--gold);padding:6px 14px}
      </style>
      <div class="demo">
        <nav aria-label="Sample market">${examples.map(e=>'<button>'+e.name+'</button>').join('')}</nav>
        <div class="quote"></div>
        ${full?'<chart-split resizable data-min-chart="260" data-min-panel="78" data-initial-panel="136"><div slot="chart" class="chart"></div><div class="stats" slot="panel"></div></chart-split>':'<div class="chart"></div><a href="chart.html" target="_blank" rel="noopener">Open market chart ↗</a>'}
      </div>`;
    const buttons=root.querySelectorAll('button');
    const quote=root.querySelector('.quote');
    function choose(index){
      const sample=examples[index],bars=sample.candles;
      const fmt=sample.formatPrice;
      const last=bars.at(-1);
      const value=last.close??last.value;
      const day=bars.slice(-288);
      const fields=entries=>entries.map(([k,v])=>'<span>'+k+'<strong>'+v+'</strong></span>').join('');
      const normal='<div>'+sample.label+'</div><b>'+(sample.prefix||'')+fmt(value)+'</b>';
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',i===index));
      MarketChart.mount(root.querySelector('.chart'),{
        ...sample,intervals:[5,15,30,60],initialInterval:30,
        onInspect(bar){
          if(!bar){quote.innerHTML=normal;return;}
          const values=[['Open',fmt(bar.open)],['High',fmt(bar.high)],['Low',fmt(bar.low)],['Close',fmt(bar.close)]];
          if(bar.volume!=null)values.push(['Volume',Math.round(bar.volume)]);
          quote.innerHTML=fields(values);
        }
      });
      quote.innerHTML=normal;
      if(full){
        const metrics=[['24h low',fmt(Math.min(...day.map(b=>b.low??b.value)))],
          ['24h high',fmt(Math.max(...day.map(b=>b.high??b.value)))]];
        if(last.volume!=null)metrics.push(['24h volume',Math.round(day.reduce((sum,b)=>sum+b.volume,0)).toLocaleString('en-US')]);
        root.querySelector('.stats').innerHTML='<div>'+fields(metrics)+'</div><p>Hold and slide to inspect. Pinch to change detail or drag the handle to resize.</p>';
      }
    }
    buttons.forEach((b,i)=>b.onclick=()=>choose(i));
    choose(0);
  }
  if(window.registerB) window.registerB('Market chart',root=>demo(root));
  else demo(document.querySelector('main').attachShadow({mode:'open'}),true);
})();
