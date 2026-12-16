// Original score. 108 BPM, 45 bars. All percussion, keys and air synthesized locally.
const fs=require('fs'),{execFileSync}=require('child_process')
const sr=48000, L=100*sr, out=new Float32Array(L*2)
const tau=Math.PI*2, {sin,pow,exp,min,max}=Math, beat=60/108
let seed=2897
function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/2147483648-1}
function play(at,dur,vol,pan,fn){
 const z=Math.round(sr*at),r=vol*(1+pan*.65),l=vol*(1-pan*.65)
 for(let i=0;i<Math.round(sr*dur)&&i+z<L;i++){
 const t=i/sr, samp=fn(t,t/dur)*min(1,(dur-t)*18)
 out[(z+i)*2]+=samp*l;out[(z+i)*2+1]+=samp*r
 }}
function tone(t,n,v,kind,pan=0){
 const w=440*2**((n-69)/12)*tau
 if(kind==='pad')play(t,4.6,v,pan,(a,u)=> (1-exp(-a*2.8))*exp(-a*.61)*(sin(a*w)+.45*sin(a*w*1.004)+.18*sin(a*w*2.001)))
 if(kind==='bell')play(t,2.8,v,pan,(a,u)=>(1-exp(-a*130))*exp(-a*1.94)*(sin(w*a+.9*exp(-a*7)*sin(2*w*a))+.32*sin(w*a*1.002)+.17*exp(-a*4)*sin(3.003*w*a)))
 if(kind==='low')play(t,1.6,v,pan,(a,u)=>(1-exp(-a*41))*exp(-a*2.1)*(sin(w*a)+.24*sin(w*a*2)))}
function puff(t,d,v,pan){
 let low=0,mid=0
 play(t,d,v,pan,(a,u)=>{low+=.035*(random()-low);mid+=.008*(low-mid);return (low-mid)*Math.sin(u*Math.PI)**2})
}

const chords=[[38,57,60,65,69],[34,53,57,62,65],[41,57,60,64,67],[36,55,62,64,69],[38,57,60,65,69],[34,53,57,60,65],[43,55,58,62,69],[36,55,60,62,67]]
for(let bar=0;bar<45;bar++){
const t=bar*4*beat, c=chords[bar>=41?[1,3,2,2][bar-41]:bar%8], rhythm=bar>=2&&bar<41&&![12,23,28,37].includes(bar), build=bar>13&&bar<34
for(let j=1;j<5;j++)tone(t+.05*j,c[j],.0125,'pad',j%2?.55:-.55)
if(bar<44)tone(t,c[0],.069,'low')
if(rhythm){
for(let b of (bar%3===0?[0,1.75,2.5]:[0,2.5]))play(t+b*beat,.42,.105,0,(a)=>sin(tau*(53*a+1.84*(1-exp(-a*60))))*exp(-a*11))
for(let b of [1.02,3.02]){
let l=0;play(t+b*beat,.185,.032,0,(a)=>{l+=.31*(random()-l);return (l+.36*sin(1115*a))*exp(-a*23)})
}
for(let b of (build?[.5,1.5,1.79,2.5,3.5]:[.5,2.5,3.5])){let prev=0;play(t+b*beat,.11,.010,.3*random(),a=>{const u=random(),v=u-prev;prev=u;return v*exp(-a*46)})}
tone(t+beat*2.5,c[0]+12,.029,'low')
}

const notes=bar%4===0?[4,3,2,1]:bar%4===1?[2,4,3]:bar%4===2?[1,2,4,3]:[4,3]
if(bar!==44)notes.forEach((j,k)=>{if(!rhythm&&k>1&&bar<41)return
 const pos=t+[.015,.707,1.39,1.927][k]
 const p=.49*random()
 tone(pos,c[j]+(build&&k===2?12:0),k===0?.038:.027,'bell',p)
 tone(pos+.467,c[j],.006,'bell',-p)
})
}
for(const s of [4.7,8,14.98,20,28.3,34.5,42.7,50.3,54.1,62.95,66.7,73.1,82.65,91.1,94.2])puff(s-.34,.6,.137,.48*random())
for(let t of [2.4,8.7,9.52,10.68,11.43,16.4,21.5,24.6,29.85,31.6,36.5,43.25,46.1,48.1,51.6,56.12,59.2,61.5,64.45,68.9,70.7,75.55,79.52,84.45,92.3]){
 play(t,.135,.031,0,a=>exp(-a*39)*sin(tau*(a*830-1300*a*a)))
}
for(const [t,n] of [[.12,77],[.29,81],[91.11,72],[94.12,77],[97.88,72],[98.1,77]])tone(t,n,.036,'bell')
for(let i=0;i<L;i++){const v=min(1,i/sr*6,(100-i/sr)*.61);out[i*2]*=v;out[i*2+1]*=v}
fs.writeFileSync('score.f32',Buffer.from(out.buffer))
execFileSync('ffmpeg',['-v','error','-y','-f','f32le','-ar','48000','-ac','2','-i','score.f32','-c:a','pcm_s24le','Score.wav'])
