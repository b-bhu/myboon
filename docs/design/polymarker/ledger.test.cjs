// Run with node --test docs/design/polymarker/ledger.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

function demo(storage = new Map(), day = 0) {
  const ctx = vm.createContext({
    day, clock: 0, rounds: [],
    localStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    }
  })
  for (const script of ['media/snapshot.js', 'markets.js', 'football.js', 'ledger.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, script), 'utf8'), ctx)
  }
  vm.runInContext(`
    const get = id => rounds.find(m => m.id === id) || catalog.find(m => m.id === id)
    const now = () => base + day * 24 * hours
    const fastNow = () => clock
    const pendingMatch = () => false
    const closed = m => m.fast ? clock < m.start || clock >= m.end : day * 24 >= m.close
    const outcomes = m => m.sides || ['Yes', 'No']
    const chance = (m, i) => i === 0 ? m.prices[day] :
      m.others ? m.others[day][i - 1] : 100 - m.prices[day]
    Object.assign(globalThis, { ledger, get })
  `, ctx)
  return ctx
}

test('Liverpool buy, review, partial sale and exit reconcile to cash', () => {
  const { ledger: l, get } = demo()
  const m = get('merseyWinner')
  const buy = l.quote(m, 0, 1000)
  assert.equal(buy.average, 69)
  assert.equal(buy.shares, 1434)
  assert.equal(buy.fee, 10)
  assert.equal(buy.cost, 1000)
  assert.equal(buy.payout, 1434)
  assert.equal(buy.profit, 434)
  assert.equal(l.balance(), 12500)
  assert.equal(l.execute(buy).status, 'filled')
  assert.ok(l.execute(buy).error)
  assert.equal(l.balance(), 11500)
  assert.ok(l.quote(m, 1, 717, 'sell').error)
  const half = l.execute(l.quote(m, 0, 717, 'sell'))
  assert.equal(half.cost, 475)
  assert.equal(half.profit, -25)
  assert.equal(l.positions()[0].cost, 500)
  assert.equal(l.positions()[0].shares, 717)
  l.execute(l.quote(m, 0, 717, 'sell'))
  assert.equal(l.balance(), 12450)
  assert.equal(l.positions().length, 0)
})

function fastDemo(storage = new Map(), elapsed = 0) {
  const ctx = demo(storage)
  const start = Date.UTC(2027, 0, 24, 12)
  ctx.clock = start + elapsed
  ctx.rounds = [start, start + 300000].map((t, index) => ({
    id: 'BTC-5m-' + t, fast: true, start: t, end: t + 300000,
    prices: [60, 60], sides: ['Up', 'Down'], sizes: [[1000, 1000], [1000, 1000]],
    get result() {
      return ctx.clock < this.end + 4000 ? null : index === 0 ? 'Up' : 'Down'
    }
  }))
  return ctx
}

test('fast quotes expire at 15 seconds, reject repricing and cannot roll to the next round', () => {
  const ctx = fastDemo()
  const { ledger: l, rounds: [first, next] } = ctx
  assert.ok(l.quote(next, 0, 1000).error)
  assert.equal(l.book(next, 0).asks.length, 0)
  const valid = l.quote(first, 0, 1000)
  ctx.clock += 14999
  assert.equal(l.execute(valid).status, 'filled')
  assert.equal(l.history()[0].time, ctx.clock)
  assert.ok(l.execute(valid).error)
  const cashBefore = l.balance()
  const expired = l.quote(first, 1, 1000)
  ctx.clock += 15000
  assert.ok(l.execute(expired).error)
  const market = l.quote(first, 1, 1000)
  const limit = l.quote(first, 0, 500, 'buy', 40)
  first.prices[0] = 39 // Limit now crosses the ask, which changes execution terms.
  assert.ok(l.execute(market).error)
  assert.ok(l.execute(limit).error)
  ctx.clock = first.end - 1
  const lastSecond = l.quote(first, 0, 500)
  const sell = l.quote(first, 0, valid.shares, 'sell')
  ctx.clock++
  assert.ok(l.execute(lastSecond).error)
  assert.ok(l.execute(sell).error)
  assert.ok(l.quote(first, 0, 1000).error)
  assert.ok(!l.quote(next, 0, 1000).error)
  assert.equal(l.balance(), cashBefore)
  assert.equal(l.positions()[0].id, first.id)
})

