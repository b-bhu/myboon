// Dates and release outcomes are illustrative. Only explicit occurrence mappings open a Story.
(() => {
  const events=[
    [8,'15:00','US job openings','USD','7.2M','7.3M','7.1M'],
    [9,'15:30','Crude oil inventories','USD','−1.2M','+0.6M','−1.1M'],
    [9,'19:00','Fed interest rate decision','USD','4.00%','4.00%','4.00%'],
    [10,'13:30','Initial jobless claims','USD','220K','218K','219K'],
    [15,'13:30','US inflation rate','USD','2.9%','3.0%','3.0%'],
    [18,'05:00','Japan inflation rate','JPY','2.4%','2.6%','2.5%'],
    [18,'08:30','BoJ interest rate decision','JPY','1.5%','1.5%','1.5%'],
    [18,'12:30','UK retail sales','GBP','0.9%','1.1%','0.8%'],
    [18,'19:00','Canada retail sales','CAD','0.3%','0.1%','0.4%'],
    [22,'05:05','US spot Bitcoin ETF flows','BTC',null,'+$184M','−$217M',18,'05:05'],
    [23,'13:30','Initial jobless claims','USD','218K','219K','221K'],
    [23,'21:00','US spot Bitcoin ETF flows','BTC',null,'−$217M',null,18,'05:05'],
    [23,'21:30','US spot Solana ETF flows','SOL',null,'−$6.39M',null,14,'04:53'],
    [24,'13:30','US durable goods orders','USD','0.7%','0.5%'],
    [28,'15:00','US pending home sales','USD','1.5%','1.9%'],
    [29,'15:00','Consumer confidence','USD','94.3','93.5'],
    [30,'15:30','Crude oil inventories','USD','+0.3M','−1.1M'],
    [31,'13:30','Initial jobless claims','USD','220K','221K'],
    [58,'19:00','Fed interest rate decision','USD','4.00%','4.00%']
  ].map(([day,time,title,key,forecast,previous,actual,id,item],index)=>{
    const [hour,minute]=time.split(':').map(Number);
    const date=new Date(Date.UTC(2026,11,day,hour,minute));
    return {date,time,title,key,forecast,previous,actual,id,item,index,upcoming:+date>DEMO_NOW};
  });
  const label=(date,opts={weekday:'short',day:'numeric',month:'short'})=>date.toLocaleDateString('en-GB',{timeZone:'UTC',...opts});
  const digit=(year,m,d)=>new Date(Date.UTC(year,m,d));
  const sameDay=(x,y)=>x.toISOString().slice(0,10)===y.toISOString().slice(0,10);
  const today=new Date(DEMO_NOW);
  const type=e=>e.id==null?'Economy':'Crypto';
  function calendarPanel(s,a){
    const date=s.date??=today, y=date.getUTCFullYear(),m=date.getUTCMonth(),d=date.getUTCDate();
    const dow=t=>(t.getUTCDay()+6)%7;
    const offset=s.full?dow(digit(y,m,1)):dow(date);
    const first=s.full?1:d-offset;
    const size=s.full?digit(y,m+1,0).getUTCDate():7;
    const filter=s.filter||'All';
    const valid=events.filter(e=>filter==='All'||filter===type(e));
    const active=valid.filter(e=>sameDay(e.date,date));
    const next=valid.find(e=>e.date>digit(y,m,d+1));
    const changeDate=newDate=>{s.date=newDate;a.render();a.$('.scroll').scrollTop=0};
    a.on('cal-jump',step=>changeDate(s.full?digit(y,m+Number(step),1):digit(y,m,d+7*step)));
    a.on('cal-day',day=>changeDate(digit(y,m,+day)));
    a.on('cal-next',()=>changeDate(next.date));
    a.on('cal-today',()=>changeDate(today));
    a.on('cal-fold',()=>{s.full=!s.full;a.render()});
    a.on('cal-type',v=>{s.filter=v;a.render()});
    a.on('cal-event',v=>a.go('event',{id:+v}));
    const stepName=s.full?'month':'week';
    const calendar=`<div class="between cal-head">
      ${B('cal-fold',label(date,{month:'long',year:'numeric'})+I(s.full?'up':'down',16),'row','',s.full?'Show week':'Show month')}
      <div class="row">${B('cal-jump',I('left',18),'ico',-1,'Previous '+stepName)}${B('cal-today','Today','link')}${B('cal-jump',I('next',18),'ico',1,'Next '+stepName)}</div></div>
      <div class="cal-days">
      ${[...'MTWTFSS'].map(day=>`<span>${day}</span>`).join('')}
      ${Array.from({length:size},(_,i)=>{
        const target=digit(y,m,first+i);
        const n=valid.filter(e=>sameDay(e.date,target)).length;
        return `<button data-do="cal-day" data-val="${first+i}" aria-pressed="${first+i===d}" aria-label="${label(target)}, ${n} events" class="${sameDay(target,today)?'today':''}" style="${s.full&&i===0?'grid-column:'+(offset+1):''}">
          ${target.getUTCDate()}${n?'<i></i>':''}</button>`;
      }).join('')}</div>`;
    const eventRow=e=>{
      const alert=a.data.reminders.has(e.index);
      const note=e.actual?'Actual':e.forecast?'Forecast':'Previous';
      const value=e.actual||e.forecast||e.previous;
      const soon=e.upcoming&&sameDay(date,today);
      return B('cal-event',`<span class="cal-at mono ${soon?'gold':''}">${e.time}</span>
        <span class="grow"><b>${e.title}</b><span class="block small dim">${note} <strong>${value}</strong>${e.actual&&e.forecast?' vs '+e.forecast+' forecast':''}</span></span>
        ${alert?'<span class="gold">'+I('bell',17)+'</span>':I('next',16)}`,'line cal-event',e.index);
    };
    const section=(heading,list)=>list.length?`<h3 class="cal-group">${heading}</h3>${list.map(eventRow).join('')}`:'';
    return `${calendar}${seg(['All','Crypto','Economy'],filter,'cal-type')}
      <div class="between cal-date"><h2>${label(date)}</h2><span class="dim small">UTC</span></div>
      ${section('Upcoming',active.filter(e=>e.upcoming))}${section('Released',active.filter(e=>!e.upcoming))}
      ${active.length?'':`<div class="quiet">${I('calendar',32)}<h3>No events on this day</h3>${next?B('cal-next','Next event on '+label(next.date),'secondary'):B('cal-today','Back to today','secondary')}</div>`}
      <p class="f-note">Sample release times and figures</p>`;
  }
  function event(s,a){
    const e=events[s.id]||events[11];
    const active=a.data.reminders.has(e.index);
    const etf=type(e)==='Crypto';
    const history=events.filter(x=>x.title===e.title&&x.date<e.date);
    a.on('cal-remind',()=>{
      if(active)a.data.reminders.delete(e.index);else a.data.reminders.add(e.index);
      a.render();
    });
    a.on('cal-report',()=>a.go('story',{id:e.id,item:e.item}));
    a.on('cal-earlier',id=>a.go('event',{id:+id}));
    const facts=[['Actual',e.actual||'Pending'],['Forecast',e.forecast],['Previous',e.previous]];
    return H('Calendar')+`<div class="scroll pad">
      <div class="row cal-date">${C(etf?e.key:'FED',38)}<span class="dim">${label(e.date)} at ${e.time} UTC</span></div>
      <h1>${e.title}</h1>
      <div class="row panel cal-data">${facts.filter(row=>row[1]).map(([label,value])=>`<div class="grow"><span class="small dim">${label}</span><b class="block mono">${value}</b></div>`).join('')}</div>
      <p class="dim">${etf?'Net flows show the difference between money entering and leaving US spot funds in one trading day.':e.title==='Initial jobless claims'?'The weekly count of people filing for unemployment benefits for the first time in the US.':'Figures show the previous release and the consensus forecast for this period.'}</p>
      ${etf?`<h3 class="f-heading">Related story</h3>${B('cal-report',`<span class="grow">${E(feedDec22[e.id].more.find(x=>x[0]===e.item)[1])}<span class="block dim small">22 Dec at ${e.item} UTC</span></span>${I('next',18)}`,'line',e.id)}`:''}
      ${history.length?`<h3 class="f-heading">Previous releases</h3>${history.map(x=>B('cal-earlier',`<span class="grow">${label(x.date)}</span><b class="mono">${x.actual}</b>${I('next',18)}`,'line',x.index)).join('')}`:''}
      <p class="f-note">Sample release times and figures</p></div>
      ${e.upcoming?`<div class="dock">${B('cal-remind',I(active?'check':'bell',19)+(active?'Remove reminder':'Remind me'),active?'secondary':'primary')}${active?'<p role="status" class="small dim cal-status">Reminder saved in this preview</p>':''}</div>`:''}`;
  }
  window.calendarPanel=calendarPanel;
  window.eventName=i=>events[i].title+`<span class="dim block small">${label(events[i].date)} at ${events[i].time} UTC</span>`;
  window.feedViews={...window.feedViews,event};
})();
