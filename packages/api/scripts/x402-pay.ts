/**
 * `pnpm --filter @myboon/api x402:pay -- --base <API origin> --resource <name> [...]` (#989).
 *
 * An agent-style client for the paid Atlas API (#988): reads the free menu, prints the price,
 * pays once with a devnet wallet from SVM_PRIVATE_KEY (env only), and prints the data and the
 * settlement transaction. The logic lives in x402-pay-lib.ts.
 */
import { wrapFetchWithPayment, x402Client } from '@x402/fetch'
import { ExactSvmScheme } from '@x402/svm'
import { createKeyPairSignerFromPrivateKeyBytes } from '@solana/kit'
import { runX402Pay, type PayDeps } from './x402-pay-lib.js'

const buildPayingFetch: PayDeps['buildPayingFetch'] = async ({ network, seed, maxBaseUnits, onOverCap }) => {
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed)
  const client = new x402Client().register(network, new ExactSvmScheme(signer))
  client.onBeforePaymentCreation(async ({ selectedRequirements }) => {
    if (BigInt(selectedRequirements.amount) > maxBaseUnits) {
      onOverCap(selectedRequirements.amount)
      return { abort: true, reason: 'price over --max-usd' }
    }
    return undefined
  })
  return wrapFetchWithPayment(globalThis.fetch, client)
}

const code = await runX402Pay(process.argv.slice(2), {
  env: process.env,
  fetch: globalThis.fetch,
  buildPayingFetch,
  log: (line) => console.log(line),
  error: (line) => console.error(line),
})
process.exitCode = code
