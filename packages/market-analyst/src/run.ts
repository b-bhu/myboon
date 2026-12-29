import pg from 'pg';
import { setTimeout as wait } from 'node:timers/promises';
import { HOUR } from './windows.js';
import { runCycle, settings } from './worker.js';

async function main() {
  const config = settings(process.env);
  if (!config) return;
  const connectionString = process.env.MARKET_ANALYST_DATABASE_URL;
  if (!connectionString) throw Error('Missing worker database');
  const pool = new pg.Pool({ connectionString, max:config.concurrency, connectionTimeoutMillis:5000, statement_timeout:30000 });
  try {
    do {
      const result = await runCycle(config,{pool,clock:Date.now,request:fetch});
      console.log(JSON.stringify(result));
      if (process.argv.includes('--once') || result.mode === 'disabled') break;
      await wait(Math.max(0,result.end + HOUR + 5000 - Date.now()));
    } while (true);
  } finally { await pool.end(); }
}

main().catch(()=>{
  console.error('Market Analyst worker failed');
  process.exitCode = 1;
});
