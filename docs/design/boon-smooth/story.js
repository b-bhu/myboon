// Continuous motion uses the same chapters and artwork as the flipbook.
const smooth = new URLSearchParams(location.search).has('smooth')
if (smooth) {
  document.title+=' · Continuous'
  const css=document.createElement('link')
  css.rel='stylesheet'
  css.href='../boon-smooth/smooth.css'
  document.head.append(css)
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=940
  canvas.className='boon'
  document.querySelector('.boon').replaceWith(canvas)
  const phone=document.querySelector('.phone')
  const screens=document.createElement('div')
  screens.className='screens'
  for(const button of [...phone.children]){
    button.inert=button.hidden
    button.hidden=false
    screens.append(button)
  }
  phone.append(screens)
}
