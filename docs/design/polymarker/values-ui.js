// BNumber and BSegment from ../b/values.js, adapted for live prices and
// full-page re-renders. Only confirmed display values roll, never ticket quotes.
const valuesUI=(()=>{
  const motion=()=>!document.hidden && !sheet.open && !rehearsal.paused() &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  const amount=text=>Number(text.replace(/[$,+]/g,'').replace('−','-'))
  function roll(el,value,previous=el.textContent){
    if(previous===value)return
    const delta=amount(value)-amount(previous)
    if(!delta||!motion()||!previous||!el.getClientRects().length){
      el.textContent=value
      return
    }
    const strip=document.createElement('em')
    strip.className='uiNumber'
    strip.setAttribute('role','img')
    strip.setAttribute('aria-label',value)
    strip.dataset.direction=delta>0?'up':'down'
    // Align on the cents. Leave unchanged digits and separators stationary.
    for(let i=0;i<value.length;i++){
      const from=previous[i+previous.length-value.length],to=value[i]
      if(from===to||!/^\d$/.test(from)||!/^\d$/.test(to)){strip.append(to);continue}
      const digit=document.createElement('i')
      digit.textContent=to
      digit.dataset.previous=from
      strip.append(digit)
    }
    el.replaceChildren(strip)
    strip.onanimationend=()=>{if(strip.isConnected)el.textContent=value}
  }
  const amounts='.accountHead strong,.accountHead b,.accountAmounts b'
  const snapshot=()=>Array.from(document.querySelectorAll(amounts),el=>el.textContent)
  function portfolio(old){
    if(old.length)document.querySelectorAll(amounts).forEach((el,i)=>roll(el,el.textContent,old[i]))
  }
  const labels={pmPanel:'Match data',dtView:'Market data',plot:'Round data',panel:'Portfolio',wlTab:'Watchlist',inTab:'Updates'}
  const groups='#list .pmViews .pmTabs,#list .dtViews .dtTabs,#list .fastControls,#list .pfTabs'
  let prior
  function segments(){
    const last=prior
    prior=null
    for(const group of document.querySelectorAll(groups)){
      const buttons=[...group.querySelectorAll('button')]
      const current=buttons.find(b=>b.getAttribute('aria-pressed')==='true')
      if(!current)continue
      const key=current.dataset.action.split(':')[0]
      if(!labels[key])continue
      group.setAttribute('role','group')
      group.setAttribute('aria-label',labels[key])
      group.classList.add('uiSegment')
      const indicator=document.createElement('i')
      indicator.setAttribute('aria-hidden','true')
      current.prepend(indicator)
      // Measure from the old selection in the new layout. Tabs have different
      // widths on narrow phones and may move as the neighboring text wraps.
      const origin=buttons.find(b=>b.dataset.action===last?.action)
      if(origin&&origin!==current&&motion()&&current.offsetWidth){
        const start='translateX('+(origin.offsetLeft-current.offsetLeft)+'px) scaleX('+
          origin.offsetWidth/current.offsetWidth+')'
        indicator.animate([{transform:start},{transform:'none'}],{
          duration:330,easing:'cubic-bezier(.25,1.15,.38,1)'
        })
      }
      if(origin&&last.keyboard)current.focus({preventScroll:true})
      group.onclick=e=>{prior={action:current.dataset.action,keyboard:e.detail===0}}
      group.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return
        e.preventDefault()
        const step=e.key==='ArrowLeft'?-1:1
        const target=buttons[(buttons.indexOf(e.target)+step+buttons.length)%buttons.length]
        target.click()
      }
    }
  }
  return {roll,snapshot,portfolio,segments}
})()
