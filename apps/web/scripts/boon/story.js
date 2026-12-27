// Illustrated example based on the Dec 7 story. The candles show the
// reported range, not exchange ticks. Frames refer to the 24 fps rig.
// https://x.com/myboonapp/status/2129752886628520022

const prices=[.15,.23,.16,.24,.3,.25,.17,.21,.32,.28,.25,.31,.28,.26,.36,.32,.38,.54,.74,.91,.84,.88,.82,.79,.83,.8,.8]
const later=[.84,.87,.79,.83,.8,.86,.82,.87,.85,.8,.83,.78,.84,.81,.86,.81,.85,.82,.76,.82,.86,.8,.85,.79,.84,.8,.82,.86,.83,.85]
function chart(x,y,w,h,t,zoom=0){
 const n=prices.length-1+later.length*zoom,bw=w/n
 const pathY=zoom?[...prices,...later]:prices
 start(x,y)
 for(let i=0;i<=4;i++)line(0,h*i/4,w,h*i/4,'#50829777',1)
 for(let i=0;i<7;i++)line(w*i/6,0,w*i/6,h,'#50829755',1)
 let last
 for(let i=0;i<n;i++){
  const done=clamp(t*n-i)
  if(!done)break
  const open=pathY[i],close=mix(open,pathY[i+1],done),x=(i+.5)*bw,up=close>=open
  const col=up?mint:red
  const high=h*(1-max(open,close)),low=h*(1-min(open,close))
  line(x,high-h*(.035+.036*sin(i*3)**2),x,low+h*.048,col,2.1)
  box(x-bw*.355,high,bw*.71,max(2,low-high),col,.5)
  if(zoom<1){start(0,0,1,0,.5*(1-zoom));box(x-bw*.355,h+23,bw*.71,-4-abs(close-open)*68-6*sin(i*3.2)**2,col);end()}
  last=[x,h*(1-close)]
 }
 if(last&&zoom<1){start(0,0,1,0,1-zoom);c.setLineDash([5,5]);line(...last,w+23,last[1],mint,1.5);c.setLineDash([]);circle(...last,4,mint);end()}
 end()
}

