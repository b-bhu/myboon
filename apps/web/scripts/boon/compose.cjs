// Offline print pass for the story and close of Boon's film. Inputs are the original
// Caught-Up-02 Graphics-source.html (includes the licensed art and type),
// and the PNG directory produced by performance.py. No web server required.
// node compose.cjs <artwork> <cycles-dir> <output-dir> [source frames...]
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { chromium } = require('playwright')
const [source, input, out, ...samples] = process.argv.slice(2)
const read = name => fs.readFileSync(join(__dirname, name), 'utf8')
const base = fs.readFileSync(source, 'utf8')
const digest = createHash('sha256').update(base).digest('hex')
if (digest !== 'de28694adb4c2be930b68eda39321f5faef366f8c2bd5d2442e3193d7b686c05') {
  throw new Error('Expected the original Boon-Caught-Up-02 graphics master')
}

// Keep the common ink, background and camera functions. Load the new artwork
// in place of the original story and seals. Leave the header clear for HTML.
const before = (a, b) => {
  const start = base.indexOf(a)
  const end = base.indexOf(b, start)
  if (start < 0 || end === -1) throw new Error('Artwork section missing: ' + a)
  return base.slice(start, end)
}
const assets = before('<style>', '<script>') +
  '<img id="sunrise" src="data:image/svg+xml;base64,' +
  Buffer.from(read('sunrise.svg')).toString('base64') + '">'
const layer = [
  before('const vapor=', 'function chart('),
  before('function bank(', 'function article('),
  before('function plane(', 'function telegram('),
  before('function backdrop(', ' if(intro>0){')
    .replace('land=e(342,404)', 'land=e(305,346)')
    .replace('f>347&&f<498','f>310&&f<498')
    .replace('e(347,381)','e(310,337)')
    .replace('const pulse=pull*(1-land)', 'city(x,y,h,mag);const pulse=pull*(1-land)')
    // Frame the reclining pose clear of the live heading and portrait crop.
    .replace('w=h*1.26', 'x+=(mobile?48:68)*(1-e(14,72));w=h*1.26'),
  before(' return [x+h*', 'function panelPose('),
  'let origin',
  before('function sheetWindow(', 'function paperBase('),
  read('story.js'),
  read('city.js'),
  before('// Five app marks', 'function seal('),
  read('action.js'),
  before('function steam(', 'function payoff('),
  read('handoff.js'),
].join('\n').split('\n').filter(line => !line.includes("'SAMPLE STORY'") && !line.includes('box(W-201,35')).join('\n')

async function compose() {
  const opening = samples.includes('--opening')
  const range = samples.includes('--coffee') ? [661,792] :
    samples.includes('--cards') ? [193,360] :
    samples.includes('--feed') ? [361,528] : samples.includes('--apps') ? [529,660] : null
  const times = opening ? Array.from({length: 120}, (_, i) => i + 1)
    : JSON.parse(fs.readFileSync(join(input, 'times.json')))
  if (!opening && times.length !== 600) throw new Error('Expected frames 193–792')
  fs.mkdirSync(out, {recursive: true})
  const browser = await chromium.launch({channel: 'chrome', headless: true})
  try {
    const page = await browser.newPage()
    page.on('pageerror', error => { throw error })
    await page.setContent(assets)
    await page.addScriptTag({content: layer})
    await page.evaluate(() => window.ready.then(() => true))
    for (const [i, frame] of times.entries()) {
      const output = i + (opening ? 1 : 193)
      if (range && (output < range[0] || output > range[1])) continue
      const id = String(frame).padStart(frame % 1 ? 6 : 4, '0')
      if (samples.includes('--middle') && frame > 588) break
      if (samples[0]?.startsWith('--from=')) {
        if (frame < Number(samples[0].slice(7))) continue
      } else if (!range && !opening && samples.length && !samples.includes('--middle') && !samples.includes(String(frame))) continue
      const files = ['wide', 'tall'].map(view => join(out, view + '-' + output + '.png'))
      // On phones the Replay cursor and app seals move overhead. Use their
      // portrait performances, and share one render everywhere else.
      const sources = [id]
      if ((frame > 319 && frame < 420) || (frame > 499 && frame < 560)) sources.push('portrait-' + id)
      const images = await Promise.all(sources.map(readRender))
      const pair = await page.evaluate(async ({images, frame}) => {
        const renders = await Promise.all(images.map(async image => {
          const img = new Image()
          img.src = 'data:image/png;base64,' + image
          await img.decode()
          return img
        }))
        return [false, true].map(portrait => {
          render(frame, portrait && renders[1] ? renders[1] : renders[0], portrait)
          return canvas.toDataURL().split(',')[1]
        })
      }, {images, frame})
      files.forEach((file, n) => fs.writeFileSync(file, Buffer.from(pair[n], 'base64')))
      if (samples.length || output % 24 === 0) console.log(frame, '->', output)
    }
  } finally {
    await browser.close()
  }
}

async function readRender(id) {
  const file = join(input, id + '.png')
  if (!process.env.WAIT_FOR_CYCLES) return fs.readFileSync(file, 'base64')
  // Windows can expose a new file before the encoder closes it.
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) {
      const png = fs.readFileSync(file)
      if (png.toString('ascii', png.length - 8, png.length - 4) === 'IEND') return png.toString('base64')
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error('Missing or incomplete render: ' + file)
}

compose().catch(error => { console.error(error); process.exitCode = 1 })
