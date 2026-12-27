// Use the wallet's BConfirm timing, pointer capture, rewind and keyboard behavior.
// Each binding is for one reviewed draft. A reprice invalidates it immediately.
const holdConfirm=(()=>{
  const bindings=new WeakMap()
  function clear(button){
    const previous=bindings.get(button)
    if(!previous)return
    bindings.delete(button)
    previous.stop()
    clearTimeout(previous.reset)
    button.onclick=button.onpointerdown=button.onpointermove=button.onpointerup=null
    button.onpointercancel=button.onlostpointercapture=button.onblur=null
    button.oncontextmenu=button.onkeydown=button.onkeyup=null
    button.classList.remove('pmHold')
    button.removeAttribute('aria-label')
    button.style.removeProperty('--fill')
  }
  function bind(button,label,commit){
    if(!button?.nodeType)return
    clear(button)
    const state={armed:false}
    bindings.set(button,state)
    const active=()=>sheet.open&&button.isConnected&&bindings.get(button)===state&&!button.disabled
    function complete(){
      if(!active())return
      clear(button)
      button.disabled=true
      commit()
    }
    const message='Hold to '+label[0].toLowerCase()+label.slice(1)
    button.classList.add('pmHold')
    function paint(text){
      button.textContent=text
      button.setAttribute('aria-label',text)
    }
    paint(message)
    state.stop=bindBConfirm(button,active,complete)
    // Mouse/touch clicks after an early release must never place an order.
    // Assistive technologies can emit activation only, without a down/up pair.
    button.onclick=e=>{
      e.stopPropagation()
      e.preventDefault()
      if(e.detail||e.pointerType||!active())return
      if(state.armed)return complete()
      state.armed=true
      paint('Confirm now — '+label)
      state.reset=setTimeout(()=>{
        if(active()){state.armed=false;paint(message)}
      },5000)
    }
  }
  if(typeof document.addEventListener==='function'){
    // A hold can replace the entire sheet while the finger is still down.
    // Suppress the compatibility click even when it lands on the next screen.
    let heldPointer=null
    document.addEventListener('pointerdown',e=>{
      if(e.isPrimary)heldPointer=e.target.closest?.('.pmHold')?e.pointerId:null
    },true)
    document.addEventListener('click',e=>{
      if(heldPointer===null||!e.detail)return
      if(e.pointerId>0&&e.pointerId!==heldPointer)return
      heldPointer=null
      e.preventDefault()
      e.stopImmediatePropagation()
    },true)
    const interrupt=()=>bindings.get(sheet.querySelector('.pmHold'))?.stop()
    document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupt()})
    window.addEventListener('blur',interrupt)
    sheet.addEventListener('close',interrupt)
  }
  return {bind,clear}
})()
