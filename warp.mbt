///|
/// On flat-color sprites, exact integer translations preserve hard edges.
/// Shading and dithering have many different, but close, adjacent colors.
/// Check the moving area so a detailed still background does not decide.
fn shaded_seam(a : Canvas, b : Canvas) -> Bool {
  fn similar(p : Int32, q : Int32) -> Bool {
    let d = pixel_distance(p, q)
    d > 0 && d < 96
  }
  let mut varied = 0
  let mut changed = 0
  for y, row in a {
    for x in 0..<row.length() {
      if row[x] == b[y][x] {
        continue
      }
      changed += 1
      if (
          x > 0 &&
          (similar(row[x], row[x - 1]) || similar(b[y][x], b[y][x - 1]))
        ) ||
        (
          y > 0 &&
          (similar(row[x], a[y - 1][x]) || similar(b[y][x], b[y - 1][x]))
        ) {
        varied += 1
      }
    }
  }
  varied >= 16 && varied * 5 >= changed
}

///|
/// A stationary edge can have palette noise between frames. Compare the
/// temporal change with local contrast rather than requiring exact RGB.
/// Leave flat areas free so a subject can move through empty space.
fn stationary_nodes(
  a : Canvas,
  b : Canvas,
  cols : Int32,
  rows : Int32,
) -> FixedArray[Bool] {
  let w = a[0].length()
  let h = a.length()
  FixedArray::makei(cols * rows, k => {
    let cx = k % cols * 8
    let cy = k / cols * 8
    let mut change = 0
    let mut contrast = 0
    // Check the entire support of the bilinear basis at this node.
    for y in (cy - 8).max(0)..<(cy + 8).min(h) {
      for x in (cx - 8).max(0)..<(cx + 8).min(w) {
        let p = a[y][x]
        change += pixel_distance(p, b[y][x])
        if x > (cx - 8).max(0) {
          contrast += pixel_distance(p, a[y][x - 1])
        }
        if y > (cy - 8).max(0) {
          contrast += pixel_distance(p, a[y - 1][x])
        }
      }
    }
    contrast > 0 && change * 4 <= contrast
  })
}

///|
/// Offsets from linear motion in 1/64 px. Subtract the same offset from
/// both inverse samples, leaving their endpoint correspondence intact.
priv struct BendGrid {
  x : FixedArray[Int32]
  y : FixedArray[Int32]
}

///|
let straight : BendGrid = { x: [], y: [], }

