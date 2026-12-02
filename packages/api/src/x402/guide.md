# MyBoon paid API: agent guide

MyBoon sells crypto data one call at a time. Each call costs a few cents of USDC on Solana. Reading this guide, the menu and the OpenAPI file is free. A call that fails is not charged.

- Base URL: {{origin}}/x402/v1
- Network: {{network}}
- Menu (free, JSON): {{origin}}/x402/v1
- OpenAPI 3.1 (free, JSON): {{origin}}/x402/v1/openapi.json

## What MyBoon sells

{{resources}}

## How to pay

1. Call the resource with no payment. The answer is `402 Payment Required` and a `PAYMENT-REQUIRED` header. That header is base64 JSON with the price, the network, the asset (USDC) and the pay-to address.
2. Build an exact USDC transfer for that amount on that network. Sign it with your Solana key and encode the signed payload as base64 JSON.
3. Send the same call again with the header `PAYMENT-SIGNATURE: <payload>`. A good answer is `200` with the data and a `PAYMENT-RESPONSE` header. That header is base64 JSON and names the settlement transaction.

A payment pays for one call. If a call is refused or its read fails, the payment is not settled, so you can fix the query and send the same payment again.

## Query parameters

Every resource takes these:

- `since` and `until`: a window such as `24h`, `7d`, or an ISO date such as `2026-12-01`.
- `limit`: rows per page, 1 to 200. Default 50.
- `cursor`: the `nextCursor` from the last page. `null` means there is no next page.
- `order`: `asc` or `desc`.
- `fields`: a comma-separated list of columns to return.

Each resource also takes its own filters:

{{filters}}

A filter that takes an entity takes its slug, such as `aave`. A `q` search needs 2 to 100 characters.

## Client example

```ts
import { wrapFetchWithPayment, x402Client } from '@x402/fetch'
import { ExactSvmScheme } from '@x402/svm'
import { createKeyPairSignerFromPrivateKeyBytes } from '@solana/kit'

const signer = await createKeyPairSignerFromPrivateKeyBytes(seed) // the 32-byte seed of your Solana key
const client = new x402Client().register('{{network}}', new ExactSvmScheme(signer))
const payingFetch = wrapFetchWithPayment(fetch, client)
const res = await payingFetch('{{origin}}/x402/v1/entities?since=24h&limit=10')
console.log(res.status, await res.json())
```

## Failed reads

A call that answers 4xx or 5xx is not charged. That covers a bad query (400) and an upstream error (502). You get the error and no data.

## The command-line client

The MyBoon repo has a client for this API. From `packages/api`, run `pnpm --filter @myboon/api x402:pay -- --base {{origin}} --resource <name> --query "since=24h&limit=10"`. It reads the menu, shows the price, pays once with the devnet key in `SVM_PRIVATE_KEY`, and prints the data and the settlement transaction.
