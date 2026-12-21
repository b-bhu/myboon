
// Shared BConfirm sweep for the component wall and the wallet exploration.
window.bindBConfirm=function(hold,enabled,onComplete){
  let frame,owner=null,fill=0
  function paint(value){
    fill=value
    hold.style.setProperty('--fill',value*100+'%')
  }
  function stop(){
    if(owner===null)return
    owner=null
    cancelAnimationFrame(frame)
    const initial=fill,start=performance.now()
    function rewind(){
      paint(Math.max(0,initial-(performance.now()-start)/350))
      if(fill)frame=requestAnimationFrame(rewind)
    }
    rewind()
  }
  function start(id){
    if(owner!==null||!enabled()||hold.disabled)return
    owner=id
    cancelAnimationFrame(frame)
    const start=performance.now()
    function advance(){
      if(!hold.isConnected||document.hidden||!document.hasFocus()||hold.disabled||!enabled())return stop()
      paint(Math.min(1,(performance.now()-start)/1300))
      if(fill<1)frame=requestAnimationFrame(advance)
      else{owner=null;paint(0);onComplete()}
    }
    advance()
  }
  hold.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||!enabled())return
    hold.setPointerCapture(e.pointerId)
    start(e.pointerId)
  }
  hold.onpointermove=e=>{
    if(owner!==e.pointerId)return
    const r=hold.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)stop()
  }
  hold.onpointerup=hold.onpointercancel=hold.onlostpointercapture=e=>{if(owner===e.pointerId)stop()}
  hold.onblur=stop
  hold.oncontextmenu=e=>e.preventDefault()
  hold.onkeydown=e=>{
    if(![' ','Enter'].includes(e.key)||!enabled())return
    e.preventDefault()
    if(!e.repeat)start(e.key)
  }
  hold.onkeyup=e=>{if(e.key===owner)stop()}
  return stop
}
