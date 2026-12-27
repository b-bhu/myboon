// Canvas artwork for the Dec 7 MyBoon post. Frame references are on the 24 fps
// Blender timeline. The chart is an illustration of the reported range.
// https://x.com/myboonapp/status/2129752886628520022

function chart(x,y,w,h,t,base=ink,small=false,blend=small?1:0){
 const tint=(a,b)=>'rgb('+a.map((v,i)=>round(mix(v,b[i],blend))).join(',')+')'
 const positive=tint([56,231,175],[4,136,113]),negative=tint([255,106,112],[213,72,84])
 const pathY=[.15,.23,.16,.24,.3,.25,.17,.21,.32,.28,.25,.31,.28,.26,.36,.32,.38,.54,.74,.91,.84,.88,.82,.79,.83,.8,.8]
 start(x,y);const n=pathY.length-1,bw=w/n
 for(let i=0;i<=4;i++)line(0,h*i/4,w,h*i/4,small?'#08506b2b':'#50829777',1)
 for(let i=0;i<7;i++)line(w*i/6,0,w*i/6,h,small?'#08506b19':'#50829755',1)
 let last
 for(let i=0;i<n;i++){
  const done=clamp(t*n-i)
  if(!done)break
  const open=pathY[i],close=mix(open,pathY[i+1],done),x=(i+.5)*bw,up=close>=open
  const col=up?positive:negative
  const high=h*(1-max(open,close)),low=h*(1-min(open,close))
  line(x,high-h*(.035+.036*sin(i*3)**2),x,low+h*.048,col,small?1.6:2.1)
  box(x-bw*.355,high,bw*.71,max(2,low-high),col,.5)
  if(blend<1){start(0,0,1,0,.5*(1-blend));box(x-bw*.355,h+23,bw*.71,-4-abs(close-open)*68-6*sin(i*3.2)**2,col);end()}
  last=[x,h*(1-close)]
 }
 if(last&&blend<1){start(0,0,1,0,1-blend);c.setLineDash([5,5]);line(...last,w+23,last[1],mint,1.5);c.setLineDash([]);circle(...last,4,mint);end()}
 end()
}

function candles(attached=true){
 shadow(426,269,ink);box(-211,-132,422,260,light,13)
 box(-207,-127,414,250,'#042939',10)
 if(attached)coin(-174,-94,22)
 text('BTC / USD',-140,-86,24,snow)
 text('24h',3,-87,20,ice,'Mono')
 // Let the reader see the green run before the percentage locks in.
 const gain=e(207,213)
 start(179,-80,1+.07*sin(Math.PI*gain),0,gain)
 text('+7%',0,0,42,mint,'Title','right')
 end()
 line(-191,-61,191,-61,'#376178',1.5)
 if(attached)chart(-187,-41,320,118,.44+.56*e(202,214))
 for(const [i,v] of ['47K','45K','43K'].entries())text(v,190,-30+53*i,17,'#b7d2cf','Mono','right')
 box(-206,-129,412,256,grain,12)
}

function article(attached=true){
 start(8,9);cut(416,258,ink);end();cut(416,258,paper)
 box(-199,-120,398,41,red)
 text('BREAKING NEWS',-185,-90,24,ink)
 text('US',181,-92,19,ink,'Mono','right')
 line(-185,-68,185,-68,ink,2)
 if(attached)bank(128,-7,1)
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
 start(-123,96,1,-1.6,attached?reveal:0)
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
 const bubble=e(252,258)
 start(137,56,bubble,6,bubble)
 if(bubble>0){
  circle(0,0,34,gold,ink,3)
  text('?',0,17,48,ink,'Title','center')
 }
 end()
 box(-199,-106,398,212,grain,12)
}

function storyAvatar(){
 circle(0,0,29,sky,ice,2);circle(0,0,26,ink)
 c.drawImage(logo,-29,-16,58,30)
}

function xpost(attached=true){
 shadow(424,244,'#061820')
 if(attached){start(-166,-77);storyAvatar();end()}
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
 const answer=e(275,282)
 start(-185,81+6*(1-answer),1,0,answer)
 text('not after.',0,0,31,gold)
 end()
 start(161,77)
 path('M-8 -10H8V12L0 6L-8 12Z',null,ice,2.2)
 end()
 box(-207,-117,414,234,grain,12)
}

