///|
/// Both directions use coordinates in the last kept frame. This ensures
/// identical rounding when two matches describe the same moving edge.
priv struct Track {
  tile : Int32
  x0 : Int32
  x1 : Int32
  y0 : Int32
  y1 : Int32
  dx : Int32
  dy : Int32
  confidence : Int32
}

///|
/// An accidental long match can drag a whole region along with it when
/// fitting a smooth field. Check adjacent source blocks, including ones
/// with no reverse match. Small displacements and sprites stay independent.
fn Motion::supported(self : Motion, flow : Flow, tile : Int32) -> Bool {
  let size = self.dx.abs().max(self.dy.abs())
  if size <= 8 {
    return true
  }
  let col = tile % flow.cols
  let row = tile / flow.cols
  let tolerance = (size / 4).max(3)
  let mut votes = 0
  for y in (row - 1).max(0)..<(row + 2).min(flow.rows) {
    for x in (col - 1).max(0)..<(col + 2).min(flow.cols) {
      let j = y * flow.cols + x
      let other = flow.tiles[j]
      if j != tile &&
        other.gain >= 20 &&
        (other.dx - self.dx).abs() <= tolerance &&
        (other.dy - self.dy).abs() <= tolerance {
        votes += 1
      }
    }
  }
  votes >= (if size > 24 { 2 } else { 1 })
}

///|
/// A change in illumination adds a similar offset to all three channels.
/// Fit one offset for the entire translated patch, excluding unchanged
/// background pixels. Reject changes of hue, texture or visibility.
fn Track::lighting_change(self : Track, a : Canvas, b : Canvas) -> Bool {
  let mut sum = 0L
  let mut squares = 0L
  let mut n = 0L
  for y in self.y0..<self.y1 {
    for x in self.x0..<self.x1 {
      let p = a[y][x]
      let q = b[y + self.dy][x + self.dx]
      if p == q {
        continue
      }
      if p == transparent || q == transparent {
        return false
      }
      let r = (p >> 16) - (q >> 16)
      let g = ((p >> 8) & 255) - ((q >> 8) & 255)
      let blue = (p & 255) - (q & 255)
      sum += (r + g + blue).to_int64()
      squares += (r * r + g * g + blue * blue).to_int64()
      n += 3L
    }
  }
  // Subtracting the mean removes sum² / n of the squared error.
  // Require the offset to explain at least 95% of the discrepancy.
  n > 0L && 20L * sum * sum >= 19L * n * squares
}

///|
fn tracks(
  flow : Flow,
  back : Flow,
  a : Canvas,
  b : Canvas,
  neighbors : (Flow, Flow)?,
  shaded~ : Bool,
  reverse~ : Bool,
) -> Array[Track] {
  let w = a[0].length()
  let h = a.length()
  let result = []
  for i, m in flow.tiles {
    let x = i % flow.cols * 8
    let y = i / flow.cols * 8
    let cx = (x + 4).min(w - 1)
    let cy = (y + 4).min(h - 1)
    let inverse = back.at(cx + m.dx, cy + m.dy)
    if !m.consistent(inverse) {
      continue
    }
    let dx = if reverse { -m.dx } else { m.dx }
    let dy = if reverse { -m.dy } else { m.dy }
    // Overlap neighboring tiles by two pixels on each side. Clip against
    // both canvases so intermediate positions are also in bounds.
    let sx = if reverse { x - dx } else { x }
    let sy = if reverse { y - dy } else { y }
    // Two uniform patches can exchange places with identical cost. Favor
    // the patch whose neighbors really do move in the proposed direction.
    let mut confidence = m.gain
    let exact = m.dx == -inverse.dx && m.dy == -inverse.dy
    let gain = m.gain.min(inverse.gain)
    // Without independent motion, require an exact round trip. A
    // consistent lighting change can account for a lower matching gain.
    let mut verified = exact && gain >= 95
    let mut check_light = exact && gain >= 80
    if neighbors is Some((tail, head)) {
      let prev = tail.at(sx + 4, sy + 4)
      let next = head.at(sx + dx + 4, sy + dy + 4)
      if prev.dx * dx + prev.dy * dy < 0 {
        confidence += prev.gain / 2
      }
      if next.dx * dx + next.dy * dy > 0 {
        confidence += next.gain / 2
      }
      // A repeated patch is a hold, so it supplies no direction. Any
      // neighbor that actually changed must still agree with the track.
      if (prev.difference > 0 && prev.projection(-dx, -dy) == 0) ||
        (next.difference > 0 && next.projection(dx, dy) == 0) {
        verified = false
        check_light = false
      } else if prev.difference > 0 && next.difference > 0 {
        let aligned = exact && prev.projection(-next.dx, -next.dy) > 0
        let adjacent = prev.gain.min(next.gain)
        verified = gain >= 95 || (aligned && gain >= 80 && adjacent >= 95)
        check_light = aligned && adjacent >= 80
      }
    }
    let x0 = (sx - 2).max(0).max(-dx)
    let x1 = (sx + 10).min(w).min(w - dx)
    let y0 = (sy - 2).max(0).max(-dy)
    let y1 = (sy + 10).min(h).min(h - dy)
    if x0 >= x1 || y0 >= y1 {
      continue
    }
    let path : Track = { tile: i, x0, x1, y0, y1, dx, dy, confidence, }
    if shaded {
      let weak_long = dx.abs().max(dy.abs()) > 24 && confidence < 95
      if (weak_long || (!verified && !m.supported(flow, i))) &&
        !(check_light && path.lighting_change(a, b)) {
        continue
      }
    }
    if shaded || path.has_moving_pixels(a, b) {
      result.push(path)
    }
  }
  result
}

