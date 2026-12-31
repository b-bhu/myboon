// Common primitives for the mobile studies. Rendering stays synchronous for file://.
const marks = {
  back:'M20 12H4m7-7-7 7 7 7',next:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',up:'m6 15 6-6 6 6',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5',
  bell:'M5 10a7 7 0 0 1 14 0c0 4 1 5 2 7H3c1-2 2-3 2-7ZM10 20q2 2.8 4 0M12 2v1',
  profile:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 20a8 6 0 0 1 16 0Z',
  book:'M5 4q0-1 1-1h12q1 0 1 1v17l-7-4-7 4Z',
  feed:'M3 10v11h11M7 6v11h11M11 3h10v10H11Z',
  apps:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  wallet:'M20 10V7H5a2 2 0 1 1 0-4h13v4M3 5v13a2 2 0 0 0 2 2h15v-4m1-5h-5a2.5 2.5 0 1 0 0 5h5z',
  check:'m4 12 5 5L20 6',close:'M5 5l14 14M5 19 19 5',plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  swap:'M3 8h17l-4-4m5 12H4l4 4',move:'M9 8H3V3h6zm12 13h-6v-5h6zM14 5h4v6m-3-3 3 3 3-3M10 19H6v-6m-3 3 3-3 3 3',
  send:'M5 19 19 5M6 5h13v13',receive:'M19 5 5 19M5 6v13h13',arrow:'M3 12h17m-7-7 7 7-7 7',
  history:'M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v5l3 2',
  eye:'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  hidden:'M3 3l18 18M5.5 6.5Q3 9 2 12q6 10 14 6M9 5q8-2 13 7l-2 3M9 10q-1 5 5 5',
  copy:'M8 8h12v13H8zM4 16V3h11', info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v6M12 7v.5',
  settings:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  chart:'M3 19V5m0 14h18M6 14l5-6 4 3 6-7',calendar:'M3 5h18v16H3zM8 3v5M16 3v5M3 11h18',
  edit:'m4 16 13-13 4 4L8 20l-5 1Zm10-10 4 4',refresh:'M4 10a8 8 0 0 1 15-3l2 3M21 4v6h-6M20 14a8 8 0 0 1-15 3l-2-3m0 6v-6h6',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  expand:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',list:'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13',
  star:'m12 2 3 6.5 7 .9-5.2 5 1.4 7-6.2-3.6-6.2 3.6 1.4-7-5.2-5 7-.9Z',
  lock:'M4 10h16v11H4ZM7 10V7a5 5 0 1 1 10 0v3m-5 5v2',more:'M5 11v2m7-2v2m7-2v2',filter:'M3 5h18M6 12h12m-9 7h6',
  external:'M14 3h7v7M21 3 10 14M10 5H4v15h15v-6',alert:'M12 3 2 21h20ZM12 10v4m0 3v.5',
  repeat:'M3 11V6h17l-4-4m5 11v5H4l4 4',bank:'M2 9 12 3l10 6H2Zm3 3v5m5-5v5m4-5v5m5-5v5M3 21h18',
  sea:'m3 14 9-4 9 4-4 5H7ZM7 12V6h10v6m-5-6V3M4 22h16',left:'m15 6-6 6 6 6',
  play:'M6 4v16l13-8z',pause:'M8 5v14m8-14v14',mail:'M2 5h20v14H2ZM2 6l10 7L22 6',
  pin:'m14 3 7 7-4 1-4 4-1 5-8-8 5-1 4-4zM8 16l-5 5',
  layers:'m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  reset:'M3 10a9 9 0 1 1 1 7M3 4v6h6',image:'M2 4h20v16H2ZM2 17l6-6 5 5 3-3 6 6',
};
function I(key,size=21) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${marks[key]||marks.info}"/></svg>`;
}
const E = str=>String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const N = (n,d=2)=>Number(n).toLocaleString('en-US',{maximumFractionDigits:d});
const USD = n=>Number(n).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:Math.abs(n)<1?6:2});
const change = arr=>100*(arr.at(-1)/arr[0]-1);
const pct = n=>(n<0?'−':n>0?'+':'')+Math.abs(n).toFixed(2)+'%';
const delta = n=>`<span class="mono ${n<0?'down':n>0?'up':'dim'}">${pct(n)}</span>`;
function B(key,html,cls='',value='',label='') {
  return `<button type="button" data-do="${E(key)}" data-val="${E(value)}" class="${cls}" ${label?`aria-label="${E(label)}"`:''}>${html}</button>`;
}
function H(title,extra='') {
  return `<header class="top">${B('back',I('back'),'ico','','Back')}<h2 class="grow">${title}</h2>${extra}</header>`;
}
function seg(labels,active,action) {
  return `<div class="seg" style="--count:${labels.length};--active:${Math.max(0,labels.indexOf(active))}">${labels.map(label=>`<button data-do="${action}" data-val="${E(label)}" aria-pressed="${label===active}">${E(label)}</button>`).join('')}</div>`;
}
const assetDir='../../../apps/web/public/wallet-mock/';
const venues=['Spot','Wallet Swap','Phoenix','Meteora','Orca','Raydium','Kamino','Polymarket'];
const DEMO_NOW=Date.UTC(2026,11,23,16);
const prices={SOL:59.93,USDC:1,JUP:.2124,BTC:48106,ETH:1538.1,BONK:.000022,WIF:.419,JTO:2.12,USDT:1};
function C(key,size=32) {
  const logos={Orca:'../shared/assets/orca.svg',Raydium:'../shared/assets/raydium.svg',Kamino:assetDir+'kamino.png',
    Phoenix:assetDir+'phoenix.svg',Meteora:assetDir+'meteora.svg',Polymarket:assetDir+'polymarket.svg',Solana:assetDir+'solana.svg',EVM:assetDir+'ethereum.svg',Pacifica:assetDir+'pacifica.png',Polygon:assetDir+'polygon.png',pUSD:assetDir+'polymarket.svg'};
  let logo=logos[key];
  if(!logo && (Object.hasOwn(prices,key)||['NVDA','ZEC','STRK'].includes(key)))logo='../../../packages/api/assets/token-icons/'+key.toLowerCase()+(['BONK','WIF','JUP','JTO','USDT','STRK','ZEC'].includes(key)?'.svg':'.png');
  const special={
    Spot:'<path stroke="currentColor" stroke-width="2" d="M5 10v11M12 2v16M19 5v15"/><path stroke="currentColor" stroke-width="4" d="M5 13v5m14-10v8"/><path stroke="var(--gold)" stroke-width="4" d="M12 5v8"/>',
    'Wallet Swap':'<path stroke="currentColor" d="M2 10V7h18l-5-5"/><path stroke="var(--gold)" d="M22 14v3H4l5 5"/>'
  }[key];
  const content=key==="Polymarket"||key==="pUSD"?'<svg viewBox="0 0 24 24" width="64%" height="64%" fill="none" stroke="#2E5CFF" stroke-width="2"><path d="M2 6L22 1V23L2 18ZM2 6L22 12 2 18"/></svg>':special?`<svg viewBox="0 0 24 24" fill="none" stroke-linejoin="round" stroke-width="2.2">${special}</svg>`:
    logo?`<img alt="" src="${logo}">`:I(key==='OIL'?'sea':'bank',size*.62);
  return `<span class="mark" data-mark="${E(key)}" style="--size:${size}px">${content}</span>`;
}
function avatar(){return '<span class="avatar" aria-hidden="true"></span>'}
function mainHeader(s,a,extra='') {
  return `<header class="top brand"><img alt="MyBoon" src="../ref/wordmark.png">${extra}${B('go',I('bell'),'ico','alerts','Notifications')}${B('profile',a.data.connected?avatar():I('profile'),'ico','','Profile')}</header>`;
}