///|
/// Fit a continuous displacement field at the requested time. Each match
/// contributes at its intermediate position instead of copying a rectangle
/// of image pixels there. Neighboring nodes share evidence across gaps.
fn warp_grid(
  paths : Array[Track],
  cols : Int32,
  rows : Int32,
  stationary : FixedArray[Bool],
  step : Int32,
  steps : Int32,
  bends : FixedArray[(Double, Double)],
) -> (FixedArray[Int32], FixedArray[Int32], FixedArray[Bool], BendGrid) {
  let size = cols * rows
  let curved = !bends.is_empty()
  let t = step.to_double() / steps.to_double()
  let factor = t * (1.0 - t)
  // With one well-supported displacement and no fixed edges, the smoothness
  // problem has a constant solution. Starting from zero and stopping after
  // twelve iterations can shorten a lone track enough to lose the subject.
  let uniform = paths.length() > 1 &&
    !stationary.contains(true) &&
    paths.all(p => {
      p.confidence >= 80 && p.dx == paths[0].dx && p.dy == paths[0].dy
    })
  fn constant(bend : BendGrid) {
    (
      FixedArray::make(size, paths[0].dx * 64),
      FixedArray::make(size, paths[0].dy * 64),
      stationary,
      bend,
    )
  }
  if uniform {
    if !curved {
      return constant(straight)
    }
    if bends.all(v => v == bends[0]) {
      return constant({
        x: FixedArray::make(size, (bends[0].0 * factor * 64.0).round().to_int()),
        y: FixedArray::make(size, (bends[0].1 * factor * 64.0).round().to_int()),
      })
    }
  }
  let weight = FixedArray::make(size, 0.0)
  let dx = FixedArray::make(size, 0.0)
  let dy = FixedArray::make(size, 0.0)
  let bx = FixedArray::make(if curved { size } else { 0 }, 0.0)
  let by = FixedArray::make(bx.length(), 0.0)
  for n, p in paths {
    let ox = if curved { bends[n].0 * factor } else { 0.0 }
    let oy = if curved { bends[n].1 * factor } else { 0.0 }
    let x = ((p.x0 + p.x1).to_double() * 0.5 + p.dx.to_double() * t + ox) / 8.0
    let y = ((p.y0 + p.y1).to_double() * 0.5 + p.dy.to_double() * t + oy) / 8.0
    if x < 0.0 ||
      y < 0.0 ||
      x >= (cols - 1).to_double() ||
      y >= (rows - 1).to_double() {
      continue
    }
    let col = x.to_int()
    let row = y.to_int()
    let fx = x - col.to_double()
    let fy = y - row.to_double()
    let trust = p.confidence.to_double() / 100.0
    for j in 0..<2 {
      let wy = if j == 0 { 1.0 - fy } else { fy }
      for i in 0..<2 {
        let wx = if i == 0 { 1.0 - fx } else { fx }
        let k = (row + j) * cols + col + i
        let w = wx * wy * trust * trust
        weight[k] += w
        dx[k] += w * p.dx.to_double()
        dy[k] += w * p.dy.to_double()
        if curved {
          bx[k] += w * ox
          by[k] += w * oy
        }
      }
    }
  }
  // A verified track crossing an otherwise stationary detail can occlude it.
  let pinned = FixedArray::makei(size, i => stationary[i] && weight[i] == 0.0)
  // Solve the quadratic data + smoothness objective by relaxation. Weak
  // and unsupported matches follow their neighbors; strong ones stay local.
  fn solve(data : FixedArray[Double]) -> FixedArray[Int32] {
    let v = FixedArray::make(size, 0.0)
    for _ in 0..<12 {
      for j in 0..<rows {
        let k = j * cols
        let up = (j - 1).max(0) * cols
        let down = (j + 1).min(rows - 1) * cols
        for i in 0..<cols {
          if pinned[k + i] {
            continue
          }
          let sum = v[up + i] +
            v[down + i] +
            v[k + (i - 1).max(0)] +
            v[k + (i + 1).min(cols - 1)]
          v[k + i] = (data[k + i] + 0.35 * sum) / (weight[k + i] + 1.4)
        }
      }
    }
    FixedArray::makei(size, k => (v[k] * 64.0).round().to_int())
  }
  let bend : BendGrid = if curved {
    { x: solve(bx), y: solve(by), }
  } else {
    straight
  }
  // Neighbors can disagree about acceleration while the endpoints still
  // agree on a single translation. Only the bend needs smoothing then.
  if uniform {
    return constant(bend)
  }
  (solve(dx), solve(dy), pinned, bend)
}

///|
/// Interpolate the four surrounding grid nodes in 1/64 pixel units.
fn warp_offset(
  grid : FixedArray[Int32],
  i : Int32,
  cols : Int32,
  x : Int32,
  y : Int32,
) -> Int32 {
  let top = grid[i] * (8 - x) + grid[i + 1] * x
  let bottom = grid[i + cols] * (8 - x) + grid[i + cols + 1] * x
  (top * (8 - y) + bottom * y + 32) >> 6
}

///|
/// Returned for every pixel, so keep these coordinates unboxed.
#valtype
priv struct WarpCoordinates {
  u : Int32
  v : Int32
  dx : Int32
  dy : Int32
}

///|
/// Refinement, visibility checks and the final render must sample the
/// same two points. The bend is a common translation in output space.
fn warp_coordinates(
  gx : FixedArray[Int32],
  gy : FixedArray[Int32],
  bend : BendGrid,
  cols : Int32,
  x : Int32,
  y : Int32,
  step : Int32,
  steps : Int32,
) -> WarpCoordinates {
  let i = y / 8 * cols + x / 8
  let dx = warp_offset(gx, i, cols, x % 8, y % 8)
  let dy = warp_offset(gy, i, cols, x % 8, y % 8)
  let u = x * 64 - dx * step / steps
  let v = y * 64 - dy * step / steps
  if bend.x.is_empty() {
    return { u, v, dx, dy, }
  }
  {
    u: u - warp_offset(bend.x, i, cols, x % 8, y % 8),
    v: v - warp_offset(bend.y, i, cols, x % 8, y % 8),
    dx,
    dy,
  }
}

