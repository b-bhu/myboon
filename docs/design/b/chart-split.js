// The two light-DOM children stay mounted as the split changes.
customElements.define('chart-split',class extends HTMLElement {
  static observedAttributes=['resizable'];
  constructor(){
    super();
    const root=this.attachShadow({mode:'open'});
    root.innerHTML=`
      <style>
        :host{display:grid;grid-template-rows:minmax(0,1fr) auto var(--lower,30%);min-height:0}
        ::slotted(*){min-height:0}
        [role=separator]{cursor:ns-resize;touch-action:none;user-select:none;display:grid;place-items:center;height:36px}
        [role=separator][hidden]{display:none}
        [role=separator]::before{content:'';height:4px;width:50px;border-radius:9px;background:var(--faint,#789)}
        [role=separator]:is(:active,:focus-visible,:hover)::before{background:var(--gold,#ffd166)}
      </style>
      <slot name="chart"></slot>
      <div role="separator" aria-orientation="horizontal" aria-label="Resize chart" title="Drag to resize · Double-tap to reset"></div>
      <slot name="panel"></slot>`;
    const grip=this.grip=root.querySelector('div');
    let drag,lastTap=0;
    grip.onpointerdown=e=>{
      if(drag || e.button!==0)return;
      grip.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,start:e.clientY,size:this.size};
    };
    grip.onpointermove=e=>{
      if(drag?.id!==e.pointerId)return;
      const dy=e.clientY-drag.start;
      if(Math.abs(dy)>3)drag.moved=true;
      if(drag.moved)this.resize(drag.size-dy);
    };
    grip.onpointerup=e=>{
      if(drag?.id!==e.pointerId)return;
      if(!drag.moved && lastTap && e.timeStamp-lastTap<350){
        this.resize();lastTap=0;
      }else lastTap=drag.moved?0:e.timeStamp;
      drag=null;
    };
    grip.onlostpointercapture=()=>{drag=null};
    grip.onkeydown=e=>{
      const sizes={ArrowUp:this.size+20,ArrowDown:this.size-20,Home:Infinity,End:0,Enter:undefined};
      if(Object.hasOwn(sizes,e.key)){e.preventDefault();this.resize(sizes[e.key]);}
    };
    this.observer=new ResizeObserver(()=>this.resize(this.preferred));
  }
  connectedCallback(){this.observer.observe(this);this.attributeChangedCallback();}
  disconnectedCallback(){this.observer.disconnect();}
  attributeChangedCallback(){
    this.grip.hidden=!this.hasAttribute('resizable');
    this.grip.tabIndex=this.grip.hidden?-1:0;
    this.resize();
  }
  resize(preferred){
    this.preferred=preferred;
    const available=this.clientHeight-this.grip.offsetHeight;
    if(available<=0)return;
    const min=Math.min(available,Number(this.dataset.minPanel)||120);
    const max=Math.max(min,available-(Number(this.dataset.minChart)||260));
    const initial=Number(this.dataset.initialPanel)||Math.round(available*.31);
    this.size=Math.min(max,Math.max(min,preferred??initial));
    if(preferred!==undefined)this.preferred=this.size;
    this.style.setProperty('--lower',this.size+'px');
    this.grip.setAttribute('aria-valuemin',available-max);
    this.grip.setAttribute('aria-valuemax',available-min);
    this.grip.setAttribute('aria-valuenow',available-this.size);
    this.grip.setAttribute('aria-valuetext',Math.round(100*(1-this.size/available))+'% chart');
  }
});
