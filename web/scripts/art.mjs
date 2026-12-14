// Original indexed-pixel illustrations. Rendered ahead of time, not in the client.
import gifenc from 'gifenc'
import { mkdirSync, writeFileSync } from 'node:fs'
const out = new URL('../public/art/', import.meta.url)
mkdirSync(out, { recursive: true })
let W, H, pixels, colors, seed
const rng = (n) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n)
const { sin, cos, round, floor, PI } = Math
const tau = PI * 2
const ink = '252436',
  white = 'fffdf5',
  sun = 'ffd641'
function color(hex) {
  if (!colors.has(hex)) colors.set(hex, colors.size)
  return colors.get(hex)
}
function rect(x, y, w, h, c) {
  x = round(x)
  y = round(y)
  const l = Math.max(x, 0),
    r = Math.min(x + w, W)
  if (l >= r) return
  const v = color(c)
  for (let i = Math.max(0, y); i < Math.min(H, y + h); i++) pixels.fill(v, i * W + l, i * W + r)
}
function dot(x, y, c) {
  rect(x, y, 1, 1, c)
}
function oval(x, y, rx, ry, c) {
  for (let dy = -ry; dy <= ry; dy++) {
    const dx = round(rx * Math.sqrt(1 - (dy / (ry + 0.24)) ** 2))
    rect(x - dx, y + dy, dx * 2 + 1, 1, c)
  }
}
function line(x, y, u, v, c, t = 1) {
  const n = Math.max(Math.abs(u - x), Math.abs(v - y), 1)
  for (let i = 0; i <= n; i++) rect(x + ((u - x) * i) / n, y + ((v - y) * i) / n, t, t, c)
}
function sprite(x, y, rows, palette, scale = 1) {
  rows.forEach((row, j) =>
    [...row].forEach((s, i) => {
      if (palette[s]) rect(x + i * scale, y + j * scale, scale, scale, palette[s])
    }),
  )
}
function sky(bands) {
  bands.forEach(([bottom, c], i) => {
    const top = bands[i - 1]?.[0] ?? 0
    rect(0, top, W, bottom - top, c)
  })
}
function star(x, y, c = white, s = 2) {
  rect(x - s, y, 2 * s + 1, 1, c)
  rect(x, y - s, 1, s * 2 + 1, c)
  if (s >= 3) rect(x - 1, y - 1, 3, 3, c)
}
function clouds(x, y, r, fill = 'fffef1', shade = 'd1f0ff') {
  const parts = [
    [-1.72, 0.36, 0.48],
    [-1, 0.25, 0.76],
    [-0.38, -0.12, 0.79],
    [0.42, 0.2, 0.69],
    [0.93, 0.27, 0.39],
    [1.26, 0.42, 0.41],
  ]
  for (const [dx, dy, rr] of parts)
    oval(x + dx * r, y + dy * r, round(rr * r * 1.1), round(rr * r), shade)
  for (const [dx, dy, rr] of parts)
    oval(x + dx * r, y + dy * r - 2, round(rr * r * 1.1), round(rr * r * 0.93), fill)
  rect(x - 2 * r, y + 0.41 * r, round(r * 3.4), 2, fill)
  rect(x + 1.4 * r, y + 0.52 * r, r, 1, fill)
  rect(x - 2.7 * r, y + 0.46 * r, r, 1, fill)
}
function gif(name, w, h, n, delay, draw, sample = false) {
  W = w
  H = h
  const gif = gifenc.GIFEncoder()
  for (let i = 0; i < n; i++) {
    pixels = new Uint8Array(w * h)
    colors = new Map()
    seed = 4838
    draw(sample && i === n - 1 ? 0 : (i * tau) / (sample ? n - 1 : n))
    if (colors.size > 256) throw Error('palette')
    const palette = Array.from(colors.keys(), (c) => c.match(/../g).map((x) => parseInt(x, 16)))
    gif.writeFrame(pixels, w, h, { palette, delay, repeat: 0 })
  }
  gif.finish()
  writeFileSync(new URL(name + '.gif', out), gif.bytes())
}
function hill(base, amp, period, phase, fill, light) {
  for (let x = 0; x < W; x++) {
    const y = round(base + amp * (sin(x / period + phase) + 0.2 * sin(x / 7 + phase)))
    rect(x, y, 1, H - y, fill)
    rect(x, y, 1, 2 + rng(3), light)
  }
}
function bush(x, y, size) {
  for (const [dx, dy, s] of [
    [-6, 1, 5],
    [0, -2, 7],
    [6, 0, 6],
    [10, 2, 4],
  ]) {
    const r = round(s * size),
      xx = x + round(dx * size),
      yy = y + round(dy * size)
    oval(xx, yy, r, r, '20694e')
    oval(xx, yy - 1, r, r - 1, '40954d')
    oval(xx - 1, yy - 2, r - 1, r - 2, '73c441')
    for (let j = 0; j < r; j++) rect(xx + rng(r * 2 - 1) - r, yy - rng(r - 1) - 1, 2, 1, 'b3e84e')
  }
}
function pine(x, y, s) {
  rect(x - 1, y - s, 2, s, '315852')
  for (let i = 0; i < 3; i++) {
    const r = round(s * (0.24 - i * 0.042))
    for (let j = 0; j < 2 * r; j++) {
      const w = floor(j / 2),
        py = y - s * 0.24 - s * i * 0.24 - r * 2 + j
      rect(x - w, py, 2 * w + 1, 1, '21735c')
      rect(x - w, py, w, 1, '50aa53')
    }
  }
}
function grass(y) {
  skyPatch(y, '8ac940')
  function skyPatch(top, c) {
    rect(0, top, W, H - top, c)
  }
  rect(0, y, W, 3, 'c5ee58')
  for (let i = 0; i < W * 2; i++) {
    const x = rng(W),
      v = y + rng(H - y)
    rect(x, v, 1 + rng(6), 1, ['6fb638', 'a6da35', 'c0e642', '9fdc40'][i % 4])
  }
  for (let x = 0; x < W; x += 2 + rng(4)) {
    const h = 1 + rng(4)
    rect(x, y - h, 1, h + 1, 'abdf3b')
    rect(x - 1, y - h, 1, 1, 'c5ea58')
  }
  for (let x = 0; x < W; x += 4 + rng(5)) {
    const v = y + rng(H - y)
    line(x, v, x - 2, v - 2, '57a534')
    line(x, v, x + 2, v - 3, '65b038')
  }
}
function flower(x, y, c = white) {
  rect(x, y, 1, 5, '317544')
  rect(x + 1, y + 2, 2, 1, '317544')
  dot(x - 1, y + 3, '317544')
  rect(x - 2, y - 1, 5, 2, c)
  rect(x - 1, y - 2, 3, 4, c)
  rect(x - 1, y - 1, 2, 2, 'ffac18')
}
function mill(x, y, a) {
  // Tower, red roof, then four lattice blades.
  for (let i = 0; i < 22; i++) {
    const w = 5 + floor(i / 6)
    rect(x - w, y + i, w * 2 + 1, 1, '81545a')
    rect(x - w + 1, y + i, w * 2 - 1, 1, 'edbd81')
    rect(x - w + 1, y + i, w + 1, 1, 'fff2c0')
  }
  for (let i = 0; i < 9; i++) {
    rect(x - i, y + i - 9, 2 * i + 1, 1, '9a4540')
    rect(x - i + 1, y + i - 9, i + 1, 1, 'ee6445')
  }
  rect(x - 8, y, 17, 1, '853d3d')
  rect(x - 2, y + 14, 5, 8, '874341')
  rect(x - 1, y + 14, 3, 8, 'b45f3c')
  rect(x - 1, y + 6, 3, 4, '655367')
  rect(x, y + 6, 1, 2, '97def8')
  for (let i = 0; i < 4; i++) {
    const t = a + (i * PI) / 2,
      dx = cos(t),
      dy = sin(t)
    for (let j = 1; j < 20; j++) {
      for (let k = 0; k <= (j < 6 ? 0 : 3); k++) {
        const edge = k === 0 || j === 19 || j === 6
        rect(x + dx * j - dy * k, y + dy * j + dx * k, 2, 2, edge ? '844335' : 'c87b46')
        if (!edge) rect(x + dx * j - dy * k, y + dy * j + dx * k, 1, 1, 'fff3c1')
      }
    }
  }
  oval(x, y, 2, 2, '803c42')
  rect(x, y - 1, 2, 2, 'ffda6a')
}

