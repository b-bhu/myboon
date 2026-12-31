// Portfolio and wallet actions. One local ledger, shared by every open preview.
(() => {
  const labels = {swap:'Swap',move:'Move',send:'Send',receive:'Receive'}
  const names = {SOL:'Solana',USDC:'USD Coin',JUP:'Jupiter',USDT:'Tether',JTO:'Jito',WIF:'dogwifhat',BONK:'Bonk'}
  const mints = {
    USDC:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    SOL:'So11111111111111111111111111111111111111112',
    JUP:'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    USDT:'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
  }
  const addresses = {Solana:'DEMO-SOL-7K3M-2V9R',EVM:'DEMO-EVM-F172-43B0'}
  const cash = {Phoenix:'phoenix',Polymarket:'poly'}
  const unit = k => ({Phoenix:'USDC',Polymarket:'pUSD'})[k] || k
  const place = k => cash[k] ? k : 'Solana'
  const rate = k => cash[k] || k==='pUSD' ? 1 : prices[k]
  const symbol = k => k==='pUSD' ? 'Polymarket' : k
  const balance = (d,k) => cash[k] ? d[cash[k]] : d.balances[k] || 0
  const units = (n,k) => N(n,6)+' '+unit(k)
  const mask = '••••'
  const price = n => n.toLocaleString('en-US',{style:'currency',currency:'USD'})
  const seen = (a,label) => a.data.hidden ? mask : label
  const total = rows => rows.reduce((sum,r)=>sum+r.value,0)
  const pair = (name,detail) => `<div class="between w-pair"><span class="dim">${name}</span><span>${detail}</span></div>`
  // Demo only, marked independently at 16:00 UTC on Dec 22. Never derive
  // portfolio movement from SOL's daily return or today's token quantities.
  const priorValue=1649.20
  function movement(d){
    const current=total(holdings(d,false))
    const sent=[...sampleHistory,...d.history].reduce((sum,e)=>{
      const inWindow=e.day==='Today'||(e.day==='Yesterday'&&e.time>'16:00')
      return inWindow&&e.mode==='send'?sum+e.cost:sum
    },0)
    return {current,sent,change:Math.round((current-priorValue+sent)*100)/100}
  }
  function balanceChange(s,a){
    const locked=gate(a,'Balance change',true)
    if(locked)return locked
    const m=movement(a.data)
    return head(a,'Balance change')+`<div class="scroll pad">
      <section class="w-summary">
        <span class="dim">Past 24 hours, excluding transfers</span>
        <h1 class="${m.change<0?'down':'up'}">${price(m.change)}</h1>
        <p class="dim small">22 Dec to 23 Dec, 16:00 UTC</p>
      </section>
      <div class="panel w-breakdown">${pair('Opening balance',price(priorValue))}
        ${pair('Sent to other wallets',price(-m.sent))}
        ${pair('Value change after fees',price(m.change))}
        ${pair('Current balance',price(m.current))}</div>
      <p class="f-note">Sending tokens lowers your balance. We leave those transfers out of the 24h change. Moving funds between your own apps keeps them in this wallet.</p>
      ${B('go','View wallet history'+I('next',16),'link row','history')}
      <p class="f-note">Based on two sample wallet balances and the transfers between them.</p></div>`
  }
  const head = (a,title) => H(title,eye(a))
  function eye(a) {
    a.on('w-eye',()=>{a.data.hidden=!a.data.hidden; a.refresh()})
    return B('w-eye',I(a.data.hidden?'hidden':'eye',20),'ico','',a.data.hidden?'Show balances':'Hide balances')
  }
  function gate(a,action,privatePage=false) {
    if(!a.data.connected) return H(action)+welcome(a)
    if(a.data.hidden && privatePage) {
      a.on('w-show',()=>{a.data.hidden=false; a.refresh()})
      return H(action)+`<section class="scroll w-state">${I('hidden',36)}<h2>Balances hidden</h2><p>Show your balances to check how much you can spend.</p>${B('w-show','Show balances','primary')}</section>`
    }
  }
  function welcome(a) {
    return `<section class="scroll w-state">${avatar()}<h2>Your wallet</h2><p>Connect to see your tokens and positions across apps.</p>${B('go','Connect wallet','primary','connect')}<span class="dim small">Demo only. No funds will move.</span></section>`
  }

  // Every dollar has one home, even when the same asset appears in several apps.
  function holdings(d,byAsset) {
    const parts = Object.entries(d.balances).filter(([,n])=>n>0).map(([asset,n])=>({venue:'Solana',asset,value:n*rate(asset)}))
    parts.push({venue:'Phoenix',asset:'USDC',value:d.phoenix},{venue:'Polymarket',asset:'pUSD',value:d.poly},
      {venue:'Meteora',asset:'USDC',value:d.lp/2},{venue:'Meteora',asset:'SOL',value:d.lp/2})
    const rows = new Map()
    for(const item of parts.filter(p=>p.value>0)) {
      const key=byAsset?item.asset:item.venue
      if(!rows.has(key)) rows.set(key,{key,parts:[],value:0})
      const row=rows.get(key)
      row.parts.push(item)
      row.value+=item.value
    }
    return Array.from(rows.values()).sort((x,y)=>y.value-x.value)
  }
  // Only these two edition entities correspond to wallet assets. Mentions,
  // comparison prices and company shares do not establish token ownership.
  const walletStories={SOL:14,JUP:9}
  window.heldStories=d=>!d.connected||d.hidden?[]:holdings(d,true)
    .filter(row=>Object.hasOwn(walletStories,row.key))
    .map(row=>walletStories[row.key])
  function shortcuts(a,actions=Object.keys(labels)) {
    return `<div class="w-tools">${actions.map(k=>B('go',`<span>${I(k,22)}</span>${labels[k]}`,'',k)).join('')}</div>`
  }

  // The quote always belongs to SOL, never to the private portfolio above.
  const days = {'1D':1,'1W':7,'1M':30,'3M':90,'1Y':365,'All':730}
  function plot(s,a,k='SOL') {
    const span = s.period || '1D', values=series(k,span)
    const min=Math.min(...values),max=Math.max(...values),last=values.length-1
    const home=s.page==='wallet'
    if(home){
      s.folded??=true
      a.on('w-fold',()=>{s.folded=!s.folded;a.render()})
      if(s.folded)return B('w-fold',C(k,24)+`<strong>${k} price</strong>${spark(values,60,24)}<span class="grow mono">${USD(values.at(-1))}</span><span>${delta(change(values))} ${span}</span>${I('down',16)}`,'w-mini','','Expand SOL price chart')
    }
    const coords=values.map((v,i)=>[5+i/last*350,84-(v-min)/(max-min||1)*72])
    a.on('w-period',value=>{s.period=value;a.render()})
    a.after(()=>{
      const el=a.$('.w-plot')
      const read = idx => {
        idx=Math.min(last,Math.max(0,idx))
        const [x,y]=coords[idx]
        const clock=new Date(DEMO_NOW-days[span]*86400000*(last-idx)/last)
        const time=clock.toLocaleString('en-GB',{timeZone:'UTC',month:'short',day:'numeric',...(days[span]<30?{hour:'2-digit',minute:'2-digit'}:{year:'numeric'})})
        a.$('.w-sample').textContent=idx===last?k+' price':time
        a.$('.w-q').innerHTML=`<b>${USD(values[idx])}</b>${delta((values[idx]/values[0]-1)*100)}`
        a.$('.w-cursor').setAttribute('d',idx===last?'':`M${x} 0V96`)
        const dot=a.$('.w-dot')
        dot.style.left=x/3.6+'%'
        dot.style.top=y/0.96+'%'
        el.setAttribute('aria-valuenow',idx)
        el.setAttribute('aria-valuetext',USD(values[idx])+' at '+time+' UTC')
      }
      const sample = e => {const r=el.getBoundingClientRect();read(Math.round(last*(e.clientX-r.left)/r.width))}
      el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);sample(e)}
      el.onpointermove=e=>{if(el.hasPointerCapture(e.pointerId))sample(e)}
      el.onlostpointercapture=el.onblur=()=>read(last)
      el.onkeydown=e=>{
        if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) {
          e.preventDefault()
          read(e.key==='Home'?0:e.key==='End'?last:Number(el.getAttribute('aria-valuenow'))+(e.key==='ArrowLeft'?-1:1))
        }
      }
      read(last)
    })
    return `<section class="w-quote">
      <div class="between"><div class="row">${C(k,24)}<strong class="w-sample">${k} price</strong></div><div class="row"><div class="row w-q mono"></div>${home?B('w-fold',I('up',16),'ico w-fold','','Collapse SOL price chart'):''}</div></div>
      ${home?'':'<div class="dim small">Spot on 23 Dec at 16:00 UTC</div>'}
      <div class="w-plot ${change(values)<0?'down':'up'}" role="slider" tabindex="0" aria-label="${k} in USD over ${span}" aria-valuemin="0" aria-valuemax="${last}">
        <svg viewBox="0 0 360 96" preserveAspectRatio="none" aria-hidden="true">
          <path d="M4 ${coords[0][1]}H356" stroke="var(--faint)" opacity=".6" stroke-dasharray="2 4"/>
          <path d="M${coords.join('L')}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
          <path class="w-cursor" stroke="var(--bone)" stroke-dasharray="3 3"/>
        </svg><i class="w-dot"></i>
      </div>
      <div class="w-times">${Object.keys(days).map(t=>`<button data-do="w-period" data-val="${t}" aria-pressed="${t===span}">${t}</button>`).join('')}</div>
    </section>`
  }

  function wallet(s,a) {
    if(!a.data.connected) return mainHeader(s,a)+welcome(a)
    const byAsset=s.group==='By asset', rows=holdings(a.data,byAsset), value=total(rows)
    const missing=['loading','empty','error'].includes(s.scenario)
    const desc={Solana:seen(a,units(a.data.balances.USDC,'USDC')+' available'),Phoenix:'USDC collateral',Polymarket:'pUSD balance',Meteora:'SOL / USDC pool'}
    const colors={Meteora:'#a991ff',Solana:'var(--viridian)',Polymarket:'#629dfc',Phoenix:'#ff995b',USDC:'#58aaff',SOL:'#a991ff',pUSD:'#55d8ef',JUP:'#ff995b'}
    a.on('w-group',group=>{s.group=group; s.expanded=''; a.render()})
    a.on('w-row',key=>{
      if(byAsset) return a.go('wAsset',{asset:key})
      s.expanded=key===s.expanded?'':key
      a.render()
      a.$('.w-more')?.scrollIntoView({block:'nearest'})
    })
    a.on('w-funds',key=>a.go('wAsset',{asset:key}))
    a.on('w-venue',key=>key==='Meteora'?a.go('instrument',{venue:key,symbol:'SOL'}):a.go('venue',{venue:key}))
    a.on('w-withdraw',from=>a.go('move',{from,to:'USDC'}))
    a.on('w-retry',()=>{s.scenario=null;a.render()})
    const headline=`<h1 aria-label="Portfolio value">${missing?(s.scenario==='empty'?'$0.00':'—'):seen(a,price(value))}</h1>`
    const amount=missing||a.data.hidden||s.scenario==='partial'?headline:
      B('go',headline+`<span class="row">${price(movement(a.data).change)} in 24h excluding transfers ${I('next',14)}</span>`,'w-change','balanceChange')
    const top=`<div class="w-mast">
      <div class="between">${B('profile',avatar()+'Main wallet'+I('down',16),'row w-account')}${B('go',I('history',19)+'History','row w-history-link','history','Wallet history')}</div>
      <div class="row w-balance">${amount}${eye(a)}</div>
    </div>`
    const group=`<div class="w-sticky"><div class="between"><h2>Holdings</h2>${seg(['By app','By asset'],s.group||'By app','w-group')}</div>
      ${!missing&&!a.data.hidden?`<div class="w-ribbon" aria-hidden="true">${rows.map(r=>`<i style="flex:${r.value};background:${colors[r.key]||'var(--dim)'}"></i>`).join('')}</div>`:''}</div>`
    function extra(r) {
      if(r.key==='Solana') return r.parts.map(({asset,value})=>B('w-funds',`${C(asset,24)}<span class="grow">${asset}</span><span class="mono">${seen(a,units(value/rate(asset),asset))}</span>${I('next',14)}`,'line',asset)).join('')
      if(r.key==='Meteora') return B('w-venue',`<div class="grow"><b>SOL / USDC</b><div class="dim small">${seen(a,'$52 to $68')}</div></div><span class="up">In range</span>${I('next',16)}`,'line',r.key)
      return `<div class="between small">${B('w-withdraw','Move to Solana','link',r.key)}${B('w-venue','Open '+r.key,'link',r.key)}</div>`
    }
    const body=rows.map(r=>{
      const active=s.expanded===r.key
      return `<div class="w-holding">${B('w-row',`${C(symbol(r.key),36)}<span class="grow"><b>${r.key}</b><span class="small dim">${byAsset?seen(a,units(r.value/rate(r.key),r.key)):desc[r.key]}</span></span>
          <span class="w-right"><strong class="mono">${seen(a,price(r.value))}</strong><span class="small dim">${a.data.hidden?'':`<i style="background:${colors[r.key]||'var(--dim)'}"></i>${N(r.value*100/value,1)}%`}</span></span>
          ${I(byAsset?'next':active?'up':'down',16)}`,'line',r.key)}
          ${active?`<div class="w-more">${extra(r)}</div>`:''}</div>`
    }).join('')
    const alternative=s.scenario==='loading'?`<div class="w-loading" aria-label="Loading balances"><i></i><i></i><i></i></div>`
      :s.scenario==='empty'?`<div class="w-state"><h3>No holdings yet</h3>${B('go','Receive tokens','link','receive')}</div>`
      :`<div class="w-state"><h3>Balances unavailable</h3><p>Solana didn’t return your holdings.</p>${B('w-retry','Try again','link')}</div>`
    const last=a.data.history[0]||sampleHistory[0]
    a.on('w-last',()=>a.go('wReceipt',{receipt:last}))
    const destination=last.mode==='swap'?' for '+last.to:last.mode==='move'?' to '+place(last.to):' on Solana'
    const recent=a.data.hidden?'':B('w-last',`<span class="grow"><span class="dim block">Last transaction</span>
      <b>${verb[last.mode]} ${units(last.cost,last.from)}${destination}</b></span><time class="dim">${last.time}</time>${I('next',16)}`,'line w-recent')
    return top+`<div class="scroll pad w-scroll">${plot(s,a)}${group}${missing?alternative:body+recent}</div>${missing?'':shortcuts(a)}`
  }

  function asset(s,a) {
    const locked=gate(a,'Asset')
    if(locked) return locked
    const k=s.asset, r=holdings(a.data,true).find(row=>row.key===k)
    if(!r) return H('Asset')+'<div class="w-state">No balance in this asset.</div>'
    a.on('w-spend',key=>a.go('swap',{pay:key,receive:key==='USDC'?'SOL':'USDC'}))
    a.on('w-source',venue=>{
      if(venue==='Meteora') return a.go('instrument',{venue,symbol:'SOL'})
      if(venue==='Solana') return a.go('swap',{pay:k,receive:k==='USDC'?'SOL':'USDC'})
      a.go('move',{from:venue,to:'USDC'})
    })
    const note={Solana:'Available to swap',Phoenix:'Move from collateral',Polymarket:'Move from balance',Meteora:'In the SOL / USDC pool'}
    const available=balance(a.data,k)
    const caption=k==='pUSD'?units(r.value,k)+' in Polymarket':
      k==='USDC'?units(available,k)+' available to swap':
      r.parts.length>1?N(available,6)+' of '+units(r.value/rate(k),k)+' available':units(r.value/rate(k),k)
    return head(a,k)+`<div class="scroll pad stack">
      <div class="w-summary">${C(symbol(k),48)}<h1>${seen(a,price(r.value))}</h1><span class="dim">${seen(a,caption)}</span></div>
      ${['USDC','USDT','pUSD'].includes(k)?'':plot(s,a,k)}
      <h2>Where it’s held</h2><div>${r.parts.map(({venue,value})=>B('w-source',`${C(venue,32)}<span class="grow"><b>${venue}</b><span class="small dim">${note[venue]}</span></span><span class="mono">${seen(a,price(value))}</span>${I('next',16)}`,'line',venue)).join('')}</div>
    </div>${available>0?`<div class="dock">${B('w-spend','Swap '+k,'primary',k)}</div>`:''}`
  }

  // A draft survives back navigation. Explicit entry points, e.g. a Spot buy,
  // replace an incompatible draft so a quantity never crosses currencies.
  const floor = n=>Math.floor(n*1e6+1e-8)/1e6
  const clean = str=>{
    const [int,frac]=str.replace(/[^\d.]/g,'').split('.')
    return int.replace(/^0+(?=\d)/,'').slice(0,9)+(frac==null?'':(int?'':'0')+'.'+frac.slice(0,6))
  }
  function getDraft(s,a) {
    if(s.draft) return s.draft
    const k=s.page, cached=a.drafts[k]
    const explicit = s.pay||s.receive||s.from||s.to||s.qty
    if(!explicit && cached && !s.scenario) return s.draft=cached
    const endpoints=['USDC','Phoenix','Polymarket']
    const from=k==='send'?'USDC':k==='move'?(endpoints.includes(s.from)?s.from:'USDC'):
      (Object.hasOwn(names,s.pay)?s.pay:'USDC')
    const to=k==='send'?'USDC':k==='move'?(endpoints.includes(s.to)&&s.to!==from?s.to:(from==='USDC'?'Phoenix':'USDC')):
      (Object.hasOwn(names,s.receive)&&s.receive!==from?s.receive:(from==='USDC'?'SOL':'USDC'))
    const qty=s.qty||(['pending','stale'].includes(s.scenario)?'50':'')
    return s.draft=a.drafts[k]={from,to,qty:clean(String(qty)),address:''}
  }
  function choices(d,a,mode,side) {
    const other=d[side==='from'?'to':'from']
    const keys=mode==='swap'?Object.keys(names):['USDC','Phoenix','Polymarket']
    return keys.filter(k=>k!==other&&(side==='to'||balance(a.data,k)>0))
  }
  function picker(s,a) {
    const {mode,side,draft:d}=s
    const locked=gate(a,labels[mode],true)
    if(locked) return locked
    const isMove=mode==='move',pay=side==='from'
    const options=choices(d,a,mode,side)
    const list=(needle='')=>options.filter(k=>
      [k,names[k],mints[k],place(k),unit(k)].some(word=>word?.toLowerCase().includes(needle.toLowerCase().trim()))
    ).map(k=>{
      const title=isMove?place(k):k
      const desc=isMove?unit(k):names[k]
      const amount=balance(a.data,k)
      return B('w-pick',`${C(isMove?place(k):k,34)}
        <span class="grow"><b>${title}</b><span class="small dim">${desc}</span></span>
        <span class="mono small">${amount?units(amount,k):USD(rate(k))}</span>${d[side]===k?I('check',17):''}`,'line',k)
    }).join('') || '<div class="w-state">No match. Check the name or mint.</div>'
    a.on('w-pick',k=>{
      if(pay && k!==d.from) d.qty=''
      d[side]=k
      a.back()
    })
    if(!isMove) a.after(()=>{
      const field=a.$('.w-search')
      field.oninput=()=>{a.$('.w-options').innerHTML=list(field.value)}
    })
    return H(isMove?(pay?'Move from':'Move to'):(pay?'Pay with':'Receive'))+`<div class="pad">
      ${isMove?'':`<input class="field w-search" type="search" aria-label="Search tokens" placeholder="Name, symbol or mint" autocomplete="off">`}
    </div><div class="scroll pad w-options">${list()}</div>`
  }

  // Same recipient shape as the mobile Send form (32 bytes written in base58).
  function validRecipient(address) {
    if(!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return false
    const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    let n=0n
    for(const c of address) n=n*58n+BigInt(alphabet.indexOf(c))
    return address.match(/^1*/)[0].length+(n?Math.ceil(n.toString(16).length/2):0)===32
  }
  function quote(d,mode) {
    const cost=Number(d.qty)
    const fee=mode==='swap'?cost*rate(d.from)*.003:0
    return {cost,fee,got:mode==='swap'?floor((cost*rate(d.from)-fee)/rate(d.to)):cost}
  }
  function book(a,mode,d) {
    const {cost,fee,got}=quote(d,mode)
    const update=(key,amount)=>{
      const account=cash[key]?a.data:a.data.balances
      account[cash[key]||key]=Math.max(0,Number((balance(a.data,key)+amount).toFixed(6)))
    }
    update(d.from,-cost)
    if(mode!=='send') update(d.to,got)
    const entry={mode,...d,fee,got,cost,time:'16:00',day:'Today'}
    a.data.history.unshift(entry)
    delete a.drafts[mode]
    return entry
  }
  function quoteInfo(s,d) {
    const {fee,got}=quote(d,s.page)
    if(s.page==='swap') {
      const base=rate(d.from)>rate(d.to)?d.from:d.to, counter=base===d.from?d.to:d.from
      return `${pair('Swap fee (0.30%)',USD(fee))}${pair('Minimum received',units(floor(got*.995),d.to))}
      <details class="w-detail" ${s.fees?'open':''}>
        <summary>1 ${base} = ${N(rate(base)/rate(counter),6)} ${counter} ${I('down',16)}</summary>
        ${pair('Route','Jupiter on Solana')}${pair('Price impact','0.00%')}${pair('Max slippage','0.50%')}${pair('Network fee','Sponsored')}
      </details>`
    }
    if(s.page==='move') return `${pair('Route',cash[d.from]&&cash[d.to]?'Via Solana USDC':'Direct')}${pair('Transfer fee','$0.00')}`
    return pair('Network','Solana')+pair('Network fee','Sponsored')
  }

  function composer(s,a) {
    const mode=s.page, isMove=mode==='move', send=mode==='send'
    const label=isMove?'Move between apps':send?'Send to an address':labels[mode]
    if(s.receipt) return receipt(s,a)
    const locked=gate(a,label,true)
    if(locked) return locked

    const d=getDraft(s,a)
    const available=balance(a.data,d.from)
    const stale=['stale','error'].includes(s.scenario)
    const sample='7YwwQw3kJhTEhcLy6QfEmWKakT8JTjYn9xXPYhprAZCC'
    if(s.scenario==='pending' && !s.checked) {
      if(send && !d.address) d.address=sample
      a.on('w-status',()=>{
        s.checked=true
        if(!invalid()) {s.receipt=book(a,mode,d); a.refresh()}
        else a.render()
      })
      return H(label)+`<div class="scroll w-state">${I('clock',36)}
        <h2>Waiting for confirmation</h2><strong class="mono">${units(+d.qty,d.from)}</strong>
        <p>The request may still settle. Check its status before trying again.</p>
        ${B('w-status','Check again','primary')}</div>`
    }
    function invalid() {
      if(stale) return 'Refresh quote'
      if(!+d.qty) return 'Enter an amount'
      if(+d.qty>balance(a.data,d.from)) return 'Insufficient '+unit(d.from)
      if(!quote(d,mode).got) return 'Amount too small'
      if(send&&!validRecipient(d.address)) return d.address?'Check address':'Enter a recipient'
      return ''
    }
    function finish() {
      if(invalid()||s.receipt||!a.data.connected||a.data.hidden) return
      s.receipt=book(a,mode,d)
      s.play=true
      a.refresh()
    }
    function cancel(){s.armed=false}
    a.on('w-reverse',()=>{cancel();[d.from,d.to]=[d.to,d.from];d.qty='';a.render()})
    a.on('w-choose',side=>{cancel();a.go('wPicker',{mode,draft:d,side})})
    a.on('w-arm',()=>{s.armed=!s.armed;a.render()})
    a.on('w-finish',()=>{if(s.armed)finish()})
    a.on('w-next',()=>{
      if(stale){s.scenario=null;a.render()}
      else if(send&&+d.qty>0&&+d.qty<=available) a.$('.w-address').focus()
      else a.$('.w-amount').focus()
    })
    const adapt=(name,value)=>{
      const el=a.$(name)
      el.textContent=value
      el.style.setProperty('--n',Math.max(value.length,1))
    }
    // Keep editing and pointer capture intact during scrubs and repeated key presses.
    function sync() {
      const {got,cost}=quote(d,mode)
      const reason=invalid()
      const field=a.$('.w-amount')
      if(field.value!==d.qty) field.value=d.qty
      field.style.setProperty('--n',Math.max(1,d.qty.length))
      const percent=available?Math.min(100,cost/available*100):0
      const slider=a.$('.w-slider')
      slider.value=percent
      const share=cost>available?'Over':percent>0&&percent<1?'<1%':percent<100&&percent>99?'>99%':Math.round(percent)+'%'
      slider.setAttribute('aria-valuetext',share+' of '+units(available,d.from))
      a.$('.w-scale').style.setProperty('--share',percent/100)
      a.$('.w-thumb').textContent=share
      a.$('.w-pay-value').textContent=price(cost*rate(d.from))
      a.$('.w-issue').textContent=cost>available?'Only '+units(available,d.from)+' is available.':
        (cost&&!got?'Increase the amount to receive at least 0.000001 '+unit(d.to)+'.':'')
      if(send) a.$('.w-address-error').textContent=d.address&&!validRecipient(d.address)?'Enter a valid Solana address.':''
      if(!send) {
        adapt('.w-output',N(got,6))
        a.$('.w-receive-value').textContent=price(got*rate(d.to))
      }
      a.$('.w-rates').innerHTML=quoteInfo(s,d)
      const details=a.$('.w-detail')
      if(details) details.ontoggle=()=>{s.fees=details.open}
      a.$('.w-hold').disabled=!!reason
      a.$('.w-hold').hidden=!!reason||s.armed
      a.$('.w-alt').hidden=!!reason
      a.$('.w-alt').textContent=s.armed?'Cancel confirmation':'Confirm with taps'
      a.$('.w-start').hidden=!reason
      a.$('.w-start').textContent=reason
      a.$('.w-final').hidden=!!reason||!s.armed
      const copy=mode+' '+units(cost,d.from)
      a.$('.w-final').textContent='Confirm '+copy
      a.$('.w-hold').textContent='Hold to '+copy
    }
    a.on('w-size',value=>{cancel();d.qty=String(floor(available*Number(value)/100));sync()})
    a.on('w-sample',()=>{cancel();d.address=sample;a.$('.w-address').value=d.address;sync()})
    a.on('w-key',key=>{
      cancel()
      const field=a.$('.w-amount')
      const {selectionStart:start,selectionEnd:end}=field
      const pos=key==='delete'&&start===end?Math.max(0,start-1):start
      const prefix=d.qty.slice(0,pos)+(key==='delete'?'':key)
      if(key==='.'&&(d.qty.slice(0,pos)+d.qty.slice(end)).includes('.'))return
      d.qty=clean(prefix+d.qty.slice(end))
      sync()
      field.setSelectionRange(clean(prefix).length,clean(prefix).length)
    })
    a.on('w-hide',()=>{a.$('.w-compose').classList.remove('w-editing');a.$('.w-amount').blur()})
    a.after(()=>{
      const field=a.$('.w-amount'), root=a.$('.w-compose')
      field.onfocus=()=>{root.classList.add('w-editing');field.select()}
      a.$('.w-keys').onpointerdown=e=>e.preventDefault()
      field.oninput=()=>{cancel();d.qty=clean(field.value);sync()}
      field.onkeydown=e=>{if(['Enter','Escape'].includes(e.key)){root.classList.remove('w-editing');field.blur();e.preventDefault()}}
      root.onpointerdown=e=>{
        if(!e.target.closest('.w-keys,.w-amount'))root.classList.remove('w-editing')
      }
      const slider=a.$('.w-slider')
      slider.oninput=()=>{cancel();d.qty=String(floor(available*Number(slider.value)/100));sync()}
      if(send){
        const address=a.$('.w-address')
        address.oninput=()=>{cancel();d.address=address.value.trim();sync()}
      }
      sync()
      return bindBConfirm(a.$('.w-hold'),()=>!invalid()&&!s.armed,finish)
    })
    function pick(side) {
      const k=d[side]
      const contents=`${C(isMove?place(k):k,26)}<span>${isMove?place(k):k}</span>`
      return send?`<span class="w-chip">${contents}</span>`:B('w-choose',contents+I('down',14),'w-chip',side,(side==='from'?'Pay with ':'Receive ')+(isMove?place(k):k))
    }
    const from=`<section class="w-item panel">
      <div class="between small"><strong>${isMove?'From '+unit(d.from):send?'You send':'You pay'}</strong><span class="dim">${N(available,6)} available</span></div>
      <div class="between"><input aria-label="Amount in ${unit(d.from)}" type="text" inputmode="none" placeholder="0" class="w-amount mono" autocomplete="off">${pick('from')}</div>
      <div class="dim small w-pay-value"></div>
    </section>`
    const reverse=balance(a.data,d.to)>0?B('w-reverse',I('swap',19),'w-reverse','','Reverse pair'):''
    const to=send?`<label class="w-recipient">
        <span class="between"><strong>Solana recipient</strong>${B('w-sample','Use example','link')}</span>
        <textarea class="field w-address mono" rows="2" spellcheck="false" placeholder="Paste a Solana address">${E(d.address)}</textarea>
        <span class="w-address-error small" aria-live="polite"></span>
      </label>`:`<div class="w-switch">${reverse}</div><section class="w-item panel">
        <div class="between small"><strong>${isMove?'To '+unit(d.to):'You receive'}</strong><span class="dim">${isMove?'':'Estimate'}</span></div>
        <div class="between"><output class="w-output mono"></output>${pick('to')}</div>
        <div class="dim small w-receive-value"></div>
      </section>`
    const sizing=`<div class="w-sizing"><div class="w-scale"><input type="range" class="w-slider" min="0" max="100" value="0" aria-label="Percentage of available balance"><b class="w-thumb mono"></b></div>
      <div class="w-presets">${[25,50,75,100].map(v=>B('w-size',v===100?'Max':v+'%','',v)).join('')}</div>
    </div>`
    const commit=`<div class="w-commit"><button class="primary w-hold" disabled></button>
      ${B('w-next','','primary w-start')}${B('w-finish','','primary w-final')}
      <div class="between"><span class="dim small">Simulation only</span>${B('w-arm','','link w-alt')}</div></div>`
    const keypad=`<div class="w-keys"><div class="between"><span class="dim small">Amount in ${unit(d.from)}</span>${B('w-hide','Done','link')}</div>
      <div>${['1','2','3','4','5','6','7','8','9','.','0','delete'].map(key=>B('w-key',key==='delete'?I('back'):key,'',key,key==='delete'?'Delete digit':key)).join('')}</div></div>`
    const token=['USDC','USDT'].includes(d.to)?d.from:d.to
    const context=mode==='swap'?`<div class="between w-context"><div>
      <div class="row">${C(token,22)}<b>${token}</b><span class="mono">${USD(rate(token))}</span></div>
      <span class="dim small">Spot on 23 Dec at 16:00 UTC</span></div>
      ${spark(series(token))}<div class="small">${delta(change(series(token)))} <span class="dim">24h</span></div></div>`:''
    return H(label,B('go',I('history'),'ico','history','Wallet history'))+`<div class="w-compose">
      <div class="scroll pad">${context}${from}${to}<div class="w-issue small" aria-live="polite"></div>${sizing}
      ${stale?'<div class="small w-issue">Quote expired. Refresh before confirming.</div>':''}
      <div class="w-rates"></div></div>
      ${commit}${keypad}</div>`
  }

  function receive(s,a) {
    const locked=gate(a,'Receive')
    if(locked)return locked
    const network=s.network==='EVM'?'EVM':'Solana'
    const address=addresses[network]
    a.on('w-network',value=>{s.network=value;a.render()})
    a.on('w-copy',async(_,button)=>{
      try {await navigator.clipboard.writeText(address);button.textContent='Copied sample address'}
      catch {
        const field=a.$('.w-sample-address')
        if(field){field.focus();field.select();button.textContent='Address selected. Use Copy.'}
      }
    })
    return H('Receive')+`<div class="scroll pad stack">
      ${seg(['Solana','EVM'],network,'w-network')}
      <section class="w-summary">
        <div class="row">${C(network,30)}<h2>${network} address</h2></div>
        <img class="w-qr" alt="Example ${network} QR code" src="../wallet.mock.${network}.svg">
        <input class="w-sample-address mono" readonly value="${address}" aria-label="Sample address">
        <p class="small dim">Preview only. Do not send funds.</p>
      </section>
    </div><div class="dock">${B('w-copy',I('copy',18)+'Copy sample address','primary')}</div>`
  }

  const sampleHistory=[
    {mode:'swap',from:'USDC',to:'SOL',cost:60,got:1.0032,fee:.18,time:'14:23',day:'Today'},
    {mode:'move',from:'Polymarket',to:'Phoenix',cost:100,got:100,time:'11:09',day:'Today'},
    {mode:'send',from:'USDC',to:'USDC',cost:25,got:25,address:'7YwwQw3kJhTEhcLy6QfEmWKakT8JTjYn9xXPYhprAZCC',time:'16:15',day:'Yesterday'},
    {mode:'move',from:'Phoenix',to:'USDC',cost:150,got:150,time:'12:28',day:'Yesterday'},
    {mode:'swap',from:'SOL',to:'JUP',cost:1,got:85.22,fee:.18,time:'10:40',day:'7 Dec'},
    {mode:'swap',from:'USDC',to:'SOL',cost:220,got:3.6066,fee:.66,time:'09:22',day:'1 Dec'},
    {mode:'move',from:'USDC',to:'Polymarket',cost:125,got:125,time:'17:16',day:'28 Nov'}
  ]
  const verb={swap:'Swapped',move:'Moved',send:'Sent'}
  const route=e=>e.mode==='send'?'On Solana':e.mode==='swap'?e.from+' to '+e.to:place(e.from)+' to '+place(e.to)
  function history(s,a) {
    const locked=gate(a,'Wallet history')
    if(locked) return locked
    const list=s.scenario==='empty'?[]:[...a.data.history,...sampleHistory]
    const filter=s.filter||'All'
    const entries=()=>{
      let day=''
      const html=list.map((e,index)=>{
        if(filter!=='All'&&filter!==labels[e.mode]) return ''
        if(![verb[e.mode],route(e),unit(e.from),unit(e.to)].join(' ').toLowerCase().includes((s.query||'').trim().toLowerCase())) return ''
        const heading=e.day===day?'':`<h3>${e.day}</h3>`
        day=e.day
        return heading+B('w-entry',`${C(e.mode==='send'?e.from:e.to,32)}
          <span class="grow"><b>${verb[e.mode]}</b><span class="small dim">${route(e)}</span></span>
          <span class="w-right"><strong class="mono">${seen(a,(e.mode==='send'?'−':'')+units(e.got,e.to))}</strong>
          <span class="small dim">${e.time}</span></span>${I('next',16)}`,'line',index)
      }).join('')
      return html||`<div class="w-state">${I('history',32)}<h3>${list.length?'No matching activity':'No wallet activity yet'}</h3><p>${list.length?'Try another token or category.':'Your swaps and transfers will appear here.'}</p></div>`
    }
    a.on('w-filter',value=>{s.filter=value;a.render()})
    a.on('w-entry',index=>a.go('wReceipt',{receipt:list[index]}))
    a.after(()=>{
      const input=a.$('.w-search')
      input.oninput=()=>{s.query=input.value;a.$('.w-history').innerHTML=entries()}
    })
    return head(a,'Wallet history')+`<div class="pad stack">
      <input type="search" class="field w-search" value="${E(s.query||'')}" placeholder="Search activity" aria-label="Search activity">
      ${seg(['All','Swap','Move','Send'],filter,'w-filter')}
      </div><div class="scroll pad w-history">${entries()}</div>`
  }

  function receipt(s,a) {
    const locked=gate(a,'Receipt')
    if(locked) return locked
    const e=s.receipt
    if(!e)return H('Receipt')+'<p class="pad">Receipt unavailable.</p>'
    const play=!!s.play&&!a.data.hidden, move=e.mode==='move', send=e.mode==='send'
    const title=send?'Sent on Solana':move?'Move complete':'Swap complete'
    const art=send?'USDC':e.to
    a.on('w-repeat',()=>a.go(e.mode,{pay:e.from,receive:e.to,from:e.from,to:e.to,qty:e.cost}))
    const details=[['Paid',units(e.cost,e.from)]]
    if(move) {
      details.push(['From',place(e.from)])
      if(cash[e.from]&&cash[e.to]) details.push(['Via','Solana USDC'])
      details.push(['To',place(e.to)])
    }else if(send) details.push(['To',E(e.address)])
    else details.push(['Route','Jupiter on Solana'],['Swap fee',USD(e.fee)])
    details.push(['Network fee','Sponsored'],['Date',e.day+', '+e.time+' UTC'])
    const amount=seen(a,(send?'−':'+')+units(e.got,e.to))
    const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches
    if(play) {
      s.play=false
      if(!reduce) a.after(()=>{
        // Roll each column separately. Leave the exact settled units in the DOM.
        const node=a.$('.w-result')
        for(const [i,digit] of [...node.children].entries()) {
          const end=digit.textContent
          if(!/^[1-9]$/.test(end)) continue
          digit.textContent=[0,1,2,3,4].map(n=>Math.floor(Number(end)*n/4)).join('\n')
          const anim=digit.animate([{transform:'translateY(0)'},{transform:'translateY(-80%)'}],
            {duration:400+i*28,delay:250,fill:'backwards',easing:'cubic-bezier(.23,.72,.28,1)'})
          anim.onfinish=()=>{digit.textContent=end}
        }
      })
    }
    const icon=`<div class="w-coins" aria-hidden="true">
      ${play?[-3,-2,-1,1,2,3].map(n=>`<div style="--x:${n*33}px;--delay:${Math.abs(n)*68}ms">${C(art,36)}</div>`).join(''):''}
      <span>${C(art,74)}<i>${I('check',20)}</i></span>
    </div>`
    return head(a,'Receipt')+`<div class="scroll pad stack">
      <section class="w-summary ${play?'w-play':''}">${icon}<h2>${title}</h2>
        <strong class="w-result mono" aria-label="${amount}" style="--n:${amount.length}">${[...amount].map(c=>`<span aria-hidden="true">${c}</span>`).join('')}</strong>
        <p class="dim small">Simulation only. No funds moved.</p>
      </section>
      <div class="panel w-breakdown">${details.map(([name,v])=>pair(name,seen(a,v))).join('')}</div>
    </div><div class="dock stack">${!send&&s.page==='wReceipt'&&!a.data.hidden?B('w-repeat','Start another '+e.mode,'link'):''}${B('back','Done','primary')}</div>`
  }
  window.walletViews={wallet,balanceChange,swap:composer,move:composer,send:composer,receive,history,wAsset:asset,wPicker:picker,wReceipt:receipt}
})()
