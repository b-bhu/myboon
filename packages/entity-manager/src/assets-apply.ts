import { readFileSync } from 'node:fs';
import { editorialIdentities } from '@myboon/shared/latest-updates';
import { validatedAssets } from './assets.js';
import { replaceAssets } from './assets-worker.js';
import { createPool } from './worker.js';

// Offline preview: pnpm exec tsx src/assets-apply.ts review.json [--apply]
// A reviewed file is {entityId, assets:[{assetKey,reason,pinned}]}. Existing pins always win.
const [file, mode] = process.argv.slice(2);
if (!file || (mode && mode !== '--apply')) throw new Error('Expected review.json [--apply]');
const review = JSON.parse(readFileSync(file,'utf8'));
const picks = validatedAssets(review.assets,editorialIdentities,true);
if (!mode) console.log(JSON.stringify({entityId: review.entityId, picks}));
else {
  const pool = createPool(process.env.ENTITY_MANAGER_DATABASE_URL ?? '');
  try { await replaceAssets(pool,review.entityId,null,picks); } finally { await pool.end(); }
}