///|
fn sample_bilinear(frame : Canvas, x : Int32, y : Int32) -> Int32 {
  let w = frame[0].length()
  let h = frame.length()
  let u = x.clamp(min=0, max=(w - 1) * 64)
  let v = y.clamp(min=0, max=(h - 1) * 64)
  let i = u >> 6
  let j = v >> 6
  let right = (i + 1).min(w - 1)
  let below = (j + 1).min(h - 1)
  let top = mix_rgb(frame[j][i], frame[j][right], u & 63, 64)
  let bottom = mix_rgb(frame[below][i], frame[below][right], u & 63, 64)
  mix_rgb(top, bottom, v & 63, 64)
}

///|
/// Foreground evidence grows with motion up to one tile.
fn Motion::motion_weight(self : Motion) -> Int32 {
  self.gain * self.dx.abs().max(self.dy.abs()).min(8) / 8
}

///|
/// Only bias the blend where the samples actually disagree. Preserve
/// binary alpha and the exact time weights when both sources agree.
fn visible_mix(
  p : Int32,
  q : Int32,
  step : Int32,
  steps : Int32,
  bias : Int32,
) -> Int32 {
  if p == transparent || q == transparent || bias == 0 {
    return mix_rgb(p, q, step, steps)
  }
  let conflict = (pixel_distance(p, q) - 24).clamp(min=0, max=96)
  let skew = bias.clamp(min=-100, max=100) * conflict / 120
  let left = (steps - step) * (100 + skew)
  let right = step * (100 - skew)
  mix_rgb(p, q, right, left + right)
}

///|
/// When the two warped colors disagree, prefer the endpoint with
/// stronger moving-foreground evidence. Average the four adjacent
/// blocks at each grid node for a soft mask across block boundaries.
fn foreground_bias(
  forward : Flow,
  back : Flow,
  cols : Int32,
  rows : Int32,
) -> FixedArray[Int32] {
  FixedArray::makei(cols * rows, k => {
    let x = k % cols * 8
    let y = k / cols * 8
    let mut bias = 0
    for j in 0..<2 {
      for i in 0..<2 {
        let u = x + i * 8 - 4
        let v = y + j * 8 - 4
        bias += forward.at(u, v).motion_weight() - back.at(u, v).motion_weight()
      }
    }
    bias / 4
  })
}

///|
/// Check a tile around the projected point too. A single matching
/// color is common in dithered textures and along thin stationary edges.
fn uniform_background(
  frame : Canvas,
  x : Int32,
  y : Int32,
  color : Int32,
) -> Bool {
  if frame[y][x] != color {
    return false
  }
  for j in (y - 4).max(0)..<(y + 5).min(frame.length()) {
    for i in (x - 4).max(0)..<(x + 5).min(frame[j].length()) {
      if frame[j][i] != color {
        return false
      }
    }
  }
  true
}

///|
/// Where a warped neighborhood aligns worse than the unshifted pair,
/// reduce its influence. Deciding per pixel would speckle the edges.
/// Sample the same inverse map used to render, including strain limits.
fn warp_rejection(
  a : Canvas,
  b : Canvas,
  gx : FixedArray[Int32],
  gy : FixedArray[Int32],
  cols : Int32,
  step : Int32,
  steps : Int32,
  bend~ : BendGrid = straight,
) -> FixedArray[Int32] {
  let w = a[0].length()
  let h = a.length()
  // Allow six levels of quantization noise per RGB channel.
  let noise = 18
  FixedArray::makei(gx.length(), k => {
    let cx = k % cols * 8
    let cy = k / cols * 8
    // Check all four pixel parities separately so an improvement on
    // adjacent pixels cannot hide a damaged one-pixel edge.
    let mut loss = 0
    let mut groups = 0
    for phase in 0..<4 {
      let mut direct = 0
      let mut warped = 0
      let mut samples = 0
      let left = (cx - 5).max(0) + phase % 2
      let top = (cy - 5).max(0) + phase / 2
      for y = top; y < (cy + 6).min(h); y = y + 2 {
        for x = left; x < (cx + 6).min(w); x = x + 2 {
          let { u, v, dx, dy, } = warp_coordinates(
            gx, gy, bend, cols, x, y, step, steps,
          )
          let p = sample_bilinear(a, u, v)
          let q = sample_bilinear(b, u + dx, v + dy)
          let mut baseline = pixel_distance(a[y][x], b[y][x])
          let error = pixel_distance(p, q)
          // A moving subject can cross an otherwise empty background.
          // Check the area it vacated in B and the area it will cover in
          // A before attributing the mismatch to a moving silhouette.
          if error > noise && baseline <= noise {
            let ax = ((u + 32) >> 6).clamp(min=0, max=w - 1)
            let ay = ((v + 32) >> 6).clamp(min=0, max=h - 1)
            let bx = ((u + dx + 32) >> 6).clamp(min=0, max=w - 1)
            let by = ((v + dy + 32) >> 6).clamp(min=0, max=h - 1)
            if uniform_background(b, ax, ay, b[y][x]) &&
              uniform_background(a, bx, by, a[y][x]) {
              let leaving = pixel_distance(a[ay][ax], b[ay][ax])
              let entering = pixel_distance(a[by][bx], b[by][bx])
              baseline = baseline.max(leaving.max(entering).min(error))
            }
          }
          direct += baseline
          warped += error
          samples += 1
        }
      }
      let margin = noise * samples
      // Average only the penalties. Taking the maximum lets a single
      // outlier suppress a small moving subject.
      if samples > 0 {
        let reject = (warped - direct - margin) * 100 / (direct + margin + 1)
        loss += reject.max(0)
        groups += 1
      }
    }
    (loss / groups.max(1)).min(100)
  })
}

