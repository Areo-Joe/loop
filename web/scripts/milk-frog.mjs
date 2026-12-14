// The first example is a 144 × 80 pixel sprite animation. Key the poses by
// hand so the gloves land on the head and chin at the expression changes.
const ink = '412936',
  skin = 'ffda54',
  light = 'fff187',
  gold = 'f5ac39',
  shade = 'dc7a34'
const white = 'fffceb'
const glove = { X: ink, h: 'a0784d', b: '795039', d: '583635' }
const thumb = [
  '....XXXX.............',
  '...XhhbbX............',
  '...XhhhbbX...........',
  '...XhhbbbX...........',
  '...XhhbbbX...........',
  '...XhbbbbX...........',
  '...XhbbbbX...........',
  '...XhbbbbXXXXXXX.....',
  '..XhhbbbXhhhhhhhXX...',
  '..XhbbbbbbbbbbbbbbX..',
  '.XhhbbbbbbbbbbbbbbX..',
  '.XhbbbbbbddddddddX...',
  'XhhbbbbbbXXXXXXXbbX..',
  'XhbbbbbbbbbbbbbbbbX..',
  'XhbbbbbbbbbbbbbbbdX..',
  'XbbbbbbbbddddddddX...',
  'XbbbbbbbbbXXXXXXXbX..',
  'XbbbbbbbbbbbbbbbbdX..',
  '.XbbbbbbbbbbbbbbdX...',
  '.XdbbbbbbbddddddX....',
  '..XdbbbbbbXXXXXXbX...',
  '..XddbbbbbbbbbbbdX...',
  '...XdddbbbbbbbddX....',
  '....XXddddddddXX.....',
  '......XXXXXXXX.......',
]
const grip = [
  '.........XXXXXX.',
  '.......XXhhhhhX.',
  '.....XXhhbbbddX.',
  '....XhhbbbXXXX..',
  '...XhhbbXhhhhhX.',
  '..XhhbbXbbbbbbX.',
  '..XhbbbbbbXXXX..',
  '.XhhbbbbXbbbbX..',
  '.XhbbbbbbbbbdX..',
  'XhhbbbbbbdXX....',
  'XhbbbbbbbdX.....',
  'XbbbbbbbdX......',
  'XdbbbbbbdX......',
  '.XddbbbdX.......',
  '..XddddX........',
  '...XXXX.........',
]
const mirror = grip.map((row) => [...row].reverse().join(''))

// Interpolate at the pixel grid. Each row is [frame, ...joint coordinates].
function pose(frame, keys) {
  const i = keys.findIndex((k) => k[0] > frame)
  const [a, ...start] = keys[i - 1]
  const [b, ...end] = keys[i]
  return start.map((v, j) => Math.round(v + ((end[j] - v) * (frame - a)) / (b - a)))
}