///|
/// The sprite renderer discards poor color matches. Don't use an empty
/// patch as timing evidence, even if the tile displacement is consistent.
fn Track::has_moving_pixels(self : Track, a : Canvas, b : Canvas) -> Bool {
  for y in self.y0..<self.y1 {
    for x in self.x0..<self.x1 {
      if self.pixel_rank(a, b, x, y) > 0 {
        return true
      }
    }
  }
  false
}

///|
fn Track::pixel_rank(
  self : Track,
  a : Canvas,
  b : Canvas,
  x : Int32,
  y : Int32,
) -> Int32 {
  let u = x + self.dx
  let v = y + self.dy
  let p = a[y][x]
  let q = b[v][u]
  let error = pixel_distance(p, q)
  let strength = self.confidence * 2 - error
  if p == transparent || error > 144 || strength <= 0 {
    return 0
  }
  let at_start = pixel_distance(p, b[y][x])
  let at_end = pixel_distance(q, a[v][u])
  if at_start == 0 && at_end == 0 {
    return 0
  }
  strength + at_start.min(at_end) * 2 + at_start.max(at_end)
}

///|
fn mix_rgb(a : Int32, b : Int32, step : Int32, steps : Int32) -> Int32 {
  if a == b {
    return a
  }
  // GIF has binary transparency. Do not dissolve edges through black.
  if a == transparent || b == transparent {
    return if step * 2 < steps { a } else { b }
  }
  let n = steps - step
  let r = ((a >> 16) * n + (b >> 16) * step + steps / 2) / steps
  let g = (((a >> 8) & 255) * n + ((b >> 8) & 255) * step + steps / 2) / steps
  let blue = ((a & 255) * n + (b & 255) * step + steps / 2) / steps
  (r << 16) | (g << 8) | blue
}

///|
fn shift(d : Int32, step : Int32, steps : Int32) -> Int32 {
  let v = (d.abs() * step + steps / 2) / steps
  if d < 0 {
    -v
  } else {
    v
  }
}

///|
/// Move verified patches toward the next loop. Where two patches compete,
/// prefer a moving edge supported at both ends over a patch of background.
/// Reuse the depth/coverage buffers across all requested frames.
fn interpolate_seam(
  a : Canvas,
  b : Canvas,
  paths : Array[Track],
  count : Int32,
  bends : FixedArray[(Double, Double)],
) -> Array[Canvas] {
  let h = a.length()
  let w = a[0].length()
  let from = FixedArray::make(w * h, 0)
  let to = FixedArray::make(w * h, 0)
  let scores = FixedArray::make(w * h, 0)
  let steps = count + 1
  Array::makei(count, index => {
    let step = index + 1
    let frame : Canvas = FixedArray::makei(h, _ => {
      FixedArray::make(w, transparent)
    })
    scores.fill(0)
    let t = step.to_double() / steps.to_double()
    for k, path in paths {
      let (tx, ty) = if bends.is_empty() || bends[k] == (0.0, 0.0) {
        (shift(path.dx, step, steps), shift(path.dy, step, steps))
      } else {
        let (cx, cy) = bends[k]
        (
          (path.dx.to_double() * t + t * (1.0 - t) * cx).round().to_int(),
          (path.dy.to_double() * t + t * (1.0 - t) * cy).round().to_int(),
        )
      }
      for y in path.y0..<path.y1 {
        let v = y + path.dy
        for x in path.x0..<path.x1 {
          let u = x + path.dx
          let rank = path.pixel_rank(a, b, x, y)
          if rank == 0 {
            continue
          }
          if step == 1 {
            let start = y * w + x
            let end = v * w + u
            from[start] = from[start].max(rank)
            to[end] = to[end].max(rank)
          }
          // An arc can leave the canvas even when both endpoints are inside.
          if x + tx < 0 || x + tx >= w || y + ty < 0 || y + ty >= h {
            continue
          }
          let dest = (y + ty) * w + x + tx
          if rank > scores[dest] {
            scores[dest] = rank
            frame[y + ty][x + tx] = mix_rgb(a[y][x], b[v][u], step, steps)
          }
        }
      }
    }
    for y, row in frame {
      for x in 0..<w {
        let i = y * w + x
        if scores[i] > 0 {
          continue
        }
        // An uncovered moving pixel reveals the opposite background.
        // Only dissolve pixels for which neither side has better evidence.
        row[x] = if from[i] > to[i] {
          b[y][x]
        } else if to[i] > from[i] {
          a[y][x]
        } else {
          mix_rgb(a[y][x], b[y][x], step, steps)
        }
      }
    }
    frame
  })
}
