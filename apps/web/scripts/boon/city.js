// Window coordinates are in the rig's 1008 x 800 camera plate, at unit zoom.
// Keep the reflections fixed to the buildings through both camera crops.
function city(x,y,h,mag){
 if(f>87 && (f<194||f>=480))return
 start(x,y+h/2,h*mag/800)
 c.translate(-504,-400)
 if(f<=87)sleeper()
 else{
  const busy=e(198,240)*(1-e(316,350))
  if(busy)windows(busy)
  const trace=e(318,343)*(1-e(380,403))
  if(trace)reflection(trace)
  const sun=e(372,411)*(1-e(451,480))
  if(sun){
   start(742,279,1,0,sun)
   c.globalCompositeOperation='screen'
   glow(0,0,281,'#ffac3da0')
   glow(-32,-16,103,'#ffce78a1')
   for(const [dx,dy,k] of [[133,-103,1],[56,39,.6],[-43,-116,.51]]){
    star(dx,dy-18*sun,k*sun,paper)
   }
   end()
  }
 }
 end()
}

function glow(x,y,r,col){
 const g=c.createRadialGradient(x,y,0,x,y,r)
 g.addColorStop(0,col)
 g.addColorStop(1,'transparent')
 box(x-r,y-r,r*2,r*2,g)
}

function sleeper(){
 // One price spike outside the window, before the phone comes into focus.
 const rise=e(2,29),alpha=e(1,12)*(1-e(41,87))
 if(!alpha)return
 start(812,175,1,0,alpha)
 const top=-88*rise
 c.filter='blur('+(3.6-3*e(20,48))+'px)'
 glow(0,top,93,'#8effd9cb')
 line(0,top-13,0,11,'#beffda',3)
 box(-7,top,14,3-top,'#42f9bd',1)
 box(-2,top,5,3-top,'#e1ffbf',1)
 const shine=sin(Math.PI*e(17,54))
 if(shine)star(0,top-7,shine*1.14,paper)
 end()
}

function windows(busy){
 start(0,0,1,0,busy)
 // The lights travel up the façades as each clipping arrives. No random
 // flicker, so a reverse scroll will always retrace the same route.
 for(const [x,y,cols,rows,dx,dy] of [
  [212,233,4,10,5.3,11.3],[289,385,3,4,9,18],
  [798,292,5,9,4.2,6.5],[833,320,5,5,5,7],[766,457,8,3,7,27],
 ]){
  for(let row=0;row<rows;row++){
   const phase=(f-194)*.21+row*.62+x*.05
   const wave=(.5+.5*cos(phase))**3
   const cy=y+row*dy
   if(wave<.01)continue
   start(0,0,1,0,wave)
   glow(x+cols*dx/2,cy,cols*dx*1.38,'#88ffe797')
   for(let j=0;j<cols;j++){
    box(x+j*dx,cy-2,dx*.64,min(dy*.6,8),(row+j)%3?paper:mint,1)
   }
   end()
  }
 }
 end()
}

// Follow the printed candles above Boon. The leading glint runs in the
// same direction as Replay's cursor while the later candles lose their light.
const skyPath=[[584,164],[598,161],[612,158],[626,136],[640,129],[654,119],
 [668,105],[677,106],[689,99],[702,98],[716,115],[730,131],[744,136],
 [759,129],[773,145],[787,162],[802,174],[817,154],[831,149],[844,142],
 [858,124],[872,114],[886,112],[899,113],[912,117],[926,124],[939,123]]
function reflection(alpha){
 const cursor=mix(mix(mobile?17:25,mobile?14:19,e(334,344)),2,rewind())
 start(0,0,1,0,alpha)
 // Coordinates sampled on the frame 350 print, which already has a
 // slight camera push. Light the existing ink, preserving its texture.
 c.translate(504,400)
 c.scale(1/1.01636,1/1.01636)
 c.translate(-504,-400)
 c.globalCompositeOperation='screen'
 for(const [i,[x,y]] of skyPath.entries()){
  if(i>cursor)break
  const t=ease(ramp(cursor-i,0,1))
  start(x,y,1,0,t*.86)
  glow(0,0,22,i%5===1?'#ffc94688':'#6dffaca3')
  end()
 }
 c.globalCompositeOperation='source-over'
 const n=Math.floor(cursor),[x,y]=skyPath[n],[x1,y1]=skyPath[n+1]
 start(mix(x,x1,cursor-n),mix(y,y1,cursor-n))
 glow(0,0,58,'#fff19dd4')
 star(0,0,1.5,ink)
 star(0,0,1.26,paper)
 end()
 end()
}
