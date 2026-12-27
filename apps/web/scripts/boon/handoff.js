// All timings in this pass use the 24 fps Seeker rig timeline. The
// heading and install controls are real HTML on top of the finished film.
function render(n, img, portrait = false) {
  f = n
  mobile = portrait
  W = mobile ? 810 : 1440
  H = mobile ? 1440 : 900
  canvas.width = W
  canvas.height = H
  c.lineCap = 'round'
  c.lineJoin = 'round'
  origin = backdrop(img)

  if (f >= 195 && f <= 471) story()
  if (f > 471 && f < 500) foldStory()
  if (f > 317 && f < 491) {
    start(0, -19 * e(472, 491), 1, 0, 1 - e(472, 491))
    storyLine()
    end()
  }
  if (f >= 495 && f < 591) act()
  if (f > 584) {
    steam()
    sleepySteam()
  }
  byline()
}

// The mug's rim is tracked on the original rig. Let each stroke uncurl
// into the next small sleep mark, then dissipate before the closing pose.
function sleepySteam() {
  if (f <= 659 || f >= 718) return
  const [nx, ny] = vapor[round(f)-1]
  const h = mobile ? 837 : 900
  start((mobile ? 405 : 996) + (nx - .5)*h*1.26, H-h+h*ny, h/900)
  for (let i=0;i<3;i++) {
    const t = ramp(f, 659+i*5, 706+i*6)
    if (t<=0 || t>=1) continue
    const curl = ease(ramp(t,0,.33))*(1-ease(ramp(t,.68,1)))
    const a = 1-curl
    start(-46-50*i-57*t, -25-36*i-57*t, (.6+.26*i)*(.76+.24*curl),
      -12+14*i-9*t, .92*ease(ramp(t,0,.24))*(1-ease(ramp(t,.59,1))))
    c.scale(-1,1)
    c.beginPath()
    c.moveTo(-12*curl,12)
    c.bezierCurveTo(0,12+4*a,9,12,12*curl,12-4*a)
    c.bezierCurveTo(4+11*a,4,-4-10*a,-4,-12*curl,-12+3*a)
    c.bezierCurveTo(-7,-12,7,-12,12*curl,-12-13*a)
    fill(null,'#03253591',9)
    fill(null,i===1?gold:paper,5.8)
    end()
  }
  end()
}

// Retain the actual ink on the two leaves. Each rotates about a fixed
// crease until its unprinted back faces the camera. The stagger lets the
// eye follow one edge at a time before the folded sheet goes to the phone.
function foldStory() {
  const x = mobile ? 405 : 371, y = mobile ? 493 : 516
  const [px, py] = devicePoint()
  const flight = e(481, 500)
  const arc = sin(Math.PI * flight)
  const close = e(471, 486)
  const edge = 156
  const lift = 36 * sin(Math.PI * close)
  const angle = -7 * close + 16 * flight + 15 * arc
  const size = (1 - .28 * close) * (1 - .99 * flight)
  const dx = mix(x, px, flight) + (mobile ? 254 : 36) * arc
  const dy = mix(y, py, flight) - lift - (mobile ? 45 : -50) * arc
  start(dx, dy, size, angle)

  function printSlice(left, width) {
    start()
    c.beginPath()
    c.rect(left, -440, width, 880)
    c.clip()
    c.translate(-x, -y)
    story()
    end()
  }

  printSlice(-edge - 1, edge * 2 + 2)
  for (const side of [-1, 1]) {
    const turn = side === -1 ? e(471, 482) : e(474, 485)
    const facing = cos(Math.PI * turn)
    const height = sin(Math.PI * turn)
    const hinge = side * edge
    if (height > 0) {
      start(hinge, 0, 1, 0, height * .32)
      c.scale(-side, 1)
      box(0, -284, 25 + 118 * height, 576, ink)
      end()
    }
    if (abs(facing) < .002) continue
    start(hinge, 0)
    // Foreshorten the rotating edge and lift its far corner in perspective.
    c.transform(facing, -side * height * .11, 0, 1, 0, 0)
    if (facing > 0) {
      c.translate(-hinge, 0)
      printSlice(side < 0 ? -edge - 292 : edge, 292)
    } else {
      c.scale(side, 1)
      box(0, -291, edge, 583, side === 1 ? paper : '#ffe5a0', 5, ink, 4)
      box(0, -286, edge, 573, grain)
      for (let row = 0; row < 11; row++) {
        const top = -253 + row * 48
        line(17, top, edge - 20, top, '#b292613d', 3)
        line(17, top + 13, edge - 35, top + 13, '#b292613d', 3)
      }
    }
    end()
  }
  const seal = e(482, 487)
  if (seal) {
    start(0, 0, seal, 0, seal)
    circle(0, 0, 91, gold, ink, 8)
    circle(0, 0, 76, null, ink, 3)
    lightning(0, 0, 1.85, 6)
    end()
  }
  end()
}

// The same ink pulse marks both the arrival of the folded story and
// the origin of the app seals. Fade the rings before the labels settle.
function ripple(px, py) {
  for (const delay of [0, 4]) {
    const t = ramp(f, 496 + delay, 514 + delay)
    if (!t || t >= 1) continue
    const radius = 7 + 218 * (1 - (1 - t) ** 2)
    start(px, py, 1, -12, sin(t * Math.PI) * (1 - t) * 1.35)
    c.scale(1, .8)
    circle(0, 0, radius, null, ink, 11)
    circle(0, 0, radius, null, delay ? mint : gold, 6)
    if (!delay) {
      for (let j = 0; j < 10; j++) {
        start(0, 0, 1, j * 36)
        line(radius + 9, 0, radius + 22 + j % 3 * 12, 0, paper, 5)
        end()
      }
    }
    end()
  }
}