const catColors = { X: '382b32', o: 'ff902e', d: 'd85a24', w: 'fff5d8', p: 'fa8b75', l: 'ffc859' }
function cat(x, y, t) {
  oval(x + 3, y, 17, 2, '66a82f')
  for (let i = 0; i < 3; i++) {
    const c = [catColors.X, catColors.o, catColors.l][i]
    for (let j = 0; j < 16; j++) {
      const s = [6, 4, 1][i]
      rect(
        x + 3 + j + i,
        y - 6 + sin(j * 0.24) * 2 - Math.max(0, j - 8) * (0.75 + 0.26 * sin(t)) + i,
        s,
        s,
        j > 12 && i === 1 ? catColors.w : c,
      )
    }
  }
  sprite(
    x - 11,
    y - 24,
    [
      '..XX...........XX...',
      '..XoXX.......XXoX...',
      '..XlpoxXXXXXXopdX...',
      '..XloooodoodooodX...',
      '..XlooooodooooooX...',
      '.XllooooooooooooodX.',
      '.XloooooooooooooodX.',
      'XloooooooooooooooodX',
      'XlooXooooooXoooooodX',
      'XlooXooooooXoooooodX',
      'XlppowwXwwwoppoodddX',
      '.XowwwwwwwwwwwooooX.',
      '..XXwwwwwwwwwwddXX..',
      '....XXwwwwwwdoooX...',
      '....XowwwwwwoooodX..',
      '....XowwwwwwodddoX..',
      '...XlowwwwwwoooooodX',
      '...XlowwwwwwoodddodX',
      '...XoowwwwwwoooooooX',
      '...XooowwwwXoooooodX',
      '...XoooXwwXooooooodX',
      '...XoooXooXoooooddX.',
      '..XwwwXwwwXwwwwddX..',
      '..XXXXXXXXXXXXXXXX..',
    ],
    catColors,
  )
  if (cos(t) > 0.98) {
    rect(x - 7, y - 16, 1, 1, catColors.o)
    rect(x, y - 16, 1, 1, catColors.o)
  }
}

