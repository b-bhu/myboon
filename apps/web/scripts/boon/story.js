// Canvas artwork for the Dec 7 MyBoon post. Frame references are on the 24 fps
// Blender timeline. The chart is an illustration of the reported range.
// https://x.com/myboonapp/status/2129752886628520022

function chart(x,y,w,h,t,base=ink,small=false){
 const pathY=[.15,.23,.16,.24,.3,.25,.17,.21,.32,.28,.25,.31,.28,.26,.36,.32,.38,.54,.74,.91,.84,.88,.82,.79,.83,.8,.8]
 start(x,y);const n=pathY.length-1,bw=w/n
 for(let i=0;i<=4;i++)line(0,h*i/4,w,h*i/4,small?'#08506b2b':'#50829777',1)
 for(let i=0;i<7;i++)line(w*i/6,0,w*i/6,h,small?'#08506b19':'#50829755',1)
 let last
 for(let i=0;i<n;i++){
  const done=clamp(t*n-i)
  if(!done)break
  const open=pathY[i],close=mix(open,pathY[i+1],done),x=(i+.5)*bw,up=close>=open
  const col=up?(small?'#048871':mint):(small?'#d54854':red)
  const high=h*(1-max(open,close)),low=h*(1-min(open,close))
  line(x,high-h*(.035+.036*sin(i*3)**2),x,low+h*.048,col,small?1.6:2.1)
  box(x-bw*.355,high,bw*.71,max(2,low-high),col,.5)
  if(!small){start(0,0,1,0,.5);box(x-bw*.355,h+23,bw*.71,-4-abs(close-open)*68-6*sin(i*3.2)**2,col);end()}
  last=[x,h*(1-close)]
 }
 if(last&&!small){c.setLineDash([5,5]);line(...last,w+23,last[1],mint,1.5);c.setLineDash([]);circle(...last,4,mint)}
 end()
}

function candles(){
 shadow(426,269,ink);box(-211,-132,422,260,light,13)
 box(-207,-127,414,250,'#042939',10)
 coin(-174,-94,22);text('BTC / USD',-140,-86,24,snow)
 text('24h',3,-87,20,ice,'Mono')
 text('+7%',179,-80,42,mint,'Title','right')
 line(-191,-61,191,-61,'#376178',1.5)
 chart(-187,-41,320,118,.38+.62*e(206,246))
 for(const [i,v] of ['47K','45K','43K'].entries())text(v,190,-30+53*i,17,'#b7d2cf','Mono','right')
 box(-206,-129,412,256,grain,12)
}

function article(){
 start(8,9);cut(416,258,ink);end();cut(416,258,paper)
 box(-199,-120,398,41,red)
 text('BREAKING NEWS',-185,-90,24,ink)
 text('US',181,-92,19,ink,'Mono','right')
 line(-185,-68,185,-68,ink,2)
 bank(128,-7,1)
 text('White House',-185,-23,40,ink,'Title','left',240)
 text('calls for a rate cut',-185,21,33,ink,'Title','left',246)
 line(-185,45,185,45,ink,2)
 start(-161,83)
 circle(0,0,19,null,ink,3)
 line(0,0,0,-12,ink,3);line(0,0,10,4,ink,3)
 end()
 const reveal=e(304,315)
 start(-122,94,1,0,1-reveal)
 text('Fed in focus',0,0,29,deep)
 end()
 start(-123,96,1,-1.6,reveal)
 text('About 3h later',0,0,32,ink)
 end()
 box(-204,-123,408,246,grain)
 tape(-48,-134,-5)
}

function telegram(){
 shadow(408,222,'#103f52');box(-201,-108,402,216,light,12)
 box(-201,-108,402,63,'#075078',11)
 plane(-165,-77,23);text('Macro chat',-130,-78,24,snow)
 text('Telegram',-129,-56,18,'#aceaf7','Sans')
 for(let j=0;j<3;j++)circle(170,-86+9*j,2.5,snow)
 box(-183,-28,348,114,'#edf8ee',13)
 path('M-181 65Q-183 83 -193 88L-161 86Z','#edf8ee')
 text('Mira',-165,-1,19,'#007395')
 text('That’s why BTC',-165,34,32,ink)
 text('pumped?',-165,69,32,ink)
 const bubble=e(274,282)
 start(137,56,bubble,6,bubble)
 if(bubble>0){
  circle(0,0,34,gold,ink,3)
  text('?',0,17,48,ink,'Title','center')
 }
 end()
 box(-199,-106,398,212,grain,12)
}

