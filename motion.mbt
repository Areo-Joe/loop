///|
/// Integer displacement of an 8x8 tile. Gain is the percent reduction in
/// matching error over leaving that tile in place.
priv struct Motion {
  dx : Int32
  dy : Int32
  gain : Int32
  difference : Int32
}

///|
priv struct Flow {
  cols : Int32
  rows : Int32
  tiles : FixedArray[Motion]
}

///|
fn Flow::at(self : Flow, x : Int32, y : Int32) -> Motion {
  let col = (x / 8).clamp(min=0, max=self.cols - 1)
  let row = (y / 8).clamp(min=0, max=self.rows - 1)
  self.tiles[row * self.cols + col]
}

///|
fn pixel_distance(p : Int32, q : Int32) -> Int32 {
  if p == q {
    0
  } else if p == transparent || q == transparent {
    765
  } else {
    ((p >> 16) - (q >> 16)).abs() +
    (((p >> 8) & 255) - ((q >> 8) & 255)).abs() +
    ((p & 255) - (q & 255)).abs()
  }
}

///|
/// Box-filter for the coarse search only. Never average the transparency
/// sentinel into an RGB channel.
fn half_size(src : Canvas) -> Canvas {
  let w = src[0].length()
  let h = src.length()
  FixedArray::makei((h + 1) / 2, y => {
    FixedArray::makei((w + 1) / 2, x => {
      let mut n = 0
      let mut r = 0
      let mut g = 0
      let mut b = 0
      for j in 0..<2 {
        let row = src[(2 * y + j).min(h - 1)]
        for i in 0..<2 {
          let p = row[(2 * x + i).min(w - 1)]
          if p != transparent {
            n += 1
            r += p >> 16
            g += (p >> 8) & 255
            b += p & 255
          }
        }
      }
      if n == 0 {
        transparent
      } else {
        ((r / n) << 16) | ((g / n) << 8) | (b / n)
      }
    })
  })
}

///|
/// Compare an overlapping patch around the tile. Edge replication keeps the
/// number of samples fixed even when motion carries a corner out of view.
fn patch_cost(
  src : Canvas,
  dst : Canvas,
  x : Int32,
  y : Int32,
  dx : Int32,
  dy : Int32,
  stop : Int32,
) -> Int32 {
  let w = src[0].length()
  let h = src.length()
  let mut total = 0
  for j in (y - 5).max(0)..<(y + 5).min(h) {
    let a = src[j]
    let b = dst[(j + dy).clamp(min=0, max=h - 1)]
    for i in (x - 5).max(0)..<(x + 5).min(w) {
      total += pixel_distance(a[i], b[(i + dx).clamp(min=0, max=w - 1)])
    }
    if total > stop {
      break
    }
  }
  total
}

///|
fn match_tile(
  src : Canvas,
  dst : Canvas,
  x : Int32,
  y : Int32,
  coarse : Flow?,
  neighbor : Flow?,
  radius : Int32,
) -> Motion {
  let difference = patch_cost(src, dst, x, y, 0, 0, 76500)
  let mut best = difference
  let mut dx = 0
  let mut dy = 0
  fn search(cx : Int32, cy : Int32, radius : Int32) -> Unit {
    for v in (cy - radius)..<(cy + radius + 1) {
      for u in (cx - radius)..<(cx + radius + 1) {
        if u == 0 && v == 0 {
          continue
        }
        let cost = patch_cost(src, dst, x, y, u, v, best)
        if cost < best || (cost == best && u * u + v * v < dx * dx + dy * dy) {
          best = cost
          dx = u
          dy = v
        }
      }
    }
  }
  if difference > 0 {
    match coarse {
      None => search(0, 0, radius)
      Some(parent) => {
        let m = parent.at(x / 2, y / 2)
        // Refine the parent, but always check small local displacements.
        // A large parent tile can be dominated by a different object.
        search(0, 0, 2)
        if best > 0 && (m.dx != 0 || m.dy != 0) {
          search(m.dx * 2, m.dy * 2, 2)
        }
        // A limb can occupy less than half of a coarse tile. Check the
        // surrounding motions before accepting a background match.
        if best * 5 > difference {
          let previous = best
          for j in -1..<=1 {
            for i in -1..<=1 {
              let near = parent.at(x / 2 + i * 8, y / 2 + j * 8)
              if near.gain >= 20 && (near.dx != m.dx || near.dy != m.dy) {
                search(near.dx * 2, near.dy * 2, 0)
              }
            }
          }
          if best < previous && best > 0 {
            search(dx, dy, 2)
          }
        }
      }
    }
    // Background can swamp a small moving object in the coarse pyramid.
    // Also test continuations of its motion from the adjacent real frame.
    // This uses the same patch error as the spatial search.
    if best > 0 && neighbor is Some(adjacent) {
      let motion = adjacent.at(x, y)
      if motion.gain >= 20 {
        let previous = best
        for n in 1..<=9 {
          if n * motion.dx.abs().max(motion.dy.abs()) > 110 {
            break
          }
          search(-n * motion.dx, -n * motion.dy, 0)
        }
        if best > 0 && best < previous {
          search(dx, dy, 1)
        }
      }
    }
  }
  let gain = (difference - best) * 100 / difference.max(1)
  { dx, dy, gain, difference, }
}

