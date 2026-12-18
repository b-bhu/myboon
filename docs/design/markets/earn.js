// apps/hybrid-expo/features/earn/EarnScreen.tsx
// Fixed 18 Dec examples from the public pool and reserve lists. Refresh replays them locally.
(() => {
  const { venue, root, back } = window.market;
  const titles = { orca: 'Orca Whirlpools', raydium: 'Raydium CLMM', kamino: 'Kamino lending' };
  const kaminoMarket = '7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF';
  const whirlpoolsConfig = '2LecshUwdy9xi7meFgHtFJQNSKk4KdTrcpvaB56dP2NQ';
  const tokens = {
    SOL: ['So11111111111111111111111111111111111111112', 9],
    USDC: ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 6],
    cbBTC: ['cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', 8],
    JitoSOL: ['J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', 9],
    USDT: ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 6],
  };

  // Counts are valid 1h closes over seven days, then those within each of the three tick ranges.
  function pool([address, asset, quote, fee, tvl, volume, price, spacing, counts, config = whirlpoolsConfig]) {
    return { address, asset, quote, fee, tvl, volume, price, spacing, counts, config };
  }
  function reserve([address, asset, apy, supplied, borrowed]) {
    return { address, asset, apy, supplied, borrowed };
  }
  const { fetched, items } = {
    orca: {
      fetched: '2026-12-18T06:53:15.821Z',
      items: [
        ['Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', 'SOL', 'USDC', 0.04, 13806900, 60780300, 55.674868559, 4, [168, 168, 168, 168]],
        ['CeaZcxBNLpJWtxzt58qQmfMBtJY8pQLvursXTJYGQpbN', 'SOL', 'cbBTC', 0.16, 3335310, 2137520, 0.0012415197674, 16, [168, 168, 168, 168]],
        ['HxA6SKW5qA4o12fjVgTpXdq2YnZ5Zv1s7SB4FFomsyLM', 'cbBTC', 'USDC', 0.04, 2883000, 12905500, 44887.7750309, 4, [168, 113, 168, 168]],
        ['Hp53XEtt4S8SvPCXarsLSdGfZBuUr5mMmZmX2DRNXQKp', 'SOL', 'JitoSOL', 0.01, 2674700, 606774, 0.75980968203, 1, [168, 168, 168, 168]],
        ['4fuUiYxTQ6QCrdSq9ouBYcTM7bqSwYTSyLueGZLTy4T4', 'USDC', 'USDT', 0.01, 614510, 693930, 1.00120683799, 1, [168, 168, 168, 168]],
        ['FwewVm8u6tFPGewAyHmWAqad9hmF7mvqxK4mJ7iNqqGC', 'SOL', 'USDT', 0.02, 260268, 39375.2, 55.7318547914, 2, [168, 168, 168, 168]],
        ['5hWJUNTtEtKmKgDXpthJXXRRmJrz5vJ7uJzrUNVdrwLg', 'USDC', 'JitoSOL', 0.05, 186323, 173263, 0.0136477124536, 8, [168, 168, 168, 168]],
        ['HJPjoWUrhoZzkNfRpHuieeFk9WcZWjwy6PBjZ81ngndJ', 'SOL', 'USDC', 0.3, 179078, 72016.3, 55.67455589, 64, [163, 163, 163, 163]],
        ['7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm', 'SOL', 'USDC', 0.05, 149548, 56674.1, 55.6859140616, 8, [168, 168, 168, 168]],
      ].map(pool),
    },
    raydium: {
      fetched: '2026-12-18T06:53:22.908Z',
      items: [
        ['3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv', 'SOL', 'USDC', 0.04, 5125820, 15287400, 55.6033614337, 1, [168, 168, 168, 168], '3h2e43PunVA5K34vwKCLHWhZF4aZpyaC9RmxvshGAQpL'],
        ['BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU', 'USDC', 'USDT', 0.01, 1900920, 3250570, 1.00120781657, 1, [168, 168, 168, 168], '9iFER3bpjf1PTTCQCfTRu17EJgvsxo9pVyA9QWwEuX4x'],
        ['2uoKbPEidR7KAMYtY4x7xdkHXWqYib5k4CutJauSL3Mc', 'SOL', 'JitoSOL', 0.01, 895772, 299691, 0.759809724882, 1, [168, 168, 168, 168], '9iFER3bpjf1PTTCQCfTRu17EJgvsxo9pVyA9QWwEuX4x'],
      ].map(pool),
    },
    kamino: {
      fetched: '2026-12-18T06:53:25.044Z',
      items: [
        ['d4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q', 'SOL', 3.08978, 2644300, 2198210],
        ['37Jk2zkz23vkAYBT66HM2gaqJuNg2nYLsCreQAVt5MWK', 'cbBTC', 0.0165704, 627.157, 28.045],
        ['5xXxt9uVHrcT5b1KveAT5ZWgk2f74aDjnLEDDEeAxgpN', 'USDC', 0, 0.1, 0],
        ['6pazpY4icuXZ5sb2jMWAqdG4TtbUoY1SJ45237Fjht9h', 'USDC', 0, 0.1, 0],
        ['AWnKJ9dsiHcoDCThxE5E93ikDTAXkApoNwrKM2tp9KFJ', 'USDC', 10.772, 24.8363, 24.8363],
        ['D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59', 'USDC', 4.69186, 86312400, 80893500],
        ['EVbyPKrHG6WBfm4dLxLMJpUDY43cCAcHSpV3KYjKsktW', 'JitoSOL', 0.000298303, 811551, 3743.22],
        ['H3t6qZ1JkguCNTi9uzVKqQ7dvt2cum4XiXWom6Gn5e5S', 'USDT', 3.52583, 7635350, 6219940],
      ].map(reserve),
    },
  }[venue];

  const fmt = value => value.toLocaleString('en-US', { maximumSignificantDigits: 6 });
  const widths = [5, 10, 20];

  function tickPreview(item, width) {
    const { asset, quote, spacing, price, counts, address } = item;
    const scale = 10 ** (tokens[asset][1] - tokens[quote][1]);
    const tick = price => Math.log(price / scale) / Math.log(1.0001) / spacing;
    const lower = Math.floor(tick(price * (1 - width / 100))) * spacing;
    const upper = Math.ceil(tick(price * (1 + width / 100))) * spacing;
    if (lower < -443636 || upper > 443636 || lower >= upper) return '<p>Range unavailable</p>';
    const min = fmt(scale * 1.0001 ** lower);
    const max = fmt(scale * 1.0001 ** upper);
    const share = counts[1 + widths.indexOf(width)] / counts[0];
    return `<p>Indicative range · ${min} – ${max} ${quote}</p>
      <div class="earn-line">
        ${widths.map(value => `<button data-width="${value}" aria-pressed="${width === value}">±${value}%</button>`).join('')}
        <p>Ticks ${lower} to ${upper}</p>
      </div>
      <div class="earn-sample">
        <b>Pool ${address.slice(0,5)}…${address.slice(-5)} · hourly · 7 days</b>
        <span>${(share * 100).toFixed(1)}% of sampled closes in range</span>
        <small>${counts[0]}/168 valid · ${168 - counts[0]} gaps · through ${fetched.slice(0,13).replace('T',' ')}:00 UTC</small>
        <small>Powered by CoinGecko API</small>
      </div>`;
  }

  function detail(item) {
    const { asset, quote, address } = item;
    const identity = `<p>${quote ? 'Pool' : 'Reserve'} · ${address}</p><p>${asset} · ${tokens[asset][0]}</p>`;
    if (!quote) return `${identity}
      <p>Market · ${kaminoMarket}</p>
      <p>${fmt(item.borrowed)} ${asset} borrowed. Rates vary with utilization. Withdrawals depend on available liquidity and account restrictions. Caps, fees and redeemable balances are unavailable.</p>`;
    return `${identity}
      <p>${quote} · ${tokens[quote][0]}</p>
      <p>Configuration · ${item.config}</p>
      <p>1 ${asset} = ${fmt(item.price)} ${quote} · Tick spacing ${item.spacing}</p>
      <div class="earn-ticks">${tickPreview(item, 10)}</div>`;
  }

  function listing(item, index) {
    const { asset, quote } = item;
    const rate = quote ? fmt(item.fee) + '% fee' : fmt(item.apy) + '% supply APY';
    const summary = quote ? `$${fmt(item.tvl)} TVL · $${fmt(item.volume)} volume (24h)`
      : `Primary market · ${fmt(item.supplied)} supplied`;
    return `<div class="earn-row" data-index="${index}">
      <button class="earn-toggle" aria-expanded="false" aria-controls="earn-detail-${index}">
        <span class="earn-line">
          <strong>${asset}${quote ? ' / ' + quote : ''}</strong>
          <span class="earn-action">${rate}</span>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg>
        </span>
        <span class="earn-summary">${summary}</span>
      </button>
      <div class="earn-detail" id="earn-detail-${index}" hidden></div>
    </div>`;
  }

  root.classList.add('earn');
  root.innerHTML = `
    <div class="earn-line">
      <button class="earn-back" aria-label="Back">
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg>
      </button>
      <h1>${titles[venue]}</h1>
      <button class="earn-action"></button>
    </div>
    <div class="earn-scroll">
      <p>Read only · Signing and position management are unavailable. Use the venue directly to manage existing funds.</p>
      <div class="earn-results"></div>
    </div>`;
  const refresh = root.querySelector('.earn-action');
  const results = root.querySelector('.earn-results');
  root.querySelector('.earn-back').onclick = back;

  function render(state) {
    refresh.textContent = state === 'error' ? 'Retry' : 'Refresh';
    refresh.disabled = state === 'loading';
    if (state === 'loading') results.innerHTML = '<p>Loading…</p>';
    else if (state === 'error') results.innerHTML = '<p>Could not load this venue.</p>';
    else results.innerHTML = `<p>${state === 'stale' ? 'Stale · ' : ''}Fetched ${new Date(fetched).toLocaleString()}</p>` +
      (state === 'empty' ? '<p>No supported listings found.</p>' : items.map(listing).join(''));
  }

  refresh.onclick = () => {
    render('loading');
    setTimeout(render, 350);
  };
  results.onclick = event => {
    const row = event.target.closest('.earn-row');
    if (!row) return;
    const item = items[row.dataset.index];
    const option = event.target.closest('[data-width]');
    if (option) {
      row.querySelector('.earn-ticks').innerHTML = tickPreview(item, Number(option.dataset.width));
      row.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
      return;
    }
    const button = event.target.closest('.earn-toggle');
    if (!button) return;
    const open = results.querySelector('[aria-expanded=true]');
    if (open) {
      open.setAttribute('aria-expanded','false');
      open.nextElementSibling.hidden = true;
    }
    if (button !== open) {
      button.setAttribute('aria-expanded','true');
      button.nextElementSibling.innerHTML = detail(item);
      button.nextElementSibling.hidden = false;
    }
  };
  const params = new URLSearchParams(location.search);
  render(params.get('scenario'));
  const row = params.get('row');
  if (row !== null && /^\d+$/.test(row)) {
    const target = results.querySelectorAll('.earn-toggle')[Number(row)];
    target?.click();
    if (target && target.parentElement.getBoundingClientRect().bottom > root.getBoundingClientRect().bottom) {
      target.scrollIntoView({ block: 'start' });
    }
  }
})();
