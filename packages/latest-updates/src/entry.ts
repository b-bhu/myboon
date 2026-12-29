/** Shared body of the CLI entry: secrets come from env, are named in errors and never logged. */
import { loadRunConfig, requireEnv } from './config.js';
import { createOllamaLlm } from './clients.js';
import { runOnce } from './runner.js';
import { createPgStore, createPool } from './store.js';

export async function runLatestUpdates(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const config = loadRunConfig(env);
  const missing = ['EDITORIAL_ASSETS_URL', 'EDITORIAL_ASSETS_TOKEN'].filter(key => !env[key]?.trim());
  if (missing.length) {
    console.warn(`latest-updates: publishing text only, missing ${missing.join(', ')}`);
  }
  const pool = createPool(requireEnv(env, 'LATEST_UPDATES_DATABASE_URL'), config.concurrency + 1);
  try {
    const llm = createOllamaLlm({ apiKey: requireEnv(env, 'OLLAMA_API_KEY'), model: config.model, timeoutMs: config.timeoutMs });
    let failed = false;
    // Deployment flags are intentionally separate from the public reader.
    // V4 keeps sole notification authority during the mixed-client period.
    if (env.LATEST_UPDATES_RETIRE_WRITES !== 'true') {
      const summary = await runOnce({ store: createPgStore(pool), llm, config });
      console.log(JSON.stringify({ event: 'latest_updates_run', visibility: config.visibility, window_hours: config.windowHours, max_per_run: config.maxPerRun, ...summary }));
      failed = summary.failed > 0;
    }
    if (env.FEED_ITEM_EDITOR_ENABLED === 'true') {
      const { itemReportOptions, runItemReports } = await import('./item-reports.js');
      const result = await runItemReports(pool, itemReportOptions(pool, llm, config, env));
      console.log(JSON.stringify({ event: 'item_reports_run', ...result }));
      failed ||= result.failed > 0;
    }
    return failed ? 1 : 0;
  } finally {
    await pool.end();
  }
}