///|
/// Gather from both endpoints for every output pixel. No holes, conflicting
/// pixel ownership or integer jumps between independently translated tiles.
fn warp_seam(
  a : Canvas,
  b : Canvas,
  paths : Array[Track],
  count : Int32,
  forward : Flow,
  back : Flow,
  bends~ : FixedArray[(Double, Double)] = [],
) -> Array[Canvas] {
  let w = a[0].length()
  let h = a.length()
  let cols = (w + 7) / 8 + 1
  let rows = (h + 7) / 8 + 1
  let steps = count + 1
  let stationary = stationary_nodes(a, b, cols, rows)
  let visibility = foreground_bias(forward, back, cols, rows)
  Array::makei(count, index => {
    let step = index + 1
    let (gx, gy, pinned, bend) = warp_grid(
      paths, cols, rows, stationary, step, steps, bends,
    )
    if !bends.is_empty() {
      limit_strain(bend.x, cols, rows, pinned, falloff=2 * 64)
      limit_strain(bend.y, cols, rows, pinned, falloff=2 * 64)
    }
    refine_warp(a, b, gx, gy, cols, pinned, step, steps, bend)
    limit_strain(gx, cols, rows, pinned)
    limit_strain(gy, cols, rows, pinned)
    let rejection = warp_rejection(a, b, gx, gy, cols, step, steps, bend~)
    FixedArray::makei(h, y => {
      FixedArray::makei(w, x => {
        let i = y / 8 * cols + x / 8
        let { u, v, dx, dy, } = warp_coordinates(
          gx, gy, bend, cols, x, y, step, steps,
        )
        let p = sample_bilinear(a, u, v)
        let q = sample_bilinear(b, u + dx, v + dy)
        let bias = warp_offset(visibility, i, cols, x % 8, y % 8)
        let moved = visible_mix(p, q, step, steps, bias)
        let reject = warp_offset(rejection, i, cols, x % 8, y % 8)
        if reject > 0 {
          mix_rgb(moved, mix_rgb(a[y][x], b[y][x], step, steps), reject, 100)
        } else {
          moved
        }
      })
    })
  })
}

///|
fn intensity(p : Int32) -> Int32 {
  if p == transparent {
    0
  } else {
    ((p >> 16) + ((p >> 7) & 510) + (p & 255)) >> 2
  }
}