///|
fn estimate_flow(
  src : Canvas,
  dst : Canvas,
  levels~ : Int32 = 3,
  neighbor? : Flow,
  wide~ : Bool = false,
) -> Flow {
  let w = src[0].length()
  let h = src.length()
  let coarse = if levels > 0 && w.max(h) > 24 {
    Some(
      estimate_flow(half_size(src), half_size(dst), levels=levels - 1, wide~),
    )
  } else {
    None
  }
  let cols = (w + 7) / 8
  let rows = (h + 7) / 8
  let radius = if wide || w.max(h) > 24 { 12 } else { 6 }
  let tiles = FixedArray::makei(cols * rows, i => {
    let x = (i % cols * 8 + 4).min(w - 1)
    let y = (i / cols * 8 + 4).min(h - 1)
    match_tile(src, dst, x, y, coarse, neighbor, radius)
  })
  { cols, rows, tiles, }
}

///|
/// A round trip should return to the same patch. Only use vectors that
/// improve both matches and agree to within two pixels.
fn Motion::consistent(m : Motion, rev : Motion) -> Bool {
  m.gain >= 20 &&
  rev.gain >= 20 &&
  m.dx * rev.dx + m.dy * rev.dy < 0 &&
  (m.dx + rev.dx).abs() <= 2 &&
  (m.dy + rev.dy).abs() <= 2
}

///|
/// A usable neighboring motion points within 45 degrees of the expected
/// displacement. Compare dot and cross directly to avoid squaring them.
fn Motion::projection(self : Motion, dx : Int32, dy : Int32) -> Int32 {
  let dot = self.dx * dx + self.dy * dy
  let cross = self.dx * dy - self.dy * dx
  if self.gain >= 20 && dot > 0 && dot >= cross.abs() {
    dot
  } else {
    0
  }
}

///|
/// Tiny features can disappear at a coarse level, especially along an edge.
/// Test the inverse displacement at the tile where a good match landed.
/// Its own patch must improve before it can confirm the round trip.
fn refine_reverse(src : Canvas, dst : Canvas, flow : Flow, back : Flow) -> Unit {
  let w = src[0].length()
  let h = src.length()
  for i, m in flow.tiles {
    if m.gain < 20 {
      continue
    }
    let x = (i % flow.cols * 8 + 4).min(w - 1) + m.dx
    let y = (i / flow.cols * 8 + 4).min(h - 1) + m.dy
    if x < 0 || y < 0 || x >= w || y >= h {
      continue
    }
    let k = y / 8 * flow.cols + x / 8
    let rev = back.tiles[k]
    if rev.difference == 0 || rev.gain == 100 {
      continue
    }
    let cost = patch_cost(
      dst,
      src,
      (x / 8 * 8 + 4).min(w - 1),
      (y / 8 * 8 + 4).min(h - 1),
      -m.dx,
      -m.dy,
      rev.difference,
    )
    let gain = (rev.difference - cost) * 100 / rev.difference
    if gain > rev.gain {
      back.tiles[k] = { ..rev, dx: -m.dx, dy: -m.dy, gain, }
    }
  }
}
