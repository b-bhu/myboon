// Offline rehearsal only. Money uses cents. Positions and tickets use hundredths
// of a share, so a winning position's quantity equals its payout in cents.
const ledger = (() => {
  const storageKey = 'myboon_prediction_demo_v1'
  const fresh = () => ({ cash: 12500, positions: [], orders: [], history: [], revision: 0 })
  const issued = new WeakMap()
  const fastQuoteTTL = 15000
  const inRound = (g, t) => t >= g.start && t < g.end
  const validAmount = n => Number.isSafeInteger(n) && n > 0
  const validSide = (g, i) => g && Number.isInteger(i) && i >= 0 && i < outcomes(g).length
  const fail = error => ({ error })
  // Illustrative schedules in basis points. These are sample rates, not live SDK quotes.
  const demoFeeBps = g => g.demoFeeBps ?? (
    g.eventId === 'midterms' ? 0 : g.category === 'economy' ? 50 :
    g.fast && g.asset && g.asset !== 'BTC' ? 125 : 100)
  const copy = rows => rows.map(row => ({ ...row }))
  const position = (id, index) => state.positions.find(p => p.id === id && p.index === index)
  // A sell limit locks inventory, never cash. Keep locked shares in the position until filled.
  const available = (id, index) => (position(id,index)?.shares || 0) - state.orders.reduce(
    (n,o) => n + (o.mode==='sell' && o.id===id && o.index===index ? o.shares : 0), 0)
  let state = fresh(), persistent = true

  function sync() {
    if (!persistent) return
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return
      const saved = JSON.parse(raw)
      if (saved.revision !== state.revision && Number.isSafeInteger(saved.cash) &&
          [saved.positions, saved.orders, saved.history].every(Array.isArray)) state = saved
    } catch {
      persistent = false
    }
  }
  function commit() {
    state.revision++
    if (persistent) {
      try { localStorage.setItem(storageKey, JSON.stringify(state)) }
      catch { persistent = false }
    }
    return {}
  }
  function log(entry) {
    state.history.unshift({ ...entry, time: get(entry.id)?.fast ? fastNow() : now() })
  }

  // Standard markets have one snapshot per day. Fast markets are keyed by
  // immutable round ID, so price ticks and reloads cannot replenish liquidity.
  // Only filled quantities count, never reservations or settlement payouts.
  function consumed(g, index, mode) {
    const snapshot = now()
    return state.history.reduce((total, row) =>
      row.id === g.id && row.index === index && row.mode === mode && (g.fast || row.time === snapshot) &&
      (row.status === 'filled' || row.status === 'partial') ? total + row.shares : total, 0)
  }

  function book(g, index) {
    const empty = { bids: [], asks: [] }
    if (!validSide(g, index) || closed(g) || (g.fast && !inRound(g, fastNow()))) return empty
    const source = g.sizes?.[day]?.[index]
    const mid = chance(g, index)
    if (!source || !Number.isFinite(mid)) return empty
    const levels = direction => {
      let used = consumed(g, index, direction < 0 ? 'sell' : 'buy')
      const rows = []
      for (const [n, step] of [1, 2, 4].entries()) {
        // At the demo's whole-cent boundaries quote the nearest executable tick.
        const edge = g.fixture==='mersey' && (mid===1&&direction<0 || mid===99&&direction>0)
        const price = Math.round(mid) + direction * (edge ? step-1 : step)
        if (price <= 0 || price >= 100) continue
        const size = Math.max(1, Math.round(source / 20 * [1, 0.85, 0.75][n] * (direction < 0 ? 1.25 : 1)))
        const take = Math.min(used, size * 100)
        if (take < size * 100) rows.push({ price, size: (size * 100 - take) / 100 })
        used -= take
      }
      return rows
    }
    return { bids: levels(-1), asks: levels(1) }
  }

  // A buy is a total spending cap, including the fee. Compute the affordable
  // gross cents first so a quote spanning several levels is rounded only once.
  function match(g, index, amount, mode, limit, maxShares = Infinity, depth = book(g, index)) {
    const buy = mode === 'buy'
    const { bids, asks } = depth
    let levels = (buy ? asks : bids).filter(l => limit === null || (buy ? l.price <= limit : l.price >= limit))
    const resting = limit !== null && !levels.length
    if (resting) levels = [{ price: limit, size: Infinity }]
    if (!levels.length) return fail('No offers available. Try again later.')
    const feeBps = demoFeeBps(g)
    const fee = gross => Math.round(gross * feeBps / 10000)
    let budget = Math.floor(amount * 10000 / (10000 + feeBps))
    if (budget + 1 + fee(budget + 1) <= amount) budget++
    let shares = 0, ticks = 0
    for (const { price, size } of levels) {
      const wanted = buy ? Math.min(maxShares - shares, Math.floor((budget * 100 - ticks) / price)) : amount - shares
      const capacity = Math.round(size * 100)
      const filled = Math.min(wanted, capacity)
      shares += filled
      ticks += filled * price
      if (filled < capacity) break
    }
    const gross = buy ? Math.ceil(ticks / 100) : Math.floor(ticks / 100)
    if (!gross) return fail('This amount is too small to trade.')
    const cost = gross + (buy ? fee(gross) : -fee(gross))
    const held = position(g.id, index)
    const basis = buy ? cost : Math.round(held.cost * shares / held.shares)
    const payout = buy ? shares : cost
    return {
      id: g.id, index, mode, amount, limit, shares, average: ticks / shares,
      cost, fee: fee(gross), feeBps, payout, profit: payout - basis, resting,
      partial: buy ? (maxShares < Infinity ? shares < maxShares : gross < budget) : shares < amount,
      unspent: buy ? amount - cost : 0
    }
  }

  function quote(g, index, amount, mode = 'buy', limit = null, stop = false) {
    sync()
    if (!validSide(g, index)) return fail('Choose an outcome.')
    const at = g.fast ? fastNow() : null
    if (g.fast && !inRound(g, at))
      return fail(at < g.start ? 'This round has not started.' : 'This round has closed.')
    if (closed(g)) return fail('Trading has closed on this market.')
    if (!validAmount(amount)) return fail(mode === 'sell' ? 'Enter shares to sell.' : 'Enter an amount.')
    if (mode !== 'buy' && mode !== 'sell') return fail('Choose Buy or Sell.')
    if (limit !== null && (!validAmount(limit) || limit > 99))
      return fail('Choose a limit from 1¢ to 99¢.')
    if (mode === 'buy' && amount > state.cash) return fail('Insufficient demo balance.')
    if (mode === 'sell' && amount > available(g.id, index))
      return fail('Not enough free shares. Check open sell orders.')
    const depth = book(g, index)
    if (stop && (mode!=='sell' || !limit || !(limit < depth.bids[0]?.price)))
      return fail('Choose a stop below the current best bid.')
    // Estimate at the trigger for review. The actual sale takes available bids.
    const q = match(g, index, amount, mode, limit, Infinity, stop ? { bids: [] } : depth)
    if(stop)q.stop=true
    if (!q.error) {
      const stamp = { day, revision: state.revision }
      if (g.fast) {
        const best = (mode === 'buy' ? depth.asks : depth.bids)[0]?.price
        stamp.round = { at, start: g.start, end: g.end, best }
      }
      issued.set(q, stamp)
    }
    return Object.freeze(q)
  }

  function fill(q, order) {
    const { id, index, mode, shares, cost, fee, profit } = q
    const held = position(id, index)
    if (mode === 'buy') {
      state.cash -= cost
      if (held) {
        held.shares += shares
        held.cost += cost
      } else {
        const position = { id, index, shares, cost }
        const market = get(id)
        if (market?.eventId || market?.storyId || market?.seriesId) position.entryChance = chance(market, index)
        state.positions.push(position)
      }
    } else {
      state.cash += cost
      held.cost -= cost - profit
      held.shares -= shares
      if (!held.shares) state.positions.splice(state.positions.indexOf(held), 1)
    }
    const status = q.partial ? 'partial' : 'filled'
    // The reservation and fill share one key. A crossing limit takes available
    // liquidity once, then cancels the remainder instead of silently re-posting.
    const key = order?.key ?? String(state.revision + 1)
    log({ id, index, mode, shares, cost, fee, status, key,
      amount: order?.amount ?? q.amount, average: q.average, limit: order?.limit ?? q.limit, feeBps: q.feeBps,
      ...(mode === 'sell' ? { stop: order?.stop, freeShares: q.amount - shares } :
        order ? { reserved: order.cost, released: order.cost - cost } : { released: q.unspent }),
      profit: mode === 'sell' ? profit : undefined })
    return { ...q, key, status }
  }

  function execute(q) {
    const stamp = issued.get(q)
    issued.delete(q)
    sync()
    const stale = () => fail('Quote changed. Review the latest price and amount.')
    if (!stamp || stamp.day !== day || stamp.revision !== state.revision) return stale()
    const { id, index, amount, mode, limit, shares, cost } = q
    const g = get(id)
    if (!g || g.id !== id || !!g.fast !== !!stamp.round) return stale()
    const current = quote(g, index, amount, mode, limit, q.stop)
    if (current.error || Object.keys(current).some(k => current[k] !== q[k])) return stale()
    if (stamp.round) {
      const { at, start, end, best } = stamp.round
      const time = fastNow()
      if (time < at || time - at >= fastQuoteTTL || start !== g.start || end !== g.end ||
          !inRound(g, time) || (!q.resting && best !== issued.get(current).round.best)) return stale()
    }
    let receipt
    if (q.resting) {
      const reserved = mode === 'buy' ? cost : 0
      state.cash -= reserved
      const order = { id, index, limit, mode, amount, ...(q.stop?{stop:true}:{}), cost:reserved, shares, ...(g.fast?{placedAt:fastNow()}:{}), key: String(state.revision + 1) }
      state.orders.push(order)
      log({ ...order, mode, status: 'open' })
      receipt = { ...q, key: order.key, status: 'open' }
    } else receipt = fill(q)
    commit()
    return receipt
  }

  function cancel(key) {
    if(guest())return fail('Sign in to manage this order.')
    sync()
    const i = state.orders.findIndex(o => o.key === key)
    if (i < 0) return fail('This order is no longer open.')
    const [order] = state.orders.splice(i, 1)
    state.cash += order.cost
    log({ ...order, mode: order.mode || 'buy', status: 'cancelled' })
    return commit()
  }

  function reconcile(onlyFast) {
    sync()
    const initialCount = state.history.length
    const waiting = []
    for (const order of state.orders) {
      const g = get(order.id)
      if (!g || g.id !== order.id || (onlyFast && !g.fast) || (g.fast && fastNow() < (order.placedAt??g.start))) {
        waiting.push(order)
        continue
      }
      if (closed(g) || (g.fast && fastNow() >= g.end)) {
        state.cash += order.cost
        log({ ...order, mode: order.mode || 'buy', status: 'expired' })
        continue
      }
      if(order.stop&&!(book(g,order.index).bids[0]?.price<=order.limit)){
        waiting.push(order)
        continue
      }
      const q = match(g, order.index, order.mode==='sell'?order.shares:order.cost, order.mode||'buy', order.stop?null:order.limit, order.shares)
      if (q.error || q.resting || (g.fast && !inRound(g, fastNow()))) waiting.push(order)
      else {
        // Release the reservation, then charge only the executed quantity.
        state.cash += order.cost
        fill(q, order)
      }
    }
    state.orders = waiting
    state.positions = state.positions.filter(p => {
      const g = get(p.id)
      if (!g || g.id !== p.id || (onlyFast && !g.fast) || !closed(g) ||
          (g.fast && fastNow() < g.end)) return true
      if(g.fixture==='mersey'&&pendingMatch(g))return true
      const result = g.result
      const options = typeof demoClock === 'undefined' ? {} : demoClock
      const first = options.split?.[p.id]
      const split = outcomes(g).length === 2 && Number.isInteger(first) && first > 0 && first < 100
      if (!split && (!result || !outcomes(g).includes(result))) return true
      const rate = split ? (p.index === 0 ? first : 100 - first) : outcomes(g)[p.index] === result ? 100 : 0
      const cost = Math.round(p.shares * rate / 100)
      const status = !cost ? 'lost' : options.manualCollect ? 'redeemable' : 'won'
      if (status === 'won') state.cash += cost
      const key = 'claim-' + (state.revision + 1) + '-' + state.history.length
      log({ ...p, key, mode: 'settle', status, cost, profit: cost - p.cost, rate, split })
      return false
    })
    if (state.history.length === initialCount) return false
    commit()
    return true
  }
  function settle() { reconcile(false); return {} }
  function tickFast() { return reconcile(true) }

  const claims = () => copy(state.history.filter(h => h.mode === 'settle' && h.status === 'redeemable'))
  function collect(key) {
    sync()
    const row = state.history.find(h => h.mode === 'settle' && h.key === key && h.status === 'redeemable')
    if (!row) return fail('This payout is no longer available to collect.')
    state.cash += row.cost
    row.status = 'won'
    row.collectedAt = get(row.id)?.fast ? fastNow() : now()
    return commit()
  }

  // Transfers affect available cash only. Keep them out of fills and event P&L.
  function transfer(cents, withdraw = false, key) {
    sync()
    if (key && state.transfers?.some(t => t.key === key)) return {}
    if (!validAmount(cents)) return fail('Enter a positive amount.')
    if (withdraw && cents > state.cash) return fail('Only available pUSD can be withdrawn.')
    if (!withdraw && state.cash + cents > 100000000) return fail('Choose a smaller deposit.')
    state.cash += withdraw ? -cents : cents
    state.transfers ??= []
    state.transfers.unshift({ withdraw, cents, time: now(), tradeCount: state.history.length, ...(key ? { key } : {}) })
    return commit()
  }
  function add(cents) { return transfer(cents) }
  // Market clocks run independently. Merge by insertion order, not event time.
  function activity() {
    const rows = copy(state.history)
    for (const entry of copy(state.transfers || []).reverse()) {
      rows.splice(state.history.length - entry.tradeCount, 0, entry)
    }
    return rows
  }
  function reset() {
    sync()
    state = { ...fresh(), revision: state.revision }
    return commit()
  }

  // The public catalog remains visible while signed out. The simulator still
  // matches orders in the background, so signing back in restores actual fills.
  const guest=()=>typeof demoClock!=='undefined'&&demoClock.access==='guest'
  const privateRows=read=>()=>guest()?[]:read()
  sync()
  return {
    available, book, quote, execute, cancel, settle, tickFast, reset, add, transfer, collect,
    activity:privateRows(activity), claims:privateRows(claims),
    balance: () => guest()?0:state.cash, positions:privateRows(()=>copy(state.positions)),
    orders:privateRows(()=>copy(state.orders)), history:privateRows(()=>copy(state.history)),
    // Only replay timing is needed outside the ledger while the owner is away.
    pendingWindows:()=>state.orders.filter(o=>o.placedAt!=null).map(({placedAt,id})=>({placedAt,id})),
    persistent: () => persistent
  }
})()
