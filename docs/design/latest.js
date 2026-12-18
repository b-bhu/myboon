// Feed → Latest
const scenario = query.get('scenario') || 'first';
const bitcoin = scenario==='bitcoin';
const updates = bitcoin ? bitcoinDay : sampleUpdates;
const earlierToday = query.get('variant')==='earlier-today';
if (bitcoin) $('.status b').textContent='11:08';
const showDescription = query.get('variant') !== 'no-description';
const saved = new Set();
const find = id => updates.find(item => item.id === id);
const missed = updates.slice(0, 3);
function identity(item) {
  const src = {hyperliquid:'hyperliquid.png',solana:'solana.svg',jupiter:'jupiter.png'}[item.slug || item.id];
  let avatar = src ? `<img src="${assets+src}" alt="">` : item.name[0];
  if (item.slug==='bitcoin') avatar='<span class="btc">₿</span>';
  if (item.id === 'ethereum') avatar = '<svg width="12" height="19" viewBox="0 0 12 19" fill="currentColor"><path d="M6 0 0 9l6 3 6-3zM0 10l6 9 6-9-6 3z"/><path fill="#999" d="M6 0 0 9l6 3zM0 10l6 9v-6z"/></svg>';
  return `<span class="identity"><span aria-hidden="true" class="portrait ${item.id}">${avatar}</span><b>${item.name}</b><small>${item.age}</small></span>`;
}
function bookmark(item) {
  return `<button class="bookmark" data-save="${item.id}"></button>`;
}
function syncBookmarks() {
  document.querySelectorAll('[data-save]').forEach(button => {
    const active = saved.has(button.dataset.save);
    button.setAttribute('aria-pressed', active);
    button.setAttribute('aria-label', active ? 'Remove bookmark' : 'Save update');
    button.innerHTML = icon('bookmark', active);
  });
}

function time(publication,offset, full = false) {
  const t = new Date(publication + offset*3600000);
  return 'Dec ' + t.getUTCDate() + (full ? ', 2026 · ' : ' ') + t.toISOString().slice(11,16) + (full ? ' UTC' : '');
}
function chart(item, series, cursor, interactive = false, playing = false) {
  const last = series.length - 1;
  const start = series === item.before ? -last : 0;
  const stamp = (offset,full) => time(item.cutoff ?? Date.UTC(2026,11,17,4),offset,full);
  const points = series.slice(0, cursor+1);
  const lo = Math.min(...points), hi = Math.max(...points);
  const h = interactive ? 144 : 92;
  const x = i => 7 + i/last * 314;
  const y = value => hi === lo ? h/2 : h-8-(value-lo)/(hi-lo)*(h-16);
  const coords = points.map((v,i) => x(i)+','+y(v)).join(' ');
  const change = (series[cursor]/series[0]-1)*100;
  const delta = `<span class="${change<0?'negative':'positive'}">${change>0?'+':''}${change.toFixed(2)}%</span>`;
  const price = '$' + series[cursor].toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  return `<span class="row"><b>${item.symbol || 'ETH'} / USD</b>
    ${!interactive ? `<span class="number">${price} ${delta}</span>` : ''}
    <span class="axis">${last}H</span>
    ${interactive ? `<button class="replay">${playing?'Pause':cursor===last?'Replay':'Play'}</button>` : ''}</span>
    ${interactive ? `<span class="row"><span><b class="number">${price}</b><br>${delta}</span><span class="dim">${stamp(start+cursor,true)}</span></span>` : ''}
    <svg class="plot" viewBox="0 0 328 ${h}" preserveAspectRatio="none" aria-hidden="true">
      ${[.2,.5,.8].map(f=>`<path stroke="var(--line)" opacity=".55" d="M7 ${h*f}h314"/>`).join('')}
      ${interactive ? `<path stroke="var(--gold)" stroke-dasharray="3 4" d="M${x(cursor)} 4v${h-8}"/>` : ''}
      <polygon points="${coords} ${x(cursor)},${h} 7,${h}" fill="currentColor" opacity=".07"/>
      <polyline points="${coords}" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>
      <circle cx="${x(cursor)}" cy="${y(series[cursor])}" r="4.5" stroke="var(--screen)" stroke-width="1.5" fill="var(--gold)"/>
    </svg>
    <span class="axis row"><span>${stamp(start)}</span><span>${stamp(start+last)}</span></span>`;
}

function timeline(state) {
  const returning = state !== 'first' && !bitcoin;
  const toolbar = `<div class="toolbar">
    ${returning ? `<button class="missed" data-menu="missed">${missed.length} new</button><button id="resume">Resume →</button>` : ''}
    <button class="saved" data-menu="saved">${icon('bookmark',true,17)} Saved updates</button>
  </div>`;
  const available = !['empty','error','loading'].includes(state);
  let body;
  if (!available) {
    body = state === 'loading' ?
      '<article class="state" aria-label="Loading updates"><i></i><i></i><i></i><i></i></article>'.repeat(3) :
      `<div class="state">${state==='empty'?'No published updates yet':'Updates unavailable<button class="retry">Try again</button>'}</div>`;
  } else {
    body = updates.map((item,i) => `
      ${returning && i===missed.length ? '<div class="visit">Your last visit</div>' : ''}
      <article id="post-${item.id}">
        <button class="open" data-post="${item.id}">
          ${identity(item)}
          <span class="title">${item.title}</span>
          ${showDescription ? `<span class="preview">${item.body.split('\n')[0]}</span>` : ''}
          ${item.before ? `<span class="chart">${chart(item,item.before,item.before.length-1)}<span class="dim">UTC</span></span>` : ''}
        </button>
        ${bookmark(item)}
      </article>`).join('');
  }
  list.innerHTML = toolbar + (available ? '<div class="credit">Powered by CoinGecko API</div>' : '') + body;
  if (earlierToday && available) installEarlierToday(list,updates,query.get('expanded'),show);
  syncBookmarks();
  $('#fresh').hidden = state !== 'new';
  if (state === 'new') resume();
}
function resume() {
  list.scrollTop = $('.visit').getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
}

