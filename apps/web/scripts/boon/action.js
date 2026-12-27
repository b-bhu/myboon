function seal(i,focus,travel){
 const logo=i===5?document.getElementById('sunrise'):marks[i],r=69
 // Rim, registration, shadow and paper all use the same inks as the Feed.
 circle(7,9,r+6,ink)
 circle(0,0,r+5,paper,ink,4)
 if(focus){start(0,0,1,0,focus);circle(0,0,r+3,gold);end()}
 circle(0,0,r-4,i===5?paper:'#04263a',ink,3)
 start(0,0,1,0,.49);circle(0,0,r-6,light);end()
 const [w,h]=[[94,92],[100,100],[83,95],[107,107],[86,94],[100,100]][i]
 start();c.beginPath();c.arc(0,0,63,0,tau);c.clip()
 c.drawImage(logo,-w/2,-h/2,w,h)
 end()
 circle(0,0,r-4,grain)
 start(0,76,1,0,1-ramp(travel,0,.24))
 const label=i===5?'Sunrise':apps[i],span=[130,150,155,136,154,136][i]
 shadow(span,43,paper,ink,4,7)
 if(focus){start(0,0,1,0,focus);box(-span/2+2,-19,span-4,39,gold,6);end()}
 text(label,0,10,28,ink,'Title','center',span-12)
 box(-span/2,-21,span,42,grain,7);end()
}
// An illustrated replay of the Phoenix market view. Carry the same candles
// over from the news card so the jump stays recognizable across the cut.
function market(px,py){
 const open=e(556,569),out=e(578,588)
 if(!open||out===1)return
 const x=mobile?405:370,y=mobile?513:565
 const arc=sin(open*Math.PI)
 start(mix(px,x,open)+(mobile?94:0)*arc,mix(py,y,open)-(mobile?180:20)*arc+46*out,
  (.12+.88*open)*(1-.09*out),-6*(1-open),open*(1-out))
 box(-290,-166,600,362,ink,31)
 box(-300,-178,600,362,'#062d3e',28,paper,6)
 start(-242,-125,.45)
 c.drawImage(marks[4],-43,-47,86,94)
 end()
 text('BTC-PERP',-204,-112,36,snow)
 text('Phoenix',-16,-114,24,ice,'Sans')
 text('REPLAY',266,-114,20,ice,'Mono','right')
 line(-274,-82,273,-82,'#2d5866',2)
 text('$47K+',-265,-21,50,snow)
 text('+7%  24h',261,-27,27,mint,'Mono','right')
 chart(-264,9,523,118,.44+.56*e(562,570))
 box(-296,-174,592,354,grain,26)
 end()
}