// The demo reuses the hourly SOL series in the shared Feed study for its simulated trading session.
const solCloses=[61.3934,60.7168,60.9712,61.6806,62.2862,61.9349,61.5604,61.9423,62.1618,61.6083,60.4919,61.2262,60.8354,60.9341,61.555,61.3928,61.7092,61.1942,61.7787,61.6534,62.7257,62.8128,62.1612,62.1404,61.4389,60.9042,61.0457,61.6112,60.0535,60.1469,59.8284,59.7012,59.5731,59.319,59.2604,59.2451,58.9843,59.0784,59.2237,59.3878,59.5831,59.8715,59.9867,59.5245,59.9013,60.1536,59.8809,60.2588,59.93];
function series(symbol,range='1D') {
  if(symbol==='SOL' && ['24H','1D','48H'].includes(range.toUpperCase()))return solCloses.slice(range.toUpperCase()==='48H'?0:-25);
  let seed=[...symbol+range].reduce((x,c)=>x*31+c.charCodeAt(0),47)%2147483647;
  const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  const daily={BTC:1.84,ETH:-.86,JUP:5.80,WIF:2.2,JTO:-.9,BONK:-3.2,USDT:-.01,USDC:0};
  const move=(range==='1D'?daily[symbol]:null)??((rand()-.46)*26);
  let n=0;
  const path=Array.from({length:73},()=>n+=rand()-.5);
  const end=prices[symbol]||1;
  return path.map((p,i)=>{
    let t=i/(path.length-1);
    return end*((1-t)/(1+move/100)+t+(p-path[0]*(1-t)-path.at(-1)*t)*Math.max(.001,Math.abs(move))*.004);
  });
}
function spark(values,width=82,height=34) {
  const min=Math.min(...values), span=Math.max(...values)-min;
  const d=values.map((v,i)=>[i*100/(values.length-1),span?32-30*(v-min)/span:17].join(',')).join(' ');
  return `<svg class="spark ${change(values)>=0?'up':'down'}" aria-hidden="true" width="${width}" height="${height}" viewBox="0 0 100 34" preserveAspectRatio="none"><polyline points="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