function menu(name) {
  const isSaved = name==='saved';
  const rows = isSaved ? Array.from(saved, find) : missed;
  show(isSaved?'Saved updates':'Since your last visit', rows.length ?
    rows.map(item => `<div class="menu-item"><button data-post="${item.id}">${item.title}</button>${isSaved?bookmark(item):''}</div>`).join('') :
    `<div class="menu-item">${icon('bookmark')}Tap the bookmark on an update to save it here.</div>`);
}
// These route previews stop at the boundary of the Feed design.
function destinations() {
  const apps = [2,0,1,7,3,4,5,6].map(i=>catalog[i]);
  return `<section><h2>Take action</h2><div class="venues">
    ${apps.map(({name},i)=>`<button data-out="${name}">
      ${launcherMark(name,24)}
      <span>${name}</span><span>${i>4?'Read only':'Open app'}</span>
    </button>`).join('')}
    </div><div class="dim" id="boundary" role="status"></div></section>`;
}
function detail(item) {
  show('Latest update', `
    <div class="identity">${identity(item)}${bookmark(item)}</div>
    <h1>${item.title}</h1>
    <p>${item.body}</p>
    ${item.before ? `<div class="segments">
      <button data-window="before">Before update</button><button data-window="after">After update</button>
    </div>
    <div class="chart">
      <div id="graph"></div>
      <input type="range" min="0" aria-label="Hourly close">
      <div class="steps">${['Start','Previous','Next','Last'].map(label=>`<button>${label}</button>`).join('')}</div>
      <span class="dim">Powered by CoinGecko API</span>
    </div>` : ''}${destinations()}`, true);
  sheet.dataset.post=item.id;
  if (item.before) replay(item);
}
function replay(item) {
  let series, last;
  const slider = $('#sheet input');
  const graph = $('#graph');
  const steps = [...document.querySelectorAll('.steps button')];
  function draw(i) {
    if (i===last) stop();
    slider.value = i;
    graph.innerHTML = chart(item,series,i,true,!!timer);
    steps.forEach((button,k) => button.disabled = k<2 ? !i : i===last);
  }
  function select(windowName) {
    stop();
    series = item[windowName];
    last = series.length-1;
    slider.max = last;
    document.querySelectorAll('[data-window]').forEach(button => {
      button.setAttribute('aria-pressed',button.dataset.window===windowName);
      button.onclick = () => select(button.dataset.window);
    });
    draw(last);
  }
  select('before');
  const seek = i => { stop(); draw(i); };
  slider.oninput = () => seek(+slider.value);
  steps.forEach((button,i) => button.onclick = () => seek([0,+slider.value-1,+slider.value+1,last][i]));
  function inspect(event) {
    const box = $('.detail .plot').getBoundingClientRect();
    seek(Math.round(last * Math.max(0,Math.min(1,(event.clientX-box.left-7)/(box.width-14)))));
  }
  graph.onpointerdown = event => {
    if (document.body.classList.contains('picking') || !event.target.closest('.plot')) return;
    graph.setPointerCapture(event.pointerId);
    inspect(event);
  };
  graph.onpointermove = event => { if (graph.hasPointerCapture(event.pointerId)) inspect(event); };
  graph.onclick = event => {
    if (!event.target.closest('.replay')) return;
    if (timer) stop();
    else {
      if (+slider.value===last) slider.value=0;
      timer = setInterval(() => draw(+slider.value+1),300);
    }
    draw(+slider.value);
    $('.replay').focus({preventScroll:true});
  };
}

document.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  const {save,post,menu:which} = button.dataset;
  if (save) {
    if (saved.has(save)) saved.delete(save);
    else saved.add(save);
    if (modal.open && $('#heading').textContent==='Saved updates') menu('saved');
    syncBookmarks();
  } else if (post) detail(find(post));
  else if (which) menu(which);
  else if (button.id==='resume') resume();
  else if (button.id==='fresh' || button.hasAttribute('data-home')) {
    $('#fresh').hidden = true;
    list.scrollTop=0;
  } else if (button.matches('#list .retry')) timeline('first');
});

if (active==="Latest") {
  timeline(scenario);
  if (bitcoin && find(query.get('post'))) detail(find(query.get('post')));
  if (scenario==='detail' || scenario==='replay') {
    detail(find(query.get('post')) || find('ethereum'));
    if (scenario==='replay') {
      if (query.get('window')==='after') $('[data-window="after"]')?.click();
      const slider=$('#sheet input');
      if (slider && query.has('hour')) {
        slider.value=query.get('hour');
        slider.dispatchEvent(new Event('input'));
      }
      $('#sheet .segments')?.scrollIntoView();
    }
  }
  if (scenario==='saved' || scenario==='missed') menu(scenario);
}
