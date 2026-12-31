// A device owns its own navigation and scroll positions. All devices use the same demo wallet.
(() => {
  const params=new URLSearchParams(location.search);
  const data={
    connected:!(params.has('disconnected') || params.get('scenario')==='signedout'),hidden:false,
    balances:{USDC:240,SOL:4,JUP:100},phoenix:300,poly:320,lp:500,history:[],
    alerts:new Set(),saved:new Set(),reminders:new Set(),email:'alex@example.com',
    pins:[0,1,2,3,4],list:false
  };
  const views={...window.homeViews,...window.feedViews,...window.walletViews,...window.marketViews};
  const roots=['feed','apps','wallet'];
  const names=['Feed','Apps','Wallet'];
  const stage=document.querySelector('#devices');
  const controls=document.querySelector('.views');
  const wide=matchMedia('(min-width:1100px)');
  const deviceIndex=page=>Object.hasOwn(window.walletViews||{},page)||page==='connect'?2:Object.hasOwn(window.marketViews||{},page)||['apps','pins','search'].includes(page)?1:0;
  let focus=0,all=true;
  const devices=[];
  function chrome(s){
    return `<div class="statusBar ${s.page==='wallet'&&data.connected?'sun':''}" aria-hidden="true"><span>16:00</span>
      <svg viewBox="0 0 72 16" width="67" height="16" fill="currentColor">
        <path d="M0 14V11H3V14ZM5 14V8H8V14ZM10 14V5H13V14ZM15 14V2H18V14ZM22 5Q30-2 39 5L37 7Q30 2 24 7ZM25 9Q30 4 36 9L34 11Q30 8 27 11ZM28 12Q30 10 33 12L30 15Z"/>
        <rect x="46" y="2" width="22" height="12" rx="3" stroke="currentColor" fill="none"/><rect x="48" y="4" width="18" height="8" rx="1.5"/><rect x="70" y="6" width="1.5" height="4" rx="1"/>
      </svg></div>`;
  }
  function bottom(page){
    return `<nav aria-label="Main" class="bottom">${roots.map((tab,i)=>`<button class="navItem" data-do="tab" data-val="${tab}" ${tab===page?'aria-current="page"':''}>${I(tab,22)}${names[i]}</button>`).join('')}</nav>`;
  }
  function handset(i){
    const el=document.createElement('section');
    el.className='phone';el.tabIndex=-1;
    stage.append(el);
    let memory={},stack=[],events={},queue=[],disposers=[];
    const a={
      el,data,drafts:{},$:selector=>el.querySelector(selector),
      on:(key,fn)=>events[key]=fn, after:fn=>queue.push(fn),
      current:()=>stack.at(-1),
      remember(){
        const s=a.current();
        if(!s||el.hidden)return;
        const scroller=a.$('.scroll');
        if(scroller)s.scroll=scroller.scrollTop;
        const target=el.contains(document.activeElement)&&document.activeElement.closest('button[data-do]');
        if(target)s.focus={key:target.dataset.do,val:target.dataset.val};
        else delete s.focus;
      },
      go(page,props={}){
        a.remember(); stack.push({...props,page});a.draw(true);
      },
      back(){
        if(stack.length===1)return a.tab(roots[i]);
        stack.pop();a.draw(true,true);
      },
      tab(page){
        a.remember();
        if(stack.length===1&&page===a.current().page){
          a.$('.scroll')?.scrollTo({top:0});return;
        }
        stack=[memory[page]??={page}];a.draw(true);
      },
      start(page,props={}){
        const home=roots.includes(page)?page:roots[i];
        stack=[memory[home]={page:home}];
        if(page!==home)stack.push({page});
        Object.assign(a.current(),props);a.draw(true);
      },
      clear(){
        const tab=stack[0].page;
        memory={};a.drafts={};a.start(tab);
      },
      render(){a.remember();a.draw()},
      refresh(){devices.forEach(d=>d.render())},
      draw(move=false,restore=false){
        const ownsFocus=el.contains(document.activeElement);
        const priorSegments=[...el.querySelectorAll('.seg')].map(seg=>seg.style.getPropertyValue('--active'));
        disposers.forEach(fn=>fn());disposers=[];queue=[];
        events={go:page=>a.go(page),tab:a.tab,back:a.back,profile:()=>a.go('profile')};
        const s=a.current();
        const html=views[s.page](s,a);
        el.dataset.page=s.page;
        el.setAttribute('aria-label',names[i]+' preview');
        const hasNav=roots.includes(s.page);
        el.innerHTML=chrome(s)+html+(hasNav?bottom(s.page):'')+'<div class="homebar" aria-hidden="true"></div>';
        if(!move&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
          el.querySelectorAll('.seg').forEach((seg,i)=>{
            const index=seg.style.getPropertyValue('--active');
            if(priorSegments[i]==null||priorSegments[i]===index)return;
            seg.style.setProperty('--active',priorSegments[i]);
            seg.getBoundingClientRect();
            seg.style.setProperty('--active',index);
          });
        }
        const scroller=a.$('.scroll');
        if(scroller)scroller.scrollTop=s.scroll||0;
        for(const fn of queue){
          const dispose=fn();
          if(typeof dispose==='function')disposers.push(dispose);
        }
        if(!el.hidden&&ownsFocus&&!el.contains(document.activeElement)){
          const button=s.focus&&(restore||!move)&&[...el.querySelectorAll('button[data-do]')].find(b=>b.dataset.do===s.focus.key&&b.dataset.val===s.focus.val);
          (button||el).focus({preventScroll:true});
        }
      }
    };
    el.addEventListener('click',e=>{
      const b=e.target.closest('button[data-do]');
      if(b&&el.contains(b)&&!b.disabled)events[b.dataset.do]?.(b.dataset.val||'',b,e);
    });
    el.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&stack.length>1)events.back();
    });
    return a;
  }
  function layout(){
    const grid=wide.matches&&all;
    stage.classList.toggle('single',!grid);
    devices.forEach((a,i)=>{
      const hidden=!grid&&focus!==i;
      if(hidden===a.el.hidden)return;
      if(hidden)a.remember();
      a.el.hidden=hidden;
      if(!hidden)a.draw();
    });
    controls.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',i===(grid?0:focus+1)));
  }
  function launch(page,props={}){
    all=false;focus=deviceIndex(page);layout();
    devices[focus].start(page,props);
  }
  controls.innerHTML=['Overview',...names].map((label,i)=>B(i?'focus':'all',label,'',i-1)).join('');
  controls.onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    all=b.dataset.do==='all';
    if(!all)focus=+b.dataset.val;
    layout();
  };
  document.querySelector('.cases span').insertAdjacentHTML('afterend',I('down',16));
  document.querySelector('select').onchange=e=>{
    const key=e.target.value;e.target.value='';
    if(!key)return;
    if(venues.includes(key))return launch('instrument',{venue:key,symbol:key==='Polymarket'?'FED':'SOL'});
    if(['calendar','activity'].includes(key))return launch('feed',{tab:key});
    if(key==='post')return launch('story',{id:0,item:'20:57',folded:false});
    if(key==='discover')return launch('venue',{venue:'Polymarket'});
    if(key==='signedout'){signOut();return launch('wallet')}
    if(['loading','empty','error'].includes(key))return launch('feed',{scenario:key});
    if(key==='missing')return launch('story',{id:0,scenario:key});
    if(['pending','stale'].includes(key))return launch('swap',{qty:50,scenario:key});
    launch(key);
  };
  function signOut(){
    data.connected=false;data.hidden=false;
    data.saved.clear();data.alerts.clear();data.reminders.clear();
    devices.forEach(d=>d.clear());
  }
  document.querySelector('#reset').innerHTML=I('reset',18);
  document.querySelector('#reset').onclick=()=>location.replace(location.pathname);
  const notes=document.querySelector('#decisions');
  document.querySelector('#notes').innerHTML=I('info',17);
  document.querySelector('#notes').onclick=()=>notes.showModal();
  notes.querySelector('button').innerHTML=I('close');
  notes.onclick=e=>{if(e.target===notes) {
    const r=notes.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)notes.close();
  }};
  wide.onchange=layout;
  roots.forEach((page,i)=>{
    const a=handset(i);devices.push(a);a.signOut=signOut;
    a.start(page);
  });
  const screen=params.get('screen');
  const tab=params.get('tab')?.toLowerCase();
  const scenario=params.get('scenario');
  const id=feedDec22.findIndex(item=>item.name.toLowerCase()===params.get('story')?.toLowerCase());
  const initial=Object.hasOwn(views,screen)&&!['wAsset','wReceipt','wPicker'].includes(screen)?screen:
    params.has('story')?'story':params.has('venue')?'venue':scenario==='signedout'||params.has('disconnected')?'wallet':(tab||scenario?'feed':null);
  if(initial){
    const props={scenario,tab,id:params.has('story')?id:0,item:params.get('item')};
    if(params.get('chart')==='1')props.folded=false;
    const venue=venues.find(v=>v.toLowerCase()===params.get('venue')?.toLowerCase());
    if(venue)props.venue=venue;
    const sym=params.get('symbol')?.toUpperCase();
    if(Object.hasOwn(prices,sym)||sym==='FED'||(venue==='Polymarket'&&sym))props.symbol=sym;
    if(venue==='Polymarket'&&params.has('outcome'))props.outcome=params.get('outcome');
    launch(initial,props);
  }else layout();
})();
