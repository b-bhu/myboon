(() => {
  const purpose=['Explore tokens on Solana','Exchange tokens on Solana','Trade perpetuals','Manage liquidity','Whirlpools','Concentrated pools','Supply rates','Prediction markets'];
  const browse=i=>[4,5,6].includes(i);
  function launcher(i,list){
    const v=venues[i];
    const hint=browse(i)?`<span class="browseLabel">${list?'Browse only':i===6?'View rates':'View pools'}</span>`:'';
    return B('venue',C(v,list?40:56)+(list?`<span class="grow"><b>${v}</b><span class="small dim">${purpose[i]}</span></span>${hint}${I('next',16)}`:`<span>${v}</span>${hint}`),list?'line appRow':'gridApp',i);
  }
  function apps(s,a){
    const d=a.data;
    a.on('venue',i=>venues[i]==='Wallet Swap'?a.go('swap'):a.go('venue',{venue:venues[i]}));
    a.on('layout',()=>{d.list=!d.list;a.render()});
    return mainHeader(s,a,B('go',I('search'),'ico','search','Search apps'))+`<div class="scroll pad">
      <div class="between"><h1>Apps</h1>${B('layout',I(d.list?'grid':'list'),'ico dim','',d.list?'Show grid':'Show list')}</div>
      <div class="${d.list?'appList':'appGrid'}">${venues.map((_,i)=>launcher(i,d.list)).join('')}</div>
      <div class="between"><h2>Market shortcuts</h2>${B('go','Edit','link','pins')}</div>
      ${shortcuts(a)}</div>`;
  }


  // The pin identity includes its venue, even when two pools share the same pair.
  const markets=[
    ['Phoenix','SOL','SOL-PERP'],['Phoenix','BTC','BTC-PERP'],['Phoenix','ETH','ETH-PERP'],
    ['Meteora','SOL','SOL / USDC','0.04% fee','$2.0M liquidity'],
    ['Polymarket','FED','Fed holds rates in January?','68% Yes','27 Jan'],
    ['Spot','JUP','Jupiter'],['Kamino','USDC','USDC','4.69% APY','Supply'],
    ['Orca','SOL','SOL / USDC','0.04% fee','$13.8M liquidity'],
    ['Raydium','SOL','SOL / USDC','0.04% fee','$5.13M liquidity'],
    ['Wallet Swap','SOL','SOL to USDC'],['Polymarket','BTC','Bitcoin above $50,000 on Dec 31?','42% Yes','31 Dec']
  ];
  function route(a,index){
    const [venue,symbol]=markets[index];
    if(venue==='Wallet Swap')a.go('swap',{pay:symbol,receive:'USDC'});
    else a.go('instrument',{venue,symbol});
  }
  function shortcut(i){
    const [v,symbol,title,value,sub]=markets[i];
    const quoted=!value,trend=series(symbol);
    const icon=quoted?symbol:v;
    const right=quoted?`${spark(trend)}<span class="quoteRight"><b>${USD(prices[symbol])}</b><span>24h ${delta(change(trend))}</span></span>`:
      `<span class="quoteRight"><b>${value}</b><span>${sub}</span></span>`;
    return B('shortcut',`${C(icon,34)}<span class="grow"><b>${title}</b><small>${v}</small></span>${right}`,'line shortcut',i);
  }
  function shortcuts(a){
    a.on('shortcut',i=>route(a,i));
    return a.data.pins.length?
      `<div class="small dim">23 Dec at 16:00 UTC</div><div class="shortcuts">${a.data.pins.map(shortcut).join('')}</div>`:
      `<div class="quiet">${I('pin',32)}<h3>No shortcuts yet</h3>${B('go','Choose markets','secondary','pins')}</div>`;
  }
  function pins(s,a){
    const selected=s.pins??=[...a.data.pins];
    a.on('pin',n=>{n=+n;selected.includes(n)?selected.splice(selected.indexOf(n),1):selected.push(n);a.render()});
    a.on('default',()=>{s.pins=[0,1,2,3,4];a.render()});
    a.on('apply',()=>{a.data.pins=selected;a.back();a.refresh()});
    return H('Market shortcuts',B('default','Reset','link'))+
      `<div class="scroll pad">${markets.map(([v,sym,title],i)=>`<button class="line" data-do="pin" data-val="${i}" aria-pressed="${selected.includes(i)}">
        ${C(v)}<span class="grow"><b>${title}</b><span class="small dim block">${v}</span></span>
        <span class="circlePick">${selected.includes(i)?I('check',16):''}</span></button>`).join('')}</div>
        <div class="dock">${B('apply','Save shortcuts','primary')}</div>`;
  }
  function search(s,a){
    const aliases=['coin token buy price','swap trade sell buy','perps futures short long','earn yield pool','earn liquidity','earn liquidity','lend earn interest','predict odds bet'];
    const hint={Phoenix:'Perpetual futures on Phoenix',Polymarket:'Prediction market on Polymarket',Meteora:'Liquidity pool on Meteora',Spot:'Spot trading'};
    const results=term=>{
      const has=v=>v.toLowerCase().includes(term.trim().toLowerCase());
      const apps=venues.map((v,i)=>has([v,purpose[i],aliases[i]].join(' '))?launcher(i,true):'').join('');
      const rows=term.trim()&&window.marketDirectory.map((m,i)=>m.matches(term)?
        B('find-market',`${C(m.venue,34)}<span class="grow"><b>${E(m.label)}</b><span class="block dim small">${hint[m.venue]||'Browse only on '+m.venue}</span></span>${I('next',16)}`,'line',i):'').join('');
      return apps+(rows?'<h3 class="f-heading">Markets</h3>'+rows:'')||'<section class="quiet"><h3>No matches</h3><p>Try a token, an app or a task like “swap”.</p></section>';
    };
    a.on('venue',n=>+n===1?a.go('swap'):a.go('venue',{venue:venues[n]}));
    a.on('find-market',i=>{
      const {venue,symbol,quote}=window.marketDirectory[i];
      a.go('instrument',{venue,symbol,quote});
    });
    a.after(()=>{
      const input=a.$('input');
      input.oninput=()=>{s.term=input.value;a.$('.results').innerHTML=results(s.term);a.$('.results').scrollTop=0};
      if(!s.term)input.focus({preventScroll:true});
    });
    return H('Search')+`<div class="pad"><input class="field" type="search" value="${E(s.term||'')}" placeholder="App, token or task" aria-label="App, token or task"></div>
      <div class="scroll pad results">${results(s.term||'')}</div>`;
  }
  function profile(s,a){
    const d=a.data;
    const row=(page,label,key)=>B('go',I(key)+`<span class="grow">${label}</span>`+I('next',16),'line',page);
    a.on('exit',a.signOut);
    return H('Profile')+`<div class="scroll pad">
      <div class="row accountHero">${avatar()}<div><h2>${d.connected?'Main wallet':'Guest'}</h2><span class="dim">${d.connected?E(d.external?'External Solana wallet':d.email):'Reading without a wallet'}</span></div></div>
      ${d.connected?row('history','Wallet history','history'):B('go','Connect wallet','primary','connect')}
      ${row('saved','Saved reports','book')}${row('alerts','Notifications','bell')}
      ${d.connected?B('exit','Sign out','link'):''}
      <p class="f-note">This preview uses sample data. Wallet actions and reminders stay on this page.</p>
    </div>`;
  }
  function alerts(s,a){
    a.on('event',id=>a.go('event',{id:+id}));
    const options=[['news','Market intelligence','Up to three major news alerts a day. Quiet from 10 PM to 7 AM.'],['price','BTC and SOL prices','Notify me about large price moves.']];
    const rows=options.concat(feedDec22.map((r,i)=>['story'+i,r.name,'New reports']).filter(([k])=>a.data.alerts.has(k)||s.changed?.has(k)));
    a.on('toggle',k=>{
      (s.changed??=new Set()).add(k);
      if(a.data.alerts.has(k))a.data.alerts.delete(k);else a.data.alerts.add(k);
      a.render();
    });
    const renderSwitch=([k,name,body])=>`<button class="line" data-do="toggle" data-val="${k}" role="switch" aria-checked="${a.data.alerts.has(k)}"><span class="grow"><b>${name}</b><span class="dim small block">${body}</span></span><span class="toggle"></span></button>`;
    return H('Notifications')+`<div class="scroll pad">${options.map(renderSwitch).join('')}
      <h3 class="f-heading">Story alerts</h3>${rows.slice(options.length).map(renderSwitch).join('')||'<p class="dim">Use the bell inside a story to follow new reports.</p>'}
      <h3 class="f-heading">Calendar reminders</h3>${[...a.data.reminders].map(id=>B('event',`<span class="grow">${window.eventName(id)}</span>${I('next')}`,'line',id)).join('')||'<p class="dim">Choose an upcoming event in Calendar to add a reminder.</p>'}
      <p class="f-note">These settings only apply to the preview.</p></div>`;
  }
  function connect(s,a){
    const finish=external=>{
      a.data.connected=true;a.data.external=external;
      if(!external)a.data.email=s.email;
      a.back();a.refresh();
    };
    a.on('pick',phase=>{s.phase=phase;a.render()});
    a.on('approve',()=>finish(true));
    a.on('back',()=>{if(!s.phase)return a.back();s.phase=s.phase==='code'?'email':'';a.render()});
    const title=H('Connect wallet');
    const button=(label,key,icon)=>B('pick',I(icon)+label,'secondary',key);
    if(s.phase==='external')return title+`<section class="scroll pad quiet">${I('wallet',42)}<h2>Approve sign-in</h2><p>In the app, your Solana wallet asks you to sign a message. Signing in moves no funds.</p>${B('approve','Simulate approval','primary')}${B('back','Cancel','link')}</section>`;
    if(!s.phase)return title+`<section class="scroll pad quiet">${avatar()}<h1>Welcome to MyBoon</h1><p>Use email for a new wallet or connect one you already use.</p>
       ${button('Continue with email','email','mail')}${button('Use a Solana wallet','external','wallet')}</section>`;
    const code=s.phase==='code';
    a.after(()=>{
      const input=a.$('input');
      input.focus();
      a.$('form').onsubmit=e=>{
        e.preventDefault();
        if(!code){s.email=input.value;s.phase='code';a.render();return}
        if(input.value==='482193'){finish(false);return}
        const message=a.$('[role=alert]');
        message.textContent='The code didn’t match. Try 482193.';
        input.setAttribute('aria-invalid','true');input.select();
        if(!matchMedia('(prefers-reduced-motion:reduce)').matches)input.animate([0,-7,6,-4,2,0].map(x=>({transform:`translateX(${x}px)`})),{duration:310});
      };
    });
    return title+`<div class="scroll pad"><form class="stack login">
      <h1>${code?'Check your email':'Sign in with email'}</h1>
      <p class="dim">${code?'Use the demo code 482193 for '+E(s.email)+'.':'Use a sample address. No email will be sent.'}</p>
      <label>${code?'Verification code':'Email address'}<input autocomplete="off" class="field" required ${code?'inputmode="numeric" maxlength="6" placeholder="000000"':'type="email" value="'+E(s.email||'alex@example.com')+'"'}></label>
      <p role="alert" class="down"></p><button class="primary">${code?'Sign in':'Get code'}</button></form></div>`;
  }
  window.homeViews={apps,pins,search,profile,connect,alerts};
})();
