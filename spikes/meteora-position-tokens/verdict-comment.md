**Spike #1154 verdict — per-token amounts and fees of an open Meteora position**

All upstream answers below were captured live on 10 Dec 2026 against `https://dlmm.datapi.meteora.ag` (no key, `Accept: application/json` only) and cross-checked against the repo-pinned `@meteora-ag/dlmm` 1.9.13 (`node_modules/@meteora-ag/dlmm/dist/index.d.ts`). Private wallet addresses are redacted; pool/position addresses are real and reproducible with `spikes/meteora-position-tokens/probe.ts` (read-only tsx probe, wallet as argument) on the branch of the PR for this issue.

example not captured: no address supplied. The issue had no owner-supplied read-only address at capture time, so the example below was captured instead by public read-only discovery (recent open PositionV2 accounts on one high-TVL pool and their owners, via `getProgramAccounts` + the data API); every number in it is a live-fetched value, not an estimate.

**Q1 — token X/Y amounts the position holds now.**
`GET /positions/{poolAddress}/pnl?user=<wallet>&status=open` (the same call `fetchMeteoraPositions` already makes per pool, `packages/api/src/wallet-summary/venues/meteora.ts`). Each record carries the nested object:

```jsonc
"unrealizedPnl": {
  "balances": 23.377413327810366,          // USD, position total
  "balancesSol": "0.3948783067764869",
  "balanceTokenX": { "amount": "4444.486546", "usd": "23.377413327810366", "amountSol": "0.3948783067764869" },
  "balanceTokenY": { "amount": "0", "usd": "0", "amountSol": "0" }
}
```

`unrealizedPnl.balanceTokenX.amount` / `balanceTokenY.amount` are the held-now amounts in human (decimal) units. Cross-check (live): the SDK's `pool.getPosition(...).positionData.totalXAmount = "4444486546"` is atomic for `tokenXDecimals = 6` → exactly `4444.486546` (`PositionData`, SDK d.ts line 12501). Decimals are NOT in this answer; take them from `GET /pools/{poolAddress}` → `token_x.decimals` / `token_y.decimals` (live: 6/6; the data-api client already reads these in `normalizeToken`).

**Q2 — unclaimed fees per token.**
Same record, same object: `unrealizedPnl.unclaimedFeeTokenX.amount` / `.usd` and `unclaimedFeeTokenY.amount` / `.usd`; farm rewards sit alongside in `unclaimedRewardTokenX` / `unclaimedRewardTokenY`. Cross-checks (live): SDK twin `positionData.feeX = 296425538` ↔ data api `"296.425538"` and `feeY = 13755830` ↔ `"13.75583"` (exact); and the pool row of `GET /portfolio/open?user=…` (`unclaimedFees = 15.311186794441069`) equals `1.5591592529357965 + 13.752027541505273` from the two per-token fields — per-position fees sum to the pool-level number the route serves today. Note `GET /portfolio/open` alone cannot answer either question: its pool rows carry only `balances` / `unclaimedFees` / `listPositions` — no per-token split, no per-position amounts.

**Q3 — what "remove N%", "claim" and "claim and close" pay out per token, and the deposit that comes back (rent).**
- **Claim**: exact pre-sign — the payout per token is `unclaimedFeeTokenX/Y.amount` (+ rewards fields); the app's claim path (`pool.claimAllRewardsByPosition`, SDK `dist/index.mjs:20715`) sends fee-claim + LM-reward transactions for exactly those amounts.
- **Remove N%**: the app builds `pool.removeLiquidity({ user, position, fromBinId: lower, toBinId: upper, bps, shouldClaimAndClose })` (`meteora.position-actions.native.ts` + `sdk-client.ts:buildRemoveLiquidity`), which removes `bps` of the liquidity of every bin in the position's range, so the payout is pro-rata per token: **≈ `bps/10000 × balanceTokenX.amount` and `bps/10000 × balanceTokenY.amount`**. No pre-sign field gives the exact payout (composition and the active bin can shift between build and confirm); the nearest honest number is the bps-scaled balances above, refined by simulating the built transactions (the execution controller already sims before submit). Zero-liquidity positions answer `0` everywhere (seen live).
- **Claim and close**: remove 100% + claim, plus the position account's lamports returned to the owner — `closePosition` sends the program's `closePosition2` with `rentReceiver: owner` (`dist/index.mjs:19829`). That refund is the account's current lamports, exact pre-sign via one RPC `getAccountInfo(position)`. Live: two same-size PositionV2 accounts (dataLen 8120 bytes each) held 57,406,080 lamports (≈ 0.057406080 SOL) and 41,899,840 lamports — it varies per position, so read it rather than formula it. **No data-api field exposes lamports**; the data API's `allTime*` and `unrealizedPnl` numbers never include rent. The SDK's `getPositionRentExemption(connection, binCount)` is the creation-side estimate, not this return.

