// node encode.cjs <composed PNG directory> <destination> [clip numbers]
// Encode from the composited masters, never from a previous delivery encode.
const { execFileSync } = require('node:child_process')
const { mkdirSync, statSync } = require('node:fs')
const { join } = require('node:path')
const [frames, dest, ...only] = process.argv.slice(2)
mkdirSync(dest, {recursive: true})
const clips = [
  { id: 2, first: 193, count: 168, stills: { noise: 298 } },
  { id: 3, first: 361, count: 168, stills: { story: 425, why: 493 } },
  { id: 4, first: 529, count: 132, stills: { action: 591 } },
  { id: 5, first: 661, count: 132, stills: { coffee: 776 } },
]
function ffmpeg(args, file) {
  execFileSync('ffmpeg', ['-y','-v','error',...args, file], {stdio: 'inherit'})
  console.log(file, statSync(file).size)
}
for (const {id, first, count, stills} of clips) {
  if (only.length && !only.includes(String(id))) continue
  for (const view of ['wide', 'tall']) {
    const src = frame => join(frames, view + '-' + frame + '.png')
    const output = name => join(dest, view + '-' + name)
    for (let i = 0; i < count; i++) statSync(src(first + i))
    ffmpeg([
      '-framerate','24','-start_number',String(first),'-i',src('%d'),
      '-frames:v',String(count),'-an','-c:v','libx264','-threads','4',
      '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',
      '-preset','slow','-crf','28','-bf','2','-g','12','-sc_threshold','0',
      '-movflags','+faststart',
    ], output(id + '.mp4'))
    for (const [name, frame] of Object.entries(stills)) {
      ffmpeg(['-i',src(frame),'-c:v','libwebp','-quality','75','-compression_level','6'], output(name + '.webp'))
    }
  }
}
