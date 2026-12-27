// node compact.cjs <composed PNG directory> <public/boon> [clip names]
// Half-rate seek proxies for slower connections. Preserve each cut and
// duration. Only the turn exists solely as a film.
const { execFileSync } = require('node:child_process')
const { mkdirSync, statSync } = require('node:fs')
const { join } = require('node:path')
const [frames, dest, ...only] = process.argv.slice(2)
const masters = { sol: [1, 120], '2': [193, 168], '3': [361, 168], '4': [529, 132], '5': [661, 132] }
mkdirSync(join(dest, 'compact'), { recursive: true })
for (const view of ['wide', 'tall']) {
  for (const id of only.length ? only : ['sol', '1', '2', '3', '4', '5']) {
    const name = view + '-' + id + '.mp4'
    const file = join(dest, 'compact', name)
    const source = masters[id]
    const input = source
      ? ['-framerate','24','-start_number',String(source[0]),'-i',join(frames,view+'-%d.png'),'-frames:v',String(source[1]/2)]
      : ['-i',join(dest,name)]
    const size = view === 'tall' ? '396:704' : '704:440'
    execFileSync('ffmpeg', [
      '-y','-v','error',...input,'-an','-c:v','libx264','-threads','4',
      '-vf','fps=12,scale='+size+':out_color_matrix=bt709:out_range=tv,format=yuv420p,hqdn3d=2:1:4:3',
      '-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',
      '-preset','slow','-crf','31','-g','12','-sc_threshold','0','-movflags','+faststart',file,
    ], { stdio: 'inherit' })
    console.log(file, statSync(file).size)
  }
}
