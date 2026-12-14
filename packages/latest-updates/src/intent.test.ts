import { describe, expect, it } from 'vitest';

import { bundle, draft, item, signal } from './fixtures.js';
import { sanitizeDraftIntent } from './intent.js';

const PRICE_MOVE = 'Solana price rose 5% over the past 24 hours.';
const setup = () => {
  const source = item({ title: PRICE_MOVE, summary: 'Solana price rose 5% over the past 24 hours.', occurred_at: '2026-11-14T06:45:00.000Z', signal_id: 'sol-price' });
  const b = bundle({
    entity: { id: 'sol', slug: 'solana', name: 'Solana', type: 'asset', summary: null },
    new_items: [source],
    origin_signals: [signal({ signal_id: 'sol-price', text: PRICE_MOVE, occurred_at: '2026-11-14T06:40:00.000Z' })],
  });
  const d = draft({
    body: `Solana's price rose 5% over the past 24 hours.`, priceWindowHours: 24,
    claims: [{ text: PRICE_MOVE, source_item_id: source.id, source_signal_id: null }], actionKinds: ['swap', 'spot'],
  });
  return { b, d, source };
};

describe('optional price and action intent', () => {
  it('keeps a directly supported price move and anchors it to a closed hour from the cited new evidence', () => {
    const { b, d } = setup();
    expect(sanitizeDraftIntent(d, b)).toMatchObject({ priceWindowHours: 24, priceWindowEndsAt: '2026-11-14T06:00:00.000Z', actionKinds: ['swap', 'spot'] });
  });

  it('drops the chart for non-price news even if the editor asks for a window', () => {
    const { b, d } = setup();
    const news = { ...b, new_items: [{ ...b.new_items[0]!, title: 'Solana launches a new client', summary: 'The client shipped today.' }], origin_signals: [] };
    expect(sanitizeDraftIntent(d, news)).toMatchObject({ priceWindowHours: null, priceWindowEndsAt: null });
  });

  it('requires identical entity, price measure, direction and interval in the body, claim and cited evidence', () => {
    const { b, d } = setup();
    expect(sanitizeDraftIntent({ ...d, body: 'Solana price rose 6% over the past 24 hours.' }, b).priceWindowHours).toBeNull();
    expect(sanitizeDraftIntent({ ...d, body: 'Solana price fell 5% over the past 24 hours.' }, b).priceWindowHours).toBeNull();
    expect(sanitizeDraftIntent({ ...d, body: 'Solana price rose 5% over the past 48 hours.' }, b).priceWindowHours).toBeNull();
    expect(sanitizeDraftIntent({ ...d, claims: [{ ...d.claims[0]!, text: 'Solana price rose 4% over the past 24 hours.' }] }, b).priceWindowHours).toBeNull();
  });

  it('does not use an unrelated source or a matching ticker on an unverified asset', () => {
    const { b, d, source } = setup();
    const unrelated = item({ title: 'Ethereum price rose 5% over the past 24 hours on Solana.' });
    const multi = { ...b, new_items: [source, unrelated] };
    expect(sanitizeDraftIntent({ ...d, claims: [{ ...d.claims[0]!, source_item_id: unrelated.id }] }, multi).priceWindowHours).toBeNull();
    expect(sanitizeDraftIntent(d, { ...b, entity: { ...b.entity, name: 'SOL', slug: 'other' } }).priceWindowHours).toBeNull();
    expect(sanitizeDraftIntent(d, { ...b, entity: { ...b.entity, type: 'protocol' } }).priceWindowHours).toBeNull();
  });

  it('accepts decimal prices and a cited new origin signal for a mapped asset', () => {
    const { b, d } = setup();
    const text = 'SOL fell to $59.93 over the last 24 hours.';
    const post = { ...d, body: text, claims: [{ text, source_item_id: null, source_signal_id: 'sol-price' }] };
    const evidence = { ...b, origin_signals: [{ ...b.origin_signals[0]!, text }] };
    expect(sanitizeDraftIntent(post, evidence).priceWindowHours).toBe(24);
    for (const occurred_at of [null, '2026-11-15T06:00:00Z']) {
      expect(sanitizeDraftIntent(post, { ...evidence, origin_signals: [{ ...evidence.origin_signals[0]!, occurred_at }] }).priceWindowHours).toBeNull();
    }
  });

  it('drops ambiguous intervals and preserves independent actions', () => {
    const { b, d, source } = setup();
    const other = item({ title: PRICE_MOVE, occurred_at: '2026-11-14T07:30:00.000Z' });
    const both = { ...d, claims: [...d.claims, { ...d.claims[0]!, source_item_id: other.id }] };
    expect(sanitizeDraftIntent(both, { ...b, new_items: [source, other] })).toMatchObject({
      priceWindowHours: null, priceWindowEndsAt: null, actionKinds: ['swap', 'spot'],
    });
    for (const priceWindowHours of [169, 0, -2, 1.5]) {
      expect(sanitizeDraftIntent({ ...d, priceWindowHours }, b).priceWindowHours).toBeNull();
    }
    for (const body of ['If SOL rose 5% in 24 hours, traders could react.', 'SOL liquidity rose 5% over 24 hours.', 'Solana announced a security upgrade.']) {
      expect(sanitizeDraftIntent({ ...d, body }, b).priceWindowHours).toBeNull();
    }
  });
});
it('retains supported secondary subjects, dropping passing mentions and an invalid window independently',()=>{
  const {b,d,source}=setup();
  const hype='HYPE rose 12% over the past 24 hours.';
  const updated={...source,title:hype + ' ' + PRICE_MOVE};
  const bundle={...b,new_items:[updated],candidateKeys:['hyperliquid','ethereum'],secondarySubjects:[{assetKey:'solana',sourceItemId:source.id}]};
  const result=sanitizeDraftIntent({...d,body:hype+' '+d.body+' See also ETH.',
    claims:[...d.claims,{text:hype,source_item_id:source.id,source_signal_id:null}],
    assets:['hyperliquid','solana','ethereum'].map(assetKey=>({assetKey,sourceItemId:source.id,
      priceWindowHours:assetKey==='hyperliquid'?180:24,actionKinds:[]}))},bundle);
  expect(result.approvedAssets).toMatchObject([{assetKey:'hyperliquid',priceWindowHours:null},{assetKey:'solana',priceWindowHours:24}]);
});

