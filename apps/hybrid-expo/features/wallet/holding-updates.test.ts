import assert from 'node:assert/strict';
import test from 'node:test';
import type {Holding} from '@myboon/shared/wallet-summary';
import type {TimelineUpdate} from '@myboon/shared/latest-updates';
import {publicReferences,updatePath,mergeUpdates} from './holding-updates';
test('only public asset references travel to the feed and multi-asset posts remain unique',()=>{
  const h={assetKey:'private',quantityRaw:'123',assetRef:'solana'} as Holding;
  assert.equal(updatePath(publicReferences([h,h])),'/latest-updates/by-assets?asset=solana');
  assert.equal(updatePath([]),null);
  const row={id:'1',publishedAt:'2026'} as TimelineUpdate;
  assert.deepEqual(mergeUpdates([row],[row,{...row,id:'2'}]).map(r=>r.id),['2','1']);
});
