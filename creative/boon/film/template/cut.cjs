const fs=require('fs'),{spawn}=require('child_process'),{once}=require('events')
const {createCanvas,loadImage,GlobalFonts}=require('@napi-rs/canvas')
const {resolve}=require('node:path')
const web=resolve(__dirname,'../../../../apps/web/public')
for(const f of ['title','sans']){
 const font=fs.existsSync(f+'.ttf')?f+'.ttf':resolve(web,'boon',f+'.woff2')
 if(!GlobalFonts.register(fs.readFileSync(font),f)) throw Error('Cannot load '+font)
}
const W=1920,H=1080,rate=24
const {sin,cos,PI,max,min,abs,round,floor}=Math
const cream='#fffaf0', gold='#ffd164',mint='#52e9b6',deep='#031e29',ink='#00141b'
const clamp=v=>min(1,max(0,v)), mix=(a,b,v)=>a+(b-a)*v
const ease=u=>u*u*(3-2*u),ramp=(t,a,b)=>ease(clamp((t-a)/(b-a)))
const cut=(x,y,w,h,r)=>{c.beginPath();c.roundRect(x,y,w,h,r)}
function rect(x,y,w,h,color,r=0){c.fillStyle=color;if(!r)c.fillRect(x,y,w,h);else{cut(x,y,w,h,r);c.fill()}}
function line(x1,y1,x2,y2,color,w){c.strokeStyle=color;c.lineWidth=w;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke()}
function circle(x,y,r,color){c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,PI*2);c.fill()}
function start(x,y,z=1,angle=0,alpha=1){c.save();c.translate(x,y);c.rotate(angle*PI/180);c.scale(z,z);c.globalAlpha*=clamp(alpha)}
function end(){c.restore()}
function txt(str,x,y,size,color=cream,f='title',maxW=820,align='left'){c.fillStyle=color;c.font=size+'px '+f;c.textAlign=align;let w=c.measureText(str).width;c.fillText(str,x,y,min(maxW,w+2));return min(maxW,w)}
let c,bg,logo,canvas,idx=0,cached=new Map(),times={},t
function plate(){
 bg=createCanvas(W,H);c=bg.getContext('2d');rect(0,0,W,H,'#041e2a')
 const grad=c.createRadialGradient(1500,430,30,1500,430,1340);grad.addColorStop(0,'#1c777b');grad.addColorStop(.51,'#084257');grad.addColorStop(.82,'#022632');grad.addColorStop(1,'#021c27');rect(0,0,W,H,grad)
 for(let k=0;k<54;k++){start(1400,520,1,k*360/54-2);c.fillStyle=k%3===0?'#5de0b709':'#053b491f';c.beginPath();c.moveTo(150,0);c.lineTo(1350,-13);c.lineTo(1420,54);c.fill();end()}
 for(let i=-1;i<165;i++)for(let j=0;j<92;j++){
 let x=i*12+(j%2)*6,y=j*12
 let p=clamp((x-600)/1120)*(.65+.35*sin(x*.004+y*.006))
 if(x<550&&y>790)p=(y-790)/490*(1-x/600)
 if(p>.1)circle(x,y,p*4.8,'#97e6bf2a')
 }
 let im=c.getImageData(0,0,W,H),seed=37
 for(let i=0;i<im.data.length;i+=4){seed=1664525*seed+1013904223>>>0;const d=(seed/4294967296-.5)*9;for(let j=0;j<3;j++)im.data[i+j]+=d}
 c.putImageData(im,0,0)
}
function flip(){return (t>=34.5&&t<57.5)||(t>=73&&t<87.5)}
function background(){
 if(flip()){c.save();c.translate(W,0);c.scale(-1,1)}
 c.drawImage(bg,0,0)
 for(let i=0;i<23;i++){
 let x=(i*377+sin(t*.41+i)*21)%1930,y=(2700+sin(i*53.22)*1100-t*(6+i%4))%1100
 if(x>845)line(x,y,x+11+i%17,y-5-i%7,i%2?'#83dbcd50':'#ffd1645e',2+i%3)
 }
 if(flip())c.restore();c.drawImage(logo,flip()?1000:60,27,226,113)
}
async function frame(id,s){
 if(!times[id])times[id]=JSON.parse(fs.readFileSync(id+'.json','utf8'))
 const list=times[id],k=max(0,list.findLastIndex(v=>v<=s+0.0001))
 const key=id+'-'+k
 if(!cached.has(key)){
 const pic=await loadImage(key+'.jpg')
 cached.set(key,pic)
 if(cached.size>10)cached.delete(cached.keys().next().value)
 }
 return cached.get(key)
}
function stroke(x,y,w,v){
 if(v<=0)return
 start(x,y,1,-1);c.beginPath();c.rect(-3,-19,w*v+3,40);c.clip()
 c.fillStyle=gold;c.beginPath();c.moveTo(0,1);c.quadraticCurveTo(w*.45,-11,w,0);c.lineTo(w-25,4);c.lineTo(w-6,7);c.quadraticCurveTo(w*.3,6,3,14);c.fill();end()
}
function caption(begin,label,head,sub,credits=true){
 const j=t-begin
 let v=ramp(j,0,.31)
 start(flip()?1033:93,0,1,0,v)
 const y=(linesSmall()?248:332)-10*v
 rect(0,y-23,13,23,mint,2)
 txt(label.toUpperCase(),30,y,29,mint,'bold sans',740)
 function linesSmall(){return false}
 const lines=head.split('|')
 const size=lines.length===2?115:lines.length===1?129:98
 let last,base
 lines.forEach((l,i)=>{
 let a=ramp(j,.04+i*.07,.36+i*.07)
 base=(lines.length===2?476:lines.length===1?508:441)+size*.98*i-(linesSmall()?84:0)
 start(0,base+(1-a)*52,1,0,a)
 last=txt(l,0,0,size,i===lines.length-1?gold:cream,'title',797);end()
 })
 stroke(0,base+31,min(last*.78,432),ramp(j,.34,.72))
 let a=ramp(j,.31,.65)
 start(1,base+119+29*(1-a),1,0,a)
 sub.split('|').forEach((l,i)=>txt(l,0,i*52,39,'#d2e8e8','sans',773));end();end()
 if(credits){
 txt('Powered by CoinGecko API',flip()?1034:94,994,29,'#d3ecde','bold sans',650)
 }
}
function phone(pic,x,y,w,focus=400,angle=0,alpha=1,hide='',touch=null){
 start(x,y,w/360,angle,alpha);c.translate(-180,-focus)
 const edge=c.createLinearGradient(-12,0,370,790)
 ;[[0,'#c9ddde'],[.16,'#5a737f'],[.41,'#233846'],[.78,'#98b5bd'],[1,'#263641']].forEach(([p,col])=>edge.addColorStop(p,col))
 for(let i=4;i>0;i--)rect(-10-i*3,1-i*2,380+i*6,822+i*5,'#000d191a',43+i*3)
 rect(364,166,7,79,'#c1cdd0',3);rect(364,275,7,46,'#c1cdd0',3)
 rect(-9,-9,378,818,edge,42);rect(-6.8,-7,373.6,814,'#050c10',40)
 cut(0,0,360,800,33);c.clip();c.drawImage(pic,0,0,360,800)
 if(hide){
 const box=(a,b,d,e)=>{rect(a,b,d,e,'#072938',4);for(let i=0;i<4;i++)circle(a+d/2-13.5+i*9,b+e/2,2.5,'#a6c7ca')}
 if(hide==='balance'){box(26,221,110,24);box(26,364,110,23)}
 if(hide==='balance')box(5,561,122,42)
 if(hide==='portfolio'){box(6,341,120,36);box(26,221,110,24)}
 if(hide==='mid')box(6,371,112,42)
 }
 if(touch){
 const [tt,ax,ay]=touch,q=clamp((t-tt+.11)/.52)
 if(q>0&&q<1){c.globalAlpha*=1-q;circle(ax,ay,8+q*33,'#ffdb6952');c.lineWidth=2;c.strokeStyle='#fff3b1';c.stroke();circle(ax,ay,6,cream)}
 }
 end()
}

