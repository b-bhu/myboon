# Wallet · Swap — the whole flow, load to done

Status: decided 2026-12-04 (Bibhu's calls marked ✅). Mock: `docs/design/wallet.html`, section 1 "Swap (default)", section 2 (in progress, receipt, failed, no route), section 5 (keyboard open). Bottom Portfolio sheet is out of scope for now.

How it's built elsewhere: Jupiter's Swap API V2 is `/order` → user signs → `/execute`. Jupiter's own docs: "the only thing you do yourself is sign." Wallets (Solflare, Phantom) already show a simulated "you send / you receive" preview before the user approves. Uniswap, Jupiter Terminal and Phantom's swapper all quote live while you type and only build the transaction when you press Swap.

---

## 1. Why it doesn't work today (root causes)

1. **Our app re-checks Jupiter's transaction with a ~1,000-line checker (`features/swap/swap-transaction-validation.ts`, 33 ways to refuse).** It only allows two routers (Jupiter v6 and OKX). Jupiter's order API picks between four engines (Metis, JupiterZ, DFlow, OKX) per request, so many routes are refused: "disallowed program", "writable account evidence is unavailable", "compute-budget fee exceeds the reviewed network cost", "writable route state has no owning program". That's every failure in your screenshots.
2. **The transaction is built when the amount field loses focus**, not when you press Swap. That's why the slider says "Finish entering amount" while you're typing, why the first tap on Slippage gets eaten, and why orders get built and thrown away.
3. **Raw checker messages are shown to users.**
4. **The action panel isn't a fixed height.** In the mock it is a fixed 430 px with the slider pinned at the bottom.

---

## 2. Layout (from the mock, measured at 390 × 844)

| Part | Mock |
|---|---|
| Gold area | 552 px (65% of the screen) |
| Mode tabs | y 60, 40 tall, icons |
| Dark panel | y 110, **fixed 430 tall**, 12 px inner padding |
| You pay card | 148 tall |
| Flip | small outlined square between the cards |
| You receive card | 148 tall |
| Facts row (Rate · Slippage · Min received) | 40 tall, always present (dashes before a quote) |
| Slider | **54 tall, pinned 12 px from the panel bottom** |
| Portfolio sheet | starts at 546 — not touched in this pass |

Nothing inside the panel changes its height. Error / reason text sits in the facts row slot or the slider's small line, never adds a row.

---

## 3. States, in order

### 3.1 Page load
- **Not connected:** cards show SOL → USDC with no balances; slider slot is a **Connect wallet** button.
- **Connected, balances loading:** balance line shows a short skeleton; Max is hidden until the balance is known.
- **Default pair:** SOL → USDC the first time; after that the last pair you used (per wallet), like Jupiter.

### 3.2 Typing an amount
- Field accepts digits and one point, up to the token's own decimals. Leading zeros dropped ("00012" → "12", "0.5" stays).
- **Quote while typing**, debounced ~300 ms. The previous numbers stay on screen, slightly dimmed, until the new quote lands — never blank, never "loading" text.
- **The slider is live while the field is focused.** "Swap 0.3 USDC for 0.0045 SOL" shows as soon as a quote is in. No "Finish entering amount".
- Quote refreshes on its own every ~20 s while the screen is idle. If it's older than ~30 s when you press Swap, it refetches first (no error).
- Validation shown in the slider (dim, grey ⊘ icon, not tappable): "Enter an amount", "Not enough USDC", "Keep 0.005 SOL for fees", "Amount too large".

### 3.3 Number display ✅
Proposed rule, everywhere a number is computed (receive amount, rate, min received, balances, receipt):
- **≥ 1:** up to 4 decimals, trailing zeros trimmed (43.8625, 66.47).
- **< 1:** 4 significant digits (0.004518, 0.01508) — so small SOL amounts don't round to 0.0000.
- USD: 2 decimals ($0.30), "< $0.01" below a cent.
- The pay field shows exactly what you typed. **Max** fills the exact spendable balance (so no dust is left behind), shown with the same rule.

✅ Decided: 4 decimals at or above 1, 4 significant digits below 1.

### 3.4 Token picker
- Opens as a sheet, fixed height, search box at top.
- **Before you type:** section **"Your tokens"** — what you hold, sorted by USD value, each row: icon, symbol, name, balance, $ value. Then **"Popular"** — SOL, USDC, USDT, JUP, BONK, etc.
- **Typing:** your tokens filter instantly (local). Remote results (name, symbol or pasted mint) are merged underneath after ~250 ms. **The list never clears and never shows "Searching tokens…"** — the old list stays until new rows arrive; a tiny spinner sits inside the search box only.
- "No tokens found" only after the remote search has answered.
- Picking the token that's already on the other side swaps the two.
- ✅ Unverified tokens show in search with a small warning badge; a pasted mint always resolves.
- Amount is kept when you change tokens.

### 3.5 Flip
- ✅ Swaps the two tokens and keeps the typed number in the pay field (0.3 USDC → SOL becomes 0.3 SOL → USDC), like Uniswap and Jupiter.

### 3.6 Slippage
- Tap opens the sheet on the first tap (no blur race once §3.2 removes the build-on-blur).
- Auto (default) · 0.5% · 1% · Custom. Custom 0–50%; 0% shows "will likely fail"; above 15% needs CONFIRM (already works).
- Min received updates right away.

### 3.7 Swap (press / swipe)
The only moment a transaction is built.
1. **"Preparing…"** — server builds the order for your wallet (our `/swap/order` with taker). Spinner in the slider tile.
2. **"Confirm in Solflare"** — wallet popup. Solflare shows its own send/receive preview.
3. **"Swapping…"** — signed transaction goes to `/swap/execute`.
4. **Done** — slider turns green: "+0.0045 SOL received · fee ~$0.0003 · 4s". Facts row becomes one receipt line (mock frame "Receipt"). Balances refresh. Next tap on the amount starts a fresh swap.

The cards lock during steps 1–3.

**Safety:** ✅ option A in §4.

### 3.8 Cancel and errors (plain words only)
| What happened | User sees | Slider |
|---|---|---|
| You closed / rejected the wallet popup | nothing scary — back to ready | normal Swap slider |
| Price moved / quote expired | "Price changed. Tap to see the new price." | tap refetches |
| Slippage exceeded on chain | "Price moved too much. Nothing was spent. Try again or raise slippage." | retry |
| Not enough SOL for fees | "Add a little SOL for network fees." | dim |
| Jupiter / our server down | "Swaps are unavailable right now. Try again in a minute." | retry |
| Outcome unknown (timeout after send) | "Checking your swap…" then done/failed from the chain | spinner |
| Anything else | "This swap couldn't be built. Try a different amount." | retry |

Technical codes go to logs, never on screen.

### 3.9 No route
Mock frame "No route": slider off with the reason, facts row shows "No route for 2 SOL. Try a smaller amount."

---

## 4. ✅ Decision: how we keep the transaction safe (A chosen)

| Option | What it means | Effect |
|---|---|---|
| **A (recommended)** | Drop the static checker. Keep: server checks (right tokens, right amounts, your wallet as signer, fee cap) **plus a simulation before signing** that only allows your pay token to go down by ≤ the amount and your receive token to go up by ≥ min received; any other balance change → refuse. The wallet popup shows its own preview too. | Works with every Jupiter engine. This is what Jupiter Terminal and most Solana apps do. ~1,000 lines removed. |
| B | Keep the checker, add DFlow/Metis/JupiterZ programs to the allowlist and relax the account rules | Keeps breaking every time Jupiter adds or changes a route. |
| C | Keep it as is | Swaps keep failing on most routes. |

---

## 5. Out of scope (later)
- Portfolio bottom sheet behaviour and position.
- Prefilled from Spot (mock frame 10) — check after this pass.
- Native keyboard frame (mock §5) — same rules, verify on phone.

## 6. Done means
Every state above checked on web at 390 × 844 next to its mock frame, plus one real swap (signed by Bibhu) each way: SOL → USDC and USDC → SOL.