function landscape(t) {
  const mobile = W < 280,
    g = H - 13
  sky(
    [
      [H * 0.15, '8ad8fd'],
      [H * 0.4, '9ee2ff'],
      [H * 0.64, 'b3ebff'],
      [H, 'ceefff'],
    ].map(([y, c]) => [round(y), c]),
  )
  clouds(0, 32, 23)
  clouds(W, 36, 25)
  clouds(25, 42, 13)
  clouds(W - 29, 44, 13)
  if (!mobile) {
    clouds(72, 24, 7)
    clouds(W - 82, 32, 6)
    clouds(W - 44, 15, 4)
    clouds(14, 8, 5)
  }
  for (let i = 0; i < 17; i++) {
    const x = rng(W),
      y = g - 12 - rng(8)
    clouds(x, y, 6 + rng(8), 'f7ffff', 'daf4ff')
  }
  for (let x = 0; x < W; x++) {
    const h = round(
      10 + (Math.abs(x - W / 2) / W) * 21 + 5 * sin(x / 18) + 2 * sin(x / 5) + 1.5 * sin(x / 3),
    )
    rect(x, g - h, 1, h, '83cbd2')
    rect(x, g - h, 1, 3, 'a2dedb')
  }
  hill(g - 10, 5, 21, 1.4, '60b998', '7bd5a0')
  hill(g - 6, 4, 17, 3.5, '7ecb50', 'a2df65')
  const ax = mobile ? 26 : 52,
    cx = W - (mobile ? 36 : 57)
  for (let x = 3; x < W; x += 5 + rng(6))
    if (x < ax - 14 || x > cx + 20 || (x > ax + 14 && x < ax + 45)) pine(x, g - 4, 10 + rng(15))
  mill(ax, g - 28, t / 4 + 0.45)
  for (let x = 0; x < W; x += 10 + rng(7)) {
    if (x < ax - 6 || x > cx + 9 || (!mobile && x > cx - 55 && x < cx - 21))
      bush(x, g - 2, 0.7 + rng(6) * 0.11)
  }
  grass(g)
  for (let i = 0; i < W / 16; i++) {
    const x = rng(W),
      y = g - 5 + rng(14)
    if (Math.abs(x - cx) > 22) flower(x, y, [white, 'ffe54d', 'ff9c87'][i % 3])
  }
  for (const x of [1, 9, 17, W - 14, W - 7, W - 1]) bush(x, H - 2, 1.05)
  for (const x of [11, 23, W - 24, W - 9]) flower(x, H - 5 - rng(6))
  cat(cx, g + 4, t)
  if (!mobile) {
    for (const [x, y] of [
      [98, 39],
      [108, 34],
      [W - 99, 20],
    ]) {
      line(x - 3, y - 1, x, y + 1, '387892')
      line(x, y + 1, x + 3, y - 1, '387892')
    }
    const x = cx - 18 + round(4 * cos(t)),
      y = g - 27 + round(3 * sin(t))
    rect(x, y, 1, 3, ink)
    rect(x - 3, y - 1, 3, 3, 'ff773e')
    rect(x + 1, y - 1, 3, 3, 'ff773e')
    if (sin(4 * t) > 0) {
      rect(x - 2, y + 1, 2, 2, sun)
      rect(x + 1, y + 1, 2, 2, sun)
    }
  }
}
gif('meadow', 368, 112, 24, 110, landscape)
gif('meadow-small', 184, 146, 24, 110, landscape)