**Q4 — JSON-RPC or data API only? Cost and refresh.**
The amounts and fees need the **data API only** (same endpoints the discovery screens use; both answer in ~0.3–0.4 s live, free, no key; the shared `MeteoraDataApiClient` caches them 5 s fresh / 60 s stale). The only number that needs **JSON-RPC** is the close-time rent refund (`getAccountInfo` per position) — but it is not needed pre-signing from a server: the phone already runs the SDK against `METEORA_RPC_URL` (the API worker's `/rpc/solana` proxy) for every execution today, so the Manage sheet can read rent from that connection when it opens the sheet (one call per position, ~0.1 s, free under the app's own proxy). The expensive SDK path `getAllLbPairPositionsByUser` (a program-wide `getProgramAccounts` scan) is **not needed at all**. Refresh: numbers can refresh at the same cadence as the existing positions route (client cache 5 s / 60 s); rent on sheet-open only.

**Q5 — ride in `GET /wallet/meteora/positions`, or a second source?**
It can ride in `GET /wallet/meteora/positions` as **new optional fields with `null = unknown`** — for zero extra upstream calls. `fetchMeteoraPositions` already fetches `client.getPositions(poolAddress, solana, …)` per pool; those same raw records (`RawPositions.positions: Record<string, unknown>`) contain the `unrealizedPnl` block above, and the data-api pool/pool-detail reads give symbols, mints and decimals. Suggested additive fields on `WalletMeteoraPosition` (route contract of #867 preserved, additive only): `tokenXAmount` / `tokenYAmount` / `tokenXAmountUsd` / `tokenYAmountUsd` / `tokenXFeeUsd` / `tokenYFeeUsd` (`string | number | null`), plus `tokenXSymbol` / `tokenYSymbol` / `tokenXDecimals` / `tokenYDecimals` (`… | null`). The phone must still ask a second (RPC) source for exactly one number — the close rent — or it stays `null` until the Manage sheet reads the SDK connection; `packages/api` has no RPC client today, and adding one server-side is a bigger lift than this unit.

**Q6 — recommendation and follow-up issue.**
Recommendation: land the per-position per-token fields in `GET /wallet/meteora/positions` (parse-only, additive, `null = unknown`) in one backend issue; keep `poolUnclaimedFeesUsd` untouched for compatibility. Show amounts in the Manage sheet in human units + symbol (decimals only if the pool detail was fetched, else hide precision). Keep `MeteoraClaimPreview` / `MeteoraRemovePreview` transaction counts, and add amounts on top; the exact "remove N%" figure stays simulation-only. Rent shown on sheet-open from the phone's RPC (it is exactly what closePosition2 will refund).

Live evidence for the example (redacted): wallet `3vbH5rjo…HHL` (discovered by public read-only means, not owner-supplied), pool `2XXCzJpjA1eCEfjrjfNDvKAC5B9sHxSyZJpCcEFrv9qL` (HUMA/USDC, out of range): position `DM2mZrKr…wZ27` holds `4444.486546 HUMA ($23.38)` + `0 USDC`, unclaimed fees `296.425538 HUMA ($1.559)` and `13.75583 USDC ($13.752)`, rewards `0`; rent read live via `getAccountInfo` on that position: `57406080 lamports (0.057406080 SOL)`. Both token decimals 6 via `GET /pools/{pool}`. A second same-wallet position answers all-`0` (empty position), matching the contract above. JSON-RPC verdict: amounts and fees need no JSON-RPC (data API only); only the close-time rent lamport needs one `getAccountInfo` JSON-RPC read, and the phone already has that connection. The read-only probe that reproduces every number: `npx tsx spikes/meteora-position-tokens/probe.ts <wallet> [bps]` (branch of the PR for this spike; README holds the unredacted capture for reproduction).

---

Follow-up issue to write from this verdict:

**Manage sheet: per-token amounts and Deposit back**

**Goal** — The Manage sheet shows a position's tokens as dollars only. Show what it actually holds and would pay out, per token, and what "claim and close" returns. **Kind:** Both.

**Current behavior** — `WalletMeteoraPosition` carries range/bin/pnl/route-aggregates only (`packages/shared/src/wallet-summary/types.ts`); the Manage sheet shows `≈ $X`; `MeteoraClaimPreview` / `MeteoraRemovePreview` carry transaction counts, not amounts. #1158/#1159 own the layout this must fit.

**Desired behavior (contract)** — For each open position in `GET /wallet/meteora/positions`, the answer additionally carries additive optional fields (never breaks the #867 shape): `tokenXAmount`, `tokenYAmount`, `tokenXAmountUsd`, `tokenYAmountUsd`, `tokenXFee`, `tokenYFee`, `tokenXFeeUsd`, `tokenYFeeUsd`, `tokenXSymbol`, `tokenYSymbol`, `tokenXDecimals`, `tokenYDecimals` — each `null` when the upstream did not answer. Amounts/fees come from `unrealizedPnl.balanceTokenX/Y` and `unclaimedFeeTokenX/Y` of `GET /positions/{pool}/pnl?user=&status=open` (data API, no new calls — parse what `fetchMeteoraPositions` already receives). Symbols/decimals from `/portfolio/open` rows and `/pools/{pool}` (`token_x.decimals`), `null` when absent. The Manage sheet's claim/remove rows show these when present and keep the `≈ $X` fallbacks when `null` (loading/unavailable states unchanged); the close row adds "Deposit back" from the position account's current lamports, read on sheet-open by the phone's existing `MeteoraSdkClient` connection (`METEORA_RPC_URL`), hidden when the RPC read fails — never a guess. No number gates signing.

**Spec (Backend)** — `MeteoraDataApiClient.getPositions` maps the new fields from the raw records; server behavior: additive, `null`-tolerant, cached as today (5 s fresh / 60 s stale); rate-limit/429 path unchanged.

**Scope** — `packages/shared/src/wallet-summary/types.ts`, `packages/shared/src/meteora/data-api.ts`, `packages/api/src/wallet-summary/venues/meteora.ts`, `apps/hybrid-expo/features/wallet/app-view/MeteoraManageSheet.tsx` (and its subline/test), `apps/hybrid-expo/features/meteora/meteora.position-actions.ts` previews.

**Not in this unit** — Remove-percent slippage/simulation outputs; farm-reward display; portfolio (`/summary`) pool rows; layout changes (#1158/#1159).

**Must preserve** — `GET /wallet/meteora/positions` response shape as it is today (#867): new fields additive, nothing removed/renamed; `poolUnclaimedFeesUsd` unchanged.

**Acceptance checklist** — [ ] positions answer carries the new fields for a wallet with one open position (Given live upstream/when route queried/then fields non-null); [ ] fields are `null` upstream-absent (given a dead/empty position, then `null`, and the sheet keeps `$` fallbacks); [ ] a zero-amount position shows amounts `0`, not missing; [ ] "Deposit back" appears on sheet-open and is hidden on RPC failure; [ ] shared data-api tests and the route test pass (`pnpm --filter @myboon/shared test`, `pnpm --filter @myboon/api test`).

**Tests** — data-api client mapping unit test with a captured raw record; route-level test asserting additive fields present/nullable; Manage-sheet unit test for the amount cells + null fallback.

**Open decisions** — none.

**Pre-flight** — [x] every number/name appears once and no two sections disagree; [x] fields named above are the single source of truth; [x] every acceptance item is a yes/no.