const V=(a,b)=>ramp(t,a,b)
async function product(){
 background()
 const mid=flip()?523:1397
 async function shot(file,s,beg,fin,tap=null,hide='',zoom=0){
  const v=V(beg,fin),z=422+18*v+zoom
  const pic=await frame(file,s)
  const x=mid+sin(t*1.45)*4,y=538+cos(t*1.65)*6
  phone(pic,x,y,z,400,0,1,hide,tap)
  return function focus(x0,y0,w,h,a,b,wide=760,ny=533){
    const u=V(a,a+.35)*(1-V(b-.27,b))
    if(u<=0)return
    const px=x+(x0+w/2-180)*z/360,py=y+(y0+h/2-400)*z/360
    const width=mix(w*z/360,wide,u),height=h/w*width
    start(mix(px,mid,u),mix(py,ny,u),1,0,Math.min(1,3.5*u))
    for(let i=6;i>=1;i--)rect(-width/2-i*3,-height/2-i*3+11,width+i*6,height+i*6,'#00131d23',22+i*3)
    rect(-width/2-3,-height/2-3,width+6,height+6,'#7bd9c7',24)
    cut(-width/2,-height/2,width,height,21);c.clip()
    c.drawImage(pic,x0/360*pic.width,y0/800*pic.height,w/360*pic.width,h/800*pic.height,-width/2,-height/2,width,height)
    end()
  }
 }
 async function trio(bgTime,center,left,right){
 const j=t-bgTime
 const a=ramp(j,0,.5),v=ramp(j,.18,.85),p=ramp(j,.25,3.3)
 for(const [i,id] of [[-1,left],[1,right],[0,center]]){
 const q=i?v:a, offset=i*(282+18*p)*q
 const s=id==='heat'?3.1:0
 phone(await frame(id,s),1343+offset,(i?565:535)+(1-q)*457+9*sin(2*t+i),i?334+16*p:413+13*p,400,i*7.8*q,q,id==='wallet'?'balance':'')
 }
 }

 function print(pic,cx,cy,w,h,angle,u,s=0,part=1){
 if(u<=0)return
 start(cx,cy+(1-u)*72,.93+.07*u,angle,u)
 for(let i=5;i>0;i--)rect(-w/2-3*i,10-h/2-3*i,w+6*i,h+6*i,'#000b162a',20+i*2)
 rect(-w/2-2,-h/2-2,w+4,h+4,'#69afae',20)
 cut(-w/2,-h/2,w,h,20);c.clip()
 c.drawImage(pic,0,s*pic.height,pic.width,part*pic.height,-w/2,-h/2,w,h)
 end()
 }
 if(t<19.85){
 caption(15,'On mobile','Meet|MyBoon.','News, markets and your wallet|in one place.')
 await trio(15,'feed','heat','apps')
 }else if(t<28.35){
 caption(19.85,'Latest','What did|I miss?','An address holding 1,000 BTC|woke up after 15.5 years.')
 if(t<24.85){
 const zoom=t<21.46?await shot('wake',.92+(t-19.85)*.84,19.85,24.85):await shot('headline',0,19.85,24.85,[24.73,128,500])
 zoom(14,423,332,139,21.62,24.68,808,592)
 }else{
 await shot('headline',4.54+(t-24.85)*.233,24.85,28.35)

 }
 }else if(t<34.5){
 caption(28.35,'MyBoon','All in|one app.','Feed, Apps and Wallet.')
 let s=t-28.35
 if(s<1.84)await shot('sol',0,28.35,30.19,[30.045,175,751])
 else if(s<4.08)await shot('apps',.06+s-1.84,30.19,32.43,[32.33,297,756])
 else await shot('wallet',0,32.43,34.5,null,'balance')
 }else if(t<42.2){
 caption(34.5,'Stories','Follow the|connections.','Assets, companies, people|and the stories they share.')
 const z=await shot('mosaic',min(6.37,max(0,(t-35.22)*1.28)),34.5,42.2,[42.05,87,249])
 z(10,160,340,197,40.23,42.15,691,435)
 }else if(t<50.35){
 caption(42.2,'Developing story','Every move|has a story.','Find the same headline|on the price chart.')
 const s=t-42.2
 const zoom=await shot(s<4?'story':s<4.67?'points':s<5.57?'more':'go',s<4?min(4.51,s*1.18):s<4.67?(s-4)*3.1:s<5.57?(s-4.67)*2.43:0,42.2,50.35,s<3?[43.47,303,475]:s<5?[46.46,195,457]:[50.23,66,493])
 zoom(24,305,312,164,47.84,50.16,765,530)
 }else if(t<53.35){
 caption(50.35,'Timeline','Read it|in context.','See what came before|and what followed.')
 await shot('timeline',1.18+max(0,t-50.9)*1.16,50.35,53.35)
 }else if(t<57.5){
 caption(53.35,'Calendar','What’s|coming up?','Compare past releases with|the market moves that followed.')
 const v=V(53.35,53.78),q=V(54.2,54.66)
 const pair=await frame('pair',0)
 print(await frame('event',0),507,528-264*q,693,490-64*q,-2.3+1.2*q,v,0,.99-.118*q)
 print(pair,490,534,693,344,1.45,q,.097,.346)
 print(pair,538,842,693,335,-1.25,V(54.62,54.97),.666,.334)
 }else if(t<61){
 caption(57.5,'Activity','What’s|moving?','Switch from a full day to|the last hour on Solana.')
 const zoom=await shot('heat',t<59.33?0:3.1,57.5,61,[59.17,261,139])
 zoom(11,116,338,238,58.01,60.94,751,474)
 }else if(t<63){
 caption(61,'Sectors','Follow the|volume.','Compare turnover across|Solana sectors.')
 const z=await shot('sectors',min(2.8,(t-61)*1.49),61,63)
 z(13,153,334,171,61.13,62.92,744,454)
 }else if(t<69.18){
 caption(66.5,'Apps','Inside|MyBoon.','Choose an app or open a market|straight from a story.')
 const z=await shot('apps',0,66.5,69.18)
 z(8,118,344,200,66.85,69.15,725,480)
 }else if(t<73){
 caption(69.18,'Phoenix','From story|to market.','Open BTC-PERP from the|Bitcoin developing story.',false)
 if(t<70.72)await shot('go',0,69.18,70.72,[70.57,39,592])
 else {
 const z=await shot('candle',t<71.86?0:3.61,70.72,73)
 z(4,139,352,315,70.86,72.88,655,516)
 }
 }else if(t<82.65){
 caption(73,'Wallet','Your holdings.|Your news.','See updates about the assets|in your portfolio.')
 if(t<75.7) await shot('wallet',min(2.2,(t-73)*.72),73,75.7,[75.56,188,648],'balance')
 else if(t<79.88){
 const zoom=await shot('holding',0,75.7,79.88,[79.76,161,566],'portfolio')
 zoom(8,458,344,167,76.09,79.71,761,623)
 }else{
 const zoom=await shot('sol',0,79.88,82.65)
 zoom(15,218,330,144,80.13,82.57,761,444)
 }
 }else if(t<87.5){
 caption(82.65,'Android widget','On your|home screen.','One tap opens the full update.',false)
 const z=await shot('widget',0,82.65,87.5,[84.78,135,226])
 z(13,126,248,183,82.97,84.86,598,404)
 print(await frame('article',0),518,530,670,726,-1+V(85,87.5),V(84.87,85.3),0,.861)
 }else{
 caption(87.5,'MyBoon','Understand.|Explore.|Act.','All on your phone.')
 await trio(87.5,'mosaic','heat','apps')
 }
}

