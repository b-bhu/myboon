'use strict';
// Feed > Latest. Keep the shared phone navigation and the other tabs intact.
if (active === 'Latest') {
  phone.classList.add('latest');
  $('header img').insertAdjacentHTML(
    'afterend',
    '<button id="edition" aria-label="About the last 48 hours"></button>',
  );
  phone.insertAdjacentHTML('beforeend', '<dialog id="updateReader" aria-label="Latest update"></dialog>');
  const sheet = $('#updateReader');
  const scenario = query.get('scenario');
  const icons = {
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.5',
    right: 'M9 5l7 7-7 7',
    back: 'M20 12H4m7 7-7-7 7-7',
    up: 'M12 20V4m-7 7 7-7 7 7',
    line: 'm3 17 7-8 4 4 7-9m-6 0h6v6',
    swap: 'M3 8h17l-4-4M21 16H4l4 4',
  };
  function icon(key, size = 20) {
    return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;
  }
  const escapeHTML = (t) =>
    String(t)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const btn = (action, label, content, cls = 'icon') =>
    `<button data-a="${action}" aria-label="${escapeHTML(label)}" class="${cls}">${content}</button>`;
  function mark(p) {
    const logos = {
      bitcoin: '<b>₿</b>',
      thorchain: '<path fill="#37e4df" d="M18 4 4 12l6 1-4 7 14-9-6-1Z"/>',
      solana:
        '<path fill="#20ebbf" d="M4 7h14l3-3H7z"/><path fill="#7aa8ff" d="M4 10h14l3 3H7z"/><path fill="#b56aff" d="M4 19h14l3-3H7z"/>',
      nvidia:
        '<path d="M1 12Q12 2 22 8v9Q10 21 1 12M5 12q6-7 14-2L16 13Q12 9 9 12l4 3 3-2" stroke="currentColor" stroke-width="1.7" fill="none"/>',
      coinbase:
        '<circle cx="12" cy="12" r="7" stroke="white" stroke-width="4" fill="none" stroke-dasharray="38 6" transform="rotate(24 12 12)"/>',
      binance:
        '<path fill="#f9be32" d="M5 8l7-7 7 7-2 2-5-5-5 5ZM1 12l3-3 3 3-3 3Zm16 0 3-3 3 3-3 3Zm-8 0 3-3 3 3-3 3Zm-4 4 2-2 5 5 5-5 2 2-7 7Z"/>',
      anthropic: '<b>AI</b>',
      cloudflare: '<path fill="#ff9933" d="M1 17a5 5 0 0 1 4-6 7 7 0 0 1 14 1 4 4 0 0 1 4 5Z"/>',
      'us-federal-reserve':
        '<path d="M2 9 12 4l10 5ZM3 20h18M6 12v5m6-5v5m6-5v5" stroke="currentColor" fill="none" stroke-width="2"/>',
    };
    const known = Object.hasOwn(logos, p.entitySlug);
    const m = known ? logos[p.entitySlug] : '<b>' + escapeHTML(p.entityName[0]) + '</b>';
    return `<span class="mark ${known ? p.entitySlug : 'otherLogo'}" aria-hidden="true">${m.startsWith('<b>') ? m : '<svg width="85%" viewBox="0 0 24 24">' + m + '</svg>'}</span>`;
  }

  const { asOf, markets = {} } = window.snapshot;
  const end = Date.parse(asOf),
    hour = 3600000,
    start = end - 48 * hour;
  const clock = (t) => new Date(+new Date(t) + 19800000).toISOString().slice(11, 16);
  const day = (t) =>
    new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const stamp = (t) => day(t) + ' · ' + clock(t);
  const usd = (v) =>
    '$' +
    v.toLocaleString('en-US', {
      minimumFractionDigits: v < 1000 ? 2 : 0,
      maximumFractionDigits: v < 1 ? 10 : 2,
    });
  const ticker = (a) => a.displaySymbol || (/^[A-Z0-9]{1,10}$/.test(a.symbol) ? a.symbol : '');
  const percent = (v) => (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  const eventTime = (p) => Date.parse(p.publishedAt);
  const seen = new Set();
  const posts = [...window.snapshot.posts]
    .filter(
      (p) => p.entitySlug && !seen.has(p.id) && seen.add(p.id) && eventTime(p) >= start && eventTime(p) <= end,
    )
    .sort((a, b) => eventTime(b) - eventTime(a));
  const groups = new Map();
  for (const p of posts) {
    if (!groups.has(p.entitySlug))
      groups.set(p.entitySlug, { name: p.entityName, items: [], focus: 0, all: false });
    groups.get(p.entitySlug).items.push(p);
  }
  document.querySelector('#edition').innerHTML =
    `<strong>48h</strong><span>${stamp(end)} IST</span>${icon('info', 17)}`;
  function story(p, role = 'focus') {
    return `<button class="story ${role}" data-post="${escapeHTML(p.id)}">
    <time>${clock(p.publishedAt)}<small>${day(p.publishedAt)}</small></time>
    <span>${escapeHTML(p.headline)}</span>${icon('right', 15)}</button>`;
  }
  function stories(g) {
    const p = g.items[g.focus],
      older = g.items[g.focus + 1],
      neighbor = older || g.items[g.focus - 1];
    return (neighbor && !older ? story(neighbor, 'near') : '') + story(p) + (older ? story(older, 'near') : '');
  }
  const x = (t) => 8 + (304 * (t - start)) / (end - start);
  function quote(g) {
    if (!g.asset) return '';
    if (!g.market) return '<span class="noquote">No price</span>';
    const latest = g.market.at(-1),
      first = g.market[0],
      change = (latest.close / first.close - 1) * 100;
    return `<span class="ticker"><span>${escapeHTML(ticker(g.asset))}</span> <b>${usd(latest.close)}</b> <em class="${change < 0 ? 'down' : 'up'}">${percent(change)}</em><small>48h</small></span>`;
  }
  function pathFor(g) {
    if (!g.market) return '';
    const prices = g.market.map((q) => q.close),
      min = Math.min(...prices),
      max = Math.max(...prices);
    const y = (v) => 43 - (37 * (v - min)) / (max - min || 1);
    const d = g.market.map((q, i) => (i ? 'L' : 'M') + x(Date.parse(q.time)) + ' ' + y(q.close)).join(' ');
    const gradientId = 'fill-' + posts.indexOf(g.items[0]);
    return `<defs><linearGradient id="${gradientId}" x2="0" y2="1"><stop stop-color="#40daca" stop-opacity=".32"/><stop offset="1" stop-color="#40daca" stop-opacity=".01"/></linearGradient></defs>
    <path d="${d}V54H8Z" fill="url(#${gradientId})"/>
    <path d="${d}" fill="none" stroke="#6aebdc" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  }
  function track(g) {
    const h = 56;
    const left = x(eventTime(g.items[g.focus]));
    const pins = g.items.map((p) => ({ x: x(eventTime(p)) }));
    return `<svg class="strip" viewBox="0 0 320 ${h + 8}" preserveAspectRatio="none" aria-hidden="true">
    <path d="M8 ${h}H312" stroke="#397085" vector-effect="non-scaling-stroke"/>
    ${Array.from({ length: 49 }, (_, i) => `<path d="M${x(start + i * hour)} ${h}v-${i % 6 === 0 ? 9 : 4}" stroke="#407185" vector-effect="non-scaling-stroke"/>`).join('')}
    ${pathFor(g)}
    ${pins.map((m) => `<path d="M${m.x} ${h}V${4}" stroke="#7cadae" opacity=".55" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/><path d="M${m.x} ${h}h.01" stroke="#b5dce5" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`).join('')}
    <path d="M${left} 1V${h}" stroke="#ffd166" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
    <path d="M${left} ${h}h.01" stroke="#ffcc5e" stroke-width="14" stroke-linecap="round" opacity=".2" vector-effect="non-scaling-stroke"/>
    <path d="M${left} ${h}h.01" stroke="#ffd166" stroke-width="8" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
  }
  function rail(g) {
    return `<div class="rail market" role="slider" tabindex="0" aria-label="${escapeHTML(g.name)} reports" aria-valuemin="1" aria-valuemax="${g.items.length}">
    <div class="plot">${track(g)}</div><i class="hair" hidden></i>
    <div class="axis"><span>${day(start)}</span><span class="drag">Hourly · USD</span><span>${day(end)}</span></div>
  </div>`;
  }
  function update(g) {
    const p = g.items[g.focus];
    const rail = g.el.querySelector('.rail');
    if (rail) {
      rail.querySelector('.plot').innerHTML = track(g);
      rail.setAttribute('aria-valuenow', g.items.length - g.focus);
      rail.setAttribute('aria-valuetext', stamp(p.publishedAt) + ' ' + p.headline);
    }
    g.el.querySelector('.reports').innerHTML = stories(g);
    g.dial?.sync();
  }
  function matchingMarket(asset, slug) {
    return (
      asset.assetKey === slug &&
      asset.instrumentId === 'coin:' + asset.assetKey &&
      asset.chart?.currency === 'USD' &&
      asset.chart.interval === '1h' &&
      asset.chart.kind === 'market'
    );
  }
  function renderGroup(g) {
    const p = g.items[0],
      multi = g.items.length > 1;

    const attached = g.items.flatMap((p) => p.assets || []).filter((a) => a.chart);
    g.asset = attached[0];
    const data = g.asset && Array.isArray(markets[g.asset.assetKey]) ? markets[g.asset.assetKey] : [];
    const full = data.filter(
      (q) => Date.parse(q.time) >= start && Date.parse(q.time) <= end && Number.isFinite(q.close),
    );
    const sameSeries = attached.every((a) => matchingMarket(a, p.entitySlug));
    if (
      scenario !== 'missing' &&
      sameSeries &&
      full.length === 49 &&
      full.every((q, i) => q.close > 0 && Date.parse(q.time) === start + i * hour)
    )
      g.market = full;
    g.el = document.createElement('article');
    g.el.dataset.entity = p.entitySlug;
    g.el.ariaLabel = g.name + ' updates';
    g.el.innerHTML = `<div class="heading">${mark(p)}<h2>${escapeHTML(g.name)}</h2>
    ${quote(g)}
    </div>
    ${g.market ? rail(g) : ''}
    <div class="reports" aria-live="polite"></div>`;
    list.append(g.el);
    if (multi) g.dial = mountTicks(g);
    update(g);
    const railNode = g.el.querySelector('.rail');
    if (railNode) bindRail(g, railNode);
  }
  function bindRail(g, node) {
    const n = g.items.length;
    const select = (index) => {
      if (index < 0 || index >= n || index === g.focus) return;
      g.focus = index;
      update(g);
    };
    node.onkeydown = (e) => {
      const target = { ArrowLeft: g.focus + 1, ArrowRight: g.focus - 1, Home: n - 1, End: 0 }[e.key];
      if (target !== undefined) {
        e.preventDefault();
        select(target);
      }
    };
    // The gold pin tracks publication time. A white cursor follows the nearest
    // actual hourly close during drag, so a publication never implies a price.
    const original = g.el.querySelector('.ticker')?.innerHTML;
    const inspect = (e) => {
      const box = node.getBoundingClientRect();
      const at = Math.max(8, Math.min(312, ((e.clientX - box.left) * 320) / box.width));
      const distance = (p) => Math.abs(x(eventTime(p)) - at);
      select(g.items.reduce((best, p, i) => (distance(p) < distance(g.items[best]) ? i : best), 0));
      if (!g.market) return;
      const offset = (q) => Math.abs(x(Date.parse(q.time)) - at);
      const point = g.market.reduce((a, b) => (offset(a) <= offset(b) ? a : b));
      const cursor = node.querySelector('.hair');
      cursor.hidden = false;
      cursor.style.left = x(Date.parse(point.time)) / 3.2 + '%';
      g.el.querySelector('.ticker').innerHTML =
        '<time>' + stamp(point.time) + '</time><b>' + usd(point.close) + '</b>';
    };
    const done = () => {
      gesture = null;
      node.classList.remove('dragging');
      if (g.market) {
        node.querySelector('.hair').hidden = true;
        g.el.querySelector('.ticker').innerHTML = original;
      }
    };
    let gesture = null;
    node.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary) return;

      node.setPointerCapture(e.pointerId);
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, drag: false };
    };
    node.onpointermove = (e) => {
      if (!gesture || gesture.id !== e.pointerId) return;
      const dx = e.clientX - gesture.x;
      if (!gesture.drag && Math.abs(dx) < 5) return;
      gesture.drag = true;
      node.classList.add('dragging');
      inspect(e);
    };
    node.onpointerup = (e) => {
      if (!gesture || gesture.id !== e.pointerId) return;
      inspect(e);
      done();
    };
    node.onpointercancel = () => {
      if (gesture) done();
    };
  }

  function mountTicks(g, onChoose = update) {
    const last = g.items.length - 1;
    const node = document.createElement('div');
    g.el.classList.add('withDial');
    node.className = 'dial';
    g.el.append(node);
    node.tabIndex = 0;
    node.setAttribute('role', 'slider');
    node.setAttribute('aria-orientation', 'vertical');
    node.setAttribute('aria-label', g.name + ' report');
    node.setAttribute('aria-valuemin', '1');
    node.setAttribute('aria-valuemax', String(last + 1));
    const track = document.createElement('div');
    track.className = 'track';
    track.setAttribute('aria-hidden', 'true');
    node.append(track);
    const marks = g.items.map((_, i) => {
      const mark = document.createElement('i');
      mark.style.top = (100 * i) / last + '%';
      track.append(mark);
      return mark;
    });
    function sync() {
      const selected = g.items[g.focus];
      node.setAttribute('aria-valuenow', String(last + 1 - g.focus));
      node.setAttribute('aria-valuetext', stamp(selected.publishedAt) + ' IST. ' + selected.headline);
      marks.forEach((mark, i) => mark.classList.toggle('current', i === g.focus));
    }
    function choose(index) {
      const next = Math.max(0, Math.min(last, Math.round(index)));
      if (next === g.focus) return;
      g.focus = next;
      onChoose(g);
    }
    node.onkeydown = (e) => {
      const next = { ArrowDown: g.focus + 1, ArrowUp: g.focus - 1, End: last, Home: 0 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      choose(next);
    };
    function pick(e) {
      const rect = track.getBoundingClientRect();
      choose((last * (e.clientY - rect.top)) / rect.height);
    }
    node.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      node.setPointerCapture(e.pointerId);
      node.classList.add('held');
      pick(e);
    };
    node.onpointermove = (e) => {
      if (node.hasPointerCapture(e.pointerId)) pick(e);
    };
    node.onlostpointercapture = () => node.classList.remove('held');
    let sum = 0,
      at = 0;
    node.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || !e.deltaY || node.classList.contains('held')) return;
        e.preventDefault();
        const now = performance.now();
        if (now - at > 150 || Math.sign(sum) !== Math.sign(e.deltaY)) sum = 0;
        at = now;
        sum += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 48 : 1);
        if (Math.abs(sum) >= 32) {
          choose(g.focus + Math.sign(sum));
          sum = 0;
        }
      },
      { passive: false },
    );
    return { sync };
  }

  function launch(html) {
    sheet.innerHTML = html;
    if (!sheet.open) sheet.showModal();
  }
  const dismiss = () => btn('dismiss', 'Back to Latest', icon('back', 22));
  document.querySelector('#edition').onclick = () => {
    launch(`<div class="sheetHead">${dismiss()}<b>Latest · 48 hours</b></div>
  <div class="reader"><h1>${day(start)} – ${day(end)}</h1>
  <p>Selected MyBoon reports through ${stamp(end)} IST. Topics appear in order of their newest report.</p>
  <p>Touch or drag the ticks on the right for other reports, newest at the top. You can also use the wheel or arrow keys. Hold and slide across the price line to inspect hourly closes. Tap a headline to read the full update.</p>
  <p>CoinGecko prices are hourly USD closes, with the change over 48 hours. The dots mark publication times. Reported prices may differ from the closest hourly figure.</p></div>`);
  };
  // Render the same report IDs as Latest. A separate public destination response,
  // never a ticker in article text, determines the shortcuts available for that ID.

  const names = { perps: 'Phoenix', spot: 'Spot', swap: 'Wallet Swap' };
  const logo = (k) =>
    k === 'perps'
      ? '<img src="../../apps/web/public/landing/logo-phoenix.svg" alt="">'
      : icon(k === 'spot' ? 'line' : 'swap', 21);
  function targets(p, d) {
    return ['perps', 'spot', 'swap'].flatMap((kind) => {
      const hits = d.actions.filter((a) => a.kind === kind);
      if (hits.length !== 1 || d.failed.includes(kind === 'perps' ? 'phoenix' : 'jupiter')) return [];
      const target = hits[0];
      const matches = p.assets.filter(
        (a) =>
          a.actions.includes(kind) &&
          (kind === 'perps' ? target.symbol === a.symbol + '-PERP' : a.mint && a.mint === target.mint),
      );
      if (matches.length !== 1) return [];
      const asset = matches[0];
      const label =
        kind === 'perps' ? target.symbol : kind === 'swap' ? 'To ' + asset.symbol : asset.symbol + ' spot';
      return [{ kind, asset, target, label }];
    });
  }

  function movement(first, point) {
    const delta = 100 * (point.close / first.close - 1);
    const summary =
      point === first
        ? 'First hourly close after publication'
        : Date.parse(point.time) < Date.parse(first.time)
          ? 'This close predates the report'
          : `<span class="${delta < 0 ? 'down' : 'up'}">${percent(delta)}</span> since the first close after publication`;
    return summary + `<br><small>First close · ${usd(first.close)} · ${stamp(first.time)} IST</small>`;
  }

  function prices(group, p) {
    const data = group.market;
    if (!data || !p.assets.some((a) => a.instrumentId === group.asset.instrumentId)) return '';
    const index = data.findIndex((q) => Date.parse(q.time) >= eventTime(p));
    if (index < 0) return '';
    const first = data[index],
      last = data.at(-1);
    const values = data.map((q) => q.close);
    const min = Math.min(...values),
      span = Math.max(...values) - min || 1;
    const x = (t) => 6 + (318 * (t - start)) / (end - start);
    const xy = (i) => x(Date.parse(data[i].time)) + ' ' + (74 - (66 * (values[i] - min)) / span);
    const line = values.map((_, i) => xy(i)).join(' L');
    const pub = x(eventTime(p));
    return `<section class="context" aria-label="Price history">
      <div class="priceHead"><b>${escapeHTML(ticker(group.asset))} / USD</b><small>48h · CoinGecko</small></div>
      <div class="priceRow"><strong data-price>${usd(last.close)}</strong><time data-clock>${stamp(last.time)} IST</time></div>
      <div class="history">
        <svg viewBox="0 0 330 82" preserveAspectRatio="none" aria-hidden="true">
          <clipPath id="since"><rect x="${pub}" width="330" height="82"/></clipPath>
          <path d="M6 17H324 M6 42H324 M6 67H324" stroke="#174554" stroke-dasharray="3 3"/>
          <path d="M${line}" stroke="#92bcc9" fill="none" stroke-width="1.8" stroke-linejoin="round"/>
          <path d="M${line}" clip-path="url(#since)" stroke="#42e4bf" fill="none" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M${pub} 0V82" stroke="#ffd166" stroke-dasharray="3 3"/>
          <path d="M${pub - 4} 0h8l-4 5z" fill="#ffd166"/>
          <g class="cursor" transform="translate(${xy(data.length - 1)})"><circle r="4" fill="#fff" stroke="#031f2c" stroke-width="1.5"/></g>
        </svg>
        <input aria-label="Inspect hourly USD closes" aria-valuetext="${usd(last.close)}, ${stamp(last.time)} IST" type="range" min="0" max="${data.length - 1}" value="${data.length - 1}">
      </div>
      <div class="graphKey"><span>Published · ${stamp(p.publishedAt)}</span><span>Hourly closes</span></div>
      <div class="move" data-first="${index}">${movement(first, last)}</div>
    </section>`;
  }

  function inspect(reader, group) {
    const input = reader.querySelector('.history input');
    if (!input) return;
    const change = reader.querySelector('.move');
    const first = group.market[Number(change.dataset.first)];
    const values = group.market.map((pt) => pt.close);
    const min = Math.min(...values),
      span = Math.max(...values) - min || 1;
    input.oninput = () => {
      const point = group.market[+input.value];
      reader.querySelector('[data-price]').textContent = usd(point.close);
      reader.querySelector('[data-clock]').textContent = stamp(point.time) + ' IST';
      change.innerHTML = movement(first, point);
      input.setAttribute('aria-valuetext', usd(point.close) + ', ' + stamp(point.time) + ' IST');
      const x = 6 + (318 * (Date.parse(point.time) - start)) / (end - start);
      reader
        .querySelector('.cursor')
        .setAttribute('transform', 'translate(' + x + ' ' + (74 - (66 * (point.close - min)) / span) + ')');
    };
  }

  function routePreview(a, d) {
    const { kind, label, asset } = a;
    const name = escapeHTML(asset.name);
    return `<div class="destination">
      <div class="eyebrow">Destination preview</div>
      <h1>${logo(kind)} ${names[kind]}</h1>
      <div class="selection">
        ${kind === 'swap' ? '<div><small>Pay with</small>Choose an asset</div>' : ''}
        <div><small>${kind === 'swap' ? 'Receive' : kind === 'spot' ? 'Spot market' : 'Perpetual contract'}</small>
        <b>${escapeHTML(kind === 'perps' ? label : asset.symbol)}</b> · ${name}</div>
      </div>
      <p class="muted">Preview only. No wallet is connected and no order will be sent.</p>
      <small>Route checked · ${stamp(d.asOf)} IST</small>
    </div>`;
  }

  function readUpdate(initial) {
    const group = groups.get(initial.entitySlug);
    const items = group.items;
    const origin = items.indexOf(initial);
    const hasTicks = items.length > 1;
    launch(`<div class="sheetHead readerTop">
      ${dismiss()}${mark(initial)}<b>${escapeHTML(initial.entityName)}</b>
      <button id="storyLink">Story ${icon('right', 15)}</button>
    </div>
    <div class="reading">
      <div class="headlineArea"><div class="headlineText" aria-live="polite"></div></div>
      <div class="content"></div>
    </div>
    <div class="shortcuts" role="group" aria-label="Act on ${escapeHTML(initial.entityName)}" hidden></div>
    <section class="handoff" hidden>
      <div class="sheetHead"><button class="goBack">${icon('back', 21)} Back to update</button></div>
      <div class="handoffPage"></div>
    </section>`);
    const reader = sheet.querySelector('.reading');
    const storyLink = sheet.querySelector('#storyLink');
    const content = reader.querySelector('.content');
    const shortcuts = sheet.querySelector('.shortcuts');
    const state = { items, name: group.name, focus: origin, el: reader.querySelector('.headlineArea') };
    const dial = hasTicks ? mountTicks(state, render) : null;
    const handoff = sheet.querySelector('.handoff');
    const top = sheet.querySelector('.readerTop');
    let trigger;
    function show(html, from) {
      trigger = from;
      const page = handoff.querySelector('.handoffPage');
      page.innerHTML = html;
      handoff.classList.toggle('compact', from.hasAttribute('data-destination'));
      handoff.hidden = false;
      top.inert = reader.inert = shortcuts.inert = true;
      page.scrollTop = 0;
      handoff.querySelector('button').focus({ preventScroll: true });
    }
    function back() {
      handoff.hidden = true;
      top.inert = reader.inert = shortcuts.inert = false;
      trigger?.focus({ preventScroll: true });
    }
    handoff.querySelector('button').onclick = back;
    handoff.onclick = (e) => {
      if (e.target === handoff) back();
    };
    sheet.oncancel = (e) => {
      if (!handoff.hidden) {
        e.preventDefault();
        back();
      }
    };
    sheet.onclose = () => {
      sheet.oncancel = null;
      sheet.onclose = null;
    };
    function render() {
      const p = items[state.focus];
      const d = window.reportDestinations[p.id];
      const routes = d && d.entitySlug === p.entitySlug ? targets(p, d) : [];
      const [intro, ...rest] = p.body.split(/\n\s*\n/);
      reader.dataset.detail = p.id;
      reader.querySelector('.headlineText').innerHTML =
        `<time>${stamp(p.publishedAt)} IST</time><h1>${escapeHTML(p.headline)}</h1>`;
      dial?.sync();
      const related = window.storySamples[p.entitySlug];
      storyLink.hidden = !(
        related?.length && d?.related.some((r) => r.kind === 'story' && r.id === p.entitySlug)
      );
      storyLink.onclick = () =>
        show(
          `<div class="timeline">
        <div class="eyebrow">Developing story</div><h1>${escapeHTML(p.entityName)}</h1>
        <small>Story preview · ${day(d.asOf)} · IST</small>
        ${related.map((evt) => `<div class="event"><time>${stamp(evt.eventAt)}</time><p>${escapeHTML(evt.text)}</p></div>`).join('')}
      </div>`,
          storyLink,
        );
      content.innerHTML = `<p class="intro">${escapeHTML(intro)}</p>
        ${prices(group, p)}
        ${rest.map((t) => '<p>' + escapeHTML(t) + '</p>').join('')}`;
      shortcuts.hidden = !routes.length;
      shortcuts.innerHTML = routes
        .map(
          (r) => `<button data-destination="${r.kind}" aria-label="Preview ${escapeHTML(r.target.label)}">
        ${logo(r.kind)}<span>${names[r.kind]}<small>${escapeHTML(r.label)}</small></span>${icon('up', 14)}
      </button>`,
        )
        .join('');
      shortcuts.querySelectorAll('[data-destination]').forEach((b, i) => {
        b.onclick = () => show(routePreview(routes[i], d), b);
      });
      inspect(reader, group);
      reader.scrollTop = 0;
    }
    render();
  }

  function renderList() {
    list.replaceChildren();
    for (const g of groups.values()) renderGroup(g);
    list.insertAdjacentHTML(
      'beforeend',
      '<p class="note">Selected MyBoon reports · ' +
        day(start) +
        ' – ' +
        day(end) +
        ' · IST' +
        ([...groups.values()].some((g) => g.market)
          ? '<br>Hourly closes by CoinGecko. Dots mark publication times.'
          : '') +
        '</p>',
    );
  }
  function openPost(id) {
    const p = posts.find((v) => v.id === id);
    if (p) readUpdate(p);
    else launch('<div class="sheetHead">' + dismiss() + '<b>This update is unavailable</b></div>');
  }
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-a="dismiss"]')) sheet.close();
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-post]');
    if (b) openPost(b.dataset.post);
  });
  if (scenario === 'loading') {
    list.innerHTML = '<div class="state" role="status">Loading updates…<i></i><i></i><i></i></div>';
  } else if (scenario === 'error') {
    list.innerHTML =
      '<div class="state" role="alert">Updates unavailable<button class="retry">Try again</button></div>';
    list.querySelector('.retry').onclick = renderList;
  } else if (scenario === 'empty' || !posts.length) {
    list.innerHTML = '<div class="state">No updates in the last 48 hours.</div>';
  } else {
    renderList();
    if (query.has('post')) openPost(query.get('post'));
    else if (scenario === 'bitcoin') openPost(groups.get('bitcoin')?.items[0].id);
  }
}
