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
/// An unchanged edge provides evidence of zero motion. Leave featureless
/// areas free so an object can cross empty space between the two poses.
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
    let color = a[cy.min(h - 1)][cx.min(w - 1)]
    let mut textured = false
    // Check the entire support of the bilinear basis at this node.
    for y in (cy - 8).max(0)..<(cy + 8).min(h) {
      for x in (cx - 8).max(0)..<(cx + 8).min(w) {
        let p = a[y][x]
        if p != b[y][x] {
          return false
        }
        if p != color {
          textured = true
        }
      }
    }
    textured
  })
}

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
) -> (FixedArray[Int32], FixedArray[Int32], FixedArray[Bool]) {
  let size = cols * rows
  let weight = FixedArray::make(size, 0.0)
  let dx = FixedArray::make(size, 0.0)
  let dy = FixedArray::make(size, 0.0)
  let t = step.to_double() / steps.to_double()
  for p in paths {
    let x = ((p.x0 + p.x1).to_double() * 0.5 + p.dx.to_double() * t) / 8.0
    let y = ((p.y0 + p.y1).to_double() * 0.5 + p.dy.to_double() * t) / 8.0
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
  (solve(dx), solve(dy), pinned)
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
/// Gather from both endpoints for every output pixel. No holes, conflicting
/// pixel ownership or integer jumps between independently translated tiles.
fn warp_seam(
  a : Canvas,
  b : Canvas,
  paths : Array[Track],
  count : Int32,
) -> Array[Canvas] {
  let w = a[0].length()
  let h = a.length()
  let cols = (w + 7) / 8 + 1
  let rows = (h + 7) / 8 + 1
  let steps = count + 1
  let stationary = stationary_nodes(a, b, cols, rows)
  Array::makei(count, index => {
    let step = index + 1
    let (gx, gy, pinned) = warp_grid(paths, cols, rows, stationary, step, steps)
    refine_warp(a, b, gx, gy, cols, pinned, step, steps)
    limit_strain(gx, cols, rows, pinned)
    limit_strain(gy, cols, rows, pinned)
    FixedArray::makei(h, y => {
      FixedArray::makei(w, x => {
        let i = y / 8 * cols + x / 8
        let dx = warp_offset(gx, i, cols, x % 8, y % 8)
        let dy = warp_offset(gy, i, cols, x % 8, y % 8)
        let u = x * 64 - dx * step / steps
        let v = y * 64 - dy * step / steps
        let p = sample_bilinear(a, u, v)
        let q = sample_bilinear(b, u + dx, v + dy)
        mix_rgb(p, q, step, steps)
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
          let i = y / 8 * cols + x / 8
          let dx = warp_offset(gx, i, cols, x % 8, y % 8)
          let dy = warp_offset(gy, i, cols, x % 8, y % 8)
          let u = x * 64 - dx * step / steps
          let v = y * 64 - dy * step / steps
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
) -> Unit {
  let high = field.copy()
  let low = field.copy()
  // Propagate each sign separately with four pixels of falloff per
  // eight-pixel cell, preserving the motion of foreground features.
  let falloff = 4 * 64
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
