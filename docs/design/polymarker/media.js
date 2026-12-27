// This demo replays a separate schedule and prices. Join logos by identity, never by
// outcome index (including Draw) or the order in an archived fixture.
const teamMedia=new Map(Object.values(gammaSamples).flatMap(e=>e.teams).map(t=>[t.id,t]))
const clubTeamIds={1:100016,3:100005,4:100000,6:100018,7:100009,8:100014,
  11:100013,14:100017,21:100003,31:100006,43:100004,54:100011}
const mediaLetters=name=>String(name||'?').replace(/[^a-zA-Z0-9 ]/g,'').trim().split(/ +/).map(w=>w.charAt(0)).join('').slice(0,3).toUpperCase()||'?'
function mediaTile(record,fallback,cls){
  const label=String(fallback||'?').toUpperCase().replace(/[^A-Z0-9?]/g,'').slice(0,4)||'?'
  const file=record?.file
  const image=/^media\/[a-z0-9-]+\.(png|jpg|webp)$/i.test(file)?`<img src="${file}" alt="" draggable="false">`:''
  return `<span aria-hidden="true" class="mediaTile ${cls}">${image}<span>${label}</span></span>`
}
function sampleImage(key,fallback,cls='thumb'){
  return mediaTile(gammaSamples[key],fallback,cls)
}
function clubLogo(id,cls){
  const team=teamMedia.get(clubTeamIds[id])
  return mediaTile(team,team?.abbreviation||mediaLetters(clubs[id]),cls+' clubBadge')
}
function participantImage(g,name,cls='crest'){
  const team=gammaSamples[g.id]?.teams.find(t=>t.name===name)
  const abbr=team?.abbreviation
  const fallback=abbr&&abbr.length<=3?abbr:mediaLetters(name)
  return mediaTile(team,fallback,cls)
}
function pairImage(g){
  const [a,b]=g.sides.filter(s=>s!=='Draw')
  return `<span class="mediaPair" aria-hidden="true">${participantImage(g,a)}${participantImage(g,b)}</span>`
}
// Image errors do not bubble. Removing the broken image reveals the text in place.
document.addEventListener?.('error',event=>{
  const image=event.target
  if(image.matches?.('.mediaTile > img'))image.remove()
},true)
