import { createOllamaLlm } from './clients.js';
import { createPool } from './worker.js';
import { overrideStory, reviewRepository, reviewStories } from './stories-review.js';

// stories-review preview | apply --preview-digest <digest> | report
// stories-visibility <id> public|internal|clear --reason <text> [--revision <revision>]
// Cutover is a separate service-only call to atlas.activate_story_reviews(report.digest).
async function main() {
  const [command,arg,action,flag,reason,revFlag,revision] = process.argv.slice(2);
  if (!process.env.STORIES_REVIEW_DATABASE_URL) throw new Error('Forbidden');
  const db = createPool(process.env.STORIES_REVIEW_DATABASE_URL);
  try {
    if (!(await db.query("select current_user='service_role' as authorized")).rows[0]?.authorized) throw new Error('Forbidden');
    if (command === 'visibility' && arg && action && flag === '--reason' && reason) {
      await overrideStory(db,arg,action,reason,revFlag === '--revision' ? revision : undefined);
      return;
    }
    if (command !== 'review' || (arg !== 'preview' && arg !== 'apply' && arg !== 'report')) throw new Error('Ineligible item');
    const repo = reviewRepository(db);
    if (arg === 'apply' && (action !== '--preview-digest' || (await repo.report()).digest !== flag))
      throw new Error('Review conflict');
    if (arg !== 'report' && !process.env.OLLAMA_API_KEY) throw new Error('Forbidden');
    const llm = createOllamaLlm({apiKey:process.env.OLLAMA_API_KEY ?? '',model:process.env.ENTITY_MANAGER_LLM_MODEL || 'glm-5.3-flash'});
    const report = await reviewStories(repo,arg,llm,e => console.log(JSON.stringify(e)));
    console.log(JSON.stringify(report));
    if (report.failed || (arg === 'apply' && report.pending)) process.exitCode=1;
  } finally { await db.end(); }
}
main().catch(error => {
  console.error(['Ineligible item','Review conflict'].includes(error.message) ? error.message : 'Forbidden');
  process.exitCode=1;
});