// Short example clips include a repeated pose at both ends.
function coast(t) {
  sky([
    [9, '674ea1'],
    [17, '965ab7'],
    [25, 'dd75b0'],
    [34, 'ff8b88'],
    [45, 'ffaf72'],
    [50, 'ffcc80'],
    [H, '7958a4'],
  ])
  for (let i = 0; i < 35; i++) dot(rng(W), rng(22), 'ffcca7')
  for (let i = 0; i < 32; i++) {
    const y = rng(40)
    rect(rng(W) - 15 + 3 * sin(t), y, 5 + rng(30), rng(2) + 1, y < 20 ? 'bc75ba' : 'ffba8d')
  }
  oval(71, 37, 17, 17, 'ffce66')
  oval(71, 37, 15, 15, 'fff3a2')
  for (let i = 0; i < 4; i++) rect(48, 40 + i * 3, 42, i < 2 ? 1 : 2, 'ffa075')
  for (let y = 50; y < H; y++) {
    const w = 6 + rng(9)
    rect(69 - w + sin(t + y) * 4, y, w * 2, 1, y % 3 ? 'ff997c' : 'fff095')
  }
  for (let i = 0; i < 175; i++) {
    const y = 50 + rng(30),
      x = rng(W)
    rect(x + 3 * sin(t + y), y, rng(11) + 1, 1, ['d674a5', 'ffae89', 'a36ab0'][i % 3])
  }
  for (const [x, y] of [
    [34, 23],
    [43, 18],
    [103, 31],
  ]) {
    const yy = y + round(sin(2 * t + x)),
      dx = 3 * sin(t)
    line(x + dx - 3, yy - 1, x + dx, yy + 1, '503776')
    line(x + dx, yy + 1, x + dx + 3, yy - 1, '503776')
  }
  for (let x = 0; x < W; x++) {
    const h = Math.max(0, 17 - x * 0.4, 12 - (W - x) * 0.32)
    if (h > 0) rect(x, round(50 - h) - rng(3), 1, round(h) + 4, '643e7c')
    const h2 = round(Math.max(0, 13 - x * 0.32, 20 - (W - x) * 0.49)) + rng(3)
    rect(x, H - h2, 1, h2, '342854')
  }
  for (const [x, y] of [
    [125, 16],
    [137, 28],
  ]) {
    line(x + 10, 76, x, y, '322651', 3)
    for (const d of [-1, 1]) {
      for (const slope of [-0.9, -0.32, 0.1, 0.65]) {
        for (let i = 0; i < 19; i++) {
          const yy = y + slope * i + i * i * 0.032
          rect(x + i * d, yy, 2, i % 3 === 0 ? 3 : 5, '322651')
        }
      }
    }
  }
}
function space(t) {
  sky([[H, '262759']])
  oval(87, 60, 85, 34, '362d75')
  for (let i = 0; i < 96; i++) {
    const x = (rng(W) + W - round((W * t) / tau)) % W,
      y = rng(H)
    if (i % 11 === 0) star(x, y, 'ffefbd', 2)
    else rect(x, y, 1 + rng(2), 1, ['8778cf', '4e57ad', 'bbcef7'][i % 3])
  }
  oval(118, 6, 21, 21, 'b373dd')
  oval(121, 3, 19, 20, 'e997ed')
  line(87, 26, 150, -15, '83e7ff', 4)
  line(92, 26, 151, -12, '297dd6', 2)
  oval(121, 2, 14, 13, 'e997ed')
  oval(9, 74, 17, 19, '5f65c5')
  oval(11, 75, 15, 17, '84a2ff')
  const y = round(17 + 6 * sin(t)),
    x = 46
  const plume = round(5 + 3 * cos(t * 5))
  for (let i = 0; i < plume; i++) {
    const length = 12 - i
    rect(x - 3 - i * 2, y + 28 + i * 2, length, length, 'ff7541')
    rect(x - 1 - i * 2, y + 30 + i * 2, length - 4, length - 4, 'ffdc6c')
  }
  sprite(
    x - 6,
    y - 3,
    [
      '...............XXXXXX',
      '.............XXrrrrrX',
      '...........XXwwrrrrrX',
      '..........XwwwrrrrrrX',
      '........XXwwwwwrrrrX.',
      '.......XwwwwwwwwrrrX.',
      '....XXXwwwwXXXwwwrX..',
      '..XXrrwwwwXbbdXwwX...',
      '.XrrrwwwwwXbcdXwwX...',
      'XrrrwwwsswwXXXwwX....',
      'XXXXwwsswwwwwwwX.....',
      '...XsswwwwwwssX......',
      '...XrwwwwwsssX.......',
      '...XrrwwwsssX........',
      '..XoXrrssrrX.........',
      '.XooXXXsrrrX.........',
      'XoooyyXXrrX..........',
      'XoyyyyXXrX...........',
      'XyyXXX.XX............',
      'XXX..................',
    ],
    {
      X: '251947',
      r: 'ff5368',
      w: white,
      d: '147cc0',
      s: 'acc8ea',
      b: '53ddff',
      c: white,
      o: 'ff882c',
      y: 'ffe661',
    },
    2,
  )
}
function pond(t) {
  sky([[H, '43bfb2']])
  for (let i = 0; i < 120; i++) {
    const y = rng(H)
    rect(rng(W) + 2 * sin(y + t), y, rng(19), 2, ['88dbb3', '2aa9a7', '53d3b7'][i % 3])
  }
  for (const [x, y, r] of [
    [16, 25, 16],
    [136, 31, 16],
    [108, 75, 22],
    [42, 4, 20],
    [4, 68, 19],
    [73, 54, 36],
  ]) {
    oval(x, y + 3, r, r >> 1, '186b69')
    oval(x, y, r, r >> 1, '418c3f')
    oval(x, y - 2, r, r >> 1, '86c83c')
    line(x - r + 2, y - 6, x, y, 'bce754', 2)
  }
  for (const [x, y] of [
    [20, 21],
    [121, 62],
  ]) {
    oval(x, y, 10, 4, 'd35380')
    oval(x, y - 4, 8, 4, 'ff9eb5')
    oval(x - 5, y - 5, 3, 5, 'ffe1d5')
    oval(x + 6, y - 5, 3, 5, 'ffe1d5')
    oval(x, y - 2, 4, 2, sun)
  }
  const x = 46,
    y = round(14 + 1.5 * sin(t))
  oval(x + 25, 56, 27, 5, '388749')
  sprite(
    x,
    y,
    [
      '...XXXX.........XXXX...',
      '..XllllX.......XllllX..',
      '.XlgggggX.....XlgggggX.',
      '.XlgXXggXXXXXXXlgXXggX.',
      '.XlgXXgggggggggggXXggX.',
      'XlggooogggggggggooogggX',
      'XlgggggggXgggXggggggggX',
      '.XggggggggXXXggggggggX.',
      '..XggggwwwwwwwwwggggX..',
      '...XXgwwwwwwwwwwwgXX...',
      '...XgXwwwwwwwwwwwXgX...',
      '..XggXgwwwwwwwwwgXggX..',
      '.XgggXgwwwwwwwwwgXgggX.',
      '.XgggXgwwwwwwwwwgXgggX.',
      '..XXXXgXwwwwwwwXgXXXX..',
      '.XgglggXwwwwwwwXgglggX.',
      '.XXXXXXXXXXXXXXXXXXXXX.',
    ],
    { X: '193f39', g: '8dd83c', l: 'd3fb63', o: 'ffa48e', w: 'fff5c5' },
    2,
  )
  if (cos(t) > 0.96) {
    rect(x + 8, y + 6, 4, 2, '8dd83c')
    rect(x + 34, y + 6, 4, 2, '8dd83c')
  }
  for (const [x, y] of [
    [34, 44],
    [116, 25],
    [93, 10],
    [24, 68],
  ])
    star(x, y, 'fffabe', 2 + round(sin(t + x)))
}
function runner(t) {
  sky([
    [48, 'ffc565'],
    [H, 'ffe597'],
  ])
  for (let i = 0; i < 18; i++)
    rect((rng(W) + W - round((W * t) / tau)) % W, rng(48), 4 + rng(20), 2, 'ffe19e')
  for (let i = 0; i < 5; i++)
    clouds(((i * 36 + 180 - round((36 * t) / tau)) % 180) - 18, 42 + (i % 2) * 2, 12, 'fff0cf', 'ffdb8b')
  rect(0, 60, W, 20, 'fca553')
  for (let i = 0; i < 35; i++)
    rect((rng(W) + W - round((W * t) / tau)) % W, 60 + rng(20), 1 + rng(9), 2, 'e87645')
  oval(72, 64, 26, 3, 'bd583d')
  const y = round(17 + 2 * cos(t * 4))
  for (let i = 0; i < 2; i++) {
    const a = 2 * t + i * PI
    for (const x of [46, 65]) {
      const direction = x < 55 ? -1 : 1
      const paw = x + direction * round(2 + 10 * sin(a))
      const h = y + round(36 + 2 * cos(a))
      line(x, y + 29, paw, h, catColors.X, 10)
      rect(paw, h + 3, 12, 7, catColors.X)
      line(x + 2, y + 30, paw + 2, h + 1, i ? catColors.o : catColors.d, 6)
      rect(paw + 2, h + 5, 8, 3, i ? catColors.w : catColors.l)
    }
  }
  sprite(
    30,
    y,
    [
      '....................X......X......',
      '...................XoX....XoX.....',
      '..................XoloXXXXodoX....',
      '...XXXX...........XloooddoodoX....',
      '..XllllX.........XlooooddoodooX...',
      '.XloodoX.........XloooooooooooX...',
      'XlooXXX..........XooXoooooooXoX...',
      'XloX.............XooXoooooooXoX...',
      'XloX.....XXXXXXX.XoppowwXwwoppoX..',
      'XoodXXXXXlllllllXoowwwwwwwwwwwX...',
      '.XooooolldoodoodoXoowwwwwwwwwX....',
      '..XoooooodoodooodoXooooooooXX.....',
      '...XXXoooooooooooooXXXXXXXX.......',
      '.....XoooooooooooowwwoooX.........',
      '.....XooooooowwwwwwwwwooX.........',
      '.....XdoooowwwwwwwwwwwoX..........',
      '......XdoowwwwwwwwwwooX...........',
      '.......XXXXXXXXXXXXXXX............',
    ],
    catColors,
    2,
  )
  for (let i = 0; i < 3; i++) rect(13 + i * 7, 52 + 5 * i, 3 + i * 3, 2, white)
}
gif('dash', 144, 80, 25, 60, runner, true)
gif('sunset', 144, 80, 33, 80, coast, true)
gif('orbit', 144, 80, 29, 70, space, true)
gif('lily', 144, 80, 21, 90, pond, true)