export function milkFrog({ rect, oval, line, sprite, star, clouds }) {
  function backdrop(t, shock) {
    // Rays, soft clouds and twinkles sit behind the character's silhouette.
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 144; x++) {
        const ray = Math.sin(16 * Math.atan2(y - 44, x - 72) + 0.45 * Math.sin(t))
        const band = Math.min(3, Math.floor(y / 14)) + (ray > 0.5 ? 1 : 0)
        rect(x, y, 1, 1, ['ff835b', 'ff9361', 'ffa768', 'ffb76f', 'ffc77a'][band])
      }
    }
    for (const [x, y, r] of [
      [-3, 53, 12],
      [136, 59, 17],
      [16, 74, 16],
      [118, 82, 17],
    ]) {
      clouds(x + 2 * Math.sin(t), y, r, 'fff0c1', 'ffda93')
    }
    for (const [x, y] of [
      [9, 22],
      [43, 8],
      [128, 38],
      [113, 14],
      [22, 63],
      [131, 71],
    ]) {
      star(x, y, white, 2 + Math.round(Math.cos(t * 3 + x)))
    }
    if (shock) {
      for (const [x, y, dx, dy] of [
        [20, 25, -10, -5],
        [23, 19, -6, -9],
        [122, 20, 7, -10],
        [125, 26, 11, -5],
      ]) {
        line(x, y, x + dx, y + dy, ink, 4)
        line(x, y, x + dx - 1, y + dy - 1, white, 3)
      }
    }
  }

  // A continuous pear-shaped contour from the crown to the belly.
  function body(cx, top, lean) {
    const profile = [
      [0, 5],
      [1, 9],
      [3, 13],
      [6, 16],
      [11, 19],
      [17, 20],
      [25, 21],
      [32, 24],
      [42, 30],
      [53, 34],
      [70, 38],
      [90, 39],
    ]
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 80 - top; i++) {
        const [r] = pose(i, profile)
        const x = cx + Math.round(lean * Math.min(1, i / 54)),
          y = top + i
        if (!pass) {
          rect(x - r - 2, y - 2, 2 * r + 5, 5, ink)
          continue
        }
        rect(x - r, y, 2 * r + 1, 1, skin)
        rect(x - r, y, Math.min(2 * r + 1, i < 3 ? 26 : i < 7 ? 10 : i < 20 ? 4 : 2), 1, light)
        if (i > 6) rect(x + r - (i > 26 ? 4 : 2), y, i > 26 ? 5 : 3, 1, gold)
        if (i > 32) rect(x + r - 1, y, 2, 1, shade)
      }
    }
    oval(cx + 3, top + 30, 15, 5, 'ffc144')
    oval(cx + 2, top + 27, 16, 5, skin)
    rect(cx - 11, top + 5, 6, 2, white)
    rect(cx - 14, top + 7, 3, 2, white)
  }

  function belly(x, top) {
    oval(x, top + 72, 27, 30, gold)
    oval(x, top + 73, 27, 29, 'fffad1')
    oval(x + 2, top + 77, 25, 30, 'ffeab1')
  }

  function limb(x, y, u, v, r, s, c) {
    const n = Math.max(Math.abs(u - x), Math.abs(v - y), 1)
    for (let i = 0; i <= n; i++) {
      const a = Math.round(x + ((u - x) * i) / n),
        b = Math.round(y + ((v - y) * i) / n)
      const radius = Math.round(r + ((s - r) * i) / n)
      oval(a, b, radius, radius, c)
    }
  }

  // A single silhouette keeps both segments connected at the elbow.
  function arm(sx, sy, ex, ey, wx, wy, outline) {
    if (outline) {
      limb(sx, sy, ex, ey, 12, 11, ink)
      limb(ex, ey, wx, wy, 11, 8, ink)
      return
    }
    // Merge the upper arm into the chest without a shaded shoulder cap.
    limb(sx, sy, ex, ey, 10, 9, skin)
    limb(ex, ey, wx, wy, 9, 6, shade)
    limb(ex, ey - 1, wx, wy - 1, 8, 5, gold)
    limb(ex, ey - 2, wx, wy - 2, 7, 4, skin)
    limb(ex, ey - 5, wx, wy - 4, 3, 2, light)
    oval(ex, ey - 2, 7, 6, skin)
  }

  return (t, f) => {
    const shock = f >= 16 && f <= 30
    const cry = f >= 33 && f <= 46
    const blink = f === 9 || f === 10 || f === 14 || f === 32 || f === 47
    const [cx, top, lean, look] = pose(f, [
      [0, 79, 12, -6, 4],
      [5, 80, 10, -6, 4],
      [11, 79, 12, -6, 4],
      [14, 78, 16, -5, 3],
      [16, 72, 7, 0, 0],
      [18, 72, 6, 0, 0],
      [20, 71, 10, 1, 0],
      [23, 73, 7, -1, 0],
      [25, 71, 9, 1, 0],
      [28, 72, 7, 0, 0],
      [30, 72, 8, 0, 0],
      [33, 67, 13, 6, -4],
      [38, 65, 15, 8, -5],
      [42, 66, 13, 7, -5],
      [46, 65, 15, 8, -5],
      [48, 70, 17, 3, -2],
      [51, 80, 9, -6, 4],
      [54, 79, 12, -6, 4],
    ])
    const [el, ey, wl, wy, er, ry, wr, hy] = pose(f, [
      [0, 34, 65, 45, 51, 112, 66, 115, 86],
      [5, 33, 63, 44, 47, 113, 65, 116, 85],
      [11, 34, 65, 45, 51, 112, 66, 118, 88],
      [13, 34, 66, 41, 54, 114, 67, 132, 79],
      [14, 34, 67, 38, 56, 115, 62, 131, 57],
      [16, 29, 48, 36, 28, 115, 48, 108, 28],
      [18, 34, 34, 52, 16, 110, 34, 92, 16],
      [30, 34, 34, 52, 16, 110, 34, 92, 16],
      [32, 32, 47, 38, 32, 115, 54, 120, 42],
      [33, 32, 61, 42, 47, 116, 63, 128, 59],
      [34, 34, 70, 48, 55, 114, 67, 128, 79],
      [35, 35, 76, 52, 59, 111, 72, 116, 88],
      [46, 36, 76, 52, 59, 110, 74, 104, 84],
      [48, 37, 74, 45, 62, 112, 71, 108, 85],
      [51, 33, 63, 44, 46, 113, 65, 116, 85],
      [54, 34, 65, 45, 51, 112, 66, 115, 86],
    ])
    backdrop(t, shock)
    const gripHead = f >= 18 && f <= 30
    const offset = gripHead ? top - 6 : 0
    const shoulder = cx + lean
    const left = [shoulder - 22, top + 41, el, ey, wl, wy + offset]
    const right = [shoulder + 22, top + 41, er, ry, wr, hy + offset]
    const bothUp = f >= 15 && f <= 33
    arm(...left, true)
    arm(...right, true)
    if (!bothUp) arm(...right, false)
    body(cx, top, lean)
    arm(...left, false)
    if (bothUp) arm(...right, false)
    belly(shoulder + 3, top)
    if (f >= 15 && f <= 32) {
      sprite(wl - 5, wy + offset - 12, grip, glove)
    } else {
      const hand = cry || f === 47 ? thumb.slice(7) : thumb
      sprite(wl - 7, wy - hand.length + 4, hand, glove)
    }
    if (f >= 15 && f <= 32) sprite(wr - 10, hy + offset - 12, mirror, glove)
    else if (f >= 12 && f <= 34) sprite(wr - 5, hy - 10, grip, glove)

    const mx = cx + look
    for (const side of [-1, 1]) {
      const x = mx + side * (cry ? 10 : 12) - 2 * Math.sign(look),
        y = top + 14 + (cry ? -side * 2 : 0)
      if (blink) {
        rect(x - 3, y, 7, 2, ink)
        continue
      }
      const r = shock ? 6 : 5
      oval(x, y, r + 1, r + 2, '8e843e')
      oval(x, y, r, r + 1, '83b84c')
      oval(x, y + 1, r - 1, r, 'c5ed74')
      oval(x + Math.sign(look), y + 1, r - 2, r - 1, '20232b')
      rect(x - 1, y - 2, 2, 2, white)
      if (cry) {
        for (let i = -6; i <= 6; i++) {
          const brow = Math.round(y - 3 + side * i * 0.45)
          rect(x + i, y - 7, 1, brow - y + 8, skin)
          rect(x + i, brow, 1, 2, 'a7652e')
        }
        rect(x - 4, y + 4, 8, 2, 'bffaff')
        const elapsed = f - 33 + (side === 1 ? 1 : 0)
        const fall = Math.min(15, elapsed * 3)
        const tx = x + side * 3
        rect(tx - 1, y + 5, 3, fall, '56c5f5')
        rect(tx, y + 5, 1, fall, white)
        const dy = y + 5 + fall + (elapsed > 5 ? ((elapsed - 5) % 7) ** 2 : 0)
        oval(tx, dy, 2, 3, '64caff')
        rect(tx - 1, dy - 1, 2, 2, white)
      }
    }
    const mouth = top + 26
    if (shock) {
      oval(mx, mouth, 7, 6, 'bc622f')
      oval(mx, mouth, 6, 5, '341d31')
      oval(mx, mouth + 3, 4, 1, 'f87c78')
    } else if (cry) {
      for (let i = -8; i <= 8; i++) rect(mx + i, mouth - 2 + Math.round((i * i) / 16), 1, 2, ink)
    } else {
      rect(mx - 5, mouth, 13, 2, ink)
      rect(mx + 8, mouth - 1, 2, 2, ink)
    }
    if (f < 14 || f >= 50) {
      star(wl - 11, wy - 24, white, 3 + Math.round(1.5 * Math.sin(t * 4)))
      star(wl - 17, wy - 15, 'fff7a3', 2)
    }
  }
}
