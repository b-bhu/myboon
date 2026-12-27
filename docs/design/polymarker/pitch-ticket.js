// One sheet for every contract. Cash and share quantities are integer hundredths.
const {pitchTicket, pitchPosition, pitchTicketAction, pitchTick, pickName} = (() => {
  let order,position,awaiting
  const price = (g,i,sell) => (sell ? bid(g,i) : ask(g,i))?.price
  const available = (g,i,sell) => sell ? ledger.available(g.id,i) : ledger.balance()
  const decimal = n => String(n / 100)
  const clean = text => String(text||'').replaceAll(' · ', ' ')
  const validPick = (g,i) => g && !g.displayOnly && Number.isInteger(i) && !!outcomes(g)[i]
  const reference = g => priceAvailable(g) ? usdPrice(g.asset,currentAsset(g)) : 'Unavailable'
  const matchWinner = g => g.fixture==='mersey' && g.group==='winner'
  const grouped = g => (g.eventId && civicList(g).length>1 && !g.choice.endsWith('?')) ||
    (g.seriesId && moreFor(g).list.length>1)
  function pick(g,i){
    if(g.fast) return g.asset+' '+side(g,i)
    if(grouped(g)) return side(g,i)+(g.eventId&&g.group==='date'?' by ':' on ')+clean(g.choice)
    if(!matchWinner(g)) return side(g,i)
    if(!i) return g.choice
    return g.choice === 'Draw' ? 'No draw' : 'No on '+g.choice
  }
  function meaning(g,i){
    if(g.fast) return clean(datedWindow(g))
    if(g.eventId==='midterms')return g.choice+(i?' do not control':' control')+' the incoming Senate.'
    if(grouped(g)) return g.eventId ? civicName(g)+' ('+civicGroup(g).name+')' : clean(moreFor(g).name)
    if(g.storyId || g.eventId) return clean(g.question)+' ('+clean(g.storyId?worldOf(g).name:civicName(g))+')'
    if(g.fixture){
      const line = !matchWinner(g) ? clean(g.label) : !i ? 'Match result' :
        g.choice === 'Draw' ? 'Either team wins' : (g.choice === 'Liverpool' ? 'Everton' : 'Liverpool')+' win or a draw'
      return clean(eventName(g))+' — '+line
    }
    return clean(title(g))
  }
  function timing(g,i){
    if(g.id==='launch')return 'Through '+when(closeTime(g)-1)+' UTC'
    if(!g.fast) return 'Closes '+when(closeTime(g),true)
    return priceAvailable(g) ? roundRule(g,i) : 'Reference feed unavailable'
  }
  function summary(g,i){
    return `<div><small>${pick(g,i)}</small><strong>${meaning(g,i)}</strong>
      <span class="ptContext">${timing(g,i)}</span></div>`
  }
  function conflicts(g,i){
    if(g.storyId) return worldConflict(g,i)
    if(!g.seriesId || i || moreFor(g).independent) return ''
    const e=moreFor(g)
    const clash=[...morePositions(e),...moreOrders(e)].some(h=>!h.index&&h.id!==g.id)
    return clash ? '<p class="ptHint ptWarning">You already chose Yes on a different outcome. Only one can win.</p>' : ''
  }
  function open(title,html,type){
    show(title,html)
    sheet.className = 'pitchSheet '+type
    const header = sheet.querySelector('.status')
    header.onpointerdown = e => {
      if(e.target.closest('button')) return
      const y = e.clientY
      header.setPointerCapture(e.pointerId)
      header.onpointerup = end => { if(end.clientY - y > 48) sheet.close() }
    }
  }
  const metrics = rows => '<div class="ptMetrics">'+rows.map(([name,value,tone]) =>
    `<div class="${tone || ''}"><span>${name}</span><strong>${value}</strong></div>`).join('')+'</div>'
  function pitchPosition(g,i){
    if(!validPick(g,i)) return invalidPick()
    const p = held(g,i)
    if(g.fast && closed(g)) return show('Round closed',`<p>${pick(g,i)} for ${meaning(g,i)}. Check this round for the final result.</p>`+act('returnRound:'+g.id,'View round','cta primary'))
    if(!p || closed(g)) return show('Pick unavailable','<p>Check your portfolio for the latest activity.</p>'+act('go:portfolio','Portfolio','cta'))
    const free = ledger.available(g.id,i)
    position={g,i,free,price:chance(g,i),shares:p.shares}
    const sale = ledger.quote(g,i,free,'sell')
    const value = marketValue(p)
    const locked = free < p.shares
    const cash = sale.error || sale.partial || locked ? 'Sell shares' : 'Cash out '+money(sale.cost)
    const info = locked ? qty(free)+' of '+qty(p.shares)+' shares free. Open orders lock the rest.' :
      sale.partial ? 'Only '+qty(sale.shares)+' shares can sell at current bids.' :
      sale.error ? 'Set a limit price to sell your shares.' : 'Value is estimated. Sell now for '+money(sale.cost)+' at current bids after '+money(sale.fee)+' in demo fees.'
    open(g.fixture&&['profile','portfolio'].includes(route.id)?clean(eventName(g)):'Your live pick',`
      <div class="ptPick">${matchWinner(g)?`<div><small>Match winner</small>
        <strong>${i?pick(g,i):g.label}</strong>${i?`<span class="ptContext">${meaning(g,i)}</span>`:''}</div>`:summary(g,i)}${net(value-p.cost)}</div>
      <div class="ptStats">${[['Put in',money(p.cost)],['Entry',cents(100*p.cost/p.shares)],['Now',cents(chance(g,i))],['Est. value',money(value)]].map(([k,v]) =>
        `<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
      ${stat('Payout if correct',money(p.shares))}
      <p class="ptHint">${info}</p>
      <div class="ptActions">${act('pick:'+g.id+':'+i,'Add to pick')}
        ${free ? act('sell:'+g.id+':'+i,cash,'ptPrimary') : act('viewOrders','Manage orders','ptPrimary')}</div>`,'ptPosition')
  }
  function invalidPick(){
    show('Choose an outcome','<p>This selection is unavailable. Return to the market to check the latest outcomes.</p>'+act('close','Back to market','cta primary'))
  }
  function gate(g,i,mode,keep,funding=false){
    if(mode==='buy' && g.fast && !priceAvailable(g)){
      show('Reference feed unavailable','<p>New purchases are paused until the reference price returns. You can still review the order book and manage existing shares.</p>'+act('close','Back to round','cta primary'))
      return true
    }
    const draft=keep?order:null
    return globalThis.ticketGate?.({g,i,mode,funding,amount:draft?Math.round(Number(draft.value)*100):0,
      resume:()=>{order=draft; pitchTicket(g,i,mode,!!draft)}})
  }
  function pitchTicket(g,i,mode='buy',keep=false){
    if(!validPick(g,i)) return invalidPick()
    if(g.fast && closed(g)) return roundEnded(g)
    if(closed(g)) return show('Market closed',`<p>${g.rules}</p>`)
    if(gate(g,i,mode,keep)) return
    if(!keep && g.fast) remember(g)
    const sell = mode === 'sell'
    const best = price(g,i,sell)
    const max = available(g,i,sell)
    if(!keep || !order || order.g.id!==g.id || order.mode!==mode)
      order = {g,i,mode,value:sell ? decimal(max) : '',kind:best ? 'market' : 'limit',limit:null}
    const {kind,value} = order
    const limit = kind !== 'market'
    if(limit && order.limit === null){
      const adjustment = !best ? 0 : sell ? 1 : -1
      order.limit = Math.max(1,Math.min(99,(best || chance(g,i)) + adjustment))
    }
    const tabs = ['Market','Limit']
    const choices = tabs.map(name => `<button data-action="ptKind:${name.toLowerCase()}" aria-pressed="${kind===name.toLowerCase()}" ${name==='Market'&&!best?'disabled':''}>${name}</button>`).join('')
    const quick = (sell ? [25,50,75,100] : [5,10,20,'Max']).map(n => {
      const amount = sell ? Math.floor(max*n/100) : n==='Max' ? max : n*100
      return act('ptQuick:'+amount,sell ? n===100 ? 'All' : n+'%' : n==='Max' ? n : '$'+n)
    }).join('')
    const keypad = '123456789.0'.split('').map(n=>act('ptKey:'+n,n)).join('')+
      `<button data-action="ptKey:del" aria-label="Delete digit"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M8 5h14v14H8l-6-7zM11 9l6 6m0-6-6 6"/></svg></button>`
    const switchable = !sell && g.fixture!=='mersey'
    const sideControl = switchable ? `<button data-action="ptSides" aria-label="Change outcome, currently ${pick(g,i)}" aria-expanded="false">${pick(g,i)} ${icon('down')}</button>` : `<strong>${pick(g,i)}</strong>`
    const sides = switchable ? `<div class="ptAlternatives" hidden>${outcomes(g).map((name,j)=>{
      const best=ask(g,j)
      return `<button data-action="ptSide:${j}" aria-pressed="${j===i}">${name} <b>${best?cents(best.price):'Limit'}</b></button>`
    }).join('')}</div>` : ''
    open(sell?'Sell shares':'Buy shares',`
      <div class="ptTabs">${choices}</div>
      <div class="ptSide">
        <div><small>${sell?'Selling':'You picked'}</small>${sideControl}</div>
        <div><small>${limit?'Your limit':'Best available'}</small><strong id="ptBest">${best?cents(best):'—'}</strong>
          ${g.fast?`<span data-count="${g.id}">${timeLeft(g)}</span>`:''}</div>
      </div>
      ${sides}
      <div class="ptContext">${meaning(g,i)}</div>
      ${g.fast?`<div class="ptContext">Reference <b id="ptRef">${reference(g)}</b></div>`:''}
      <details class="ptRules"><summary>${timing(g,i)} <span>Rules</span></summary>${clean(g.rules)}<br>${clean(g.source)}</details>
      ${sell?'':conflicts(g,i)}
      ${limit ? `<div class="ptStepper">
        <div><small>Limit price</small><strong>${sell?'Sell here or higher':'Buy here or lower'}</strong></div>
        <button data-action="ptStep:-1" aria-label="Decrease price">−</button>
        <label><input id="ptLimit" inputmode="none" aria-label="Price in cents" maxlength="2" autocomplete="off" value="${order.limit||''}">¢</label>
        <button data-action="ptStep:1" aria-label="Increase price">+</button></div>` : ''}
      ${ticketControls.inputs(order,max)}
      <div class="ptEntry"><label class="ptAmount"><small>${sell?'Shares to sell':'pUSD amount'}</small>
        <input id="ptAmount" inputmode="none" maxlength="10" autocomplete="off" placeholder="0" value="${value}"></label>
      <button data-action="ptPadToggle" aria-expanded="true" aria-controls="ptKeys" aria-label="Hide keypad">${icon('down')}</button></div>
      <div class="ptQuick">${quick}</div><div class="ptPad" id="ptKeys">${keypad}</div>
      <div id="ptReview" aria-live="polite"></div>
      ${ticketControls.preview()}
      <p id="ptChange" role="status" class="ptHint ptWarning" hidden></p>
      <button class="ptPrimary" data-action="ptSubmit" disabled></button>`,'ptTicket')
    for(const input of sheet.querySelectorAll('#ptAmount,#ptLimit')){
      input.onfocus=input.onclick=()=>{
        selectField(input.id==='ptLimit'?'price':'amount',true)
        input.select()
      }
    }
    ticketControls.bind(sheet,order,max,price=>{
      order.limit=price
      $('#ptLimit').value=price
      selectField('price',true)
      showKeys(false)
      update()
    },value=>{
      const hidden=$('#ptKeys').hidden
      selectField('amount',true)
      showKeys(!hidden)
      amount(value)
    },()=>showKeys(false))
    selectField('amount',!!value)
    $('#ptAmount').oninput = e => {
      order.replaceDigit=false
      amount(e.target.value.replace(',','.'))
    }
    if(limit) $('#ptLimit').oninput = e => {
      order.replaceDigit=false
      e.target.value = e.target.value.replace(/\D/g,'')
      order.limit = Number(e.target.value)
      update()
    }
    update()
  }
  function showKeys(show){
    $('#ptKeys').hidden=!show
    const btn=$('[data-action=ptPadToggle]')
    btn.setAttribute('aria-label',show?'Hide keypad':'Show keypad')
    btn.setAttribute('aria-expanded',String(show))
  }
  function selectField(field,replaceDigit){
    order.field=field
    order.replaceDigit=replaceDigit
    $('.ptAmount').classList.toggle('editing',field==='amount'&&order.kind==='limit')
    $('.ptStepper')?.classList.toggle('editing',field==='price')
    const dot=$('[data-action="ptKey:."]')
    dot.disabled=field==='price'
    showKeys(true)
  }
  function keypress(key){
    const price=order.field==='price'
    const prev=price?$('#ptLimit').value:order.value
    if(price&&key==='.')return
    const next=key==='del'?prev.slice(0,-1):(order.replaceDigit?'':prev)+key
    order.replaceDigit=false
    if(!price)return amount(next)
    if(!/^\d{0,2}$/.test(next))return
    $('#ptLimit').value=next
    order.limit=Number(next)
    update()
  }
  function amount(value){
    if(/^\d{0,7}(\.\d{0,2})?$/.test(value)) order.value = value.startsWith('.') ? '0'+value : value
    $('#ptAmount').value = order.value
    update()
  }
  function guidance(q){
    if(q.resting) return (q.mode==='sell'?'Shares locked':'Funds reserved')+' until a fill, cancellation or market close. A partial fill cancels the rest.'
    if(q.partial) return 'Partial fill. The remainder cancels. '+(q.mode==='sell'
      ? 'You keep '+qty(q.amount-q.shares)+' shares.' : money(q.unspent)+' stays in your balance.')
    return ''
  }
  function update(){
    const {g,i,mode,value,kind,limit} = order
    const sell = mode==='sell'
    order.best = price(g,i,sell)
    order.stale = false
    $('#ptChange').hidden = true
    if(g.fast) order.quotedAt = fastNow()
    if(kind==='market') $('#ptBest').textContent = order.best ? cents(order.best) : '—'
    if(kind!=='market'){
      $('#ptBest').textContent = limit ? cents(limit) : '—'
      $('[data-action="ptStep:-1"]').disabled = limit<=1
      $('[data-action="ptStep:1"]').disabled = limit>=99
    }
    const q = ledger.quote(g,i,Math.round(Number(value)*100),mode,limit)
    ticketControls.refresh(sheet,order,q)
    order.quote = q
    const valid = !q.error
    const max = available(g,i,sell)
    const noGain = valid && !sell && q.profit<=0
    const hint = !valid ? Number(value) ? q.error : sell ? qty(max)+' shares free' : money(max)+' available in demo funds' :
      noGain ? 'No upside after fees at this price. Try a lower limit or change your amount.' : guidance(q)
    const fee = valid ? q.feeBps ? money(q.fee)+' demo fee included ('+q.feeBps/100+'%)' : 'No demo fee' : ''
    const rows = sell ? [
      ['Shares to sell',valid?qty(q.shares):'—'],
      [q.resting?'Limit price':'Average price',valid?cents(q.average):'—'],
      [q.resting?'Receive if filled':'You receive',valid?money(q.cost):'—'],
      ['Profit or loss',valid?net(q.profit):'—']
    ] : [
      [q.resting?'Reserved':'You pay',valid?money(q.cost):'—'],
      [q.resting?'Limit price':'Average price',valid?cents(q.average):'—'],
      [q.resting?'Payout if filled and right':'Payout if right',valid?money(q.payout):'—'],
      ['Net profit if right',valid?(q.profit>0?'+'+money(q.profit):money(q.profit)):'—',noGain?'ptWarning':valid?'up':''],
      ['Maximum loss',valid?money(q.cost):'—']
    ]
    $('#ptReview').innerHTML = metrics(rows)+
      (hint?`<p class="ptHint ${Number(value)?'ptWarning':''}">${hint}</p>`:'')+
      (valid?`<p class="ptHint">${sell?'':qty(q.shares)+' shares. '}${fee}</p>`:'')
    const button = $('[data-action="ptSubmit"]')
    holdConfirm.clear(button)
    order.overBudget = !sell && Math.round(Number(value)*100)>max
    button.disabled = noGain || (!valid && !order.overBudget)
    if(noGain){
      button.textContent='No net gain'
      return
    }
    if(order.overBudget){
      button.textContent='Add demo funds'
      return
    }
    const action = kind==='limit' ? (sell?'Limit sell ':'Limit buy ') : sell?'Sell ':'Buy '
    const name = g.fixture==='mersey'&&side(g,0)==='Yes'&&!matchWinner(g)?pick(g,i)+' on '+clean(g.label):pick(g,i)
    button.textContent = valid && sell
      ? action+qty(q.shares)+' '+name+' shares'
      : action+name+(valid?' for '+money(q.cost).replace(/\.00$/,''):'')
    if(valid){
      const reviewed=order
      holdConfirm.bind(button,button.textContent,()=>{
        // Quotes are single-use. A new price or a changed draft needs a new hold.
        if(order!==reviewed||order.quote!==q||order.stale)return
        submit(button)
      })
    }
  }
  // Keep the reviewed quote fixed until the user explicitly accepts new terms.
  function pitchTick(){
    if(!sheet.open || !sheet.classList.contains('pitchSheet')) return false
    if(sheet.classList.contains('ptPosition')){
      const {g,i,price,free,shares}=position
      if(g.fast && (closed(g)||price!==chance(g,i)||ledger.available(g.id,i)!==free||held(g,i)?.shares!==shares))
        pitchPosition(g,i)
      return true
    }
    if(!order?.g.fast || !sheet.classList.contains('ptTicket')) return true
    const {g,i,mode,quote:q,kind}=order
    if(closed(g)){roundEnded(g);return true}
    $('#ptRef').textContent=reference(g)
    const sides=$('.ptAlternatives')
    if(sides && !sides.hidden) sides.querySelectorAll('b').forEach((cell,j)=>{
      const offer=ask(g,j)
      cell.textContent=offer?cents(offer.price):'Limit'
    })
    const best=price(g,i,mode==='sell')
    if(!q || q.error){
      ticketControls.refresh(sheet,order,q)
      if(kind==='market') $('#ptBest').textContent=best?cents(best):'—'
      return true
    }
    if(order.stale) return true
    const current=ledger.quote(g,i,q.amount,mode,q.limit)
    const expired=fastNow()-order.quotedAt>=15000
    if(expired || current.error || Object.keys(q).some(k=>current[k]!==q[k]) || (!q.resting && best!==order.best)){
      order.stale=true
      const note=$('#ptChange')
      note.textContent=expired?'Quote expired. Review the latest price.':current.error||'Price changed. Review a new quote.'
      note.hidden=false
      const button=$('[data-action="ptSubmit"]')
      holdConfirm.clear(button)
      button.textContent='Refresh quote'
    }
    return true
  }
  function submit(button){
    const {g,i,mode,quote} = order
    if(!validPick(g,i)) return invalidPick()
    if(g.fast && closed(g)) return roundEnded(g)
    if(gate(g,i,mode,true,order.overBudget)) return
    if(order.overBudget) return show('Insufficient balance','<p>Deposit funds and review a fresh quote.</p>'+act('cash:deposit','Deposit','cta primary'))
    if(order.stale) return update()
    if(!quote || quote.error || (mode==='buy' && quote.profit<=0)) return
    button.disabled = true
    order.quote = null
    const scenario = demoClock.execution
    if(scenario){
      delete demoClock.execution
      saveClock()
    }
    if(scenario==='fail'){
      return open('Order rejected',`<div class="ptPick">${summary(g,i)}</div>
        <p>Nothing was filled or reserved. Check a new quote before trying again.</p>`+
        act('ptRefresh','Review new quote','ptPrimary'),'ptReceipt')
    }
    const receipt = ledger.execute(quote)
    if(receipt.error && g.fast && closed(g)) return roundEnded(g)
    if(receipt.error) return show('Review again',`<p>${receipt.error}</p>`+act('ptRefresh','Update quote','cta'))
    snapshot()
    render()
    // Simulate a delayed or lost acknowledgement, never a second execution.
    // The submitted order is already recoverable in History even after reload.
    if(scenario==='delay'||scenario==='unknown'){
      awaiting = receipt
      open(scenario==='delay'?'Waiting for confirmation':'Confirmation interrupted',
        progressRail(1)+`<div class="ptPick">${summary(g,i)}</div><p role="status">Order #${receipt.key} was submitted. Check its status before placing another order. You can close this sheet and find the result in History.</p>`+
        act('ptStatus:'+receipt.key,'Check order status','ptPrimary'),'ptPending')
      if(scenario==='delay') setTimeout(()=>{
        if(sheet.open && sheet.classList.contains('ptPending') && awaiting===receipt) checkStatus(receipt.key)
      },2200)
      return
    }
    confirmOrder(g,i,receipt)
  }
  function checkStatus(key){
    if(!awaiting || awaiting.key!==key) return
    const receipt=awaiting
    awaiting=null
    const row=ledger.history().find(h=>h.key===key)
    if(!row || row.status!==receipt.status) return open('Order updated',
      '<p>Check History for the latest status of order #'+key+'.</p>'+act('activity','View history','ptPrimary'),'ptReceipt')
    confirmOrder(get(receipt.id),receipt.index,receipt)
  }
  function confirmOrder(g,i,receipt){
    const pending = receipt.status==='open'
    const sell = receipt.mode==='sell'
    const title = pending ? 'Limit order placed' : receipt.partial ? 'Partial fill' : sell ? 'Shares sold' : 'Shares bought'
    const destination = pending ? act('viewOrders','Manage orders') : held(g,i) ? act('ptPick','Your pick') : act('go:portfolio','Portfolio')
    const total = pending && sell ? 'Shares locked' : pending ? 'Amount reserved' : sell ? 'You received' : 'You paid'
    const track = g.seriesId?'mTrack':g.storyId?'wTrack':g.eventId?'trackCivic':g.fast?'returnRound':null
    open(title,`<div class="ptPick">${summary(g,i)}</div>`+
      metrics([[total,pending&&sell?qty(receipt.shares):money(receipt.cost)],
        [pending?'Limit price':'Average price',cents(receipt.average)],
        [pending&&sell?'Estimated proceeds':'Shares',pending&&sell?money(receipt.cost):qty(receipt.shares)],
        [pending?'Estimated fee':'Fee included',money(receipt.fee)],
        ...(!pending&&sell?[['Net profit or loss',net(receipt.profit)]]:[]),
        ['Available balance',money(ledger.balance())]])+
      `<p class="ptHint">Demo order #${receipt.key}. ${guidance(receipt)} No real money moved.</p>
        ${track?act(track+':'+g.id,g.fast?'View round':'Track &amp; settle','ptTrack'):''}
        <div class="ptActions">${destination}${act('close','Done','ptPrimary')}</div>`,'ptReceipt')
  }
  function pitchTicketAction(action,id,index,b){
    switch(action){
      case 'ptSides': {
        const list=$('.ptAlternatives')
        list.hidden=!list.hidden
        b.setAttribute('aria-expanded',String(!list.hidden))
        if(!list.hidden) pitchTick()
        break
      }
      case 'ptSide': {
        order.i=+id
        order.limit=null
        if(!ask(order.g,order.i)) order.kind='limit'
        pitchTicket(order.g,order.i,order.mode,true)
        break
      }
      case 'ptKind':
        if(id===order.kind || !['market','limit'].includes(id)) break
        order.kind=id
        order.limit=null
        pitchTicket(order.g,order.i,order.mode,true)
        break
      case 'ptQuick': selectField('amount',true); amount(decimal(Number(id))); break
      case 'ptKey': keypress(id); break
      case 'ptPadToggle': showKeys($('#ptKeys').hidden); break
      case 'ptStep':
        selectField('price',true)
        order.limit=Math.max(1,Math.min(99,order.limit+Number(id)))
        $('#ptLimit').value=order.limit
        update()
        break
      case 'ptRefresh': pitchTicket(order.g,order.i,order.mode,true); break
      case 'ptStatus': checkStatus(id); break
      case 'ptSubmit': if(order.stale||order.overBudget)submit(b); break
      case 'ptPick': pitchPosition(order.g,order.i); break
      default:return false
    }
    return true
  }
  return {pitchTicket,pitchPosition,pitchTicketAction,pitchTick,pickName:pick}
})()