///|
/// Align remaining contrast edges with small, regularized Lucas-Kanade
/// corrections at grid nodes. Use the current warp at every sample in
/// the patch so the solver can follow a rotating or deforming surface.
fn refine_warp(
  a : Canvas,
  b : Canvas,
  gx : FixedArray[Int32],
  gy : FixedArray[Int32],
  cols : Int32,
  pinned : FixedArray[Bool],
  step : Int32,
  steps : Int32,
  bend : BendGrid,
) -> Unit {
  let w = a[0].length()
  let h = a.length()
  let rx = FixedArray::make(gx.length(), 0)
  let ry = FixedArray::make(gy.length(), 0)
  for radius in [3, 2, 1] {
    for k in 0..<gx.length() {
      if pinned[k] {
        continue
      }
      let cx = k % cols * 8
      let cy = k / cols * 8
      let mut xx = 2048.0
      let mut xy = 0.0
      let mut yy = 2048.0
      let mut ex = 0.0
      let mut ey = 0.0
      for y = (cy - 6).max(0); y < (cy + 7).min(h); y = y + 2 {
        for x = (cx - 6).max(0); x < (cx + 7).min(w); x = x + 2 {
          let { u, v, dx, dy, } = warp_coordinates(
            gx, gy, bend, cols, x, y, step, steps,
          )
          let ax = (u + 32) >> 6
          let ay = (v + 32) >> 6
          let bx = (u + dx + 32) >> 6
          let by = (v + dy + 32) >> 6
          let r = radius
          if ax.min(bx) < r ||
            ay.min(by) < r ||
            ax.max(bx) >= w - r ||
            ay.max(by) >= h - r {
            continue
          }
          let p = sample_bilinear(a, u, v)
          let q = sample_bilinear(b, u + dx, v + dy)
          if p == transparent || q == transparent {
            continue
          }
          let ix = ((intensity(a[ay][ax + r]) - intensity(a[ay][ax - r])) * step +
            (intensity(b[by][bx + r]) - intensity(b[by][bx - r])) *
            (steps - step)).to_double() /
            steps.to_double()
          let iy = ((intensity(a[ay + r][ax]) - intensity(a[ay - r][ax])) * step +
            (intensity(b[by + r][bx]) - intensity(b[by - r][bx])) *
            (steps - step)).to_double() /
            steps.to_double()
          let diff = (intensity(p) - intensity(q)).to_double()
          let weight = 1.0 / (1.0 + diff * diff / 4096.0)
          xx += weight * ix * ix
          yy += weight * iy * iy
          xy += weight * ix * iy
          ex += weight * ix * diff
          ey += weight * iy * diff
        }
      }
      let scale = (radius * 128).to_double() / (xx * yy - xy * xy)
      let max_delta = radius * 48
      rx[k] = ((ex * yy - ey * xy) * scale)
        .round()
        .to_int()
        .clamp(min=-max_delta, max=max_delta)
      ry[k] = ((ey * xx - ex * xy) * scale)
        .round()
        .to_int()
        .clamp(min=-max_delta, max=max_delta)
    }
    for k in 0..<gx.length() {
      gx[k] += rx[k]
      gy[k] += ry[k]
    }
  }
}

///|
/// A large jump between nodes folds the inverse map back onto itself and
/// draws the same feature twice. Bound its slope in both directions.
fn limit_strain(
  field : FixedArray[Int32],
  cols : Int32,
  rows : Int32,
  pinned : FixedArray[Bool],
  falloff~ : Int32 = 4 * 64,
) -> Unit {
  let high = field.copy()
  let low = field.copy()
  // Propagate each sign separately with bounded falloff per eight-pixel
  // cell, preserving the motion of foreground features.
  let bound = FixedArray::makei(field.length(), i => {
    if pinned[i] {
      0
    } else {
      0x3fffffff
    }
  })
  fn envelopes() -> Unit {
    fn propagate(i : Int32, j : Int32) -> Unit {
      high[i] = high[i].max(high[j] - falloff)
      low[i] = low[i].min(low[j] + falloff)
      bound[i] = bound[i].min(bound[j] + falloff)
    }
    for row in 0..<rows {
      let offset = row * cols
      for i in 1..<cols {
        propagate(offset + i, offset + i - 1)
      }
      for i = cols - 2; i >= 0; i = i - 1 {
        propagate(offset + i, offset + i + 1)
      }
    }
    for i in cols..<field.length() {
      propagate(i, i - cols)
    }
    for i = field.length() - cols - 1; i >= 0; i = i - 1 {
      propagate(i, i + cols)
    }
  }
  envelopes()
  // Opposite motions can sum to twice the allowed slope. Project their
  // combination onto the midpoint of its upper and lower envelopes.
  for i in 0..<field.length() {
    let value = high[i].max(0) + low[i].min(0)
    high[i] = value
    low[i] = value
  }
  envelopes()
  for i in 0..<field.length() {
    // The distance to the nearest zero-motion anchor also changes by
    // at most one grid step. Clamping to it preserves the slope bound.
    field[i] = ((high[i] + low[i]) / 2).clamp(min=-bound[i], max=bound[i])
  }
}