const enc=process.env.BOON_NVENC==='1' ? '-c:v h264_nvenc -preset p4 -tune hq -rc vbr -cq 20 -b:v 0 -pix_fmt yuv420p -g 48 -bf 2 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -video_track_timescale 24000'.split(' ')
 : '-c:v libx264 -threads 2 -preset medium -crf 18 -pix_fmt yuv420p -g 48 -bf 2 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -video_track_timescale 24000'.split(' ')
async function run(){
 plate()
 logo=await loadImage(resolve(web,'branding/myboon-wordmark-header.png'))
 canvas=createCanvas(W,H);c=canvas.getContext('2d')
 const preview=process.argv[2]==='preview'
 const a=Number(process.argv[3]),b=Number(process.argv[4])
 if(!process.argv[2] || !Number.isFinite(a) || (!preview && (!Number.isFinite(b) || b<=a))) {
   throw Error('Use cut.cjs preview <seconds...> or cut.cjs <clip-name> <start> <end> from your prepared captures folder')
 }
 const total=round((b-a)*24)
 let proc
 if(!preview)proc=spawn('ffmpeg',['-loglevel','error','-y','-f','image2pipe','-framerate','24','-c:v','mjpeg','-i','-','-an','-vf','scale=in_range=full:out_range=limited:out_color_matrix=bt709,format=yuv420p',...enc,process.argv[2]+'.mp4'],{stdio:['pipe','ignore','inherit']})
 const checks=preview?process.argv.slice(3).map(Number):Array.from({length:total},(_,i)=>a+i/24)
 let sheet,ctx
 if(preview){sheet=createCanvas(1400,Math.ceil(checks.length/3)*263);ctx=sheet.getContext('2d')}
 for(const j of checks){
 t=j
 await product()
 for(let [pt,dir] of [[15,1],[34.5,0],[57.5,0],[63,-1],[66.5,1],[73,0],[87.5,0],[91,-1]]){
 const d=t-pt
 if((dir===1&&d<0)||(dir===-1&&d>=0)||abs(d)>.39)continue
 const k=dir===0?d/.27:dir*d/.27
 const x=dir===-1?W+W*k:dir===1?W*k:W*k
 const jolt=dir===-1?W*(1-clamp(k)):dir===1?W*clamp(k):W*clamp(abs(k))
 const ax=(d<0?1:-1)*(jolt*1.29-245)
 start(W/2,540,1,-12)
 const edge=d<0?ax-W/2:W/2+ax
 if(d<0){rect(edge+80,-900,3200,1800,'#073846');rect(edge,-900,84,1800,mint);rect(edge-58,-900,25,1800,gold)}
 else {rect(edge-3190,-900,3120,1800,'#073846');rect(edge-76,-900,78,1800,gold);rect(edge+39,-900,19,1800,mint)}
 end()
 }

 if(preview)ctx.drawImage(canvas,(idx%3)*466,floor(idx/3)*263,465,262)
 else {const data=canvas.toBuffer('image/jpeg',95);if(!proc.stdin.write(data))await once(proc.stdin,'drain')}
 if(++idx%240===0)console.log(idx,'/',total,round(process.memoryUsage().rss/1e6))
 if(idx%60===0){canvas=createCanvas(W,H);c=canvas.getContext('2d');global.gc?.()}
 }
 if(preview)fs.writeFileSync('proof.jpg',sheet.toBuffer('image/jpeg',94))
 else {proc.stdin.end();if((await once(proc,'exit'))[0])throw Error('Encoding failed')}
}
run().catch(e=>{console.error(e);process.exitCode=1})
