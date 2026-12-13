import type {Holding} from '@myboon/shared/wallet-summary';
import type {TimelineUpdate} from '@myboon/shared/latest-updates';

export function publicReferences(items:Holding[]){
  return [...new Set(items.flatMap(i=>i.assetRef?[i.assetRef]:[]))].sort();
}
export function updatePath(refs:string[],cursor?:string){
  if(!refs.length)return null;
  const params=new URLSearchParams();
  for(const ref of refs.slice(0,30))params.append('asset',ref);
  if(cursor)params.set('cursor',cursor);
  return '/latest-updates/by-assets?'+params.toString();
}
export function mergeUpdates(rows:TimelineUpdate[],page:TimelineUpdate[]){
  return [...new Map([...rows,...page].map(row=>[row.id,row])).values()].sort((a,b)=>
    b.publishedAt.localeCompare(a.publishedAt)||b.id.localeCompare(a.id));
}