test('a non-crossing limit can still be placed after an unrelated price change', () => {
  const ctx = fastDemo()
  const { ledger: l, rounds: [g] } = ctx
  const limit = l.quote(g, 0, 500, 'buy', 40)
  g.prices[0]++
  const result = l.execute(limit)
  assert.equal(result.status, 'open')
  assert.equal(result.cost, limit.cost)
  assert.equal(result.shares, limit.shares)
  assert.equal(l.positions().length, 0)
})

test('fast ticks retain depth, fill limit once, and do not rewrite storage when idle', () => {
  const storage = new Map()
  let writes = 0
  storage.set = (key, value) => { writes++; Map.prototype.set.call(storage, key, value) }
  const ctx = fastDemo(storage)
  const { ledger: l, rounds: [m] } = ctx
  const order = l.execute(l.quote(m, 0, 1010, 'buy', 50))
  assert.equal(order.status, 'open')
  ctx.clock += 2000
  assert.equal(l.tickFast(), false)
  assert.equal(writes, 1)
  m.prices[0] = 48
  assert.equal(l.tickFast(), true)
  assert.equal(l.balance(), 12500 - 990)
  assert.equal(l.orders().length, 0)
  assert.equal(l.positions()[0].shares, 2000)
  assert.equal(l.history()[0].time, ctx.clock)
  ctx.clock += 3000
  assert.equal(l.book(m, 0).asks[0].size, 30)
  assert.equal(l.book(m, 1).asks[0].size, 50)
  assert.equal(l.tickFast(), false)
  const reload = fastDemo(storage, 6000)
  assert.equal(reload.ledger.book(reload.rounds[0], 0).asks[0].size, 30)
  assert.equal(reload.ledger.tickFast(), false)
  assert.equal(writes, 2)
})

test('at rollover, refund the old limit and wait for resolution while the next round trades', () => {
  const storage = new Map()
  const { ledger: l, rounds: [m] } = fastDemo(storage)
  const winner = l.execute(l.quote(m, 0, 1000))
  const loser = l.execute(l.quote(m, 1, 1000))
  const order = l.execute(l.quote(m, 1, 500, 'buy', 25))
  assert.equal(order.status, 'open')
  const ctx = fastDemo(storage, 300000)
  const { ledger: active, rounds: [, next] } = ctx
  assert.equal(active.tickFast(), true)
  assert.equal(active.balance(), 12500 - winner.cost - loser.cost)
  assert.equal(active.history()[0].status, 'expired')
  assert.equal(active.orders().length, 0)
  assert.equal(active.positions().length, 2)
  assert.equal(active.book(next, 0).asks[0].size, 50)
  const newTrade = active.execute(active.quote(next, 0, 500))
  assert.equal(newTrade.status, 'filled')
  ctx.clock += 3999
  assert.equal(active.tickFast(), false)
  assert.equal(active.positions().length, 3)
  const resumed = fastDemo(storage, 304000).ledger
  assert.equal(resumed.tickFast(), true)
  assert.equal(resumed.balance(), 12500 + winner.profit - loser.cost - newTrade.cost)
  assert.equal(resumed.positions().length, 1)
  assert.equal(resumed.positions()[0].id, next.id)
  assert.equal(resumed.history().filter(h => h.status === 'won').length, 1)
  assert.equal(resumed.history().filter(h => h.status === 'lost').length, 1)
  assert.equal(fastDemo(storage, 305000).ledger.tickFast(), false)
})