describe('ranked subject inheritance', () => {
  const text = 'A new execution client is ready for testing.';
  const source = item({title:text});
  const eth = bundle({
    new_items:[source], entity:{id:'eth',slug:'ethereum',name:'Ethereum',type:'asset',summary:null},
    candidateKeys:['ethereum'],
  });
  const post = draft({body:text, claims:[{text, source_item_id:source.id, source_signal_id:null}]});

  it('keeps verified ETH without any model request, verb, price or action intent', () => {
    expect(sanitizeDraftIntent(post, eth).approvedAssets).toEqual([{
      assetKey:'ethereum', sourceItemId:source.id, priceWindowHours:null, priceWindowEndsAt:null, actionKinds:['perps'],
    }]);
    for (const b of [{...eth, candidateKeys:[]}, {...eth, verifiedAssetKey:null},
      {...eth, entity:{...eth.entity,slug:'eth'}}, {...eth,entity:{...eth.entity,type:'protocol'}}]) {
      expect(sanitizeDraftIntent(post,b).approvedAssets).toEqual([]);
    }
  });

  it('keeps reviewed rank for material non-asset news ahead of a requested secondary', () => {
    const body = 'Ethereum’s developers agreed on a schedule. SOL resumed trading.';
    const b = {...eth,entity:{...eth.entity,type:'event'}, candidateKeys:['ethereum','solana'],
      new_items:[{...source,title:body}]};
    const request = {assetKey:'solana',sourceItemId:source.id,priceWindowHours:null,actionKinds:[]};
    const d = {...post,body,claims:[{...post.claims[0]!,text:body}],assets:[request,request]};
    expect(sanitizeDraftIntent(d,b).approvedAssets?.map(a => a.assetKey)).toEqual(['ethereum','solana']);
    expect(sanitizeDraftIntent({...d,body:'A panel discussed other networks including ETH and SOL.'},b).approvedAssets).toEqual([]);
    expect(sanitizeDraftIntent({...d,claims:post.claims},b).approvedAssets).toEqual([]);
  });

  it('refuses ambiguous ticker evidence even when the model requests an attachment', () => {
    const body = 'ETH rose 5% over the past 24 hours.';
    const b = {...eth,entity:{...eth.entity,type:'event'}, ambiguousLabels:['eth'],
      new_items:[{...source,title:body}]};
    const request = {assetKey:'ethereum',sourceItemId:source.id,priceWindowHours:24,actionKinds:[]};
    const d = {...post,body,claims:[{...post.claims[0]!,text:body}],assets:[request]};
    expect(sanitizeDraftIntent(d,b).approvedAssets).toEqual([]);
    expect(sanitizeDraftIntent(d,{...b,entity:eth.entity}).approvedAssets).toMatchObject([
      {assetKey:'ethereum',priceWindowHours:null,priceWindowEndsAt:null}]);
  });

  it('inherits only a supported historical interval, independent of neutral context', () => {
    const {b,d,source} = setup();
    const linked = {...b,candidateKeys:['solana']};
    expect(sanitizeDraftIntent(d,linked).approvedAssets).toMatchObject([
      {assetKey:'solana',priceWindowHours:24,priceWindowEndsAt:'2026-11-14T06:00:00.000Z'}]);
    const future = {...source,occurred_at:'2026-11-15T06:00:00Z'};
    expect(sanitizeDraftIntent(d,{...linked,new_items:[future]}).approvedAssets).toMatchObject([
      {assetKey:'solana',priceWindowHours:null,priceWindowEndsAt:null}]);
  });
});