function tracer(arr){
 const [price,news,,post]=arr
 start(0,0,1,0,1-e(340,354))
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

function storyLine(){
 const t=e(359,386)
 if(!t)return
 const size=mobile?66:61
 start(mobile?405:365,(mobile?153:154)+23*(1-t),1,0,t)
 c.font=size+'px Title'
 const a='What came ',b='first?'
 const left=-c.measureText(a+b).width/2
 const split=left+c.measureText(a).width
 text(a,left,0,size,snow)
 text(b,split,0,size,gold)
 const len=e(375,394)*c.measureText(b).width
 if(len>8)path('M'+split+' 13 q'+len*.45+' -10 '+len+' -6 l-8 5 q'+(-len*.55)+' -2 '+(8-len)+' 6Z',gold)
 end()
}

function storyScroll(){
 // Initial thumb drag, then a short inertial glide. The masthead sits
 // outside sheetWindow, so the same paper stays pinned throughout.
 const t=ramp(f,411,446)
 return 264*t*t*(3-2*t)+6*sin(Math.PI*t)**2
}

function paperBase(){
 start(12,14);cut(590,566,ink);end()
 cut(590,566,paper)
 start(0,-251)
 box(-272,-16,544,46,ink,3)
 circle(-247,7,7,mint)
 text('MYBOON FEED',-226,16,24,gold)
 text('3 UPDATES',248,15,19,ice,'Mono','right')
 end()
 sheetWindow()
 start(0,8*(1-e(357,376)),1,0,e(357,376))
 text('Bitcoin moved',-262,-151,53,ink,'Title','left',391)
 text('before the news',-262,-93,53,ink,'Title','left',405)
 start(211,-133,.88,13)
 for(let i=0;i<14;i++){start(0,0,1,360*i/14);path('M-8 -34L0 -69L8 -34Z',i%2?sky:ink);end()}
 coin(0,0,44);end()
 path('M-256 -78 Q-177 -87 -94 -75 Q-173 -79 -256 -70Z','#e28a37')
 end()
 for(let k=0;k<2;k++){
  const t=e(365+13*k,380+13*k)
  if(t)line(-225,-1+k*108,-225,-1+k*108+106*t,ink,4)
 }
 if(f>411){
  line(-258,274,256,274,'#879d91',2)
  const lead=e(424,440)
  start(-256,325,1,-1.4)
  if(lead){
   // The marker edge travels with the swipe. A second, thinner pass
   // trails the broad brush and settles into the final printed highlight.
   const w=228*lead
   path('M-2 -17L'+w+' -20l-7 27L0 10Z',gold)
   const tail=211*e(427,442)
   path('M2 9Q'+tail/2+' 10 '+tail+' 6l-5 5Q'+tail/2+' 12 2 10Z','#e9a135')
  }
  text('Why it matters',0,3,29,ink);end()
  text('The rally was already underway',-256,371,28,deep,'Sans','left',510)
  text('when the headline broke.',-256,406,28,deep,'Sans','left',511)
  start(-229,472,.94,-5+4*e(443,457))
  box(-25,-23,50,49,snow,6,ink,3)
  box(-25,-22,50,15,sky,4,ink,2.5)
  for(const x of [-12,12])line(x,-28,x,-15,ink,4)
  for(const x of [-12,0,12])for(const z of [3,15])circle(x,z,3,z===15&&x===0?'#D0384A':ink)
  end()
  text('Next up',-186,482,25,deep)
  text('Fed rate decision',-69,482,29,ink,'Title','left',308)
  const pen=e(438,452)
  if(pen){
   const x=-67+237*pen
   c.beginPath();c.moveTo(-67,495)
   c.quadraticCurveTo(mix(-67,x,.48),495-5*pen, x,495-2*pen)
   fill(null,'#d99320',4)
  }
 }
 end()
 box(-287,-276,574,553,grain)
 tape(-70,-289,-4,144)
}

function rowBadge(i,blend=1){
 if(i===0){
  circle(0,0,33,'#a7e9ee',ink,3)
  path('M0 -22L18 -16V-2Q18 12 0 22Q-18 12 -18 -2V-16Z',mint,ink,3)
  path('M-10 -1L-2 7L10 -8',null,ink,4)
 }else if(i===1){
  coin(0,0,33)
 }else{
  start(0,0,1,0,blend)
  circle(0,0,33,gold,ink,3)
  end()
  bank(0,0,mix(1,.49,blend))
 }
}

function rowSymbols(i){
  start(-225,0);rowBadge(i);end()
  if(i===1)chart(119,-30,133,65,1,paper,true)
  if(i===2)text('About 3 hours later',-172,-19,29,ink)
}

function update(i){
 if(i===0){
  text('Bitcoin security demo',-172,-5,30,ink,'Title','left',419)
  text('Quantum-resistant signature in <30s',-172,28,24,deep,'Sans','left',422)
 }else if(i===1){
  text('Within an hour',-172,-9,26,deep)
  text('$45K to over $47K',-172,30,31,'#006652','Title','left',275)
 }else{
  text('White House calls for a rate cut.',-172,14,24,deep,'Sans','left',422)
  text('Bitcoin barely moves.',-172,44,24,deep,'Sans')
 }
 if(i<2)line(-173,54,254,54,'#a6b2a0',1.35)
}

// The flying icon and type start at their exact local coordinates in the
// card. Both targets are in the sheet's coordinate system, including its
// tilt and scale. This avoids jumping between a floating icon and its row.
function transfer(row,p,move,sheet){
 const y=-4+row*108
 const turn=-sheet.tilt*Math.PI/180
 const angle=p.a-sheet.tilt,rad=angle*Math.PI/180
 const dx=p.x-sheet.x,dy=p.y-sheet.y,s=p.s/sheet.scale
 const px=(dx*cos(turn)-dy*sin(turn))/sheet.scale
 const py=(dx*sin(turn)+dy*cos(turn))/sheet.scale
 const bend=sin(move*Math.PI)
 const lift=mobile?[12,104,60][row]:[103,110,255][row]
 const sx=mix(px,0,move)+bend*(mobile?[36,-50,74]:[36,-50,220])[row]
 const sy=mix(py,y,move)+bend*lift
 const width=s*(1-.5*move)
 const r=rad*(1-move),swivel=angle*(1-move)
 const peel=ease(ramp(move,.08,1))
 const face=ease(ramp(move,.32,.82))
 function follow(x0,y0,x1,y1,restScale=1){
  const x=sx+width*(x0*cos(r)-y0*sin(r))
  const h=sy+width*(x0*sin(r)+y0*cos(r))
  start(mix(x,x1,peel),mix(h,y+y1,peel),mix(width,restScale,peel),swivel*(1-peel))
 }
 const card=1-ease(ramp(move,.06,!mobile && row===2 ? .39 : .57))
 if(card>0){
  start(sx,sy,width,swivel,card)
  const drawCard=[xpost,candles,article][row]
  drawCard(false)
  start(0,0,1,0,1-ease(ramp(move,0,.20)))
  markup([3,0,1][row])
  end();end()
 }
 if(row===0){
  follow(-166,-77,-225,0)
  start(0,0,1,0,face);rowBadge(0);end()
  start(0,0,1,0,1-face);storyAvatar();end()
  end()
 }else if(row===1){
  follow(-174,-94,-225,0)
  coin(0,0,mix(22,33,peel))
  end()
  // Retain every candle while the plot tucks into the price row.
  follow(-27,18,185.5,2.5)
  const w=mix(320,133,peel),h=mix(118,65,peel)
  start(0,0,1,0,(1-card)*(1-face))
  box(-w/2-9,-h/2-9,w+18,h+18,ink,7)
  end()
  chart(-w/2,-h/2,w,h,1,paper,face>.5,face)
  end()
 }else{
  follow(128,-7,-225,0)
  rowBadge(2,face)
  end()
  // Let the seal lead past the clock before its type reappears in the row.
  start(0,0,1,0,1-ease(ramp(move,.20,.36))+ease(ramp(move,.71,.92)))
  follow(-123,96,-172,-19)
  start(0,0,1,-1.6*(1-peel))
  start(0,0,1,0,(1-card)*(1-peel))
  box(-7,-32,264,42,paper,6)
  end()
  start(0,0,1,0,1-face);text('About 3h later',0,0,32,ink);end()
  start(0,0,1,0,face);text('About 3 hours later',0,0,29,ink);end()
  end();end();end()
 }
}

// The eyes lead each clipping. Leave room after each landing for the
// candles, question mark and correction to finish before the next glance.
const arrivals=[195,221,244,264]
const landings=[211,236,257,279]
function panelPose(i){
 const [tx,ty,size,tilt]=mobile?
  [[211,258,.87,-6],[601,251,.867,5],[217,545,.889,4],[598,561,.895,-4]][i]:
  [[277,279,1.06,-7],[1169,273,1.035,6],[264,615,1.04,5],[1174,601,1.055,-5]][i]
 const t=ramp(f,arrivals[i],landings[i])
 const fly=ease(t),arc=sin(Math.PI*fly),side=i%2?1:-1
 const [px,py]=origin
 // Lead with horizontal travel so paper goes round Boon's eyes. The
 // lower pair is closer to the camera and drifts further as it settles.
 const depth=[.5,.35,1,.86][i]
 const pull=e(245,285)*(1-e(305,343))*depth
 const bend=mobile?(i<2?72:62):24
 const cross=mobile&&side<0
 // On portrait the phone is to the right of both eyes. Take the small
 // clipping across below the chin before unfolding it at the left edge.
 const across=cross?mix(px,107,1-(1-ramp(fly,0,.42))**2)+(tx-107)*ease(ramp(fly,.35,1)):
  mix(px,tx,1-(1-fly)**2)+side*bend*arc
 const x=across-side*pull*(mobile?7:20)
 const lift=cross?(i===0?197:104):mobile?56:44
 const y=mix(py,ty,fly)+arc*lift+pull*(i<2?-7:12)
 const bump=e([336,309,300,321][i],[344,316,306,330][i])*(1-e([348,326,310,332][i],[358,333,317,338][i]))
 const lose=i===2?e(308,337):0
 const unfold=cross?ease(ramp(fly,.24,1)):fly
 const scale=size*(.18+.82*unfold+.058*bump)*(1-.37*lose)*(1+(mobile ? .008 : .046)*pull)
 const angle=tilt+side*(1-fly)*15
 return {
  x:x+sin(f/20+i)*4-lose*200, y:y+cos(f/16+3*i)*5+lose*72,
  s:scale,a:angle+sin(f/20+i)*1.3-lose*20,alpha:ease(ramp(t,0,.48))*(1-lose)
 }
}

function accent(i,p){
 const [w,h]=dims[i],side=i%2?-1:1
 const focus=e(landings[i]-6,landings[i])*(1-e(landings[i]+2,arrivals[i+1]??297))
 start(p.x,p.y,p.s,p.a,p.alpha)
 // Keep the glint beside the latest card. Leave the logo clear above BTC.
 if(!mobile){
  start(side*(w/2+17),-h*.26,1,0,1-e(347,354))
  star(0,0,.71+.48*focus,gold)
  star(side*40,-21,.42,paper)
  end()
 }
 if(i===3)lightning(-side*(w/2-48),-h*.63,.88,19*side)
 if(focus){
  start(-side*(w/2-47),h*.49,focus,0,focus)
  star(0,0,1.36,gold);star(side*21,17,.55,paper)
  end()
 }
 end()
}

function story(){
 const poses=arrivals.map((_,i)=>panelPose(i))
 const defs=[candles,article,telegram,xpost]
 const rise=e(342,366),keep=e(367,395)
 const sheet={x:mobile?405:371,y:mobile?493:516,scale:(mobile?1.034:1.045),tilt:-2.1+keep*1.4}
 const {x,y,scale,tilt}=sheet
 const moves=[e(340,369),e(350,381),e(360,392)]
 tracer(poses)
 if(rise>0){
  const burst=sin(rise*Math.PI)
  start(x,y,scale*(.6+.4*rise),tilt-4*(1-rise),rise)
  for(let k=0;k<26;k++){
   start(0,0,1,k*360/26)
   path('M231 -14 L'+(304+burst*(28+k%5*9))+' 0 L231 19Z',k%2?gold:mint,ink,2)
   end()
  }
  paperBase()
  if(!mobile){star(320,-201,1.44,gold);star(349,-225,.68,paper);star(-315,146,.81,mint)}
  end()
  start(x,y,scale,tilt)
  sheetWindow()
  for(let row=0;row<3;row++){
   const t=e([362,374,385][row],[374,386,397][row])
   if(!t)continue
   start(0,-4+row*108)
   // Only the print reveals. The travelling mark keeps its opacity.
   if(moves[row]===1)rowSymbols(row)
   start(12*(1-t),0,1,0,t)
   update(row)
   end();end()
  }
  end();end()
 }
 // Telegram drifts away. The surviving clippings file in chronological order.
 for(const i of [2,1,0,3]){
  const p=poses[i],row=[1,2,-1,0][i],move=i===2?0:moves[row]
  if(!p.alpha||move===1)continue
  if(move<.12)accent(i,{...p,alpha:p.alpha*(1-ease(move/.12))})
  if(!move){
   start(p.x,p.y,p.s,p.a,p.alpha)
   defs[i]();markup(i)
   end()
  }else{
   start(x,y,scale,tilt)
   transfer(row,p,move,sheet)
   end()
  }
 }
}