test('fast ticks leave normal orders and positions for visit settlement', () => {
  const ctx = fastDemo()
  const { ledger: l, get, rounds: [m] } = ctx
  const fast = l.execute(l.quote(m, 0, 500))
  const btc = l.execute(l.quote(get('bitcoin'), 0, 500))
  const limit = l.execute(l.quote(get('fed'), 0, 1010, 'buy', 30))
  ctx.day = 1
  ctx.clock = m.end + 4000
  assert.equal(l.tickFast(), true)
  assert.equal(l.orders()[0].key, limit.key)
  assert.equal(l.positions()[0].id, 'bitcoin')
  assert.equal(l.balance(), 12500 + fast.profit - btc.cost - limit.cost)
  l.settle()
  assert.equal(l.orders().length, 0)
  assert.equal(l.positions()[0].id, 'fed')
  assert.equal(l.balance(), 12500 + fast.profit + btc.profit - l.positions()[0].cost)
  assert.equal(l.tickFast(), false)
})

test('thin order book, crossing limit, rounding and insufficient funds', () => {
  const { ledger: l, get } = demo()
  const m = get('merseyWinner')
  const all = l.quote(m, 0, 12500)
  assert.equal(all.shares, 12800)
  assert.equal(all.partial, true)
  assert.equal(all.cost, 9075)
  assert.equal(all.unspent, 3425)
  const first = l.quote(m, 0, 5000, 'buy', 69)
  assert.equal(first.shares, 4900)
  assert.equal(first.cost, 3415)
  assert.equal(first.partial, true)
  assert.equal(l.execute(first).status, 'partial')
  assert.equal(l.balance(), 9085)
  assert.equal(l.orders().length, 0)
  for (const bad of [0, -1, 0.5, NaN, 9086]) assert.ok(l.quote(m, 0, bad).error)
  for (const bad of [-1, 0, 100, 65.5]) assert.ok(l.quote(m, 0, 500, 'buy', bad).error)
  assert.ok(l.quote(m, 4, 250).error)
  for (let cents = 1; cents <= 4000; cents++) {
    const q = l.quote(m, 1, cents)
    assert.equal(q.cost + q.unspent, cents)
    assert.ok(q.unspent >= 0)
    assert.ok(Number.isSafeInteger(q.shares))
    assert.equal(q.payout - q.cost, q.profit)
  }
})

test('limit reservation survives reload, cancels once or fills at a better price', () => {
  const storage = new Map()
  const { ledger: l, get } = demo(storage)
  const m = get('fed')
  const q = l.quote(m, 0, 1010, 'buy', 30)
  assert.equal(q.resting, true)
  const waiting = l.execute(q)
  assert.equal(waiting.status, 'open')
  assert.equal(l.balance(), 11490)
  const restored = demo(storage).ledger
  assert.equal(restored.orders()[0].key, waiting.key)
  restored.cancel(waiting.key)
  assert.ok(restored.cancel(waiting.key).error)
  assert.equal(restored.balance(), 12500)
  const second = restored.execute(restored.quote(m, 0, 1010, 'buy', 30))
  const next = demo(storage, 1).ledger
  next.settle()
  assert.equal(next.positions()[0].shares, second.shares)
  assert.equal(next.orders().length, 0)
  assert.equal(next.balance() + next.positions()[0].cost, 12500)
  assert.ok(next.balance() > 11490)
})

test('a partial sale retains remaining shares and prorated basis without storage', () => {
  const ctx = demo({ get() { throw new Error('Storage blocked') } })
  const { ledger: l, get } = ctx
  assert.equal(l.persistent(), false)
  const m = get('snow')
  l.execute(l.quote(m, 0, 12500))
  const owned = l.positions()[0]
  ctx.day = 1 // Second day's bids cannot absorb the entire position.
  const exit = l.execute(l.quote(m, 0, owned.shares, 'sell'))
  const left = l.positions()[0]
  assert.equal(exit.status, 'partial')
  assert.equal(left.shares + exit.shares, owned.shares)
  assert.equal(left.cost + exit.cost - exit.profit, owned.cost)
  assert.equal(l.balance(), 12500 - owned.cost + exit.cost)
  assert.ok(l.quote(m, 0, left.shares, 'sell').error)
})

