/** Dedicated service process: pnpm exec tsx packages/entity-manager/src/discovery/run.ts */
import { runRankedDiscovery } from '../entry.js';

const controller = new AbortController();
process.once('SIGTERM', () => controller.abort());
process.once('SIGINT', () => controller.abort());
runRankedDiscovery(controller.signal).catch(() => {
  console.error('Ranked discovery configuration or startup failed');
  process.exitCode = 1;
});
