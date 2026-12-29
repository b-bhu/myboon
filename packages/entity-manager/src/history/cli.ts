/** #1690. Operator-only. No import from either scheduled entry point. */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJev, createOllamaLlm } from '../clients.js';
import { createPool } from '../worker.js';
import { applyPlan, approve, preview, rollback, status } from './replay.js';

const usage = 'Expected [preview] --all | [preview] --selection FILE | approve --plan FILE --confirm DIGEST | ' +
  'apply --plan FILE --approval FILE | status --batch UUID | rollback --batch UUID --confirm UUID';
export function parseCommand(args:string[]) {
  const [mode,...rest] = args[0]?.startsWith('--') ? ['preview',...args] : args;
  const [flag,input,option,value] = rest;
  if (mode === 'preview') {
    if (flag === '--all' && rest.length === 1) return {mode,all:true} as const;
    if (flag === '--selection' && input && rest.length === 2) return {mode,all:false,input} as const;
  }
  if (mode === 'status' && flag === '--batch' && input && rest.length === 2) return {mode,input} as const;
  if (rest.length === 4 && input && value) {
    if (mode === 'approve' && flag === '--plan' && option === '--confirm') return {mode,input,value} as const;
    if (mode === 'apply' && flag === '--plan' && option === '--approval') return {mode,input,value} as const;
    if (mode === 'rollback' && flag === '--batch' && option === '--confirm') return {mode,input,value} as const;
  }
  throw Error(usage);
}
const json = async (path:string) => JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
function required(key:string) {
  const value = process.env[key]?.trim();
  if (!value) throw Error('Forbidden');
  return value;
}
async function main() {
  const args = parseCommand(process.argv.slice(2));
  const pool = createPool(required('STORIES_REVIEW_DATABASE_URL'));
  try {
    const run = async () => {
      if (args.mode === 'status') return status(pool,args.input);
      if (args.mode === 'preview') {
        const selection = args.all ? 'all' : await json(args.input);
        if (!args.all && !Array.isArray(selection)) throw Error(usage);
        const token = process.env.JEV_API_TOKEN?.trim();
        return preview(pool,selection,{
          llm:createOllamaLlm({apiKey:required('OLLAMA_API_KEY'),model:process.env.ENTITY_MANAGER_LLM_MODEL || 'glm-5.3-flash'}),
          jev:token ? createJev({apiToken:token}) : undefined,
        });
      }
      const operator = required('STORIES_REVIEW_OPERATOR');
      if (args.mode === 'approve') return approve(pool,await json(args.input),args.value,operator);
      if (args.mode === 'apply') return applyPlan(pool,await json(args.input),await json(args.value),operator);
      return rollback(pool,args.input,args.value,operator);
    };
    const output = await run();
    console.log(JSON.stringify(output,null,2));
    if ('failures' in output && output.failures) process.exitCode = 1;
  } finally { await pool.end(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // Never forward PG/model response bodies or file paths to stderr.
    console.error([usage,'Forbidden','Incomplete replay snapshot','Incomplete replay evidence','Invalid selection',
      'Approval mismatch','Invalid plan digest','Rollback confirmation required','Unknown batch'].includes(error.message)
      ? error.message : 'Replay failed. Check batch status before resuming.');
    process.exitCode = 1;
  });
}
