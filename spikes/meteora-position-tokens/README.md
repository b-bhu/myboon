# Meteora position tokens spike (#1154)

**Spike only. Throwaway code, not production.** Nothing here is wired into `packages/`, the
pnpm workspace, CI, or the database. It answers
[#1154](https://github.com/b-bhu/myboon/issues/1154): where do the per-token amounts of an open
Meteora position, its unclaimed fees, and the position deposit that comes back on close come from?
The verdict lives in `verdict-comment.md` (the exact comment text for the issue); this README is
the evidence index. No build starts until the follow-up issue this spike proposed is groomed.

All reads are public HTTP (+ one read-only RPC `getAccountInfo`). No keys, no writes, nothing signed.

## Verdict in one line

The data API already answers amounts, fees and rewards per position per token —
`GET /positions/{pool}/pnl?user=<wallet>&status=open` → `positions[].unrealizedPnl.balanceTokenX/Y`,
`unclaimedFeeTokenX/Y`, `unclaimedRewardTokenX/Y` (human units) — and those fields ride into
`GET /wallet/meteora/positions` as additive `null = unknown` optional fields with zero new upstream
calls; the ONLY number the data API cannot give is the close-time rent refund, which is the position
account's current lamports via one `getAccountInfo` JSON-RPC read (the phone already has the RPC).

## Contents

```
spikes/meteora-position-tokens/
  probe.ts        read-only probe (tsx, plain fetch): per-token amounts, fees,
                  remove/claim/close payouts, rent lamports; wallet as arg
  verdict-comment.md            EXACT text for the comment on issue #1154
  README.md                     this file
```

## How to run

From the repo root (tsx is a root devDependency — no install):

```bash
npx tsx spikes/meteora-position-tokens/probe.ts <solanaWalletBase58> [removeBps] [--pool addr] [--rpc url]
# example with an address the spike discovered live on 10 Dec 2026 (fees + rent, 2 pools):
npx tsx spikes/meteora-position-tokens/probe.ts 3vbH5rjo2LQuXV9GeYvDdWy6w55eSEDDQtmMZChAHUHL 5000
```

- `removeBps` projects the "remove N%" payout (default 10000 = 100%). `--pool` limits to one pool.
- `--rpc` overrides the JSON-RPC for the rent read (default `https://api.mainnet-beta.solana.com`,
  `METEORA_RPC_URL` env wins); when the RPC is unreachable the probe still prints everything except rent.

## Evidence (all captured live 10 Dec 2026; addresses of private wallets redacted)

1. `GET https://dlmm.datapi.meteora.ag/positions/<pool>/pnl?user=<wallet>&status=open`
   — per-position record carries `unrealizedPnl.balanceTokenX.amount` etc. The client today
   (`packages/shared/src/meteora/data-api.ts`) maps only the flat pnl/range fields; the nested
   `unrealizedPnl` block is the new answer.
2. `GET .../portfolio/open?user=<wallet>` — pool rows only (`balances`, `unclaimedFees`,
   `listPositions`): no per-token split, no per-position amounts. This is why #867's route
   cannot derive token amounts today.
3. Live cross-check, one position out of range (HUMA/USDC, pool `2XXCzJpjA1eCEfjrjfNDvKAC5B9sHxSyZJpCcEFrv9qL`,
   wallet `3vbH…HHL`, position `DM2mZrK…LHwZ27`): data api `unclaimedFeeTokenX.amount = "296.425538"`
   ↔ SDK 1.9.13 `pool.getPosition(...).positionData.feeX = 296425538` (6 dec) — exact match;
   `unclaimedFeeTokenY.amount = "13.75583"` ↔ `feeY = 13755830`; `balanceTokenX.amount = "4444.486546"`
   ↔ `totalXAmount = 4444486546`. Both pools' rows' `unclaimedFees` = the sum over positions.
4. Rent: `closePosition` sends the program's `closePosition2` with `rentReceiver: owner`
   (`node_modules/@meteora-ag/dlmm/dist/index.mjs:19829`, SDK pinned 1.9.13), so the deposit back
   is the position account's current lamports. Live `getAccountInfo` on five same-size PositionV2
   accounts (dataLen 8120 everywhere) returned lamports 57,406,080 (×4) and 41,899,840 (×1) —
   not a constant, so read the account; no data-api field exposes it.
5. Token decimals come free from `GET /pools/<pool>` (`token_x.decimals`, `token_y.decimals`,
   live 6/6 on YZY/USDC); the per-position answer carries human amounts and no decimals.

Example run output is in the PR for this spike (`npx tsx probe.ts 3vbH… 5000`, verbatim GET/POST
lines with timings).

## Not here

- No changes to `packages/`, the route, the app, or the Manage sheet — those are the follow-up
  issue drafted in `verdict-comment.md`.
- `spikes/x402-devnet/` (untracked leftover in the repo) is unrelated; it is not staged.
