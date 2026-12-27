// A receipt belongs to an execution, even if several fills now share a position.
// History is newest-first and append-only. Ordinals also distinguish identical
// purchases made during the same simulated minute in older, unkeyed ledgers.
const receipts=(()=>{
  const name=h=>({open:'Order placed',cancelled:'Order cancelled',expired:'Order expired',
    partial:'Partial fill',redeemable:'Ready to collect',won:h.split?'Split payout':'Payout credited',
    lost:'Settled without a payout'})[h.status]||(h.mode==='sell'?'Shares sold':'Order filled')
  const link=h=>act('watchOpen:'+h.id+':'+h.index,'View market'+icon('next'),'option')
  const claim=h=>h.status==='redeemable'?act('afClaim:'+h.key,'Collect '+money(h.cost)+icon('next'),'option'):''
  const same=(h,r)=>h.id===r.id&&h.index===r.index&&h.mode===r.mode&&h.status===r.status&&
    h.time===r.time&&h.cost===r.cost&&h.shares===r.shares&&h.key===(r.orderKey??r.key)
  function actionFor(row){
    const log=ledger.history()
    const i=log.findIndex(h=>same(h,row))
    return i<0?'watchOpen:'+row.id+':'+row.index:'receipt:'+(log.length-i)
  }
  // History is newest first. Keep a placement inside its terminal receipt.
  // Count only trades for ordinal links; deposits and withdrawals have their own IDs.
  function grouped(rows){
    let ordinal=rows.filter(r=>r.tradeCount==null).length
    const final=new Set(),out=[]
    for(const h of rows){
      if(h.tradeCount!=null){out.push(h);continue}
      const n=ordinal--
      const id=h.key&&[h.id,h.index,h.mode,h.key].join('/')
      if(id&&h.status==='open'&&final.has(id))continue
      if(id&&h.status!=='open')final.add(id)
      out.push({...h,ordinal:n})
    }
    return out
  }
  // Settlement is for the whole remaining position. Follow the inventory only
  // until it reaches zero. A later purchase starts a new, unrelated position.
  function positionPath(h,history){
    let shares=0
    const path=[]
    for(let i=history.length-1;i>=0;i--){
      const r=history[i]
      if(r.id!==h.id||r.index!==h.index)continue
      if(r.mode==='settle'){
        if(shares===r.shares&&(r===h||path.includes(h)))return [...path,r]
        shares=0
        path.length=0
      }else if(isFill(r)){
        shares+=r.mode==='buy'?r.shares:-r.shares
        path.push(r)
        if(shares===0)path.length=0
      }
    }
    return []
  }
  const freeShares=h=>h.freeShares??(h.status==='partial'&&h.amount?h.amount-h.shares:0)
  // BTimeline uses a single expanded step and keeps every receipt in the same tray.
  function timeline(h,history,related){
    const settled=h.mode==='settle'
    const path=positionPath(related.find(isFill)||h,history)
    const steps=[]
    function add(row,title,body,link=true,time=row.time){
      const ordinal=history.length-history.indexOf(row)
      const jump=link&&row!==h&&ordinal>0?
        act('receipt:'+ordinal,'Receipt #'+ordinal+icon('next'),'rcJump'):''
      steps.push({title,body,jump,time})
    }
    for(const row of settled?path:related){
      const sell=row.mode==='sell'
      if(row.status==='open'){
        add(row,'Order placed',(sell?qty(row.shares)+' shares locked':money(row.cost)+' reserved')+' at '+row.limit+'¢.')
      }else if(isFill(row)){
        // A crossing order has a single execution timestamp. Its recorded
        // request is the spending cap or requested share count, not a hold.
        if(!settled&&related.length===1&&row.amount){
          const request=sell?'Sell '+qty(row.amount)+' shares':'Spend up to '+money(row.amount)
          add(row,row.limit?'Limit order':'Market order',request+(row.limit?' at '+row.limit+'¢ or better.':'.'),false)
        }
        const trade=sell?'Sold':'Bought'
        const value=money(row.cost)+(sell?' received':' paid')
        const text=trade+' '+qty(row.shares)+' shares. '+value+' including '+money(row.fee||0)+' in fees.'
        add(row,settled?trade+' '+qty(row.shares)+' shares':name(row),text)
        if(!settled&&sell&&freeShares(row)>0)
          add(row,'Shares available',qty(freeShares(row))+' unsold shares remain available.',false)
        if(!settled&&!sell&&row.released>0)
          add(row,row.reserved?'Funds released':'Unspent balance',
            money(row.released)+(row.reserved?' returned to your balance.':' stayed in your balance.'),false)
      }else if(row.status==='cancelled'||row.status==='expired'){
        add(row,name(row),row.status==='expired'?'Trading closed before the order filled.':'The unfilled order was cancelled.')
        add(row,sell?'Shares unlocked':'Funds released',sell?qty(row.shares)+' shares unlocked.':money(row.cost)+' returned to your balance.',false)
      }
    }
    if(path.length){
      const payout=path.at(-1)
      const units=qty(payout.shares)+' shares'
      if(!settled)add(payout,'Position settled',units+' settled across this outcome. Open the position receipt for the total payout.')
      else{
        add(h,h.collectedAt?'Ready to collect':name(h),units+' settled for '+money(h.cost)+' in total.')
        if(h.collectedAt)add(h,'Payout collected',money(h.cost)+' credited to your balance.',false,h.collectedAt)
      }
    }
    if(steps.length<2)return ''
    const heading=settled?'Position activity':'Order activity'
    return '<section class="rcTimeline"><h3>'+heading+'</h3>'+steps.map(({title,body,jump,time},i)=>
      '<article><button data-action="rcStage:'+i+'" aria-expanded="false" aria-controls="rcStep'+i+'">'+
      '<time datetime="'+new Date(time).toISOString()+'">'+when(time)+'<br>'+timeUTC(time)+'</time><i aria-hidden="true"></i>'+
      '<span>'+title+'</span>'+icon('down')+'</button>'+
      '<div id="rcStep'+i+'" inert><div><p>'+body+'</p>'+jump+'</div></div></article>'
    ).join('')+'<small>Times in UTC</small></section>'
  }
  function view(h,ordinal,history){
    h=history[history.length-Number(ordinal)]||h
    const g=get(h.id),sell=h.mode==='sell',fill=isFill(h),paid=h.mode==='settle'
    const related=h.key&&!paid?history.filter(r=>r.key===h.key&&r.mode===h.mode&&r.id===h.id&&r.index===h.index).reverse():[h]
    const live=h.status==='open'&&ledger.orders().some(o=>o.key===h.key)
    const end=related.find(r=>r.status!=='open')
    const opening=related.find(r=>r.status==='open')
    const released=h.released??(fill&&!sell&&h.amount?h.amount-h.cost:0)
    const average=h.average??((h.cost+(sell?1:-1)*(h.fee||0))*100/h.shares)
    const total=paid?h.status==='redeemable'?'Ready to collect':'Payout':fill?sell?'You received':'You paid':
      h.status==='open'?sell?'Shares locked at placement':'Reserved at placement':sell?'Shares released':'Released'
    const scheduled=h.limit?(h.stop?'Stop sell':sell?'Limit sell':'Limit buy'):sell?'Market sell':'Market buy'
    const detail=paid?
      stat('Result',h.split?'Split at '+h.rate+'¢':side(g,h.index)+(h.status==='lost'?' lost':' won'))+
      stat('Cost of settled shares',money(h.cost-h.profit))+stat('Net result',net(h.profit))+
      (h.collectedAt?stat('Collected',when(h.collectedAt,true)):''):
      stat('Order',scheduled+(h.limit?' at '+h.limit+'¢':''))+
      (opening&&fill&&!sell?stat('Originally reserved',money(opening.cost)):'')+
      (fill?stat('Average execution price',cents(average))+stat('Fee included',money(h.fee||0))+
       (sell?stat('Realized profit or loss',net(h.profit)):'')+
       (released>0?stat(opening?'Released to balance':'Unspent',money(released)):'')+
       (sell&&freeShares(h)>0?stat('Unsold shares',qty(freeShares(h))):''):'')
    const next=live?act('viewOrders','Manage order'+icon('next'),'option'):''
    const position=held(g,h.index)&&!closed(g)?act('dtPosition:'+g.id+':'+h.index,'Manage total position'+icon('next'),'option'):''
    return `<section class="rcDetail"><div class="pfMain">${profileMarket(h)}</div>
      <small>${when(h.time,true)}</small>
      <button class="rcTotal" data-action="receiptFold" aria-label="Toggle receipt breakdown" aria-expanded="true" aria-controls="rcParts">
        <span><small>${total}</small><strong>${sell&&!fill?qty(h.shares):money(h.cost)}</strong></span>${icon('down')}
      </button>
      <div id="rcParts"><div><article>
      ${sell&&!fill?'':stat(paid?'Settled shares':fill?'Filled shares':'Shares',qty(h.shares))}${detail}
      ${h.status==='open'&&end?stat('Final status',name(end)):''}
      ${h.status==='partial'?'<p>Only the filled portion was executed. No remaining order is open.</p>':''}
      ${ordinal?'<small>MyBoon demo receipt #'+ordinal+'</small>':''}
      </article></div></div>
      ${claim(h)}${next}${timeline(h,history,related)}${position}${link(h)}</section>`
  }
  function open(ordinal,fallback){
    const log=ledger.history()
    const h=log[log.length-Number(ordinal)]||fallback&&log.find(r=>same(r,fallback))
    if(!h)return show('Receipt unavailable','<p>Open your full history to find this trade.</p>'+act('activity','History','option'))
    show(name(h),view(h,ordinal,log))
  }
  function settled(g,x){
    const due=totalOf(x.rows.filter(h=>h.status==='redeemable'),'cost')
    const lines=x.rows.map(r=>act(actionFor(r),'<span>'+watchSide(get(r.id),r.index)+'</span><b>'+
      (r.status==='lost'?'Lost':money(r.cost))+'</b>'+icon('next'),'option rcLine')).join('')
    show('Settlement receipt','<h3>'+watchName(g)+(g.fast?' '+windowLabel(g):'')+'</h3>'+lines+
      (due?stat('Ready to collect',money(due)):'')+
      (x.cost>due||!due?stat('Payout credited',money(x.cost-due)):'')+
      stat('Net on settled shares',net(x.profit))+x.rows.map(claim).join('')+
      link(x)+act('activity','Full history'+icon('next'),'option'))
  }
  function action(a,id){
    if(a==='rcStage'){
      for(const button of sheet.querySelectorAll('.rcTimeline article>button')){
        const on=button.dataset.action==='rcStage:'+id&&button.getAttribute('aria-expanded')!=='true'
        button.setAttribute('aria-expanded',String(on))
        button.nextElementSibling.inert=!on
      }
      return true
    }
    if(a==='receiptFold'){
      const parts=$('#rcParts')
      parts.inert=!parts.inert
      $('[data-action=receiptFold]').setAttribute('aria-expanded',String(!parts.inert))
      return true
    }
    if(a!=='receipt')return false
    open(+id)
    return true
  }
  return {actionFor,view,open,settled,action,grouped}
})()

