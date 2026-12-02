/**
 * Entry point for the daily vibes report (content producer): from the repo root,
 * `npx --prefix packages/api tsx scripts/atlas-daily-report.ts [--date YYYY-MM-DD] [--dry-run]`.
 * The logic and its tests live in packages/api/src/internal/atlas-daily-report.ts.
 */
import { runDailyReport } from '../packages/api/src/internal/atlas-daily-report.ts'

void runDailyReport(process.argv.slice(2), process.env, {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
}).then((code) => { process.exitCode = code })
