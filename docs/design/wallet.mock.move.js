
// Each endpoint identifies both a place and its currency. Polygon is a
// bridge design fixture only. It isn't a destination in the live planner.
const moveApps={Polymarket:{unit:'pUSD',cash:200},Phoenix:{unit:'USDC',cash:180},Pacifica:{unit:'USDC',cash:0}}
function endpoint(id){
  if(moveApps[id])return {place:id,unit:moveApps[id].unit,cash:moveApps[id].cash,logo:id}
  if(id==='Polygon')return {place:id,unit:'USDC',cash:50,logo:id}
  return {place:'Solana',unit:id,cash:balances[id]||0,logo:id}
}
const moveRate=id=>endpoint(id).unit==='pUSD'?1:price(endpoint(id).unit)
function moveLabel(id){
  const {place,unit,logo}=endpoint(id)
  return `${mark(logo)}<span>${place}<small>${unit}</small></span>${icon('chevron')}`
}
function moveRoute(d){
  const a=endpoint(d.from),b=endpoint(d.to)
  const bridge=[a.place,b.place].includes('Polygon')
  const via=moveApps[d.from]&&moveApps[d.to]?'Solana USDC':null
  return {a,b,bridge,via,label:bridge?'Bridge preview · '+a.place+' → '+b.place:via?'Via '+via:a.unit===b.unit?'Direct · '+a.unit:`1 ${a.unit} ≈ ${decimal(moveRate(d.from)/moveRate(d.to),8)} ${b.unit}`}
}
function moveOptions(side){
  const d=drafts.Move,pay=side==='from',other=d[pay?'to':'from']
  const wallet=pay?Object.keys(balances).filter(id=>balances[id]>0):['USDC','SOL']
  const groups=[['Apps',Object.keys(moveApps)],['Solana',wallet],['Polygon · Bridge preview',['Polygon']]]
  tokenBrowser(side,query=>{
    const results=$('results')
    results.classList.add('moveOptions')
    results.innerHTML=groups.map(([title,ids])=>{
      const choices=ids.filter(id=>{
        const {place,unit}=endpoint(id)
        return id!==other&&`${place} ${unit} ${tokens.get(unit)?.name||''}`.toLowerCase().includes(query.toLowerCase())
      })
      if(!choices.length)return ''
      return `<h3>${title}</h3>`+choices.map(id=>{
        const {unit,place,cash,logo}=endpoint(id),app=!!moveApps[id]
        const info=[app?unit:'',pay&&!hidden?units(cash):'',!app&&(!pay||hidden)?place:''].filter(Boolean).join(' · ')
        return `<button data-asset="${id}" aria-pressed="${d[side]===id}" ${pay&&!cash?'disabled':''}>${mark(logo)}<span>${app?place:unit}<small>${info}</small></span></button>`
      }).join('')
    }).join('')||'<p>No matching app or token.</p>'
    results.onclick=e=>{
      const b=e.target.closest('[data-asset]')
      if(b&&!b.disabled)closePicker(b.dataset.asset)
    }
  })
}
function showRoute(d){
  const {a,b,via,bridge}=moveRoute(d)
  $('title').textContent='Move route'
  $('sheet').innerHTML=detail('From',a.place+' · '+a.unit)+(via?detail('Via',via):'')+detail('To',b.place+' · '+b.unit)+
    '<p>'+(bridge?'Polygon bridging is a design concept only. ':'')+'Simulated amounts exclude fees. No funds move.</p>'
  document.querySelector('dialog').showModal()
}
function receiveForm(){
  const d=drafts.Receive
  $('form').innerHTML=`<div id="swapTitle" class="split"><h2>Receive</h2><button class="link" id="back">Close</button></div>
    <div class="networks">${['Solana','EVM'].map(n=>`<button aria-pressed="${d.network===n}">${n}</button>`).join('')}</div>
    <div class="receiveCard">
      <img id="receiveQR" src="wallet.mock.${d.network}.svg" alt="${d.network} sample address QR code">
      <b id="demoAddress">${d.network==='Solana'?'DEMO-SOL-7K3M-2V9R':'DEMO-EVM-F172-43B0'}</b>
      <small>Preview only. Do not send funds.</small>
    </div>
    <button class="primary" id="copy">Copy sample address</button>`
  $('back').onclick=()=>settle(0)
  for(const b of document.querySelectorAll('.networks button'))b.onclick=()=>{d.network=b.textContent;receiveForm();document.querySelector('.networks [aria-pressed=true]').focus({preventScroll:true})}
  $('copy').onclick=async e=>{
    const b=e.currentTarget
    try{await navigator.clipboard.writeText($('demoAddress').textContent);b.textContent='Sample copied'}
    catch{b.textContent='Select the sample address above'}
  }
}
