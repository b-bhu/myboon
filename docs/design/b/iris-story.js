// Dec 22 feature with a Dec 18–31 update snapshot. The chart follows the selected market.
const storyBase = new URL('.', document.currentScript.src)
function mountStoryReader(root, edition) {
  const entity = edition?.story || window.irisZcash.entity
  const assets = new URL('../../../apps/web/public/wallet-mock/', storyBase).href
  const chevron = '<svg class="chevron" width="17" height="17" viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"/></svg>'
  const $ = selector => root.querySelector(selector)

  // Verbatim opening paragraphs from atlas.latest_updates for Zcash, newest first by UTC publication day.
  root.innerHTML = `
    <link rel="stylesheet" href="${storyBase}iris-story.css?v=scroll">
    <div class="reader">
      <article aria-label="Zcash story and updates through December 31, 2026" tabindex="0">
        <header>
          <svg width="25" height="25" viewBox="0 0 26 26" aria-hidden="true">
            <circle cx="13" cy="13" r="13" fill="var(--gold)"/>
            <path d="M7.5 8H18L8 18h10.5M13 4v4m0 10v4" fill="none" stroke="var(--walletCore)" stroke-width="2.8"/>
          </svg>
          <div><span class="entity"></span><time datetime="2026-12-22">22 December 2026</time></div>
          <strong id="price"></strong>
        </header>
        <h1>The rally slowed</h1>
        <p class="lead">On December 22, ZEC was up over 33% in 24 hours. By the final hour, Bitcoin nearly matched its pace.</p>
        <div class="story-chart"></div>

        ${edition ? '' : `<section>
          <h2>Today <time datetime="2026-12-31">31 Dec</time></h2>
          <p>A whale withdrew roughly <strong>15,750 ZEC</strong>, worth more than $15 million, from Binance over a 14-hour window while ZEC trades above $1,000. That moves a large block of readily sellable supply off the exchange and extends the stretch of deep-pocketed accumulation running alongside the privacy coin's rally.</p>
          <p>The U.S. spot Zcash ETF took in a net <strong>$27.7 million</strong> on Dec. 30, a fresh show of demand for the vehicle while ZEC holds above $1,000.</p>
          <p>A whale who shorted <strong>14,116 ZEC</strong> at $850 just before the coin began its climb through $1,000 is roughly $2 million underwater and on the brink of liquidation. ZEC broke above $1,000 with a 15.7% gain in the 24-hour period, leaving that late bearish bet with almost no margin left.</p>
          <p>ZEC has broken above <strong>$1,000</strong>, a 15.7% gain in the past 24 hours, extending a run that had already taken it past $960 hours earlier.</p>
        </section>
        <section>
          <h2>Yesterday <time datetime="2026-12-30">30 Dec</time></h2>
          <p>Zcash's <strong>leadership split</strong> on Dec. 30 over how much danger sits in the network's legacy privacy pools. Zcash's co-founder warned that the old elliptic-curve-based pools could be compromised at any time and urged users to move their funds before they are shut down. Hours later, the Helius CEO publicly pushed back, saying the legacy pool is not at risk of being compromised at any moment and could not be exploited to mint unlimited tokens.</p>
          <p>ZEC holders have voted to approve an <strong>$840,000</strong> grant to the zkDragon team, putting treasury funding behind the group's work.</p>
          <p>ZEC pushed above <strong>$960</strong> on Wednesday, its highest level since December 4, extending a run that has made the privacy coin one of this year's standout performers while Bitcoin is down 44% in 2026.</p>
          <p>ZEC kept running, jumping <strong>14%</strong> while Grayscale's spot Zcash ETF pulled in $25.9 million in inflows over two days. The surge came hours after the coin broke above $900 with a jump of more than 9% in 24 hours.</p>
          <p>ZEC has broken above <strong>$900</strong>, rising more than 9% in 24 hours, just hours after the coin cleared $870.</p>
          <p>A large holder has bought <strong>16,114 ZEC</strong>, worth about $14.02 million, and moved the entire position into Zcash's shielded pool, another sign of big money consolidating into the coin's private transaction pools. That follows a freshly created wallet withdrawing 2.803 million ZEC from Binance and Bitget.</p>
          <p>ZEC jumped <strong>6.9%</strong> in 24 hours to clear $870, a move that followed Zcash unveiling its post-quantum solution for shielded ZEC.</p>
          <p>Zcash token holders have turned down <strong>44 of 55</strong> funding requests, approving just 11 proposals, and a $950,000 request to fund core development did not pass. The lopsided outcome keeps the coin's spending slate tight while its roadmap leans on continued engineering work.</p>
        </section>
        <section>
          <h2>Tuesday <time datetime="2026-12-29">29 Dec</time></h2>
          <p>ZEC has climbed <strong>60%</strong> in 2026 while Bitcoin has dropped 44%, marking the privacy coin out as a rare standout in a down market. The year's split has run alongside steady ETF inflows and a busy upgrade roadmap on ZEC's own arc.</p>
          <p>Zcash's quantum-resistance plan now has a name and a deadline: the <strong>Hinoki upgrade</strong>, which targets making the coin's shielded pools quantum-resistant by January. Until now the effort had been described as a plan without a timeline — the new framing turns ZEC's long-term answer to quantum risk into a dated deadline for the cryptography behind its private transactions.</p>
          <p>Zcash plans to move <strong>shielded ZEC</strong> to quantum-resistant proofs, upgrading the cryptography that keeps its shielded transactions private. The work targets the long-term threat quantum computing poses to the privacy guarantees at the coin's core — today it is a plan rather than a completed upgrade, but it goes straight to the mechanics behind ZEC's privacy pitch.</p>
          <p>The Zcash Grants Committee has voted to remove <strong>50,000 ZEC</strong>, but the ZIP that would put the move into effect is still a draft — so nothing is locked in until it is finalized. The vote points to a shift in the coin's grant funding, though it stays contingent on the proposal being completed.</p>
          <p>A newly created wallet withdrew <strong>2.803 million ZEC</strong> from Binance and Bitget on Tuesday, moving a sizable stake of the privacy coin out of major exchange hands. The transfer lands while exchange flows are whipsawing — ZEC's spot netflow collapsed by 999% in recent days — leaving unresolved whether large holders are accumulating or distributing.</p>
          <p>US-listed spot Zcash ETFs took in <strong>$7.95 million</strong> in net inflows in a single day, reported early Dec. 29, extending the buying streak that has made the fund a standout among major assets. ZEC fund inflows had already been outpacing Bitcoin and Ethereum ETFs earlier in the week.</p>
        </section>
        <section>
          <h2>Monday <time datetime="2026-12-28">28 Dec</time></h2>
          <p>The EU is set to restrict anonymity-focused cryptocurrencies starting <strong>July 2027</strong>, a rule that targets the privacy functionality at the core of Zcash. The date gives ZEC a hard regulatory deadline just as interest in the coin has been climbing, with ZEC ETF inflows up 4.54% and outpacing Bitcoin and Ethereum funds, and 28.7% of ZEC's supply now sitting in shielded pools.</p>
          <p>All <strong>45 early votes</strong> in Zcash's miner poll back pausing Sapling withdrawals, giving the proposal unanimous miner support so far.</p>
          <p>The EU will restrict anonymity-focused cryptocurrencies starting <strong>July 2027</strong>, targeting the privacy functionality at the core of Zcash and setting a hard regulatory deadline for the coin.</p>
        </section>
        <section>
          <h2>Sunday <time datetime="2026-12-27">27 Dec</time></h2>
          <p>Inflows into the Zcash ETF grew <strong>4.54%</strong>, a faster pace than funds tracking Bitcoin and Ethereum, extending the product's flip from outflows to inflows earlier in the week.</p>
          <p>ZEC's spot netflow collapsed by <strong>999%</strong>, a dramatic shift in how much of the coin is moving through exchanges. The source of recent sell pressure remains unidentified, leaving the market to guess who has been unloading and whether that supply is now exhausted.</p>
        </section>
        <section>
          <h2>Friday <time datetime="2026-12-25">25 Dec</time></h2>
          <p>Zcash has recovered <strong>32%</strong> over the past three days, and the share of ZEC held in shielded pools has climbed to 28.7%. The rising shielded fraction points to renewed actual use of the coin's privacy feature, not just leveraged price positioning.</p>
          <p>The largest on-chain ZEC long position holder has started taking profits, trimming holdings to roughly <strong>$16.21 million</strong> as the rally runs on.</p>
          <p>ZEC has climbed back above $800, with short sellers taking <strong>$14.17 million</strong> in liquidations over the past 24 hours. The squeeze piles pressure on bears and adds momentum to a recovery that had seen leveraged longs dominating positioning.</p>
          <p>The largest on-chain ZEC long position holder has started taking profits, trimming its holdings to roughly <strong>$16.21 million</strong>. The trim lands on Friday as the coin's rally continues and leveraged positioning stays elevated.</p>
        </section>
        <section>
          <h2>Thursday <time datetime="2026-12-24">24 Dec</time></h2>
          <p>Zcash is telling some <strong>multisig holders</strong> to move their ZEC now rather than leave it where it sits. The direct call comes as the project weighs freezing its older Sapling shielded pool, with that decision set for Jan. 12, and community polls on the proposal are already open.</p>
          <p>ZEC's leveraged traders kept building into the rally, adding a net <strong>$89.71 million</strong> of open interest over the past two days. Large long positions have a break-even at $743, so a drop toward that level would turn those bets into losses.</p>
          <p>Zcash has opened community polls on a proposal to <strong>freeze Sapling</strong>, one of its older shielded pools, with the decision set for Jan. 12. The governance step lands while ZEC draws heavy attention in its quantum-security-driven rally.</p>
        </section>
        <section>
          <h2>Wednesday <time datetime="2026-12-23">23 Dec</time></h2>
          <p>About <strong>71%</strong> of ZEC's supply is held in transparent addresses that anyone can view, according to a CoinDesk report — meaning most of the privacy-focused coin is not shielded. The figure lands mid-rally, with attention concentrated on Zcash's security and privacy guarantees while the coin's quantum-security run keeps going.</p>
          <p>ZEC's rally is now drawing heavy derivatives traffic: futures volume surged 291% to <strong>$11.4 billion</strong> as leveraged traders pile in, with the quantum-resistance upgrade narrative keeping the run going that began after Anthropic published quantum cryptography research tied to Zcash.</p>
          <p>ZEC's rally has stretched to a <strong>43%</strong> surge, with the catalyst sharpening into quantum security: Anthropic has published quantum cryptography research tied to Zcash. It is the steepest leg of a run that began the previous day.</p>
          <p>A whale has pulled nearly <strong>20,000 ZEC</strong> off OKX over the past six days, keeping coins moving off exchanges rather than sitting as sellable supply even as ZEC's rally runs.</p>
          <p>Zcash teams have proposed a soft fork that would pause withdrawals from the Sapling shielded pool on <strong>Jan 12</strong> until a quantum recovery circuit goes live. The plan turns an earlier draft emergency freeze into a concrete proposal with a date, and it would leave holders of the legacy pool unable to exit while the recovery path is built. The pool has been draining fast since NU8 closed it to new funds — 41% of the ZEC balance in the Sapling pool has migrated over the past 30 days.</p>
          <p>One entity has bought a cumulative <strong>184,000 ZEC</strong> — worth about $150 million — over the past month and a half. The steady accumulation stands in contrast to the whale deposits to exchanges that had defined the coin's selling-pressure story in recent weeks.</p>
          <p>Zcash teams have proposed a soft fork that would pause withdrawals from the Sapling shielded pool on <strong>Jan 12</strong> until a quantum recovery circuit goes live, turning the earlier draft emergency-freeze concept into a concrete plan with a date. The pause would leave holders of the legacy pool, which has been draining rapidly since NU8 closed it to new funds, unable to exit while the recovery path is built. Over the past 30 days, 41% of the ZEC balance in the Sapling pool has already migrated out.</p>
          <p>A single entity has accumulated <strong>184,000 ZEC</strong>, worth about $150 million, over the past six weeks. The steady buying runs counter to the whale deposits to exchanges that had defined ZEC's selling-pressure story in recent weeks.</p>
        </section>
        <section>
          <h2>Tuesday <time datetime="2026-12-22">22 Dec</time></h2>
          <p>ZEC's rebound accelerated into a <strong>29% surge</strong> over two hours, with Bitcoin gaining 5% alongside it. That is a far bigger rally than the 17% move the coin initially posted after Anthropic's public praise of Zcash's cryptographic design.</p>
          <p>ZEC briefly jumped <strong>more than 15%</strong> after a research note on the project was published.</p>
          <p>Whales have deposited roughly <strong>28,000 ZEC</strong> to Binance over the past two days, extending a run of exchange inflows behind ZEC's slide.</p>
        </section>
        <section>
          <h2>Monday <time datetime="2026-12-21">21 Dec</time></h2>
          <p>A whale that bought <strong>25,000 ZEC</strong> 50 days ago has transferred the entire stack to Kraken, sitting on a $15.18 million loss on the position.</p>
          <p><strong>41%</strong> of the ZEC balance in Zcash's Sapling shielded pool has migrated over the past 30 days — a rapid drawdown that followed NU8 closing the legacy privacy pool to new funds.</p>
        </section>
        <section>
          <h2>Sunday <time datetime="2026-12-20">20 Dec</time></h2>
          <p>Roughly <strong>$24.49 million</strong> in liquidity is building around ZEC's price, with bulls pointing to $700 as their target.</p>
          <p>A new Zcash draft proposal sets out a mechanism for an <strong>emergency freeze</strong> of the network's shielded pools. That makes it a kill-switch over the very pools that carry ZEC's privacy guarantees — and it lands days after the NU8 upgrade closed the Sapling shielded pool to new funds.</p>
        </section>
        <section>
          <h2>Friday <time datetime="2026-12-18">18 Dec</time></h2>
          <p>ZEC broke below <strong>$650</strong> on Friday, December 18, extending its multi-week slide at a point where the coin's key moving averages are converging toward a death cross — a chart pattern traders typically read as a sign a downtrend is strengthening rather than stabilizing.</p>
        </section>`}
      </article>
      <footer>
        <div class="coins" role="group" aria-label="Chart asset">
          <button data-symbol="ZEC" aria-label="Zcash (ZEC)" title="Zcash">
            <svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="13" fill="var(--gold)"/><path d="M7.5 8H18L8 18h10.5M13 4v4m0 10v4" fill="none" stroke="var(--walletCore)" stroke-width="2.8"/></svg>
          </button>
          <button data-symbol="BTC" aria-label="Bitcoin (BTC)" title="Bitcoin">
            <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#f7931a"/><g fill="white" transform="rotate(14 16 16)">
              <path fill-rule="evenodd" d="M9 8.5h8c6 0 7.5 5.4 3 7.1 5.1 1.1 4.4 8-2.8 8H9l.5-2.2h1.2q1 0 1-1V11.8q0-1-1-1H9zm6 2.3v4q4.8 0 4.8-2t-4.8-2m0 6v4.5q5.8 0 5.8-2.2t-5.8-2.3"/>
              <path d="M13 5.5h1.8v4H13zm3.5 0h1.8v4h-1.8zM13 22h1.8v4.5H13zm3.5 0h1.8v4.5h-1.8z"/>
            </g></svg>
          </button>
          <button data-symbol="SOL" aria-label="Solana (SOL)" title="Solana"><img src="${assets}solana.svg" alt=""></button>
        </div>
        <button class="act" aria-haspopup="dialog" aria-controls="act-sheet" aria-expanded="false">
          <svg width="19" height="21" viewBox="0 0 20 22" aria-hidden="true"><path fill="currentColor" d="M12.6 1.1a.8.8 0 0 1 1.4.7l-2.3 7.1H18a.8.8 0 0 1 .5 1.4L7.2 21a.8.8 0 0 1-1.3-.8l2.4-7.1H2a.8.8 0 0 1-.5-1.4Z"/></svg>
          Act
        </button>
      </footer>
    </div>
    <div class="shade" hidden>
      <div class="glass" role="dialog" aria-modal="true" aria-labelledby="act-title" id="act-sheet">
        <div class="grip"></div>
        <div class="sheet-head">
          <button class="back" aria-label="Back to actions" hidden>${chevron}</button>
          <div>
            <h2 id="act-title"></h2>
            <small class="quote-source">Example figures only</small>
          </div>
          <button class="dismiss" aria-label="Close actions"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
        </div>
        <div class="choices"></div>
        <div class="handoff" hidden></div>
      </div>
    </div>`

  $('.entity').textContent = entity.name
  if (edition) {
    edition.populate(root)
    if (!$('.story-chart')) return
  }
  // The story date is fixed. Only the selected market follows the clock.
  const period = 900_000
  const replayStart = Date.UTC(2026, 11, 22)
  const graph = $('.story-chart')
  const article = $('article')
  // Follow the finger over the final approach. The top edge is independent of
  // the changing height, so reversing a drag retraces the same curve.
  let pinProgress = 0
  function syncPinnedChart() {
    const distance = graph.getBoundingClientRect().top - article.getBoundingClientRect().top
    const t = Math.max(0, Math.min(1, 1 - distance / 96))
    const progress = t * t * (3 - 2 * t)
    if (progress === pinProgress) return
    pinProgress = progress
    article.style.setProperty('--pin-progress', progress)
  }
  article.addEventListener('scroll', syncPinnedChart, {passive:true})
  const layout = new ResizeObserver(syncPinnedChart)
  layout.observe(article)
  layout.observe($('.lead'))
  const coins = [...root.querySelectorAll('.coins button')]
  let symbol, chart, lastBar, inspected, live = false, received = 0
  let request, visible = false, stopped = false, tick, nextFetch = 0
  const money = value => '$' + value.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})
  const countdown = ms => {
    const seconds = Math.max(0, Math.ceil(ms / 1000))
    return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
  }
  function label() {
    const price = $('#price')
    price.textContent = money(inspected?.close ?? lastBar.close)
    const context = inspected
      ? new Date(inspected.timeMs).toISOString().slice(11,16) + ' UTC'
      : live ? 'live' : 'replay'
    price.setAttribute('aria-label', `${symbol} ${price.textContent}, ${context}`)
    graph.setAttribute('title', symbol + ' perpetual on Hyperliquid')
  }
  function show(rows, realtime) {
    const last = rows.at(-1)
    const same = chart && realtime === live && chart.updateLineEnd(last.timeMs, last.close)
    live = realtime
    lastBar = last
    if (!same) {
      inspected = null
      chart = MarketChart.mount(graph, {
        mode:'line', toolbar:false, area:true, lineColor:'#06d6a0',
        candles:rows, intervals:[15], label:symbol + ' perpetual, 15 minutes on Hyperliquid',
        formatPrice:n => n.toFixed(2),
        onInspect:bar => { inspected = bar; label() }
      })
    }
    label()
    chart.setPriceCaption(live ? countdown(last.timeMs + period - Date.now()) : 'Replay')
  }
  function replay() {
    const snapshot = edition?.prices[symbol]
    const start = snapshot?.start ?? replayStart
    const closes = snapshot?.closes ?? window.irisReplay[symbol]
    show(closes.map((close,i) => ({timeMs:start+i*period, close})),false)
  }
  async function refresh() {
    const controller = request = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 9000)
    try {
      const response = await fetch('https://api.myboon.tech/market/hyperliquid/candles?symbol=' + encodeURIComponent(symbol) + '&interval=15m&count=96',
        {signal:controller.signal,cache:'no-store',credentials:'omit'})
      if (!response.ok) throw Error('Price unavailable')
      const data = await response.json()
      if (request !== controller || stopped || data.symbol !== symbol || data.interval !== '15m') return
      const rows = data.candles.map(({timeMs,close}) => ({timeMs,close}))
      const now = Date.now()
      if (rows.length < 2 || rows.some(({timeMs,close},i) =>
        !Number.isFinite(close) || close <= 0 || !Number.isFinite(timeMs) ||
        (i && timeMs - rows[i-1].timeMs !== period)) ||
        rows.at(-1).timeMs !== Math.floor(now / period) * period) return
      received = now
      show(rows,true)
    } catch {
      // A local, dated sequence is available even without the price service.
    } finally {
      clearTimeout(timeout)
      if (request === controller) request = null
    }
  }
  function update() {
    if (stopped || !visible || document.hidden) return
    const now = Date.now()
    if (live && (now >= lastBar.timeMs + period || now - received > 45000)) {
      replay()
      nextFetch = 0
    }
    if (live) chart.setPriceCaption(countdown(lastBar.timeMs + period - now))
    if (!request && now >= nextFetch) {
      nextFetch = now + 15000
      refresh()
    }
  }
  function choose(next) {
    if (symbol === next) return
    request?.abort()
    request = null
    symbol = next
    // A comparison price belongs to the selected market, even while the story stays put.
    if (edition) {
      const price = $('#price')
      if (symbol === edition.primarySymbol) delete price.dataset.ticker
      else price.dataset.ticker = symbol.split(':').pop()
    }
    $('.act').hidden = !examples[symbol] && !edition?.venues[symbol]
    for (const b of coins) b.setAttribute('aria-pressed',String(b.dataset.symbol === symbol))
    chart?.destroy()
    chart = null
    replay()
    nextFetch = 0
    update()
  }
  for (const b of coins) b.onclick = () => choose(b.dataset.symbol)
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    clearInterval(tick)
    if (visible) {
      update()
      tick = setInterval(update,1000)
    }
  })
  observer.observe(graph)
  document.addEventListener('visibilitychange',update)

  // A route preview, with the chosen instrument carried into the destination.
  // The mock never asks for a wallet, places an order or assumes a live listing.
  const shade = $('.shade')
  const paper = $('.reader')
  const act = $('.act')
  const panel = $('.glass')
  const list = $('.choices')
  const handoff = $('.handoff')
  const back = $('.back')
  let selected
  // Illustrative venue data. The chart anchors the example size and strike
  // so a symbol change can't leave a ZEC-sized example on the BTC sheet.
  const examples = {
    ZEC: { token:'ZEC', pair:'ZEC / SOL', impact:0.12, funding:0.018, fees:'$3,420', depth:'$1.2M', yes:42 },
    BTC: { token:'cbBTC', pair:'cbBTC / USDC', impact:0.04, funding:0.006, fees:'$8,650', depth:'$7.4M', yes:37 },
    SOL: { token:'SOL', pair:'SOL / USDC', impact:0.02, funding:-0.009, fees:'$24,310', depth:'$18.6M', yes:45 }
  }
  choose(coins[0].dataset.symbol)
  function actions() {
    if (!examples[symbol]) return [edition.venues[symbol]]
    const { token, pair, impact, funding, fees, depth, yes } = examples[symbol]
    const asset = symbol === 'ZEC' ? 'bridged ZEC' : token
    const received = (100 / lastBar.close * (1 - impact / 100)).toPrecision(4)
    const price = Math.round(lastBar.close * 1.05).toLocaleString('en-US')
    const deadline = new Date(lastBar.timeMs + 7 * 86400000)
      .toLocaleDateString('en-GB', { day:'numeric', month:'short', timeZone:'UTC' })
    const question = `${symbol} above $${price} on ${deadline}?`
    const payers = funding > 0 ? 'Longs pay shorts' : 'Shorts pay longs'
    return [
      {
        name:'Jupiter', image:'jupiter.png', value:`${received} ${token}`,
        caption:`Swap 100 USDC for ${asset}`,
        title:`100 USDC → ${received} ${token}`,
        detail:`This example uses the chart price with ${impact}% price impact. A swap would need a fresh Jupiter quote for ${asset} on Solana.`
      },
      {
        name:'Phoenix', image:'phoenix.svg', value:Math.abs(funding) + '% / hr',
        caption:`${payers} on ${symbol}-PERP`,
        title:'Hourly funding',
        detail:`${payers} ${money(Math.abs(funding) * 10)} per $1,000 of exposure for one hour at this example rate. The next rate can change.`
      },
      {
        name:'Meteora', image:'meteora.svg', value:fees,
        caption:`${pair} pool fees in 24h`,
        title:pair,
        detail:`The whole pool collected ${fees} in fees over 24 hours with ${depth} in liquidity. Your share depends on your size and time in range.`
      },
      {
        name:'Polymarket', value:`Yes ${yes}¢`, caption:question, title:question,
        detail:`Yes costs ${yes}¢ and No costs ${100-yes}¢ in this example. The question uses the ${symbol} price at noon UTC on ${deadline}.`
      }
    ]
  }
  const mark = ({name,image}) => `<span class="mark" data-app="${name}">${name==='Polymarket'
    ? '<svg aria-hidden="true" width="21" height="26" viewBox="0 0 43 54"><path fill="white" fill-rule="evenodd" d="M42.76 24.28V0L0 12.04V40.97L42.76 53.01V24.27ZM38.63 23.12V5.42L7.21 14.27ZM35.55 26.51L4.14 17.66V35.35L35.56 26.5ZM7.21 38.75L38.63 47.6V29.89L7.21 38.74Z"/></svg>'
    : `<img alt="" src="${assets}${image}">`}</span>`
  function openActions() {
    const entries = actions()
    $('.quote-source').textContent = examples[symbol] ? 'Example figures only' : '31 Dec 2026 snapshot'
    $('#act-title').textContent = 'Act on ' + symbol.split(':').pop()
    list.innerHTML = entries.map(row => `
      <button>${mark(row)}<span class="route">
        <b>${row.name}<span>${row.value}</span></b>
        <small>${row.caption}</small>
      </span>${chevron}</button>
    `).join('')
    for (const [i,button] of [...list.children].entries()) button.onclick = () => {
      selected = button
      const row = entries[i]
      $('#act-title').textContent = row.name
      list.hidden = true
      handoff.hidden = back.hidden = false
      handoff.innerHTML = `${mark(row)}<h3>${row.title}</h3><p>${row.detail}</p><small>Preview only. No orders or wallet access.</small>`
      back.focus({preventScroll:true})
    }
    shade.hidden = false
    paper.inert = true
    act.setAttribute('aria-expanded','true')
    $('.dismiss').focus({preventScroll:true})
  }
  function returnToList() {
    back.hidden = handoff.hidden = true
    list.hidden = false
    $('#act-title').textContent = 'Act on ' + symbol.split(':').pop()
    selected?.focus({preventScroll:true})
  }
  function closeActions() {
    shade.hidden = true
    paper.inert = false
    selected = null
    returnToList()
    act.setAttribute('aria-expanded','false')
    act.focus({preventScroll:true})
  }
  act.onclick = openActions
  back.onclick = returnToList
  $('.dismiss').onclick = closeActions
  shade.onclick = e => { if (e.target === shade) closeActions() }
  shade.onkeydown = e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (back.hidden) closeActions()
      else returnToList()
    } else if (e.key === 'Tab') {
      const buttons = [...panel.querySelectorAll('button')].filter(b => b.offsetHeight)
      const first = buttons[0], last = buttons.at(-1)
      if (e.shiftKey && root.activeElement === first || !e.shiftKey && root.activeElement === last) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
  }
  const grip = $('.grip')
  let touch
  grip.onpointerdown = e => {
    touch = e.clientY
    grip.setPointerCapture(e.pointerId)
  }
  grip.onpointermove = e => {
    if (touch != null) panel.style.transform = 'translateY(' + Math.max(0,e.clientY-touch) + 'px)'
  }
  grip.onpointerup = grip.onpointercancel = e => {
    if (e.type === 'pointerup' && e.clientY - touch > 65) closeActions()
    panel.style.removeProperty('transform')
    touch = null
  }

  return () => {
    stopped = true
    article.removeEventListener('scroll', syncPinnedChart)
    layout.disconnect()
    observer.disconnect()
    document.removeEventListener('visibilitychange',update)
    clearInterval(tick)
    request?.abort()
    chart?.destroy()
  }
}
window.registerB?.('BStory2', root => mountStoryReader(root))
