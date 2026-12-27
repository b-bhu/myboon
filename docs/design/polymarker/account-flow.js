// Offline journeys. Access, attempts and failures live with the visit simulator.
// Only the ledger can change available cash, record a transfer or credit an award.
const accountFlow=(()=>{
  const access=()=>demoClock.access||'ready'
  const signedOut=()=>access()==='guest'
  const labels={ready:'Ready to trade',guest:'Signed out',setup:'Wallet setup needed',exit:'Close only'}
  const failures={setup:'Wallet setup',transfer:'Transfer',collect:'Collection'}
  const transfers=()=>demoClock.transfers||[]
  const pending=()=>transfers().find(t=>t.status==='pending')
  const verb=t=>t.withdraw?'Withdrawal':'Deposit'
  const title=t=>verb(t)+' '+t.status
  const primary=(key,label)=>act(key,label,'cta primary')
  const option=(key,label)=>act(key,label+icon('next'),'option')
  const settingsButton=()=>option('afSettings','Account simulator')
  const deposit=(resume,amount)=>cashSheet(false,resume,amount)
  function signedOutProfile(){
    return '<section class="pfPage"><div class="pfEmpty"><h2>Your prediction account</h2><p>Sign in to view your balance, positions and trade history.</p>'+
      act('afEnable','Sign in'+icon('next'))+'</div></section>'
  }
  function persist(){
    saveClock()
    render()
  }
  function failNext(type){
    if(demoClock.failNext!==type)return false
    delete demoClock.failNext
    saveClock()
    return true
  }
  function settings(restore=false){
    const top=restore?sheet.scrollTop:0
    const choices=(items,field,active)=>Object.entries(items).map(([key,label])=>
      act(field+':'+key,label+(active===key?icon('check'):''),'option'+(active===key?' active':''))).join('')
    show('Account simulator','<p>Rehearse a different account state. Your demo holdings stay on this device.</p>'+
      '<h3>Trading access</h3>'+choices(labels,'afAccess',access())+
      '<h3>Future payouts</h3>'+choices({auto:'Automatic credit',manual:'Collect from Profile'},'afPayout',demoClock.manualCollect?'manual':'auto')+
      '<h3>Fail one attempt</h3>'+choices({none:'No failure',...failures},'afFail',demoClock.failNext||'none')+
      '<p>Select wallet setup with “Signed out” or “Wallet setup needed”. Collection applies to payouts ready to collect.</p>'+
      primary('close','Done'))
    sheet.scrollTop=top
  }
  function gate(resume,mode='buy'){
    const state=access()
    if(state==='ready'||(state==='exit'&&['sell','withdraw','collect','cancel'].includes(mode)))return true
    if(state==='exit'){
      show('New trades unavailable','<p>This account can sell existing shares, cancel orders, collect payouts and withdraw available funds. New buys and deposits are unavailable.</p>'+primary('go:profile','View account')+act('close','Keep browsing','text'))
      return false
    }
    const guest=state==='guest'
    show(guest?'Sign in to MyBoon':'Enable predictions',guest?
      '<p>Browse markets anytime. Sign in to use your wallet, trade and track your positions. This demo won’t ask for credentials.</p>'+primary('afContinue','Simulate sign in'):
      '<p>Set up the prediction wallet on your MyBoon account and approve trading in pUSD. This simulation never connects a real wallet.</p>'+
      stat('Network','Polygon')+stat('Setup charge','None in demo')+primary('afContinue','Enable trading'))
    const next=()=>{
      if(!gate(resume,mode))return
      if(resume)resume()
      else sheet.close()
    }
    const proceed=()=>{
      if(guest){
        demoClock.access='setup'
        persist()
        return next()
      }
      if(failNext('setup')){
        show('Wallet setup failed','<p>Your balance is unchanged. No trade was sent. Retry setup on this account.</p>'+primary('afRetrySetup','Try again'))
        sheet.querySelector('[data-action=afRetrySetup]').onclick=next
        return
      }
      demoClock.access='ready'
      persist()
      next()
    }
    const enable=sheet.querySelector('[data-action=afContinue]')
    if(guest)enable.onclick=proceed
    else holdConfirm.bind(enable,'Enable trading',proceed)
    return false
  }
  function banner(){
    const claims=ledger.claims()
    const item=pending()||transfers().find(t=>t.status==='failed'&&!t.dismissed)
    const row=(action,name,value)=>act(action,'<span>'+name+'</span><strong>'+value+'</strong>'+icon('next'),'afNotice')
    return (access()==='ready'?'':row('afEnable',labels[access()],access()==='exit'?'Details':'Continue'))+
      (item?row('afTransfer:'+item.key,title(item),money(item.cents)):'')+
      (claims.length?row('afClaims','Ready to collect',money(totalOf(claims,'cost'))):'')
  }
  function routeSummary(withdraw){
    const a='MyBoon demo wallet',b='Polymarket'
    return stat('From',withdraw?b:a)+stat('To',withdraw?a:b)+stat('Network','Polygon')
  }
  function review(cents,withdraw,resume,retry){
    const available=ledger.balance()
    show('Review '+(withdraw?'withdrawal':'deposit'),routeSummary(withdraw)+
      stat('Amount in pUSD',money(cents))+stat('Demo fees',money(0))+
      stat('Available after confirmation',money(available+(withdraw?-cents:cents)))+
      '<p>Funds move only after confirmation. This demo uses a simulated wallet.</p>'+
      primary('afConfirm',(withdraw?'Withdraw ':'Deposit ')+money(cents))+act('afEdit','Edit amount','text'))
    sheet.querySelector('[data-action=afEdit]').onclick=()=>cashSheet(withdraw,resume)
    const confirm=sheet.querySelector('[data-action=afConfirm]')
    holdConfirm.bind(confirm,confirm.textContent,()=>{
      if(!gate(()=>review(cents,withdraw,resume,retry),withdraw?'withdraw':'deposit'))return
      if(pending())return transferDetail(pending().key,resume)
      const key='funds-'+(transfers().length+1)
      const t={key,cents,withdraw,status:'pending',time:now(),tradeCount:ledger.history().length,after:ledger.activity().length}
      if(retry){retry.dismissed=true;retry.retryKey=key}
      demoClock.transfers=[t,...transfers()]
      persist()
      transferDetail(key,resume)
    })
  }
  function checkTransfer(t,resume){
    if(t.status!=='pending')return transferDetail(t.key,resume)
    const result=failNext('transfer')?{error:'The simulated wallet declined the request.'}:
      ledger.transfer(t.cents,t.withdraw,t.key)
    t.status=result.error?'failed':'completed'
    t.error=result.error
    persist()
    transferDetail(t.key,resume)
  }
  function transferDetail(key,resume){
    const t=transfers().find(row=>row.key===key)
    if(!t)return show('Transfer unavailable','<p>Check your account history.</p>')
    const waiting=t.status==='pending',failed=t.status==='failed'
    const detail=waiting?'Check status to simulate the wallet response. Until then, available funds stay unchanged. You can also return from Profile.':
      failed?t.error+' No funds moved.':(t.withdraw?'Your demo wallet received ':'Your Polymarket account received ')+money(t.cents)+'.'
    const button=waiting?primary('afCheck','Check status'):failed?
      t.retryKey?option('afTransfer:'+t.retryKey,'View retry'):primary('afRetry','Retry '+verb(t).toLowerCase()):
      resume?primary('afResume','Return to order'):primary('close','Done')
    show(title(t),progressRail(waiting?1:failed?0:3)+'<p>'+detail+'</p>'+stat('Amount in pUSD',money(t.cents))+routeSummary(t.withdraw)+
      stat('Requested',when(t.time,true))+stat('Available now',money(ledger.balance()))+button+
      (failed&&!t.dismissed?act('afDismiss:'+key,'Dismiss from Profile','text'):''))
    if(waiting)sheet.querySelector('[data-action=afCheck]').onclick=()=>checkTransfer(t,resume)
    else if(failed&&!t.retryKey)sheet.querySelector('[data-action=afRetry]').onclick=()=>{
      if(t.withdraw&&t.cents>ledger.balance())return cashSheet(true,resume)
      review(t.cents,t.withdraw,resume,t)
    }
    else if(!failed&&resume)sheet.querySelector('[data-action=afResume]').onclick=resume
  }
  function activity(){
    const rows=ledger.activity()
    // Retain failed attempts in chronological order, including after a successful retry.
    const count=rows.length
    for(const t of transfers().slice().reverse()){
      if(t.status!=='completed')rows.splice(Math.max(0,count-(t.after||0)),0,t)
    }
    return rows
  }
  function transferRow(t){
    const status=t.status||'completed'
    const signed=status==='completed'?(t.withdraw?'−':'+'):''
    return act('afTransfer:'+t.key,'<span class="pfName"><strong>'+verb(t)+'</strong><small>'+when(t.time)+' / '+status+'</small></span><span class="pfValue">'+signed+money(t.cents)+'</span>'+icon('next'),'pfMain pfTransfer')
  }
  function listClaims(){
    const claims=ledger.claims()
    if(claims.length===1)return claim(claims[0].key)
    show('Ready to collect',stat('Available payouts',money(totalOf(claims,'cost')))+
      claims.map(h=>act('afClaim:'+h.key,'<span>'+eventName(get(h.id))+'<small>'+watchSide(get(h.id),h.index)+'</small></span><b>'+money(h.cost)+'</b>'+icon('next'),'option afAward')).join(''))
  }
  function claim(key){
    const h=ledger.claims().find(row=>String(row.key)===String(key))
    if(!h)return show('Payout unavailable','<p>This payout is no longer waiting. Check History for its status.</p>'+option('activity','View history'))
    const g=get(h.id)
    const summary='<h3>'+eventName(g)+'</h3><p>'+watchSide(g,h.index)+'</p>'+stat('Shares',qty(h.shares))+
      stat(h.split?'Split payout':'Payout',money(h.cost))+stat('Net result',net(h.profit))
    show('Ready to collect',summary+'<p>Already included in account value. Collect to make these funds available for trading or withdrawal.</p>'+primary('afCollect','Collect '+money(h.cost)))
    const collect=sheet.querySelector('[data-action=afCollect]')
    holdConfirm.bind(collect,collect.textContent,()=>{
      if(!gate(()=>claim(key),'collect'))return
      const result=failNext('collect')?{error:'The simulated wallet could not complete collection.'}:ledger.collect(h.key)
      persist()
      if(result.error)return show('Collection failed','<p>'+result.error+' Check the payout before trying again.</p>'+primary('afClaim:'+key,'Review and retry'))
      show('Payout credited',summary+stat('Available now',money(ledger.balance()))+
        (ledger.claims().length?option('afClaims','Other payouts'):'')+primary('close','Done'))
    })
  }
  function action(a,id){
    switch(a){
      case 'afSettings':settings();break
      case 'afAccess':demoClock.access=id;persist();settings(true);break
      case 'afPayout':demoClock.manualCollect=id==='manual';persist();settings(true);break
      case 'afFail':demoClock.failNext=id;persist();settings(true);break
      case 'afEnable':gate();break
      case 'afTransfer':transferDetail(id);break
      case 'afDismiss':{
        const t=transfers().find(row=>row.key===id)
        if(t)t.dismissed=true
        persist()
        sheet.close()
        break
      }
      case 'afClaims':listClaims();break
      case 'afClaim':claim(id);break
      default:return false
    }
    return true
  }
  return {action,gate,banner,activity,transferRow,transferDetail,settingsButton,pending,review,deposit,signedOut,signedOutProfile}
})()
