/**
 * Writes the committed OpenAPI snapshot for the pay-skills listing (#990):
 * docs/modules/x402/pay-skills/openapi.json, built by the same code as GET /x402/v1/openapi.json.
 *
 *   pnpm --filter @myboon/api x402:openapi
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { X402_DEFAULT_PRICE_USD } from '../src/x402/config.js'
import { buildOpenApi, SNAPSHOT_ORIGIN } from '../src/x402/openapi.js'
import { priceResources } from '../src/x402/pricing.js'
import { PUBLIC_ATLAS_RESOURCES } from '../src/x402/public-resources.js'

async function main(): Promise<void> {
  const { paid, invalid } = priceResources(PUBLIC_ATLAS_RESOURCES, X402_DEFAULT_PRICE_USD)
  if (invalid.length) throw new Error(invalid.join('; '))
  const out = fileURLToPath(new URL('../../../docs/modules/x402/pay-skills/openapi.json', import.meta.url))
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, `${JSON.stringify(buildOpenApi(paid, SNAPSHOT_ORIGIN), null, 2)}\n`)
  console.log(`wrote ${out}`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