function xpost(){
 shadow(424,244,'#061820')
 start(-166,-77)
 circle(0,0,29,sky,ice,2);circle(0,0,26,ink)
 c.drawImage(logo,-29,-16,58,30)
 end()
 text('MyBoon',-123,-79,25,snow)
 text('@myboonapp',-123,-54,21,ice,'Sans')
 text('Dec 7',112,-72,17,ice,'Mono','right')
 start(166,-78,1.04)
 path('M-17 -17H-7L17 17H7Z',null,snow,3)
 line(15,-17,1,-1,snow,3);line(-2,2,-16,17,snow,3)
 end()
 line(-184,-35,184,-35,'#315361',1.6)
 text('The jump came before',-185,6,29,snow,'Title','left',365)
 text('the White House weighed in,',-185,42,28,snow,'Title','left',367)
 text('not after.',-185,81,31,gold)
 start(161,77)
 path('M-8 -10H8V12L0 6L-8 12Z',null,ice,2.2)
 end()
 box(-207,-117,414,234,grain,12)
}

function tracer(arr){
 const [price,news,,post]=arr
 start(0,0,1,0,1-e(347,371))
 inkRoute(news.x,news.y,post.x,post.y,mobile?-46:-96,e(313,331))
 inkRoute(post.x,post.y,price.x,price.y,mobile?-61:278,e(327,348))
 end()
}

function markup(i){
 if(i===2){
  const n=e(302,315)
  start(-170,23,1,0,n)
  line(0,0,n*258,-7,red,6);line(0,3,n*244,1,red,2)
  line(0,36,n*150,30,red,5)
  end();return
 }
 const n=i===0?e(336,347):i===1?e(311,322):e(321,332)
 if(!n)return
 let x,y,r,h
 if(i===3){
  c.font='29px Title'
  const k=min(1,365/c.measureText('The jump came before').width)
  const width=c.measureText('before').width*k
  x=-185+c.measureText('The jump came ').width*k+width/2
  y=-4;r=width/2+11;h=20
 }else{
  [x,y,r,h]=i===0?[22,-94,36,22]:[-11,82,133,30]
 }
 c.beginPath();c.ellipse(x,y,r,h,-.068,-.35,n*6.59-.35)
 fill(null,i===1?'#d03545':gold,4)
}

function paperBase(){
 start(12,14);cut(590,566,ink);end()
 cut(590,566,paper)
 start(0,-251)
 box(-272,-16,544,46,ink,3)
 circle(-247,7,7,mint)
 text('DEVELOPING STORY',-226,16,24,gold)
 text('3 UPDATES',248,15,19,ice,'Mono','right')
 end()
 sheetWindow()
 text('Bitcoin jumped',-262,-151,53,ink,'Title','left',391)
 text('before the post',-262,-93,53,ink,'Title','left',405)
 start(211,-133,.88,13)
 for(let i=0;i<14;i++){start(0,0,1,360*i/14);path('M-8 -34L0 -69L8 -34Z',i%2?sky:ink);end()}
 coin(0,0,44);end()
 path('M-256 -78 Q-177 -87 -94 -75 Q-173 -79 -256 -70Z','#e28a37')
 for(let k=0;k<2;k++)line(-225,-1+k*108,-225,105+k*108,ink,4)
 if(f>419){
  line(-258,274,256,274,'#879d91',2)
  const lead=e(434,447)
  start(-256,325,1,-1.4)
  if(lead)path('M-2 -17L'+(224*lead)+' -20l-7 27L0 10Z',gold)
  text('Why it matters',0,3,29,ink);end()
  text('The rate-cut call can’t explain a rally',-256,371,26,deep,'Sans','left',510)
  text('that was already underway.',-256,406,26,deep,'Sans','left',511)
  start(-229,472,.94,-5+4*e(443,457))
  box(-25,-23,50,49,snow,6,ink,3)
  box(-25,-22,50,15,sky,4,ink,2.5)
  for(const x of [-12,12])line(x,-28,x,-15,ink,4)
  for(const x of [-12,0,12])for(const z of [3,15])circle(x,z,3,z===15&&x===0?'#D0384A':ink)
  end()
  text('Next up',-186,482,25,deep)
  text('Fed rate decision',-69,482,29,ink,'Title','left',308)
  const pen=e(451,466)
  if(pen)line(-67,495,-67+237*pen,493,'#d99320',4)
 }
 end()
 box(-287,-276,574,553,grain)
 tape(-70,-289,-4,144)
}

