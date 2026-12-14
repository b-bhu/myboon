import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOllamaLlm } from './clients.js';
import { createPool } from './worker.js';
import { overrideStory, reviewRepository, reviewStories } from './stories-review.js';

// stories-review preview | apply --preview-digest <digest> | report
// Preview projects up to 100 pending items. Apply checks their revisions and reruns the model.
// Repeat preview and apply with each new digest until pending is zero, then run report.
// A stale projection shows current database totals. Its digest is usable only if the batch is unchanged.
// stories-visibility <id> public|internal|clear --reason <text> [--revision <revision>]
// Cutover is a separate service-only call to atlas.activate_story_reviews(report.digest).
export function parseStoryCommand(args: string[]) {
  const [command, arg, action, flag, reason, revFlag, revision] = args;
  if (command === 'visibility' && arg && action && ['public', 'internal', 'clear'].includes(action)
      && flag === '--reason' && reason?.trim() &&
      (args.length === 5 || (args.length === 7 && revFlag === '--revision' && revision && /^[1-9]\d*$/.test(revision)))) {
    return { command, id: arg, action, reason, revision } as const;
  }
  if (command === 'review') {
    if (args.length === 2 && (arg === 'preview' || arg === 'report')) return { command, mode: arg } as const;
    if (arg === 'apply') {
      if (args.length !== 4 || action !== '--preview-digest' || !flag || !/^[a-f0-9]{64}$/.test(flag))
        throw new Error('Review conflict');
      return { command, mode: arg, digest: flag } as const;
    }
  }
  throw new Error('Ineligible item');
}

async function main() {
  const options = parseStoryCommand(process.argv.slice(2));
  if (!process.env.STORIES_REVIEW_DATABASE_URL) throw new Error('Forbidden');
  const db = createPool(process.env.STORIES_REVIEW_DATABASE_URL);
  try {
    if (!(await db.query("select current_user='service_role' as authorized")).rows[0]?.authorized) throw new Error('Forbidden');
    if (options.command === 'visibility') {
      await overrideStory(db, options.id, options.action, options.reason, options.revision);
      return;
    }
    if (options.mode !== 'report' && !process.env.OLLAMA_API_KEY?.trim()) throw new Error('Forbidden');
    const llm = createOllamaLlm({ apiKey: process.env.OLLAMA_API_KEY ?? '', model: process.env.ENTITY_MANAGER_LLM_MODEL || 'glm-5.3-flash' });
    const report = await reviewStories(reviewRepository(db), options.mode, llm, e => console.log(JSON.stringify(e)),
      options.mode === 'apply' ? options.digest : undefined);
    console.log(JSON.stringify(report));
    if (report.failed || report.batchChanged) process.exitCode = 1;
  } finally { await db.end(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(['Ineligible item', 'Review conflict'].includes(error.message) ? error.message : 'Forbidden');
    process.exitCode = 1;
  });
}