function candles(){
 shadow(426,269,ink);box(-211,-132,422,260,light,13)
 box(-207,-127,414,250,'#042939',10)
 coin(-174,-94,22)
 text('BTC / USD',-140,-86,24,snow)
 text('24h',3,-87,20,ice,'Mono')
 // Let the reader see the green run before the percentage locks in.
 const gain=e(207,213)
 start(179,-80,1+.07*sin(Math.PI*gain),0,gain)
 text('+7%',0,0,42,mint,'Title','right')
 end()
 line(-191,-61,191,-61,'#376178',1.5)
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
 text('Fed in focus',-122,94,29,deep)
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

function promptCard(){
 shadow(424,244,'#061820')
 circle(-166,-77,29,sky,ice,2);circle(-166,-77,26,ink)
 c.drawImage(logo,-195,-93,58,30)
 text('MyBoon',-123,-79,25,snow)
 text('Story replay',-123,-54,21,ice,'Sans')
 path('M176 -96L148 -78L176 -60Z M146 -96L118 -78L146 -60Z',gold)
 line(-184,-35,184,-35,'#315361',1.6)
 text('Wait.',-185,21,49,snow)
 const reveal=e(275,282)
 start(-185,74+6*(1-reveal),1,0,reveal)
 text('Check the timestamps.',0,0,33,gold,'Title','left',373)
 end()
 box(-207,-117,414,234,grain,12)
}

function storyLine(){
 const t=e(324,340)
 if(!t)return
 const size=mobile?66:61
 start(mobile?405:365,(mobile?153:154)+23*(1-t),1,0,t)
 c.font=size+'px Title'
 const a='What came ',b='first?'
 const left=-c.measureText(a+b).width/2
 const split=left+c.measureText(a).width
 text(a,left,0,size,snow)
 text(b,split,0,size,gold)
 const len=e(330,347)*c.measureText(b).width
 if(len>8)path('M'+split+' 13 q'+len*.45+' -10 '+len+' -6 l-8 5 q'+(-len*.55)+' -2 '+(8-len)+' 6Z',gold)
 end()
}

// Only the paper inside the masthead scrolls. Keep the completed rewind in
// view during the character's smile, then expose the source timeline.
function storyScroll(){
 return 460*e(411,446)
}

function storyDetails(){
 start(0,460)
 const rows=[
  ['Bitcoin security demo','Quantum-resistant signature in <30s'],
  ['Within an hour','Bitcoin climbs from $45K to over $47K.'],
  ['About 3 hours later','White House calls for a rate cut.'],
 ]
 line(-225,-151,-225,78,ink,4)
 for(const [i,[title,detail]] of rows.entries()){
  start(-225,-149+i*112)
  if(i===0){
   circle(0,0,33,'#a7e9ee',ink,3)
   path('M0 -22L18 -16V-2Q18 12 0 22Q-18 12 -18 -2V-16Z',mint,ink,3)
   path('M-10 -1L-2 7L10 -8',null,ink,4)
  }else if(i===1)coin(0,0,33)
  else{circle(0,0,33,gold,ink,3);bank(0,0,.49)}
  text(title,53,-6,32,ink,'Title','left',425)
  text(detail,53,30,26,deep,'Sans','left',427)
  if(i<2)line(53,56,478,56,'#9baea1',1.6)
  end()
 }
 line(-255,142,254,142,'#879d91',2)
 start(-222,200,.98,-5+4*e(443,457))
 box(-25,-23,50,49,snow,6,ink,3)
 box(-25,-22,50,15,sky,4,ink,2.5)
 for(const x of [-12,12])line(x,-28,x,-15,ink,4)
 for(const x of [-12,0,12])for(const z of [3,15])circle(x,z,3,z===15&&x===0?'#D0384A':ink)
 end()
 const pen=e(438,452)
 if(pen)path('M-65 195 l'+(291*pen)+' -4 l-5 26 H-68Z',gold)
 text('Next up',-182,210,25,deep)
 text('Fed rate decision',-60,210,32,ink,'Title','left',306)
 end()
}

// The same progress drives the window reflection. Looking backward removes
// the future candles but leaves the published headline pinned in place.
function rewind(){return e(352,380)}
function replay(){
 const press=e(335,344),back=rewind(),gap=e(372,382)
 const rally=-240+480*18.5/56,news=151,pen=mix(239,news,press)+(rally-news)*back
 start(0,0,1,0,e(328,334))
 box(-265,-190,530,258,ink,11)
 coin(-225,-154,20)
 text('BTC / USD',-192,-145,27,snow)
 text('24h',-22,-146,22,ice,'Mono')
 text('+7%',240,-140,39,mint,'Title','right')
 chart(-240,-79,480,128,1,1)
 // A ghost of the future makes the effect of reversing the scroll clear.
 box(pen,-80,242-pen,132,'#021e29bf')
 start(0,0,1,0,press)
 c.setLineDash([5,6]);line(news,-79,news,41,paper,2);c.setLineDash([])
 text('Headline',news,-92,24,paper,'Title','center')
 start(news,-58,1,45);box(-7,-7,14,14,paper);end()
 end()
 start(0,0,1,0,e(363,376))
 text('Rally',rally,-92,24,gold,'Title','center')
 end()
 line(pen,-77,pen,46,gold,3)
 start(pen,-79)
 path('M-10 0H10L0 12Z',gold)
 end()
 if(gap){
  start((news+rally)/2,18,1,0,gap)
  line(-115,0,115,0,gold,2.5)
  line(115,-6,115,6,gold,2.5)
  box(-74,-17,148,35,ink)
  text('~3 hours',0,9,29,gold,'Title','center')
  end()
 }
 end()
 // The verdict replaces the red label while the old headline recedes.
 // Clear each line before using its space, even at a mid-scroll stop.
 if(f<383){
  start(-250,116,1,0,e(332,339))
  start(0,0,1,0,1-e(373,378))
  box(0,-26,237,34,red,2)
  text('BREAKING NEWS',12,0,24,ink)
  end()
  start(0,11*e(373,381),1,0,1-e(376,383))
  text('White House calls',0,59,44,ink,'Title','left',374)
  text('for a rate cut',0,108,44,ink)
  bank(437,64,.81)
  end();end()
 }
 const result=e(378,385)
 if(result){
  start(-250,124+13*result,1,0,result)
  const stroke=121*e(384,398)
  if(stroke)path('M371 -22l'+stroke+' -5l-6 35L370 10Z',gold)
  text('Bitcoin moved first.',0,0,52,ink,'Title','left',503)
  const details=e(383,391)
  start(0,9*(1-details),1,0,details)
  text('The White House called for',0,54,32,deep,'Sans','left',500)
  text('a rate cut about 3 hours later.',0,93,32,deep,'Sans','left',502)
  end();end()
 }
}

function paperBase(){
 start(12,14);cut(590,566,ink);end()
 cut(590,566,paper)
 box(-272,-267,544,46,ink,3)
 circle(-247,-244,7,mint)
 text('MYBOON',-226,-235,25,gold)
 text('REPLAY',248,-234,24,ice,'Mono','right')
 path('M117 -255L99 -244L117 -233Z M137 -255L119 -244L137 -233Z',gold)
 sheetWindow()
 if(f<446)replay()
 if(f>411)storyDetails()
 end()
 box(-287,-276,574,553,grain)
 tape(-70,-289,-4,144)
}

// The eyes lead each clipping. Leave room after each landing for the
// candles, question mark and prompt to finish before the next glance.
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
 const bump=e([300,296,300,290][i],[308,301,306,295][i])*(1-e(308,316))
 const unfold=cross?ease(ramp(fly,.24,1)):fly
 const scale=size*(.18+.82*unfold+.058*bump)*(1+(mobile ? .008 : .046)*pull)
 const angle=tilt+side*(1-fly)*15
 return {
  x:x+sin(f/20+i)*4, y:y+cos(f/16+3*i)*5,
  s:scale,a:angle+sin(f/20+i)*1.3,alpha:ease(ramp(t,0,.48))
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

// Preserve the chart's position and scale on the flight into Replay.
// The news follows below Boon's chin while the chat recedes.
function fileCards(){
 const cards=[candles,article,telegram,promptCard]
 const sheetX=mobile?405:371,sheetY=mobile?493:516,scale=mobile?1.034:1.045
 for(const i of [2,3,1,0]){
  const p=panelPose(i)
  const t=[e(313,334),e(307,333),e(303,317),e(302,314)][i]
  if(!p.alpha||t===1)continue
  if(!t)accent(i,p)
  const bend=sin(t*Math.PI)
  if(i>1){
   const side=i===2?-1:1
   start(p.x+side*125*t,p.y+104*t,p.s*(1-.39*t),p.a+side*17*t,p.alpha*(1-t))
   cards[i]()
   end()
   continue
  }
  // Drop below the eyes before crossing the viewport. In portrait,
  // leave the top row before the price chart widens into its space.
  const x=mix(p.x,sheetX+(i?0:40.5)*scale,i?e(316,334):t)
  const y=mix(p.y,sheetY+(i?166:-42.5)*scale,i?e(307,321):t)+bend*(i?(mobile?0:53):-13)
  const size=mix(p.s,scale*(i?.83:1.5),t)-(i?.16*bend:0)
  const fade=i?e(326,333):ease(ramp(t,.17,.65))
  start(x,y,size,mix(p.a,-1.3,t),p.alpha)
  start(0,0,1,0,1-fade)
  cards[i]()
  end()
  if(i===0){
   const zoom=ease(ramp(t,.22,1))
   start(-27,18,1,0,1-e(331,334))
   const h=mix(118,85.3,zoom)
   if(fade)box(-166,-h/2-5,332,h+10,ink,5)
   chart(-160,-h/2,320,h,.44+.56*e(202,214),zoom)
   end()
  }
  end()
 }
}

function story(){
 const rise=e(314,335)
 if(rise){
  const burst=sin(rise*Math.PI)
  start(mobile?405:371,mobile?493:516,(mobile?1.034:1.045)*(.8+.2*rise),-2.1+1.4*e(330,360)-4*(1-rise),rise)
  for(let k=0;k<26;k++){
   start(0,0,1,k*360/26)
   path('M231 -14 L'+(304+burst*(28+k%5*9))+' 0 L231 19Z',k%2?gold:mint,ink,2)
   end()
  }
  paperBase()
  if(!mobile){star(320,-201,1.44,gold);star(349,-225,.68,paper);star(-315,146,.81,mint)}
  end()
 }
 if(f<340)fileCards()
}
