import { describe,expect,it } from 'vitest';
import pg from 'pg';
import { createThrowawayDatabase } from '../../atlas-schema/src/index.js';
import { replaceAssets,runAssetsPass } from './assets-worker.js';
import { editorialIdentities } from '@myboon/shared/latest-updates';

const url=process.env.EM_TEST_ADMIN_URL ?? '';
describe.skipIf(!url)('isolated Atlas migration',()=>{
  it('revisits empty decisions and preserves pins, independent checks, public visibility and service grants',async()=>{
    const db=await createThrowawayDatabase(url);
    const admin=new pg.Pool({connectionString:db.url});
    const worker=new pg.Pool({connectionString:db.url,options:'-c role=entity_worker'});
    const service=new pg.Pool({connectionString:db.url,options:'-c role=service_role'});
    const anon=new pg.Pool({connectionString:db.url,options:'-c role=anon'});
    try {
      const id=(await admin.query("insert into atlas.entities(slug,name,type,status) values('bitcoin','Bitcoin','asset','active') returning id")).rows[0].id;
      const llm=async()=>'{"assets":[]}';
      await runAssetsPass(worker,llm,10,async()=>[]);
      expect((await runAssetsPass(worker,llm,10,async()=>[])).attempted).toBe(0);
      await admin.query("insert into atlas.entities(slug,name,type,status) values('other-asset','Other','asset','active')");
      expect(await runAssetsPass(worker,llm,1,async()=>[editorialIdentities[0]!])).toMatchObject({attempted:1,failed:0});
      expect((await admin.query('select asset_key from atlas.entity_assets')).rows).toEqual([{asset_key:'bitcoin'}]);
      // The checkpoint can survive a removed link. Repair it without waiting for a new article.
      await admin.query("delete from atlas.entity_assets where entity_id=$1",[id]);
      const pass = () => runAssetsPass(worker,llm,1,async()=>[editorialIdentities[0]!]);
      expect(await pass()).toMatchObject({attempted:1,failed:0});
      expect((await admin.query('select asset_key,set_by from atlas.entity_assets where entity_id=$1',[id])).rows)
        .toEqual([{asset_key:'bitcoin',set_by:'identity'}]);
      await pass(); // finish the other asset
      await admin.query("insert into atlas.entity_items(item_key,title,main_entity_id,occurred_at) values('noise','BTC headline',$1,now())",[id]);
      expect((await pass()).attempted).toBe(0);
      await admin.query("delete from atlas.entity_items where item_key='noise'");
      await replaceAssets(worker,id,null,['ethereum','hyperliquid','solana'].map(assetKey=>({
        assetKey,reason:'manual',setBy:'manual',pinned:true,
      })));
      await pass();
      expect((await pass()).attempted).toBe(0);
      expect((await admin.query('select count(*)::int as n from atlas.entity_assets where entity_id=$1 and pinned',[id])).rows[0].n).toBe(3);
      await admin.query('delete from atlas.entity_assets where entity_id=$1',[id]);
      await replaceAssets(worker,id,null,[{assetKey:'solana',reason:'reviewed',setBy:'manual',pinned:true}]);
      await runAssetsPass(worker,llm,10,async()=>[editorialIdentities[0]!]);
      expect((await admin.query('select asset_key from atlas.entity_assets order by rank')).rows).toEqual([{asset_key:'solana'},{asset_key:'bitcoin'}]);
      expect((await admin.query('select markets_checked_at from atlas.entities')).rows[0].markets_checked_at).toBeNull();
      const item=(await admin.query("insert into atlas.entity_items(item_key,title,main_entity_id,occurred_at) values('k','new',$1,now()) returning id",[id])).rows[0].id;
      const visible=async()=> (await service.query('select id from atlas.public_story_items')).rows;
      expect(await visible()).toEqual([]);
      const review=(db:pg.Pool,rev:number,mode:string,value:boolean|null)=>db.query("select atlas.review_story($1,$2,$3,$4,'reason')",[item,rev,mode,value]);
      await expect(review(anon,1,'automated',true)).rejects.toThrow();
      await expect(service.query("select atlas.activate_story_reviews('wrong')")).rejects.toThrow('Review conflict');
      await review(service,1,'override',false);
      await review(service,2,'automated',true);
      await expect(review(service,2,'override',true)).rejects.toThrow('Review conflict');
      expect(await visible()).toEqual([]);
      await review(service,3,'override',null);
      await service.query('select atlas.activate_story_reviews(digest) from atlas.story_reconciliation');
      expect(await visible()).toHaveLength(1);
      await review(service,4,'override',false);
      expect(await visible()).toEqual([]);
      expect((await service.query('select * from atlas.story_review_audit')).rows).toHaveLength(4);
    } finally {
      await Promise.all([admin.end(),worker.end(),service.end(),anon.end()]);
      await db.drop();
    }
  });
});