test('two 36-share sales match the proceeds of one 72-share sale across reloads', () => {
  const storage = new Map()
  const { ledger: l, get } = demo(storage)
  const m = get('merseyWinner')
  l.execute(l.quote(m, 0, 6000))
  const single = l.quote(m, 0, 7200, 'sell')
  const first = l.execute(l.quote(m, 0, 3600, 'sell'))
  const reloaded = demo(storage).ledger
  assert.equal(reloaded.book(m, 0).bids[0].size, 25)
  const second = reloaded.execute(reloaded.quote(m, 0, 3600, 'sell'))
  assert.equal(first.cost + second.cost, single.cost)
  assert.equal(single.cost, 4765)
  assert.equal(reloaded.book(m, 0).bids[0].price, 66)
})

test('depth is per market, outcome, side and day and is only spent by fills', () => {
  const storage = new Map()
  const { ledger: l, get } = demo(storage)
  const m = get('merseyWinner')
  const q = l.quote(m, 0, 1000)
  assert.equal(l.book(m, 0).asks[0].size, 49)
  l.execute(q)
  const resumed = demo(storage).ledger
  assert.equal(resumed.book(m, 0).asks[0].size, 34.66)
  assert.equal(resumed.book(m, 0).bids[0].size, 61)
  assert.equal(resumed.book(m, 1).asks[0].size, 16)
  assert.equal(resumed.book(get('derbyWinner'), 0).asks[0].size, 49)
  const all = resumed.execute(resumed.quote(m, 0, resumed.balance()))
  assert.equal(all.shares, 12800 - q.shares)
  assert.equal(resumed.book(m, 0).asks.length, 0)
  assert.ok(resumed.quote(m, 0, 100).error)
  const resting = resumed.execute(resumed.quote(m, 0, 100, 'buy', 69))
  assert.equal(resting.status, 'open')
  resumed.cancel(resting.key)
  assert.equal(resumed.book(m, 0).asks.length, 0)
  const tomorrow = get('manchesterWinner')
  resumed.execute(resumed.quote(tomorrow, 0, 1000))
  assert.ok(resumed.book(tomorrow, 0).asks[0].size < 49)
  assert.equal(demo(storage, 1).ledger.book(tomorrow, 0).asks[0].size, 49)
  resumed.reset()
  assert.equal(resumed.book(m, 0).asks[0].size, 49)
})

test('resolution separates Draw, winner, pending result and expired order', () => {
  const ctx = demo()
  const { ledger: l, get } = ctx
  const buy = (id, i, limit = null) => l.execute(l.quote(get(id), i, 1000, 'buy', limit))
  const win = buy('merseyWinner', 0)
  const loss = buy('merseyWinner', 1)
  const draw = buy('spursWinner', 1)
  const pending = buy('cricket', 2)
  buy('bitcoin', 0, 25)
  ctx.day = 1
  l.settle()
  const expected = 12500 + win.profit + draw.profit - loss.cost - pending.cost
  assert.equal(l.balance(), expected)
  assert.equal(l.positions().length, 1)
  assert.equal(l.positions()[0].id, 'cricket')
  assert.equal(l.orders().length, 0)
  assert.equal(l.history().filter(h => h.status === 'won').length, 2)
  assert.equal(l.history().filter(h => h.status === 'lost').length, 1)
  assert.equal(l.history().filter(h => h.status === 'expired').length, 1)
  assert.ok(l.quote(get('cricket'), 2, 10, 'sell').error)
  l.settle()
  assert.equal(l.balance(), expected)
})

