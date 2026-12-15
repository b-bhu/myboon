function seal(i,focus,travel){
 const logo=i===5?document.getElementById('sunrise'):marks[i],r=69
 // Rim, registration, shadow and paper all use the same inks as the Feed.
 circle(7,9,r+6,ink)
 circle(0,0,r+5,focus>0?gold:paper,ink,4)
 circle(0,0,r-4,i===5?paper:'#04263a',ink,3)
 start(0,0,1,0,.49);circle(0,0,r-6,light);end()
 const [w,h]=[[94,92],[100,100],[83,95],[107,107],[86,94],[100,100]][i]
 start();c.beginPath();c.arc(0,0,63,0,tau);c.clip()
 c.drawImage(logo,-w/2,-h/2,w,h)
 end()
 circle(0,0,r-4,grain)
 start(0,76,1,0,1-ramp(travel,0,.24))
 const label=i===5?'Sunrise':apps[i],span=[130,150,155,136,154,136][i]
 shadow(span,43,focus>0?gold:paper,ink,4,7)
 text(label,0,10,28,ink,'Title','center',span-12)
 box(-span/2,-21,span,42,grain,7);end()
}
function act(){
 if(f>=591)return
 const [px,py]=devicePoint()
 ripple(px,py)
 const a=e(495,510)*(1-e(558,575)),b=e(501,517)*(1-e(564,579))
 const x=mobile?405:362, y=mobile?220:272
 start(x-38*(1-a),y,1,0,a)
 text('Ready to act?',0,0,mobile?91:79,gold,'Title','center',mobile?708:600)
 end()
 start(x+32*(1-b),y+(mobile?76:69),1,0,b)
 text('You’re already here.',0,0,mobile?60:53,snow,'Title','center',mobile?709:596)
 end()
 const pos=mobile?
 [[144,430,-9,1],[654,423,7,1],[149,669,7,.97],[382,681,-5,.96],[405,427,-5,1.13],[650,666,4,1.02]]:
 [[162,493,-10,1.02],[1323,239,9,1.01],[217,709,7,1],[1320,600,-8,.99],[487,479,-6,1.13],[505,711,4,1.08]]
 for(let i of [0,1,2,3,5,4]){
  const [tx,ty,theta,size]=pos[i]
  const enter=(mobile ? [498,499,508,503,504,509] : [500,502,503,506,507,505])[i]
  if(f<=enter)continue
  const entry=ramp(f,enter,enter+17),s=ease(entry)
  const select=i===4?e(530,541):0
  const tap=i===4?sin(e(542,550)*Math.PI):0
  const travel=i===4?e(550,573):0
  const leave=i===4?e(569,574):e(541+i*1.7,553+i*1.7)
  if(leave===1)continue
  const side=tx>W/2?1:-1,tr=Math.PI*travel
  // Pass outside Boon's cheeks. On phones the badges fan out from
  // below his chin, then follow the edge of the illustration upwards.
  const orbit=mobile?sin(Math.PI*s):0
  const wing=i===4?1:side
  const bend=mobile?wing*([198,92,198,335,222,88][i])*orbit:side*36*sin(Math.PI*entry)
  const ox=mix(px,tx,s)+bend+sin(f*.13+i)*4
  const oy=mix(py,ty,s)+(mobile?(i===3?-12:wing<0?83:0)*orbit:-42*sin(Math.PI*entry))+cos(f*.14+i)*4-18*select
  const dx=mix(ox,px,travel)+(mobile?198:0)*sin(tr)+side*50*leave*(i===4?0:1)
  const dy=mix(oy,py,travel)-(mobile?0:102)*sin(tr)+36*leave*(i===4?0:1)
  const z=size*(s+.065*sin(Math.PI*entry))*(1+.105*select-.115*tap)*(1-.94*travel)*(1-.55*leave)
  const rot=(1-travel)*theta+side*(1-s)*32+side*leave*19+sin(.12*f+i)*1.45+sin(tr)*22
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
  start(dx,dy,z,rot,ramp(entry,0,.32)*(1-leave))
  const burst=sin(Math.PI*entry)+select*(1-travel)
  if(burst>0){
   for(let j=0;j<17;j++){
    start(0,0,1,360*j/17)
    path('M58 -12L'+(68+burst*(22+j%3*12))+' 0L60 12Z',j%3===0?paper:gold,ink,2)
    end()
   }
  }
  seal(i,select,travel)
  if(i===4&&select>0){
   start(0,0,1,0,select*(1-travel))
   star(88,-61,1.43,gold);star(106,-43,.69,paper);star(-91,53,.79,mint)
   end()
  }
  end()
 }
 if(f>566){
  const k=e(566,587),pulse=sin(k*Math.PI)
  start(px,py,.78+.48*k,0,pulse)
  for(let j=0;j<10;j++){
   start(0,0,1,j*36)
   line(24+k*63,0,64+k*63,0,ink,10);line(24+k*63,0,64+k*63,0,j%2?gold:paper,5)
   end()
  }
  star(0,0,2.11*pulse,gold);end()
 }
}