function act(){
 if(f>=591)return
 const [px,py]=devicePoint()
 ripple(px,py)
 const a=e(495,507)*(1-e(578,588)),b=e(501,513)*(1-e(578,588))
 const x=mobile?405:362, y=mobile?220:272
 start(x-38*(1-a),y,1,0,a)
 text('From story to market.',0,0,mobile?72:64,gold,'Title','center',mobile?708:624)
 end()
 start(x+32*(1-b),y+(mobile?76:69),1,0,b)
 text('Open Solana apps in MyBoon.',0,0,mobile?50:42,snow,'Title','center',mobile?709:606)
 end()
 const pos=mobile?
 [[144,430,-9,1],[654,423,7,1],[149,669,7,.97],[382,681,-5,.96],[405,427,-5,1.13],[650,666,4,1.02]]:
 [[162,493,-10,1.02],[1323,239,9,1.01],[217,709,7,1],[1320,600,-8,.99],[487,479,-6,1.13],[505,711,4,1.08]]
 // Read left, right, then the centre column. The eyes arrive on Phoenix
 // at 535. Wait for the head to catch up before marking the selection.
 const columns=mobile?[[0,2],[1,5],[4,3]]:[[0,2],[1,3],[4,5]]
 for(const [column,pair] of columns.entries())for(const [row,i] of pair.entries()){
  const [tx,ty,theta,size]=pos[i]
  const enter=[499,517,528][column]+row*(column===0?3:1.5)
  if(f<=enter)continue
  const entry=ramp(f,enter,[513,525,535][column]),s=ease(entry)
  const select=i===4?e(539,542):0
  const tap=i===4?sin(e(547,551)*Math.PI):0
  const travel=i===4?e(548,559):0
  const leave=i===4?e(556,560):e(547,552)
  if(leave===1)continue
  const side=tx>W/2?1:-1,tr=Math.PI*travel
  // Pass outside Boon's cheeks. On phones the badges fan out from
  // below his chin, then follow the edge of the illustration upwards.
  const orbit=sin(Math.PI*s)
  const wing=i===4?1:side
  const bend=mobile?wing*[146,98,169,0,181,84][i]:side*35
  // On portrait Kamino unfolds below Phoenix, leaving Boon's eyes clear.
  const centre=mobile&&column===2
  const under=centre&&row===1
  const sweep=centre?1-ease(ramp(s,.37,.78)):1
  const ox=mix(under?405:px,tx,s)+bend*orbit*sweep+sin(f*.13+i)*2
  const rise=mobile?(wing<0&&!under?90:0):[36,32,125,36,16,92][i]
  const oy=mix(under?541:py,ty,s)+rise*orbit+cos(f*.14+i)*2-7*select
  const retreat=i===4?0:leave
  const dx=mix(ox,px,travel)+(mobile?198:0)*sin(tr)+side*24*retreat
  const dy=mix(oy,py,travel)-(mobile?0:102)*sin(tr)+26*retreat
  const unfold=centre&&!under?s*(.39+.61*ease(ramp(s,.55,1))):s
  const z=size*unfold*(1+.085*select-.105*tap)*(1-.94*travel)*(1-.34*leave)
  const rot=(1-travel)*theta+side*(1-s)*15+sin(.12*f+i)*.82+sin(tr)*12
  if(travel>0&&travel<1){
   const alpha=sin(tr)
   start(0,0,1,0,alpha*.87)
   for(let k=0;k<3;k++){
    c.beginPath()
    for(let j=0;j<=30;j++){
     const q=max(0,travel-.37+.37*j/30)
     c.lineTo(mix(ox,px,q)+(mobile?198:0)*sin(Math.PI*q)+(mobile?k*9-9:0),mix(oy,py,q)-(mobile?0:102)*sin(Math.PI*q)+(mobile?0:k*10-10))
    }
    fill(null,ink,9);fill(null,k===1?gold:paper,4)
   }
   end()
  }
  start(dx,dy,z,rot,(under?ease(ramp(entry,.48,.93)):ramp(entry,0,.32))*(1-leave))
  const burst=select*(1-travel)
  if(burst>0){
   start(0,0,1,0,burst)
   for(let j=0;j<17;j++){
    start(0,0,1,360*j/17)
    path('M58 -12L'+(68+burst*(18+j%3*9))+' 0L60 12Z',j%3===0?paper:gold,ink,2)
    end()
   }
   end()
  }
  seal(i,select,travel)
  if(i===4&&select>0){
   start(0,0,1,0,select*(1-travel))
   star(88,-61,1.43,gold);star(106,-43,.69,paper);star(-91,53,.79,mint)
   end()
  }
  end()
 }
 if(f>554&&f<565){
  const k=e(554,565),pulse=sin(k*Math.PI)
  start(px,py,.78+.48*k,0,pulse)
  for(let j=0;j<10;j++){
   start(0,0,1,j*36)
   line(24+k*63,0,64+k*63,0,ink,10);line(24+k*63,0,64+k*63,0,j%2?gold:paper,5)
   end()
  }
  star(0,0,2.11*pulse,gold);end()
 }
 market(px,py)
}
