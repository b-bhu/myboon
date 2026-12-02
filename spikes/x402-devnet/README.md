# x402 devnet spike (#987)

**Spike only. Throwaway code, not production.** Nothing here is wired into `packages/`, the
pnpm workspace, CI, or the database. It answers one question for
[#987](https://github.com/b-bhu/myboon/issues/987): can a Solana facilitator verify and settle
an x402 v2 payment end to end on devnet against a Hono route in this repo's stack? The
deliverable is the verdict comment on that issue; this README documents how to repeat the run.

All runs hit the public x402.org facilitator (`https://www.x402.org/facilitator`) and Solana
devnet. No account is created anywhere. Keys are devnet-only throwaways generated in
`.secrets/` (git-ignored, mode 600) and never printed.

## Contents

```
spikes/x402-devnet/
  package.json     own npm package (like spikes/wallet-positions/polymarket-perps), not in the workspace
  server.ts        toy paid routes on @hono/node-server, mounted as a sub-app under a prefix
  client.ts        test client: unpaid | paid | paid-error | replay | balance
  fund.ts          generates the two devnet keypairs and attempts devnet SOL airdrop
  mint.ts          fallback: mints a custom devnet SPL token when USDC is not reachable
  .secrets/        git-ignored keypairs + last paid payment header (replay input)
```

## How to run

Node 22+. Install once (`npm install` here, self-contained — hono bump used by the spike
lives in `../..`/packages/api `package.json`, this folder installs its own hono too):

```bash
cd spikes/x402-devnet
npm install
npx tsc --noEmit          # optional
npx tsx fund.ts           # generate keypairs (+ try airdrops; see funding note below)
npx tsx server.ts         # terminal 1, port 3487
npx tsx client.ts unpaid  # expect 402 + decoded PAYMENT-REQUIRED
npx tsx client.ts paid    # pay and expect 200 + PAYMENT-RESPONSE (needs a funded payer, see below)
npx tsx client.ts paid-error  # handler that returns 400 after payment (settlement-skip proof)
npx tsx client.ts replay  # resend the last PAYMENT-SIGNATURE header (needs a successful paid run first)
npx tsx client.ts balance # print payer/payTo SOL + USDC balances
```

Server-side toggles:

```bash
PORT=3488 X402_EXPOSE=1 npx tsx server.ts   # cors({exposeHeaders:[PAYMENT-REQUIRED,PAYMENT-RESPONSE]}) — question 6
X402_ASSET=<mint> X402_AMOUNT=20000 npx tsx server.ts   # self-minted asset fallback (mint.ts prints these)
FACILITATOR_URL=https://facilitator.payai.network npx tsx server.ts  # try the PayAI facilitator (also lists solana devnet)
```

## What the December 2nd run showed

- Unpaid `GET /x402/v1/toy` → `402` + base64 `PAYMENT-REQUIRED` decoding to: `x402Version: 2`,
  `scheme: exact`, `network: solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`,
  `asset: 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (devnet USDC, from the scheme's
  default-asset table), `amount: "10000"` ($0.01 at 6 decimals), `payTo: EJsTg56…`,
  plus `extra.feePayer` (the x402.org facilitator's devnet fee payer) and
  `extra.transactionVersions: [0,1]` injected by the middleware's startup facilitator sync.
- Default `cors()` exposes nothing (`access-control-expose-headers` absent) → browser JS
  cannot read PAYMENT-REQUIRED/PAYMENT-RESPONSE. `X402_EXPOSE=1` proves the fix.
- Route keys are `GET /x402/v1/toy` (FULL path) even though the handler lives in a sub-app
  mounted with `app.route('/x402/v1', subApp)` — the middleware sees the full path.
- With an unfunded payer/wallet-less payTo the full client flow (402 → build payment →
  resend with `PAYMENT-SIGNATURE`) runs against the live facilitator, which answers
  `{"error":"invalid_exact_svm_recipient_ata_missing"}` and the server re-issues a `402` —
  i.e. the facilitator verify round-trip works and it checks the recipient's ATA.
- Settlement/replay/error-handler behavior is pinned in SDK code (`@x402/hono` settles only
  after a successful handler, ≥400 goes through cancel path; `@x402/svm` has a
  `SettlementCache` dedupe) — but the live settle/replay runs need a funded payer. See below.

## Funding reality (why the paid run stops at verify)

As of 2026-12-02 every automated funding path was tried and is blocked:

| Path | Result |
|------|--------|
| `faucet.solana.com/api/request-airdrop` | 404 (route removed) |
| `faucet.solana.com/api/request` `{walletAddress, amount, network}` | "GitHub authentication is required." (Turnstile captcha in browser) |
| `api.devnet.solana.com` `requestAirdrop` | "The RPC faucet is closed on this cluster." |
| solfaucet.com | its client calls the same closed devnet RPC |
| faucet.quicknode.com/solana/devnet | browser-only, client-side bot check |
| Circle `faucet.circle.com` (USDC; also x402's own curated faucet URL for this network) | manual login |
| PayAI facilitator/docs | login-gated; no devnet faucet |
| solfate.com, solana-faucet.com | sign-in / parked domain |

`fund.ts` prints the payer/payTo addresses for the manual step. To finish the paid run:

1. In a browser: fund the payer (printed by `npx tsx fund.ts`) with ~0.5 SOL at
   https://faucet.solana.com (GitHub login) and ~0.01 devnet USDC at
   https://faucet.circle.com (login). Create the payer's devnet-USDC ATA by sending it any
   amount (or run `npx tsx mint.ts` to use a self-minted token instead — x402.org then proves
   the flow but not USDC).
2. Leave the pay-to ATA absent on the FIRST `paid` run to see the facilitator reject
   (`invalid_exact_svm_recipient_ata_missing`), then create it (mint.ts `--create-payto-ata`,
   or any sender) and rerun to see settle.
3. `npx tsx client.ts paid` → expect `200`, decoded `PAYMENT-RESPONSE` with the settle
   signature, and the USDC balance delta.

## Notes for #988 (implementation)

- Stack: works as-is on this branch's hono `4.13.23` (`@x402/hono 2.33` peer range met);
  `@myboon/api` typecheck + 458 tests all pass with the bump.
- Server: `paymentMiddleware(routes, new x402ResourceServer(new HTTPFacilitatorClient({url}))
  .register(NETWORK, new ExactSvmScheme()))` — no server-side signer needed; the facilitator
  verifies and settles.
- Client: `x402Client().register(NETWORK, new ExactSvmScheme(signer))` +
  `wrapFetchWithPayment(fetch, client)`.
- The pay-to wallet's ATA must exist before settlement (both facilitators check/enforce it).
- Browser clients need `exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE"]` on cors().
- Settlement happens after the handler's successful response; an erroring handler (≥400)
  cancels instead of settling (and there is an opt-in `upfront` pre-settlement flow).