// Simulated feed loss never changes the trade or rolls a draft to another round.
// Adapt the component catalog's BProgress to confirmed stages only.
function progressRail(step){
  return '<div class="rcProgress" aria-hidden="true">'+[0,1,2].map(n=>'<i class="'+(n<step?'passed':n===step?'current':'')+'"></i>').join('')+'</div>'
}
const rehearsal=(()=>{
  let loading=false, reconnectTimer
  const feeds={live:'Connected',stale:'Stale prices',offline:'Disconnected',loading:'Loading markets'}
  const orders={normal:'Immediate',delay:'Delayed confirmation',unknown:'Connection lost after sending',fail:'Rejected'}
  const paused=()=>loading||!!demoClock.feed
  const options=()=>act('demoSelect:feed','Market data<small>'+feeds[demoClock.feed||'live']+'</small>'+icon('next'),'option')+
    act('demoSelect:execution','Next order<small>'+orders[demoClock.execution||'normal']+'</small>'+icon('next'),'option')
  function status(){
    const area=$('#feedStatus')
    if(!area)return
    area.hidden=!paused()
    $('#app').classList.toggle('feedPaused',paused())
    const pending=loading||demoClock.feed==='loading'
    const title=loading?'Refreshing market data':pending?'Loading markets':demoClock.feed==='offline'?'Connection lost':'Prices are stale'
    area.innerHTML=paused()?'<div><strong>'+title+'</strong><small>'+(pending?'Waiting for current prices.':'Last known prices. Trading paused.')+'</small></div>'+
      (loading?'':act('reconnect',pending?'Retry':'Reconnect')):''
  }
  function reconnect(){
    if(sheet.open)sheet.close()
    loading=true
    status()
    clearTimeout(reconnectTimer)
    reconnectTimer=setTimeout(()=>{
      loading=false
      delete demoClock.feed
      saveClock()
      updateFast()
      render()
      notify('Connected. Check the latest price before trading.')
    },700)
  }
  function blocked(){
    show('Trading paused','<p>Reconnect to refresh this market. Review the new price before placing an order.</p>'+act('reconnect','Reconnect','cta primary'))
  }
  function action(a,id,index){
    if(paused()&&['pick','sell','ptSubmit','ptSell','ptAdd','cancel','release'].includes(a)){blocked();return true}
    switch(a){
      case 'demoSelect':{
        const feed=id==='feed',items=feed?feeds:orders
        const selected=demoClock[id]||(feed?'live':'normal')
        show(feed?'Market data':'Next order',Object.entries(items).map(([k,v])=>act('demoSet:'+id+':'+k,v+(k===selected?icon('check'):''),'option')).join('')+
          '<p>'+(feed?'Pause the demo feed to test reconnecting.':'Applies to the next simulated submission only.')+'</p>')
        break
      }
      case 'demoSet':
        if(index==='live'&&id==='feed'){reconnect();break}
        if(index==='normal')delete demoClock[id]
        else demoClock[id]=index
        saveClock()
        sheet.close()
        render()
        notify(id==='feed'?feeds[index]:orders[index]+' for the next order')
        break
      case 'reconnect':reconnect();break
      case 'sportPreview':
        if(id!=='match-cricket')return false
        show('Simulate match result','<h3>'+get(id).question+'</h3><p>Test the match rules for a completed game or an abandonment. Both close trading and release open orders.</p>'+
          act('finishSport:'+id,'Official winner'+icon('next'),'option')+
          act('splitMatch:'+id,'Abandoned match<small>50¢ per share</small>'+icon('next'),'option'))
        break
      case 'splitMatch':
        if(id==='match-cricket'&&!closed(get(id))){
          demoClock.split={...demoClock.split,[id]:50}
          settleSport(get(id))
        }
        break
      default:return false
    }
    return true
  }
  function reset(){clearTimeout(reconnectTimer);loading=false}
  return {action,paused,options,status,blocked,reset}
})()
function ticketGate({g,mode,resume,funding,amount}){
  if(rehearsal.paused()){rehearsal.blocked();return true}
  if(!accountFlow.gate(resume,mode))return true
  if(funding){accountFlow.deposit(resume,amount);return true}
  return false
}
