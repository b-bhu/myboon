/**
 * Spike #1154 probe: per-token amounts, unclaimed fees and closed-position rent of
 * an open Meteora DLMM position, for one wallet. READ-ONLY: HTTP GETs, no keys
 * (dlmm.datapi.meteora.ag) and one optional Solana JSON-RPC `getAccountInfo` read
 * for the rent lamports. Prints per-position per-token amounts + unclaimed fees and
 * the remove/claim/close payouts. Never signs or submits anything.
 *
 * Usage (repo root, tsx comes from devDependencies):
 *   npx tsx spikes/meteora-position-tokens/probe.ts <wallet> [removeBps] [--pool <addr>] [--rpc <url>]
 *
 *   wallet      base58 Solana address of the wallet whose open positions to read
 *   removeBps   projection basis points for "remove N%" (default 10000 = 100%)
 *   --pool      restrict to one pool address
 *   --rpc       JSON-RPC for the rent lamport read (default https://api.mainnet-beta.solana.com;
 *               METEORA_RPC_URL env wins if set) — read is skipped when unreachable
 */

const DATA_API = 'https://dlmm.datapi.meteora.ag'
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

interface ArgSet {
  wallet: string
  removeBps: number
  pool?: string
  rpcUrl?: string
}

function parseArgs(argv: string[]): ArgSet {
  const rest: string[] = []
  let pool: string | undefined
  let rpcUrl: string | undefined
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--pool') pool = argv[i + 1]
    else if (argv[i] === '--rpc') rpcUrl = argv[i + 1]
    else rest.push(argv[i])
  }
  const wallet = rest[0]
  if (!wallet || !B58.test(wallet)) {
    console.error(`first argument must be a base58 Solana address, got: ${wallet ?? '(none)'}`)
    process.exit(2)
  }
  if (pool && !B58.test(pool)) {
    console.error(`--pool must be a base58 address, got: ${pool}`)
    process.exit(2)
  }
  const removeBps = Number.parseInt(rest[1] ?? '10000', 10)
  if (!Number.isInteger(removeBps) || removeBps < 1 || removeBps > 10_000) {
    console.error(`removeBps must be 1..10000, got: ${rest[1]}`)
    process.exit(2)
  }
  return { wallet, removeBps, pool, rpcUrl: process.env.METEORA_RPC_URL ?? rpcUrl }
}

/** One per-token block from /positions/{pool}/pnl: human amount, USD and SOL values. */
interface TokenAmount {
  amount: string
  usd: string | number
  amountSol: string | number
}

interface PositionRecord {
  positionAddress: string
  lowerBinId: number
  upperBinId: number
  poolActiveBinId: number
  isClosed: boolean
  isOutOfRange: boolean
  feePerTvl24h: unknown
  unrealizedPnl: {
    balances?: number
    balanceTokenX?: TokenAmount
    balanceTokenY?: TokenAmount
    unclaimedFeeTokenX?: TokenAmount
    unclaimedFeeTokenY?: TokenAmount
    unclaimedRewardTokenX?: TokenAmount
    unclaimedRewardTokenY?: TokenAmount
  }
}

async function getJson(url: string): Promise<unknown> {
  const started = Date.now()
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  const ms = ((Date.now() - started) / 1000).toFixed(2)
  if (!response.ok) throw new Error(`GET ${url} -> HTTP ${response.status}`)
  const json = await response.json()
  console.log(`GET ${url} [200, ${ms}s]`)
  return json
}

async function rpcGetAccountInfo(url: string, address: string): Promise<number | null> {
  try {
    const started = Date.now()
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getAccountInfo',
        params: [address, { encoding: 'jsonParsed' }],
      }),
    })
    if (!response.ok) {
      console.log(`POST ${url} getAccountInfo(${address.slice(0, 8)}…) [HTTP ${response.status}] rent read skipped`)
      return null
    }
    const json = (await response.json()) as {
      result?: { value?: { lamports?: number; data?: [string, unknown][] | unknown } }
    }
    const lamports = json.result?.value?.lamports ?? null
    const ms = ((Date.now() - started) / 1000).toFixed(2)
    console.log(`POST ${url} getAccountInfo(${address.slice(0, 8)}…) [${ms}s]`)
    return lamports
  } catch (error) {
    console.log(`rent read failed, skipped: ${String(error).slice(0, 120)}`)
    return null
  }
}

function pct(bps: number): string {
  return `${bps / 100}%`
}

function show(label: string, token: { symbol: string; decimals: number | null }, amount?: TokenAmount): void {
  if (!amount) {
    console.log(`    ${label}: no field`)
    return
  }
  console.log(`    ${label}: ${amount.amount} ${token.symbol}${token.decimals === null ? '' : ` (${token.decimals} dec)`}   $${amount.usd}`)
}

interface PoolPortfolioRecord {
  poolAddress: string
  tokenX?: string
  tokenY?: string
  balances?: string
  unclaimedFees?: string
  outOfRange?: boolean
  listPositions?: unknown
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  console.log(`\n=== Meteora open positions for wallet ${args.wallet} — per-token amounts, fees, payouts (read-only) ===`)

