// Shared mobile navigation and bottom sheet. All interactions stay local.
const $ = selector => document.querySelector(selector);
const query = new URLSearchParams(location.search);
const assets = '../../apps/web/public/wallet-mock/';
const icons = {
  search:'<circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/>',
  bell: '<path d="M5 18h14l-2-3V9a5 5 0 0 0-10 0v6zM10 20q2 3 4 0M12 2v2"/>',
  feed: '<path d="M3 9v11h11M7 5v11h11"/><rect x="11" y="2" width="10" height="10" rx="1"/>',
  wallet: '<path fill="currentColor" stroke="none" d="M3 4h16v2H6v13h13v2H3zM7 7h14v11H7zm9 4v3h3v-3z" fill-rule="evenodd"/>',
  apps: Array.from({length:9}, (_, i) => `<rect fill="currentColor" stroke="none" x="${3+i%3*7}" y="${3+Math.floor(i/3)*7}" width="4" height="4"/>`).join(''),
  bookmark: '<path d="M6 4h12v16l-6-4-6 4z"/>'
};
function icon(name, filled = false, size = 21) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="${filled?'currentColor':'none'}">${icons[name]}</svg>`;
}

const catalog = [
  ['Spot','↗','Explore tokens and prices','Tokens'],
  ['Wallet Swap','⇄','Exchange tokens on Solana','Open swap'],
  ['Phoenix','phoenix.svg','Trade perpetual futures','Perps · 24h'],
  ['Meteora','meteora.svg','Provide liquidity in a price range','All pools'],
  ['Orca','orca.svg','Explore Whirlpools · Read only','Browse only'],
  ['Raydium','raydium.svg','Browse CLMM pools · Read only','Browse only'],
  ['Kamino','kamino.png','Check supply rates · Read only','Browse only'],
  ['Polymarket','polymarket.svg','Explore event outcomes','All markets']
].map(([name,mark,purpose,action])=>({name,mark,purpose,action}));
function launcherMark(name,size=24) {
  const app=catalog.find(a=>a.name.toLowerCase()===name.toLowerCase());
  if (!app) return '';
  const large=size>34;
  const {mark}=app;
  const native=mark==='↗'||mark==='⇄';
  const background=name==='Polymarket'?'var(--bone)':name==='Kamino'?'#051d38':!large?'transparent':native?'var(--lift)':'var(--ground)';
  const ratio=['Orca','Kamino','Meteora'].includes(name)?1:name==='Polymarket'?.66:!large?.9:name==='Raydium'?.76:.64;
  const w=Math.round(size*ratio);
  const symbol=mark==='⇄'
    ? '<path d="M3 15V11H32L24 3" stroke="var(--bone)" stroke-width="3.5"/><path d="M35 23V27H6L14 35" stroke="var(--gold)" stroke-width="3.5"/>'
    : '<path d="M6 31V17m17 16V15m9 7V5" stroke="var(--bone)" stroke-width="2"/><path d="M6 27v-6m17 7v-9m9-2V9" stroke="var(--bone)" stroke-width="6"/><path d="M14.5 3v20" stroke="var(--gold)" stroke-width="2"/><path d="M14.5 8v10" stroke="var(--gold)" stroke-width="6"/>';
  const image=native?`<svg width="${w}" height="${w}" viewBox="0 0 38 38" fill="none" stroke-linejoin="round">${symbol}</svg>`:
    name==='Polymarket'?`<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="#3359ec" stroke-width="2"><path d="M2 6L22 1V23L2 18ZM2 6L22 12 2 18"/></svg>`:appMark(mark,w);
  return `<span class="launcher-mark" style="width:${size}px;height:${size}px;background:${background}">${image}</span>`;
}
function appMark(mark,size) {
  const dir=['orca.svg','raydium.svg'].includes(mark) ? 'shared/assets/' : assets;
  return mark.includes('.') ? `<img alt="" width="${size}" height="${size}" src="${dir+mark}">` : `<b>${mark}</b>`;
}
const page = document.body.dataset.page;
const legacyLatest = query.get('tab') === 'latest' || (!query.has('tab') && (query.has('post') || query.has('scenario')));
const tabs = legacyLatest ? ['Latest','Stories','Calendar','Activity'] : ['Stories','Calendar','Activity'];
const active = page==='Feed' ? tabs.find(t=>t.toLowerCase()===query.get('tab')) || tabs[0] : page;
function bottomBar(current) {
  return '<footer>'+['Feed','Apps','Wallet'].map(name =>
    `<button data-out="${name}" ${name===current?'aria-current="page"':''}>${icon(name.toLowerCase())}${name}</button>`
  ).join('')+'</footer>';
}
function openMarket(name,params='') {
  const venue=name.toLowerCase();
  const url=new URL(venue==='wallet swap'?'wallet.html':venue==='meteora'?'meteora.mock.html':'market.html',location.href);
  url.search=params;
  if (url.pathname.endsWith('/market.html')) url.searchParams.set('venue',venue);
  if (query.has('embed')) url.searchParams.set('embed','1');
  if (venue==='meteora' && url.searchParams.has('pool')) url.hash='pool-detail-top';
  location.href=url;
}
function navigate(screen) {
  const pages = { Feed:'feed.html', Apps:'apps.html', Wallet:'wallet.html', Connect:'wallet-connect/index.html' };
  if (pages[screen] && parent!==window && window.name==='language') {
    parent.postMessage({t:'mb-nav',tab:screen.toLowerCase()},'*');
    return;
  }
  const url = new URL(pages[screen] || pages.Feed,location.href);
  if (tabs.includes(screen)) url.searchParams.set('tab',screen.toLowerCase());
  if (query.has('embed')) url.searchParams.set('embed','1');
  location.href=url;
}
const phone = $('#phone');
function phoneStatus() {
  return `<div class="status" aria-hidden="true">
      <b>12:24</b>
      <svg viewBox="0 0 76 16" width="76" height="16" fill="currentColor">
        <path d="M1 14V9H4V14ZM6 14V7H9V14ZM11 14V4H14V14ZM16 14V1H19V14ZM24 5Q32-2 41 5L39 7Q32 2 26 7ZM27 9Q32 4 38 9L36 11Q32 8 29 11ZM30 12Q32 10 35 12L33 15Z"/>
        <rect x="48" y="2" width="24" height="12" rx="3"/><rect x="73" y="5" width="2" height="6" rx="1"/>
      </svg>
    </div>`;
}
if (page==='Market') {
  phone.innerHTML=phoneStatus()+'<section id="market"></section><div id="gesture"></div>';
} else if (phone) {
  phone.innerHTML = `
    ${phoneStatus()}
    <header>
      <img src="ref/wordmark.png" alt="MyBoon">
      <button data-out="Search" aria-label="Search apps" data-icon="search" hidden></button>
      <button data-out="Notifications" aria-label="Notifications" data-icon="bell"></button>
      <button data-out="Profile" aria-label="Profile" class="avatar">6</button>
    </header>
    <nav class="segments" aria-label="Feed"></nav>
    <button id="fresh" hidden>↑ 3 new updates</button>
    <section id="list" aria-label="Latest updates" tabindex="0"></section>
    ${bottomBar(page)}
    <div id="gesture"></div>
    <div id="toast" role="status" hidden></div>`;
  $('.segments').hidden = page==='Apps';
  $('[data-out="Search"]').hidden = page!=='Apps';
  $('.segments').innerHTML=tabs.map(name=>
    `<button data-out="${name}" ${name===active?'aria-current="page"':''}>${name}</button>`).join('');
  $('#list').setAttribute('aria-label',active);
  document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));
}
(phone || document.body).insertAdjacentHTML('beforeend',`<dialog aria-labelledby="heading">
      <div class="grab"></div>
      <div id="bar"><strong id="heading"></strong><button aria-label="Close" id="close">×</button></div>
      <div id="sheet"></div>
    </dialog>`);
const list = $('#list');
const sheet = $('#sheet');
const modal = $('dialog');

let timer;
function stop() { clearInterval(timer); timer = undefined; }
function show(title, html, detail = false) {
  stop();
  modal.classList.toggle('detail', detail);

  $('#heading').textContent = title;
  sheet.innerHTML = html;
  if (typeof syncBookmarks==="function") syncBookmarks();
  if (!modal.open) modal.showModal();
  sheet.scrollTop = 0;
}

{
  $('#close').onclick = () => modal.close();
  modal.onclose = stop;
  modal.onclick = e => { if (e.clientY < modal.getBoundingClientRect().top && e.target===modal) modal.close(); };
  for (const bar of [$('dialog .grab'),$('#bar')]) {
    bar.onpointerdown = e => {
      if (e.target.closest('button')) return;
      bar.setPointerCapture(e.pointerId);
      bar.onpointerup = up => { if (up.clientY-e.clientY>48) modal.close(); };
    };
  }
}
let toastTimer;
function toast(message) {
  const box = modal.open ? $('#boundary') : $('#toast');
  if (!box) return;
  box.textContent=message;
  box.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>box.hidden=true,2200);
}
document.addEventListener('click', e => {
  const name=e.target.closest('[data-out]')?.dataset.out;
  if (!name) return;
  if (name===active || (name===page && active==='Latest')) return (list || $('.wscroll')).scrollTop=0;
  if (tabs.includes(name) || ['Feed','Apps','Wallet','Connect'].includes(name)) return navigate(name);
  if (catalog.some(app=>app.name===name)) return openMarket(name,e.target.closest('[data-out]').dataset.params);
  if (name==='Search') return;
  if (name==='Profile') return show('Profile','<button class="retry" data-out="Connect">Connect wallet</button>');
  if (name==='Notifications') return notifications();

});

function notifications() {
  show('Notifications', `
    <h2>Market Intelligence · Recommended</h2>
    <p class="notification-copy">Get major news even when you don’t follow a story. Up to three news alerts a day, muted from 10 PM to 7 AM local time.</p>
    <button class="notification-option" aria-pressed="false">Turn on Market Intelligence</button>
    <h2>Story alerts</h2>
    <p class="notification-copy">Open a story to turn on alerts for new updates.</p>
    <h2>Market prices</h2>
    <button class="notification-option" aria-pressed="false">Turn on automatic BTC and SOL alerts</button>
    <h2>Calendar reminders</h2>
    <p class="notification-copy">Open an upcoming event in Calendar and tap “Remind me” to get a reminder on this device.</p>
  `);
  for(const button of sheet.querySelectorAll('.notification-option')) {
    const label=button.textContent.slice(8);
    button.onclick=()=>{
      const next=button.getAttribute('aria-pressed')!=='true';
      button.setAttribute('aria-pressed',String(next));
      button.textContent=(next?'Stop ':'Turn on ')+label;
    };
  }
}