function update(i){
 if(i===0){
  circle(-225,0,33,'#a7e9ee',ink,3)
  path('M-225 -22L-207 -16V-2Q-207 12 -225 22Q-243 12 -243 -2V-16Z',mint,ink,3)
  path('M-235 -1L-227 7L-215 -8',null,ink,4)
  text('Bitcoin security demo',-172,-5,30,ink,'Title','left',419)
  text('Quantum-resistant signature in <30s',-172,28,24,deep,'Sans','left',422)
 }else if(i===1){
  coin(-225,0,33)
  text('Within an hour',-172,-9,26,deep)
  text('$45K to over $47K',-172,30,31,'#006652','Title','left',275)
  chart(119,-30,133,65,.35+.65*e(375,409),paper,true)
 }else{
  circle(-225,0,33,gold,ink,3);bank(-225,0,.49)
  text('About 3 hours later',-172,-19,29,ink)
  text('White House calls for a rate cut.',-172,14,24,deep,'Sans','left',422)
  text('Bitcoin barely moves.',-172,44,24,deep,'Sans')
 }
 if(i<2)line(-173,54,254,54,'#a6b2a0',1.35)
}

function story(){
 const poses=[0,1,2,3].map(panelPose)
 const defs=[candles,article,telegram,xpost]
 const rise=e(345,375), keep=e(385,433)
 const tx=mobile?405:371,ty=mobile?493:516
 const scale=(mobile?1.002:1.025)*(1+.022*keep),tilt=-2.1+keep*.9
 tracer(poses)
 if(rise>0){
  const burst=sin(rise*Math.PI)
  start(tx,ty,scale*(.4+.6*rise),tilt-6*(1-rise),rise)
  for(let k=0;k<26;k++){
   start(0,0,1,k*360/26)
   path('M231 -14 L'+(304+burst*(72+k%5*22))+' 0 L231 19Z',k%2?gold:mint,ink,2)
   end()
  }
  paperBase()
  if(!mobile){star(320,-201,1.44,gold);star(349,-225,.68,paper);star(-315,146,.81,mint)}
  end()
 }
 for(const i of [2,1,3,0]){
  const p=poses[i]
  if(!p.alpha)continue
  const row=[1,2,-1,0][i]
  const a=348+row*7
  const move=i===2?0:e(a,a+33)
  if(move>=1)continue
  const destY=ty+(-4+row*108)*scale
  const route=mobile?(i===0?50:-24):(i===0?0:i===1?-232:189)
  const x=mix(p.x,tx,move)+sin(Math.PI*move)*(i===0?-32:49)
  const y=mix(p.y,destY,move)+sin(Math.PI*move)*route
  if(move===0)accent(i,p)
  start(x,y,p.s*(1-.74*move),p.a*(1-move)+move*tilt+sin(Math.PI*move)*(i===3?7:-11),p.alpha*(1-ramp(move,.72,.98)))
  defs[i]();markup(i)
  end()
  if(move>0){
   const handoff=ramp(move,.35,.98), symbolOpacity=sin(Math.PI*handoff)
   start(x-225*scale*handoff,y,scale*(.6+.45*handoff),tilt,symbolOpacity)
   circle(0,0,37,gold,ink,4)
   if(row===0){
    path('M0 -23L19 -16V-1Q19 12 0 23Q-19 12 -19 -1V-16Z',mint,ink,3)
    path('M-10 -1L-2 7L10 -8',null,ink,4)
   }else if(row===1)coin(0,0,31);else bank(0,0,.52)
   end()
  }
 }
 if(rise>0){
  start(tx,ty,scale,tilt)
  sheetWindow()
  for(let row=0;row<3;row++){
   const t=e(370+row*7,383+row*7)
   if(t>0){
    start(30*(1-t),-4+row*108,.86+.14*t,0,t)
    update(row);end()
   }
  }
  end();end()
 }
}
