// AppsLanding.tsx and features/home/shortcuts. Local examples from 18 December.
const findApp=name=>catalog.find(app=>app.name===name);
const shortcuts = {
  Phoenix: [
    ['SOL-PERP','symbol=SOL','$55.75','−0.34%', [14,16,16,15,14,13,9,10,7,9,6,9,7,4,6,5,12,14,18,25,21,24,22,24,21]],
    ['BTC-PERP','symbol=BTC','$44,902','−0.56%', [15,16,12,13,11,13,12,13,10,13,13,10,8,5,8,10,7,8,9,13,21,25,17,19,18,21]],
    ['ETH-PERP','symbol=ETH','$1,429.4','+1.66%', [24,22,22,17,20,15,12,8,7,6,6,5,6,5,6,5,4,8,15,19,15,14,17,15,17]]
  ],
  Meteora: poolShortcuts,
  Polymarket: predictionShortcuts.map(([id,title,price,volume])=>[title,'item='+id,price,volume]),
  'Wallet Swap': [['1 SOL → USDC','mode=swap']],
  Spot: [['Bitcoin','symbol=cbBTC']],
  Orca: [['SOL / USDC','row=0']],
  Raydium: [['SOL / USDC','row=0']],
  Kamino: [['USDC','row=5']]
};
const options=Object.entries(shortcuts).flatMap(([name,rows])=>rows.map(row=>({name,row})));
const defaults=options.filter(o=>o.name==='Phoenix'||['pool=sol','item=btc','mode=swap'].includes(o.row[1])).map(pinId);
const key='myboon.design.apps';
let prefs={list:false, pins:defaults};
try {
  const saved=JSON.parse(sessionStorage.getItem(key));
  if (Array.isArray(saved?.pins)) prefs=saved;
} catch {}
function save(){
  try { sessionStorage.setItem(key,JSON.stringify(prefs)); } catch {}
  renderApps();
}
function launcher({name,purpose},compact=false){
  return `<button class="${compact?'entry':'tile'}" data-out="${name}">
    ${launcherMark(name,compact?38:Math.min(76,Math.round((phone.clientWidth-20)/(phone.clientWidth<350?3:4)*.74)))}
    <span>${name}${compact?`<small>${purpose}</small>`:''}</span>${compact?'›':''}</button>`;
}
const coin=name=>`<img class="token" width="28" height="28" src="../../packages/api/assets/token-icons/${name.toLowerCase()}.png" alt="">`;
// Venue and row are both needed since Orca and Raydium have the same pair.
function pinId({name,row}) {return name+'|'+row[1]}
function selected(o){return prefs.pins.includes(pinId(o))}
function shortcut(name,[label,params,value,change,plot]){
  let content;
  if(name==='Phoenix'){
    const points=plot.map((y,i)=>[i*100/(plot.length-1),y].join(',')).join(' ');
    content=`${coin(label.split('-')[0])}<strong>${label}</strong>
    <svg class="trend" viewBox="0 0 100 30" fill="none"><path d="M0 15H100" stroke="var(--line)" stroke-dasharray="3 3"/>
      <polyline points="${points}" stroke="currentColor" stroke-width="1.6"/></svg>
    <span class="quote-value">${value}<small>${change}</small></span>`;
  } else if(name==='Meteora'){
    const [a,b]=label.split(' / ');
    const badge=s=>['SOL','USDC'].includes(s)?coin(s):`<span class="coin-letter">${s[0]}</span>`;
    content=`<div class="pair">${badge(a)}${badge(b)}<strong>${label}</strong>
      <svg viewBox="0 0 156 46">${Array.from({length:30},(_,i)=>{
        const h=39+Math.round(2*Math.cos(i*.4))+(i===15?3:0);
        return `<rect x="${5.2*i}" y="${46-h}" width="4.3" height="${h}" fill="${i===15?'var(--gold)':i<15?'#a999fe':'#69b6f4'}"/>`
      }).join('')}</svg></div>
      <div class="numbers">${['Liquidity','24h volume','Base fee'].map((title,i)=>`<span>${title}<b>${[value,change,plot][i]}</b></span>`).join('')}</div>`;
  } else if(name==='Polymarket'){
    content=`<div class="prediction"><div><strong>${label}</strong><small>${(change/1000).toFixed(1)}K 24h volume</small></div>
      <span class="gauge" style="--yes:${value*2.6}deg"><b>${Math.round(value)}%</b>Yes</span></div>
      <div class="sides"><span>Yes <b>${value}¢</b></span><span>No <b>${100-value}¢</b></span></div>`;
  } else {
    const estimate={'Wallet Swap':['55.6586 USDC','Jupiter estimate'],Spot:['$44,846.15','cbBTC'],Orca:['$13.8M TVL','0.04% fee'],Raydium:['$5.1M TVL','0.04% fee'],Kamino:['4.69186%','Supply APY']}[name];
    content=`<strong>${label}</strong><span class="quote-value">${estimate[0]}<small>${estimate[1]}</small></span>`;
  }
  return `<button class="quote ${name.toLowerCase().split(' ')[0]} ${name==='Phoenix'&&change.startsWith('+')?'gain':''}" data-out="${name}" data-params="${params}">${content}</button>`;
}
function renderApps(){
  const cards=Object.keys(shortcuts).map(name=>{
    const rows=options.filter(o=>o.name===name && selected(o));
    if(!rows.length)return '';
    return `<article><button class="entry" data-out="${name}">${launcherMark(name,22)}
      <strong>${name}</strong><small>${findApp(name).action}　›</small></button>
      ${rows.map(o=>shortcut(name,o.row)).join('')}</article>`;
  }).join('');
  list.innerHTML=`<div class="row"><h1>Apps</h1>
    <button aria-label="Grid view" aria-pressed="${!prefs.list}"><svg width="21" height="21" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M2 2h6v6H2zM12 2h6v6h-6zM2 12h6v6H2zM12 12h6v6h-6z"/></svg></button>
    <button aria-label="List view" aria-pressed="${prefs.list}"><svg width="21" height="21" viewBox="0 0 20 20" stroke="currentColor" stroke-width="2"><path d="M2 5h2m2 0h12M2 10h2m2 0h12M2 15h2m2 0h12"/></svg></button></div>
    <div class="${prefs.list?'rows':'grid'}">${catalog.map(app=>launcher(app,prefs.list)).join('')}</div>
    <div class="row shortcuts"><h2>Market shortcuts</h2><button id="edit">✎ Edit</button></div>
    ${cards||'<button id="choose">Choose your first market</button>'}`;
  list.querySelectorAll('[aria-pressed]').forEach((button,i)=>button.onclick=()=>{prefs.list=!!i;save()});
  $('#edit').onclick=edit;
  if($('#choose')) $('#choose').onclick=edit;
}
function edit(){
  show('Edit shortcuts',options.map(o=>
    `<button class="entry option" role="checkbox" aria-checked="${selected(o)}">${launcherMark(o.name,24)}<span>${o.row[0]}<small>${o.name}</small></span></button>`
  ).join('')+'<button id="restore">Restore default shortcuts</button><button id="done">Done</button>');
  const changed=()=>$('#restore').hidden=JSON.stringify(prefs.pins)===JSON.stringify(defaults);
  changed();
  sheet.querySelectorAll('.option').forEach((button,i)=>button.onclick=()=>{
    const ids=new Set(prefs.pins),id=pinId(options[i]);
    if(ids.has(id))ids.delete(id);else ids.add(id);
    prefs.pins=options.map(pinId).filter(x=>ids.has(x));
    button.setAttribute('aria-checked',String(ids.has(id)));
    changed();save();
  });
  $('#restore').onclick=()=>{prefs.pins=defaults;save();edit()};
  $('#done').onclick=()=>modal.close();
}
$('[data-out="Search"]').onclick=()=>{
  show('Search apps','<input type="search" aria-label="App or activity" placeholder="App or activity"><div id="results"></div>');
  const field=$('#sheet input');
  field.oninput=()=>{
    const tasks=['trade','trade','trade','earn','earn','earn','earn','predict'];
    $('#results').innerHTML=catalog.filter((app,i)=>(app.name+' '+app.purpose+' '+tasks[i]).toLowerCase().includes(field.value.trim().toLowerCase()))
      .map(app=>launcher(app,true)).join('')||'<small>No matching apps</small>';
  };
  field.oninput();
  field.focus();
};
addEventListener('resize',renderApps);
renderApps();