test('stale, tampered and replayed quotes never debit a wallet', () => {
  const storage = new Map()
  const ctx = demo(storage)
  const { ledger: l, get } = ctx
  const preview = () => l.quote(get('merseyWinner'), 2, 1000)
  const q = preview()
  assert.ok(l.execute({ ...q, shares: 1000000 }).error)
  demo(storage).ledger.add(1000)
  assert.ok(l.execute(q).error)
  const beforeReset = preview()
  l.reset()
  assert.ok(l.execute(beforeReset).error)
  const beforeClose = preview()
  ctx.day = 1
  assert.ok(l.execute(beforeClose).error)
  assert.equal(l.balance(), 12500)
  assert.equal(l.positions().length, 0)
})

test('resting order and price-improved fill share identity, amount and release across reload', () => {
  const store = new Map()
  const {ledger:l, rounds:[m]} = fastDemo(store)
  const waiting = l.execute(l.quote(m, 0, 1010, 'buy', 50))
  m.prices[0] = 48
  l.tickFast()
  const restored = fastDemo(store).ledger
  const [fill, reservation] = restored.history()
  assert.equal(fill.key, waiting.key)
  assert.equal(fill.key, reservation.key)
  assert.equal(fill.amount, 1010)
  assert.equal(fill.released + fill.cost, reservation.cost)
  assert.equal(fill.average, 49)
  assert.equal(fill.fee, 10)
  assert.equal(restored.orders().length, 0)
})

test('a crossing limit releases the unmatched amount and records each direct fill separately', () => {
  const {ledger:l, get} = demo()
  const m = get('merseyAway')
  const a = l.execute(l.quote(m, 0, 1000, 'buy', 13))
  const b = l.execute(l.quote(m, 0, 100))
  const [second, first] = l.history()
  assert.notEqual(a.key, b.key)
  assert.equal(first.key, a.key)
  assert.equal(second.key, b.key)
  assert.equal(first.status, 'partial')
  assert.equal(first.released, 921)
  assert.equal(first.cost, 79)
  assert.equal(first.limit, 13)
  assert.equal(l.orders().length, 0)
})

test('simulated market fee changes preserve the total spend cap and invalidate stale previews', () => {
  const {ledger:l, get} = demo()
  const g = get('merseyHome')
  const original = l.quote(g, 0, 1000)
  g.demoFeeBps = 0
  assert.ok(l.execute(original).error)
  const free = l.quote(g, 0, 1000)
  assert.equal(free.fee, 0)
  assert.ok(free.shares > original.shares)
  g.demoFeeBps = 125
  const charged = l.quote(g, 0, 1000)
  assert.equal(charged.fee, 12)
  assert.equal(charged.cost + charged.unspent, 1000)
  assert.ok(charged.shares < original.shares)
})

test('split payout, transfer replay and manual collection preserve cash exactly once', () => {
  const store = new Map()
  const ctx = demo(store)
  const {ledger:l, get} = ctx
  const m = get('merseyGoals')
  const a = l.execute(l.quote(m, 0, 500))
  const b = l.execute(l.quote(m, 1, 500))
  l.transfer(300, false, 'deposit-1')
  l.transfer(300, false, 'deposit-1')
  ctx.day = 1
  ctx.demoClock = {manualCollect:true, split:{[m.id]:50}}
  l.settle()
  const cash = 12500 - a.cost - b.cost + 300
  assert.equal(l.balance(), cash)
  const [first, second] = l.claims()
  assert.equal(first.cost, Math.round(b.shares / 2))
  assert.equal(second.cost, Math.round(a.shares / 2))
  assert.ok(first.split && second.split)
  assert.notEqual(first.key, second.key)
  const restored = demo(store,1).ledger
  assert.ok(!restored.collect(first.key).error)
  assert.ok(l.collect(first.key).error)
  assert.equal(l.balance(), cash + first.cost)
  assert.equal(l.claims().length, 1)
  assert.ok(l.history()[0].collectedAt)
  assert.equal(l.history()[0].status, 'won')
  assert.equal(l.activity().filter(h => h.key === 'deposit-1').length, 1)
})
