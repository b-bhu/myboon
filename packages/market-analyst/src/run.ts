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
      console.log(JSON.stringify(await runCycle(config,{pool,clock:Date.now,request:fetch})));
      if (process.argv.includes('--once')) break;
      await wait(HOUR - Date.now()%HOUR + 5000);
    } while (true);
  } finally { await pool.end(); }
}

main().catch(()=>{
  console.error('Market Analyst worker failed');
  process.exitCode = 1;
});
