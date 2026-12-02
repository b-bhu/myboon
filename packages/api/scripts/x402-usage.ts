/**
 * Prints the x402 paid API totals from a PM2 log file (#991). It reads only the file it is
 * given and never connects to the VPS.
 *
 *   pnpm --filter @myboon/api x402:usage -- <log file> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 */
import { readFile } from 'node:fs/promises'
import { formatSummary, parseUsageArgs, summarizeUsage } from './x402-usage-lib.js'

async function main(): Promise<void> {
  const args = parseUsageArgs(process.argv.slice(2))
  const text = await readFile(args.file, 'utf8')
  console.log(formatSummary(summarizeUsage(text, args), args))
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
