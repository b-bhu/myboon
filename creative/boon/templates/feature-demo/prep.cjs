const fs=require('fs'),{execFileSync:run}=require('child_process'),{createCanvas,loadImage}=require('@napi-rs/canvas');
(async()=>{for(const file of process.argv.slice(2)){
const times=run('ffprobe',['-v','error','-select_streams','v:0','-show_entries','frame=best_effort_timestamp_time','-of','csv=p=0',file+'.mp4']).toString().trim().split(/\r?\n/).filter(Boolean).map(parseFloat)
fs.writeFileSync(file+'.json',JSON.stringify(times))
run('ffmpeg',['-loglevel','error','-y','-threads','2','-i',file+'.mp4','-an','-vf','scale=990:2200:flags=lanczos,setpts=N*0.25/TB','-fps_mode','passthrough','-q:v','2','-start_number','0',file+'-%d.jpg'])
const c=createCanvas(1020,204),g=c.getContext('2d');g.fillStyle='white';g.font='12px Arial'
for(let i=0;i<12;i++){let k=Math.round(i/11*(times.length-1));g.drawImage(await loadImage(file+'-'+k+'.jpg'),i*85,0,84,186);g.fillText(times[k].toFixed(2),i*85,200)}
fs.writeFileSync(file+'-grid.jpg',c.toBuffer('image/jpeg',85))
console.log(file,times.length)
}})()
