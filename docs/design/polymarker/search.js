// The header, market directory and calendar read the same catalog and side.
const universal=(()=>{
  const {escape,query,criteria,onNow}=searchData
  const cfg=()=>route.finder||{}
  const recents=()=>demoClock.recentSearches||[]
  const categoryName=k=>k==='all'?'All categories':moreShort[k]||moreLabels[k]
  function enter(){
    const key=route.id
    const scope=moreLabels[key]?key:leagues[key]||['cricket','football','tennis','upcoming','live'].includes(key)?'sports':'all'
    go('search',null,{finder:{category:scope},focusQuery:true})
  }
  function remember(){
    const q=cfg().q?.trim()
    if(!q)return
    demoClock.recentSearches=[q,...recents().filter(t=>t.toLowerCase()!==q.toLowerCase())].slice(0,8)
    saveClock()
  }
  function setCriteria(f,browse=true){
    if(!f.q&&!criteria(f,false).length&&!f.sort)browse=false
    replace({finder:f,query:f.q||'',browse,focusQuery:false,findLimit:12})
  }
  function input(){
    const q=$('#query').value
    route.query=q
    route.finder={...cfg(),q}
    route.browse=false
    route.findLimit=12
    route.focusQuery=false
    route.scroll=0
    history.replaceState(route,'')
    $('#list').innerHTML=page()
    window.scrollTo(0,0)
  }
  function shortcuts(f){
    const category=f.category||'all'
    const quick=category==='all'?[['status','live','Live'],['window','today','Today'],['status','resolved','Settled']]:[['status','live','Live'],['window','today','Today']]
    const applied=criteria(f,false).filter(([k])=>k!=='category'&&!quick.some(([key,v])=>k===key&&v===f[k]))
    return `<div class="qsFilters">
      <button data-action="qsScope" aria-pressed="${category!=='all'}">${categoryName(category)}${icon('down')}</button>
      ${category==='all'?'':act('qsCategory:all','Everywhere')}
      ${quick.map(([k,v,name])=>`<button data-action="qsQuick:${k}:${v}" aria-pressed="${f[k]===v}">${name}</button>`).join('')}
    </div>`+(applied.length?'<div class="qsAppliedRow">'+applied.map(([k,v])=>act('findDrop:'+k,escape(v)+icon('x'),'qsApplied')).join('')+'</div>':'')
  }
  function categoryList(){
    show('Search in',['all',...Object.keys(moreLabels)].map(k=>act('qsCategory:'+k,(moreLabels[k]||'All categories')+(k===(cfg().category||'all')?icon('check'):''),'option')).join(''))
  }
  function categoryIcon(k){
    return k==='sports'?sportIcon('football'):k==='crypto'?coinIcon('BTC'):k==='world'?worldIcon():k==='politics'?civicVoteIcon():categoryArt(k)
  }
  function landing(f){
    const category=f.category||'all'
    const saved=searchData.saved()
    const recent=recents()
    const shortcuts=['sports','crypto','politics','world']
    const browse=`<div class="qsCategories">${shortcuts.map(k=>act('qsCategory:'+k,'<span>'+categoryIcon(k)+'</span>'+categoryName(k))).join('')}</div>`
    const ranked=groups(query({...f,sort:'volume'}))
    const unique=new Map()
    if(category==='all')for(const event of ranked)if(!unique.has(event[0].category))unique.set(event[0].category,event)
    const popular=[...new Set([...unique.values(),...ranked])].slice(0,5)
    const history=recent.slice(0,3).map((q,i)=>`<div class="qsRecent">${act('qsRecent:'+i,icon('qsHistory')+'<span>'+escape(q)+'</span>')}
      <button class="icon" data-action="qsForget:${i}" aria-label="Remove recent search">${icon('x')}</button></div>`).join('')
    return (recent.length?section('Recent searches','qsClear','Clear')+history:'')+
      (saved.length?section('Saved searches','qsSaved','View all')+
        saved.slice(0,2).map((item,i)=>act('findLoad:'+i,icon('save')+'<span>'+escape(item.name)+'</span>'+icon('next'),'qsLink')).join(''):'')+
      (category==='all'?section('Browse categories','qsScope','View all')+browse:'')+
      section(category==='all'?'Popular markets':'Popular in '+categoryName(category),'qsBrowse','View all')+
      popular.map(([row])=>compact(row)).join('')
  }
  function compact(r){
    const {g,index,prob}=r
    const label=g.fast?detailText(datedWindow(g)):g.fixture?leagues[gameById(g.fixture).league]:categoryName(r.category)
    const description=g.eventId||g.storyId||g.seriesId||g.fixture?lineName(g,index):label
    const outcome=side(g,index)
    const binary=outcome==='Yes'||outcome==='No'
    const subtitle=binary?(description===outcome?label:description.replace(/ — (Yes|No)$/,'')):description
    return `<div class="qsPopular"><button data-action="watchOpen:${g.id}:${index}">
      <span class="wlArt">${watchArt(g)}</span><span>${watchName(g)}<small>${subtitle}</small></span>
      <strong>${prob}%${binary||g.fast?'<small>'+outcome+'</small>':''}</strong></button>${saveButton(g)}</div>`
  }
  function groups(rows){
    const events=new Map()
    for(const row of rows){
      const key=eventKey(row.g)
      if(!events.has(key))events.set(key,[])
      events.get(key).push(row)
    }
    return [...events.values()]
  }
  function saveButton(g,group=false){
    const on=eventSaved(g)||!!saved[g.id]||g.fast&&!!watchSeries()[seriesKey(g)]||group&&watchUmbrella(g).some(m=>saved[m.id])
    return `<button class="icon qsSave" aria-label="${on?'Manage saved':'Save'} ${escape(watchName(g))}" aria-pressed="${on}" data-action="${group?'qsSaveEvent':'watchPick'}:${g.id}">${icon('save')}</button>`
  }
  function movement(g,i){
    if(g.fast)return ''
    const diff=change24h(g,i)
    return Number.isFinite(diff)&&diff?'<span class="qsShift">'+change(diff)+'<small>24h</small></span>':''
  }
  function lineName(g,i){
    if(g.fast)return side(g,i)
    if(g.storyId)return g.question+' — '+side(g,i)
    if(g.eventId&&g.choice.endsWith('?'))return (g.question===civicName(g)?'':g.question+' — ')+side(g,i)
    if(g.eventId&&g.group==='seats')return civicGroup(g).name+' '+g.choice+' — '+side(g,i)
    if(g.eventId&&civicList(g).length===1&&civicEvents[g.eventId].groups.length>1)return civicGroup(g).name+' — '+side(g,i)
    if(g.group==='totals'||g.fixture&&/^Total goals/.test(g.label))return 'Full match  '+side(g,i)
    if(g.fixture&&/goals/i.test(g.label)&&/^(Over|Under)/.test(side(g,i)))return detailText(g.label).replace(/\s+\d+\.5$/,'')+' — '+side(g,i)
    if(g.fixture&&g.group==='winner')return watchSide(g,i)
    if(g.fixture&&g.label!=='Match winner')return detailText(g.label)+' — '+side(g,i)
    if(g.seriesId&&moreFor(g).list.length===1&&g.question!==moreFor(g).name)return g.question+' — '+side(g,i)
    if(g.eventId&&g.group==='winner')return civicGroup(g).name+' — '+pickName(g,i)
    if(g.eventId||g.seriesId)return pickName(g,i)
    return side(g,i)
  }
  function line(r){
    const {g,index,state,prob}=r
    const available=state==='open'
    const text=available?prob+'%':state==='pending'?'Pending':g.result
    const name=available?lineName(g,index):g.fast?'Result':g.fixture?detailText(g.label):g.storyId?g.question:g.choice||g.label||'Result'
    return `<button class="qsLine" data-action="watchOpen:${g.id}:${index}"><span>${name}</span>
        <strong>${text}</strong>${available?movement(g,index):''}${icon('next')}</button>`
  }
  function timing(r){
    const {g,state}=r
    if(state==='resolved')return 'Settled'
    if(state==='pending')return 'Awaiting result'
    if(g.fast)return `<span data-count="${g.id}">${timerText(g)}</span> left`
    if(g.fixture){
      const game=gameById(g.fixture)
      return onNow(g)?'Live  '+score(game):dateLabel(matchDay(game))+' '+startTime(game)+' UTC'
    }
    if(onNow(g))return 'Live'
    if(g.id==='launch')return 'Through '+when(closeTime(g)-1)
    return 'Closes '+when(closeTime(g))
  }
  function eventCard(rows){
    const r=rows[0],{g,index}=r
    const label=g.fixture?leagues[gameById(g.fixture).league]:categoryName(r.category)
    const name=watchName(g)
    const key=rows.length===1?'watchOpen:'+g.id+':'+index:g.fixture?'game:'+g.fixture:g.eventId?'race:'+g.eventId:g.seriesId?'series:'+g.seriesId:g.storyId?'story:'+g.storyId:'read:'+g.id
    const whenLabel=g.fast?(closed(g)||g.mins===1440?detailText(datedWindow(g)):windowLabel(g)):label
    const main=`<div class="qsEventHead"><button data-action="${key}">
      <span class="wlArt">${watchArt(g)}</span><span><strong>${name}</strong>
      <small>${whenLabel} <span class="${onNow(g)?'qsLive':''}">${rows.some(row=>row.g.close!==g.close)&&!g.fixture?'Multiple deadlines':timing(r)}</span></small></span></button>${saveButton(g,rows.length>1)}</div>`
    if(g.fast&&r.state==='open'&&!/\b(up|down)\b/i.test(cfg().q||'')&&!criteria(cfg(),false).some(([key])=>['probability','spread','depth'].includes(key))){
      return `<article class="qsEvent" data-qs-round="${g.id}">${main}<div class="qsPair">${[0,1].map(i=>act('watchOpen:'+g.id+':'+i,side(g,i)+' <b>'+chance(g,i)+'%</b>'+icon('next'))).join('')}</div></article>`
    }
    const count=rows.length>3?(rows.slice(0,3).every(r=>r.g.group==='winner')?3:2):rows.length
    const more=count<rows.length?act('qsExpand:'+g.id,'View '+rows.length+' markets'+icon('next'),'qsMore'):''
    return `<article class="qsEvent" ${g.fast?'data-qs-round="'+g.id+'"':''}>${main}${rows.slice(0,count).map(line).join('')}${more}</article>`
  }
  function destinationsFor(f){
    const q=searchText(f.q||'')
    if(q.length<2)return ''
    const scope=f.category||'all'
    const links=[]
    const add=(key,label,note,art,category)=>{
      if(scope!=='all'&&scope!==category)return
      links.push(act(key,'<span class="wlArt">'+art+'</span><span>'+label+'<small>'+note+'</small></span>'+icon('next'),'qsLink'))
    }
    for(const [id,label] of Object.entries(leagues)){
      if([id,searchText(label),id==='epl'?'english premier league':'uefa champions league'].some(n=>n.startsWith(q)))
        add('go:'+id,label,'League',mark(id),'sports')
    }
    for(const [code,[name]] of Object.entries(worldCountries)){
      if(searchText(name)===q||code.toLowerCase()===q)add('wAt:'+code,name,'Explore on the World map',worldIcon(),'world')
    }
    for(const [k,label] of Object.entries(moreLabels)){
      if([k,searchText(label),searchText(categoryName(k))].includes(q))add('go:'+k,label,'Category',categoryIcon(k),k)
    }
    if(['football','cricket','tennis','basketball','baseball','hockey','mma','rugby','badminton'].includes(q))
      add('sport:'+q,q==='mma'?'MMA':q[0].toUpperCase()+q.slice(1),'All sports',sportIcon(q),'sports')
    return links.join('')
  }
  function grouped(list,limit){
    const events=groups(list)
    return events.slice(0,limit).map(eventCard).join('')+(events.length>limit?act('qsMore','Show more events'+icon('down'),'qsMore'):'')
  }
  function suggestions(text){
    const q=searchText(text)
    if(q.length<4||q.length>64)return ''
    const names=[...Object.values(clubs),...Object.values(leagues),...Object.values(moreLabels),...Object.values(worldCountries).map(c=>c[0]),
      ...Object.values(coins).map(c=>c.name),...catalog.map(g=>g.player),...catalog.map(g=>g.choice),...catalog.flatMap(g=>g.question.split(' '))]
    const vocab=[...new Set(names.filter(n=>typeof n==='string').map(searchText).filter(n=>n.length>=4&&!/\d| /.test(n)))]
    function close(a,b){
      if(Math.abs(a.length-b.length)>1||a[0]!==b[0])return false
      let i=0
      while(i<a.length&&a[i]===b[i])i++
      if(a.length!==b.length)return a.slice(i+(a.length>b.length?1:0))===b.slice(i+(b.length>a.length?1:0))
      return a.slice(i+1)===b.slice(i+1)||a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2)
    }
    const fixed=text.replace(/[a-z]{4,}/gi,w=>{
      const key=w.toLowerCase()
      return vocab.includes(key)?w:vocab.find(n=>close(key,n))||w
    })
    return fixed!==text&&query({...cfg(),q:fixed}).length?fixed:''
  }
  function resultBody(f){
    const rows=query(f),events=groups(rows),count=events.length
    const links=destinationsFor(f)
    const saved=searchData.savedIndex()>=0
    const picker=act('findSort',searchData.sorts[f.sort||'rank']+icon('down'),'qsSort')
    const save=act('findSave',icon('save')+(saved?'Saved':'Save search'),'qsSaveQuery'+(saved?' selected':''))
    const tools=`<div class="qsTools"><span>${count} ${count===1?'event':'events'}${rows.length>count?'<small>'+rows.length+' markets</small>':''}</span>${picker}${save}</div>`
    if(count)return tools+links+grouped(rows,route.findLimit||12)
    const corrected=suggestions(f.q||'')
    const reset=criteria(f,false).length?act('findResetFilters','Search all open markets'+icon('next'),'qsMore'):''
    const settled=(!f.status||f.status==='open')&&query({...f,status:'resolved'}).length?act('qsQuick:status:resolved','View settled matches'+icon('next'),'qsMore'):''
    return links+'<div class="qsEmpty"><h2>No matching events</h2>'+
      (corrected?act('qsSuggest','Did you mean <strong>'+escape(corrected)+'</strong>?'):'<p>Try a different name or fewer filters.</p>')+
      reset+settled+act('findReset','Clear search','qsMore')+'</div>'
  }
  function page(){
    const f=cfg()
    const filtered=criteria(f,false)
    const showResults=!!f.q?.trim()||route.browse||filtered.some(([k])=>k!=='category')
    return `<section class="qsPage">${shortcuts(f)}<div class="qsBody">${showResults?resultBody(f):landing(f)}</div></section>`
  }
  function expand(id){
    const g=get(id),rows=query(cfg()).filter(r=>eventKey(r.g)===eventKey(g))
    const filter=rows.length>8?'<input class="wlSearch" type="search" placeholder="Filter these markets" aria-label="Filter these markets">':''
    show(watchName(g),filter+'<div class="qsMatches"></div>')
    const draw=q=>{
      const match=marketMatcher(q)
      const hits=rows.flatMap(row=>{
        const hit=match(row.g)
        if(!hit)return []
        const index=q.trim()?hit.index:row.index
        return [{...row,index,score:hit.score,prob:chance(row.g,index)}]
      }).sort((a,b)=>b.score-a.score)
      $('.qsMatches').innerHTML=hits.map(line).join('')||'<p>No matches in this event.</p>'
    }
    draw('')
    if(filter)$('.wlSearch').oninput=e=>draw(e.target.value)
  }
  function action(a,id,value){
    if((route.id==='search'||route.id==='more'&&route.tab==='markets')&&['go','game','race','story','sport','wAt','watchOpen','watchPick','qsSaveEvent','qsExpand','findSaveNow'].includes(a))remember()
    switch(a){
      case 'search':enter();break
      case 'qsSaveEvent':{
        const g=get(id)
        show(watchName(g),eventSaveOption(g)+act('watchChoose:'+g.id,'Choose a side to track'+icon('next'),'option'))
        break
      }
      case 'qsExpand':expand(id);break
      case 'qsCategory':setCriteria({...cfg(),category:id},id!=='all'||!!cfg().q);break
      case 'qsScope':categoryList();break
      case 'qsQuick':setCriteria({...cfg(),[id]:cfg()[id]===value?(id==='status'?'open':'all'):value});break
      case 'qsBrowse':setCriteria({...cfg(),sort:'volume'});break
      case 'qsSaved':go('saved',null,{list:'searches'});break
      case 'qsRecent':setCriteria({q:recents()[+id],category:cfg().category});break
      case 'qsForget':demoClock.recentSearches=recents().filter((_,i)=>i!==+id);saveClock();render();break
      case 'qsClear':demoClock.recentSearches=[];saveClock();render();break
      case 'qsSuggest':setCriteria({...cfg(),q:suggestions(cfg().q)});break
      case 'qsMore':{
        const y=window.scrollY
        route.findLimit=(route.findLimit||12)+12
        render()
        window.scrollTo(0,y)
        history.replaceState(route,'')
        break
      }
      default:return false
    }
    return true
  }
  function tick(){
    if(route.id!=='search'||sheet.open)return
    const body=$('.qsBody')
    if(!body||!body.querySelector('[data-qs-round],.qsPopular')||body.contains(document.activeElement))return
    const before=window.scrollY
    body.innerHTML=body.querySelector('.qsTools')?resultBody(cfg()):landing(cfg())
    window.scrollTo(0,before)
  }
  return {page,input,action,change:setCriteria,remember,grouped,tick}
})()
