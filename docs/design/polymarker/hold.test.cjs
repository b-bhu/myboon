const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')

function trial(){
  let now=0,seq=0,commits=0
  const frames=new Map(),listeners={}
  const button={
    nodeType:1,isConnected:true,disabled:false,
    style:{setProperty(){},removeProperty(){}},classList:{add(){},remove(){}},
    setPointerCapture(){},setAttribute(){},removeAttribute(){},closest(){return button},
    getBoundingClientRect:()=>({left:10,right:90,top:0,bottom:40})
  }
  const sheet={open:true,querySelector:()=>button,addEventListener(){}}
  const ctx=vm.createContext({
    document:{hasFocus:()=>true,addEventListener:(k,fn)=>listeners[k]=fn},sheet,
    addEventListener(){},performance:{now:()=>now},
    requestAnimationFrame:fn=>{frames.set(++seq,fn);return seq},
    cancelAnimationFrame:id=>frames.delete(id),setTimeout,clearTimeout
  })
  ctx.window=ctx
  for(const file of ['../b/confirm.js','hold.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,file),'utf8'),ctx)
  const confirm=vm.runInContext('holdConfirm',ctx)
  function bind(){confirm.bind(button,'Buy Under for $5',()=>commits++)}
  function advance(ms){
    now+=ms
    for(const [id,f] of [...frames]){frames.delete(id);f()}
  }
  const pointer={target:button,isPrimary:true,button:0,pointerId:5}
  function press(){listeners.pointerdown(pointer);button.onpointerdown(pointer)}
  bind()
  return {button,sheet,press,bind,advance,listeners,pointer,document:ctx.document,count:()=>commits}
}

test('Release, leaving the target, backgrounding and closing the sheet all interrupt BConfirm',()=>{
  for(const stop of [
    t=>t.button.onpointerup(t.pointer),
    t=>t.button.onpointermove({...t.pointer,clientX:0,clientY:20}),
    t=>{t.document.hidden=true;t.listeners.visibilitychange()},
    t=>t.button.onblur(),
    t=>{t.sheet.open=false}
  ]){
    const t=trial()
    t.press();t.advance(1200);stop(t);t.advance(2000)
    assert.equal(t.count(),0)
  }
})

test('A changed draft invalidates the current hold and starts a new one from zero',()=>{
  const t=trial()
  t.press();t.advance(950);t.bind();t.advance(1500)
  assert.equal(t.count(),0)
  t.press();t.advance(1299)
  assert.equal(t.count(),0)
  t.advance(1);t.advance(1500)
  assert.equal(t.count(),1)
  let swallowed=false
  t.listeners.click({detail:1,pointerId:5,preventDefault(){},stopImmediatePropagation(){swallowed=true}})
  assert.equal(swallowed,true)
  t.listeners.pointerdown({...t.pointer,target:{}})
  t.listeners.click({detail:1,pointerId:5})
})

test('Keyboard holds and activation-only confirmation each commit once',()=>{
  const t=trial()
  const e={key:' ',preventDefault(){}}
  t.button.onkeydown(e);t.advance(500);t.button.onkeyup(e);t.advance(1500)
  assert.equal(t.count(),0)
  t.button.onkeydown(e);t.advance(1350)
  assert.equal(t.count(),1)
  const a=trial()
  const activate={detail:0,stopPropagation(){},preventDefault(){}}
  a.button.onclick(activate)
  assert.equal(a.count(),0)
  a.button.onclick(activate)
  assert.equal(a.count(),1)
})
