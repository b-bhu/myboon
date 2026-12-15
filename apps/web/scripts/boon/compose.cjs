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
// in place of the original story and seals. The website owns the sample label.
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
  before('function backdrop(', ' if(intro>0){').replace('land=e(342,404)', 'land=e(337,386)'),
  before(' return [x+h*', 'function tracer('),
  before('function accent(', 'function markup('),
  'let origin',
  before('function sheetWindow(', 'function paperBase('),
  before('function storyLine(', 'function update('),
  read('story.js'),
  before('// Five app marks', 'function seal('),
  read('action.js'),
  before('function steam(', 'function payoff('),
  read('handoff.js'),
].join('\n').split('\n').filter(line => !line.includes("'SAMPLE STORY'") && !line.includes('box(W-201,35')).join('\n')

async function compose() {
  const times = JSON.parse(fs.readFileSync(join(input, 'times.json')))
  if (times.length !== 600) throw new Error('Expected frames 193–792')
  fs.mkdirSync(out, {recursive: true})
  const browser = await chromium.launch({channel: 'chrome', headless: true})
  try {
    const page = await browser.newPage()
    page.on('pageerror', error => { throw error })
    await page.setContent(assets)
    await page.addScriptTag({content: layer})
    await page.evaluate(() => window.ready.then(() => true))
    for (const [i, frame] of times.entries()) {
      const id = String(frame).padStart(frame % 1 ? 6 : 4, '0')
      if (samples[0]?.startsWith('--from=')) {
        if (frame < Number(samples[0].slice(7))) continue
      } else if (samples.length && !samples.includes(String(frame))) continue
      const output = i + 193
      const files = ['wide', 'tall'].map(view => join(out, view + '-' + output + '.png'))
      const file = join(input, id + '.png')
      // Composition can run while Cycles is still working on later shots.
      if (process.env.WAIT_FOR_CYCLES) {
        const deadline = Date.now() + 120000
        while (!fs.existsSync(file) && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 500))
        }
        if (Date.now() - fs.statSync(file).mtimeMs < 500) {
          await new Promise(resolve => setTimeout(resolve, 500))
        }
      }
      const image = fs.readFileSync(file).toString('base64')
      const pair = await page.evaluate(async ({image, frame}) => {
        const img = new Image()
        img.src = 'data:image/png;base64,' + image
        await img.decode()
        return [false, true].map(portrait => {
          render(frame, img, portrait)
          return canvas.toDataURL().split(',')[1]
        })
      }, {image, frame})
      files.forEach((file, n) => fs.writeFileSync(file, Buffer.from(pair[n], 'base64')))
      if (samples.length || output % 24 === 0) console.log(frame, '->', output)
    }
  } finally {
    await browser.close()
  }
}

compose().catch(error => { console.error(error); process.exitCode = 1 })
