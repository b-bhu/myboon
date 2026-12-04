# Wallet · Move — move money between your apps and your Solana wallet

Status: decided 2026-12-04 (Bibhu). Mobile is the product; web is for testing only.

Mock (the look): `docs/design/wallet.html` — group "1. Action panel" frame "Move"; group "3. Move: quote, progress, done, failed, not possible" (Token to app, Fee split, In progress, Done (receipt), Failed, Not possible); group "4. Move prefilled from an app"; group "5. Amount keyboard open" frame "Move · typing". The panel, cards, slider and number rules are the same as Swap (`docs/specs/wallet-swap-flow.md`).

## 1. Decisions
- **Places.** From = what the user holds: cash in **Polymarket, Phoenix, Pacifica**, and every token in the **Solana wallet**. To = the same three apps, any Solana token in the list, or **Other token…** (the Swap token search). Meteora, Orca, Raydium, Kamino are not places (they hold positions, not cash). Hyperliquid later.
- **No chain dials, no chains shown.** The user never picks or sees Polygon/Base. Polymarket's own bridge moves money between Polymarket and Solana in one step.
- **Any token.** A token change on Solana is a Jupiter swap (the Swap engine, PR #1043).
- **Several approvals in one move are fine.** One swipe starts it; each step asks for its own approval when needed.
- **Signing:** the user's Privy wallets (Solana; EVM only inside Polymarket's existing flow), or their connected Solana wallet.

## 2. Route rules (the same rules the mock's `route()` draws)
Steps, in order, each only when needed:
1. **Withdrawing from <app>** — source is an app. Lands as USDC in the Solana wallet (Polymarket: through its bridge).
2. **Swapping <A> → <B>** — the token after step 1 (USDC for apps, else the source token) differs from what the destination needs (USDC for apps, else the destination token).
3. **Depositing to <app>** — destination is an app (Polymarket: through its bridge).

Examples: Polymarket → Pacifica = withdraw, deposit (2 steps). SOL → Phoenix = swap SOL→USDC, deposit (2). USDC → JUP = swap (1). Phoenix → SOL = withdraw, swap (2). Polymarket → JUP = withdraw, swap (2).

Not possible (slider off, reason as copy): source = destination; amount above the source balance; below an app minimum (Pacifica: "Not possible · Pacifica needs at least $1" / "Enter $1 or more").

## 3. Running and failure
- Slider: "Step n of N" + the step name. Lists and chips lock.
- **Failed:** slider "Step n of N failed · money is safe" / "Tap to retry step n"; the line above it: "Your <amount> <token> is in <place>", where place is where the money is after the last finished step ("your Solana wallet", or the source app if step 1 failed). Retry continues from the failed step; finished steps never run again.
- A running move is saved on the device and resumes tracking after the app restarts.
- **Done:** receipt line "Receipt: sent <x> · got <y>"; slider "+<y> in <place>"; resets after 3 s like Swap; balances refresh.

## 4. Building blocks that already exist
- Polymarket deposit/withdraw bridge: `packages/api/src/polymarket/trading/routes/funds.ts`, `apps/hybrid-expo/features/polymarket/depositTracking.ts`, `withdrawalTracking.ts`.
- Phoenix: `buildPhoenixDeposit` / `buildPhoenixWithdraw` in `apps/hybrid-expo/features/perps/phoenix.api.ts`.
- Pacifica: `PacificaDepositModal.tsx`, `requestWithdrawal` in `features/perps/perps.signed-api.ts`, `PacificaWithdrawModal.tsx` ($1 minimum, $1 fee).
- Jupiter swap: `apps/hybrid-expo/features/swap/*` (PR #1043).
- Balances: wallet summary (`@myboon/shared/wallet-summary`) — app cash and Solana spot tokens.

## 5. Lessons from Swap that every Move issue must carry
1. **Real data, not made-up data.** Logic that reads an external API is tested against a response recorded once from the live API and committed as a fixture, not a hand-written shape.
2. **One issue owns the whole user flow** (the screen issue), and its acceptance items are user actions traced end to end.
3. **Done = a real move**, signed by Bibhu on a phone, for every route row. CI green is not done.
4. **The mock is redrawn first** when the product changes (it was, for this spec).

## 6. Out of scope
Base, Ethereum, Arbitrum, sending to another person's address (that is Send), Meteora/Orca/Raydium/Kamino, Hyperliquid.
