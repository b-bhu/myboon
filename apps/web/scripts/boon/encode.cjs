// node encode.cjs <composed PNG directory> <destination> [clip numbers]
// Encode from the composited masters, never from a previous delivery encode.
const { execFileSync } = require('node:child_process')
const { mkdirSync, statSync } = require('node:fs')
const { join } = require('node:path')
const [frames, dest, ...only] = process.argv.slice(2)
mkdirSync(dest, {recursive: true})
const clips = [
  { id: 'sol', first: 1, count: 120, stills: { sol: 1, 'grip-sol': 96 } },
  { id: 2, first: 193, count: 168, stills: { price: 216, headline: 238, chat: 260, noise: 298, replay: 349 } },
  { id: 3, first: 361, count: 168, stills: { story: 412, why: 493 } },
  { id: 4, first: 529, count: 132, stills: {
    'apps-left': 564, 'apps-outer': 582, action: 608, phoenix: 617, market: 646,
  } },
  { id: 5, first: 661, count: 132, stills: { mug: 682, sip: 720, steam: 754, coffee: 786 } },
]
function ffmpeg(args, file) {
  execFileSync('ffmpeg', ['-y','-v','error',...args, file], {stdio: 'inherit'})
  console.log(file, statSync(file).size)
}

// A render can lose the character for one frame even when the PNG and
// stream are valid. Flag large one-frame flashes before publishing a clip.
function checkContinuity(file, first, count) {
  const area = 144 * 90
  const pixels = execFileSync('ffmpeg', [
    '-v','error','-i',file,'-vf','scale=144:90','-pix_fmt','gray','-f','rawvideo','-',
  ], { maxBuffer: area * (count + 1) })
  if (pixels.length !== count * area) throw new Error('Wrong frame count: ' + file)
  for (let frame = 1; frame < count - 1; frame++) {
    // Changes between the preceding and following brightness are ordinary motion.
    let flash = 0
    for (let p = frame * area; p < (frame + 1) * area; p++) {
      const a = pixels[p - area], b = pixels[p + area]
      flash += Math.max(0, Math.min(a, b) - pixels[p], pixels[p] - Math.max(a, b))
    }
    if (flash / area > 9) throw new Error('Inspect frame ' + (frame + first) + ' in ' + file)
  }
}
for (const {id, first, count, stills} of clips) {
  if (only.length ? !only.includes(String(id)) : id === 'sol') continue
  for (const view of ['wide', 'tall']) {
    // Preserve the Stories grid at the canvas resolution during the close-up.
    const opening = id === 'sol'
    const size = view === 'wide' ? '1440:900' : opening ? '810:1440' : '720:1280'
    const src = frame => join(frames, view + '-' + frame + '.png')
    const output = name => join(dest, view + '-' + name)
    for (let i = 0; i < count; i++) statSync(src(first + i))
    ffmpeg([
      '-framerate','24','-start_number',String(first),'-i',src('%d'),
      '-frames:v',String(count),'-an','-c:v','libx264','-threads','4',
      '-vf','scale=' + size + ':out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',
      '-preset','slow','-crf',opening ? '25' : '28','-bf','2','-g','20','-sc_threshold','0',
      '-movflags','+faststart',
    ], output(id + '.mp4'))
    checkContinuity(output(id + '.mp4'), first, count)
    for (const [name, frame] of Object.entries(stills)) {
      ffmpeg(['-i',src(frame),'-c:v','libwebp','-quality',frame === 1 ? '90' : '75','-compression_level','6'], output(name + '.webp'))
    }
  }
}