  const portfolioUrl = `${DATA_API}/portfolio/open?user=${args.wallet}&page=1&page_size=50`
  const portfolio = (await getJson(portfolioUrl)) as { pools?: PoolPortfolioRecord[] }
  const pools = (portfolio.pools ?? []).filter((p) => !args.pool || p.poolAddress === args.pool)
  if (pools.length === 0) {
    console.log('portfolio/open: no open pools for this wallet (nothing to probe).')
    return
  }

  for (const pool of pools) {
    const poolUrl = `${DATA_API}/pools/${pool.poolAddress}`
    let tokenX = { symbol: pool.tokenX?.slice(0, 4) ?? 'X', decimals: null as number | null }
    let tokenY = { symbol: pool.tokenY?.slice(0, 4) ?? 'Y', decimals: null as number | null }
    try {
      const detail = (await getJson(poolUrl)) as {
        token_x?: { symbol?: string; decimals?: number }
        token_y?: { symbol?: string; decimals?: number }
      }
      if (detail.token_x?.symbol && typeof detail.token_x?.decimals === 'number') {
        tokenX = { symbol: detail.token_x.symbol, decimals: detail.token_x.decimals }
      }
      if (detail.token_y?.symbol && typeof detail.token_y?.decimals === 'number') {
        tokenY = { symbol: detail.token_y.symbol, decimals: detail.token_y.decimals }
      }
    } catch {
      console.log(`GET ${poolUrl} failed — token symbols fall back to portfolio values`)
    }

    console.log(`\n=== pool ${pool.poolAddress} (${tokenX.symbol}/${tokenY.symbol}) outOfRange=${pool.outOfRange} ===`)
    console.log(`  portfolio pool row: balances=$${pool.balances} unclaimedFees=$${pool.unclaimedFees}`)

    const positionsUrl =
      `${DATA_API}/positions/${pool.poolAddress}/pnl?user=${args.wallet}&status=open&page=1&page_size=100`
    const answer = (await getJson(positionsUrl)) as { positions?: PositionRecord[] }
    for (const position of answer.positions ?? []) {
      const inRange = position.poolActiveBinId >= position.lowerBinId && position.poolActiveBinId <= position.upperBinId
      console.log(`\n  position ${position.positionAddress}`)
      console.log(`    bins ${position.lowerBinId} → ${position.upperBinId} (active ${position.poolActiveBinId}, inRange=${inRange})`)

      const pnl = position.unrealizedPnl ?? {}
      show('held now     token X', tokenX, pnl.balanceTokenX)
      show('held now     token Y', tokenY, pnl.balanceTokenY)
      show('unclaimed fee token X', tokenX, pnl.unclaimedFeeTokenX)
      show('unclaimed fee token Y', tokenY, pnl.unclaimedFeeTokenY)
      show('unclaimed reward token X', tokenX, pnl.unclaimedRewardTokenX)
      show('unclaimed reward token Y', tokenY, pnl.unclaimedRewardTokenY)

      const xAtomicScale = 10 ** (tokenX.decimals ?? 6)
      const yAtomicScale = 10 ** (tokenY.decimals ?? 6)
      const feeXAtomic = Math.round(Number(pnl.unclaimedFeeTokenX?.amount ?? '0') * xAtomicScale)
      const feeYAtomic = Math.round(Number(pnl.unclaimedFeeTokenY?.amount ?? '0') * yAtomicScale)
      const heldX = Number(pnl.balanceTokenX?.amount ?? '0')
      const heldY = Number(pnl.balanceTokenY?.amount ?? '0')
      const removeX = (heldX * args.removeBps) / 10_000
      const removeY = (heldY * args.removeBps) / 10_000

      console.log(`    payout if "remove ${pct(args.removeBps)}"  (≈ bps × held amounts; exact only after simulation):`)
      console.log(`      ≈ ${removeX} ${tokenX.symbol}  +  ${removeY} ${tokenY.symbol}`)
      console.log(      `    payout if "claim"             (unclaimedFee fields; ${position.isClosed ? 'closed' : 'exact pre-sign'}): ${feeXAtomic} X atomic + ${feeYAtomic} Y atomic`)
      console.log(`    payout if "claim and close": remove 100% + claim fees + the position account lamports back (rent)`)
      const rentLamports = await rpcGetAccountInfo(args.rpcUrl ?? 'https://api.mainnet-beta.solana.com', position.positionAddress)
      if (rentLamports === null) {
        console.log('      rent: unknown (no JSON-RPC reachable — rent is not in any data-api field)')
      } else {
        const sol = rentLamports / 1e9
        console.log(`      rent returned to owner on closePosition: ${rentLamports} lamports (${sol.toFixed(9)} SOL, exact pre-sign)`)
      }
    }
  }
  console.log('\nDone. All reads were HTTP GETs (data api, no key) plus optional getAccountInfo; nothing signed or submitted.')
}

main().catch((error) => {
  console.error(`probe failed: ${String(error)}`)
  process.exit(1)
})
