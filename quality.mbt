///|
/// Distribute each pixel across adjacent samples. A thin feature moving
/// inside one cell now changes its weights even if its mean stays constant.
/// Keep all three channels so motion between colors of equal luminance
/// survives. The per-candidate comparison visits at most 16x16 RGB samples.
fn motion_thumbnail(frame : Canvas) -> FixedArray[Double] {
  let h = frame.length()
  let w = frame[0].length()
  let cols = w.min(16)
  let rows = h.min(16)
  let values = FixedArray::make(cols * rows * 3, 0.0)
  let weights = FixedArray::make(cols * rows, 0.0)
  let x_scale = (cols - 1).to_double() / (w - 1).max(1).to_double()
  let y_scale = (rows - 1).to_double() / (h - 1).max(1).to_double()
  fn add(
    i : Int32,
    weight : Double,
    r : Double,
    g : Double,
    b : Double,
  ) -> Unit {
    values[i * 3] += r * weight
    values[i * 3 + 1] += g * weight
    values[i * 3 + 2] += b * weight
    weights[i] += weight
  }
  for y, row in frame {
    let v = y.to_double() * y_scale
    let top = v.to_int()
    let bottom = (top + 1).min(rows - 1)
    let fy = v - top.to_double()
    for x, p in row {
      let u = x.to_double() * x_scale
      let left = u.to_int()
      let right = (left + 1).min(cols - 1)
      let fx = u - left.to_double()
      // Keep transparency distinct even from opaque black.
      let r = if p == transparent { -255.0 } else { (p >> 16).to_double() }
      let g = if p == transparent {
        -255.0
      } else {
        ((p >> 8) & 255).to_double()
      }
      let b = if p == transparent { -255.0 } else { (p & 255).to_double() }
      add(top * cols + left, (1.0 - fx) * (1.0 - fy), r, g, b)
      add(top * cols + right, fx * (1.0 - fy), r, g, b)
      add(bottom * cols + left, (1.0 - fx) * fy, r, g, b)
      add(bottom * cols + right, fx * fy, r, g, b)
    }
  }
  for i in 0..<values.length() {
    values[i] /= weights[i / 3]
  }
  values
}

///|
/// Look for visible change before downsampling. A faint palette flicker
/// can cover many samples, while a real moving edge may be one pixel wide.
/// Use the second largest change so one noisy pixel cannot boost a
/// whole frame. Even a one-pixel translation changes two locations.
fn motion_strength(a : Canvas, b : Canvas) -> Double {
  let mut peak = 0
  let mut second = 0
  for y, row in a {
    let other = b[y]
    if physical_equal(row, other) {
      continue
    }
    for x, pixel in row {
      let change = pixel_distance(pixel, other[x])
      second = second.max(peak.min(change))
      peak = peak.max(change)
      if second >= 18 {
        return 1.0
      }
    }
  }
  if a.length() == 1 && a[0].length() == 1 {
    peak.min(18).to_double() / 18.0
  } else {
    second.to_double() / 18.0
  }
}

///|
priv struct Continuity {
  samples : Array[FixedArray[Double]]
  delays : Array[Int32]
  noise : Double
  strength : Array[Double]
}

///|
fn Continuity::new(frames : Array[Canvas], delays : Array[Int32]) -> Continuity {
  let samples = frames.map(motion_thumbnail)
  let strength = Array::makei(frames.length() - 1, i => {
    motion_strength(frames[i], frames[i + 1])
  })
  // Averaging N source pixels divides independent noise variance by N.
  let h = frames[0].length()
  let w = frames[0][0].length()
  let noise = (6 * w.min(16) * h.min(16)).to_double() /
    (w.to_double() * h.to_double())
  { samples, delays, noise, strength, }
}

///|
/// Score just the four displayed frames around a cut. Normalize to the
/// shortest of the three local frame times so a hold cannot amplify noise.
fn Continuity::transition(
  self : Continuity,
  last : Int32,
  first : Int32,
) -> Double {
  let { samples, delays, noise, strength, } = self
  let dt0 = ticks(delays[last - 1])
  let dt1 = ticks(delays[last])
  let dt2 = ticks(delays[first])
  let dt = dt0.min(dt1).min(dt2).to_double()
  let t0 = dt / dt0.to_double()
  let t1 = dt / dt1.to_double()
  let t2 = dt / dt2.to_double()
  let before = samples[last - 1]
  let tail = samples[last]
  let head = samples[first]
  let after = samples[first + 1]
  let mut loss = 0.0
  let mut sides_dot = 0.0
  let mut sides_energy = 0.0
  let mut incoming_dot = 0.0
  let mut outgoing_dot = 0.0
  let mut incoming_energy = 0.0
  let mut outgoing_energy = 0.0
  for i in 0..<head.length() {
    let incoming = (tail[i] - before[i]) * t0
    let crossing = (head[i] - tail[i]) * t1
    let outgoing = (after[i] - head[i]) * t2
    let a = incoming - crossing
    let b = crossing - outgoing
    loss += a * a + b * b
    sides_dot += incoming * outgoing
    sides_energy += incoming * incoming + outgoing * outgoing
    incoming_dot += incoming * crossing
    outgoing_dot += crossing * outgoing
    incoming_energy += incoming * incoming + crossing * crossing
    outgoing_energy += crossing * crossing + outgoing * outgoing
  }
  fn reversal(dot : Double, energy : Double) -> Double {
    if dot < 0.0 {
      -2.0 * dot / (energy + noise)
    } else {
      0.0
    }
  }
  let into_cut = reversal(incoming_dot, incoming_energy) * strength[last - 1]
  let out_of_cut = reversal(outgoing_dot, outgoing_energy) * strength[first]
  let turn = into_cut.max(out_of_cut)
  // A one-frame flash can mimic a reversal on one edge. If the independent
  // steps agree, the crossing must oppose BOTH to show a back-and-forth jump.
  // If they disagree, a turn at either edge is enough.
  let supported = if sides_dot > 0.0 { into_cut.min(out_of_cut) } else { turn }
  let confirmation = 2.0 *
    sides_dot.abs() /
    (sides_energy + noise) *
    strength[last - 1].min(strength[first])
  let acceleration = (loss / (2 * head.length()).to_double()).sqrt() *
    100.0 /
    255.0
  acceleration * (1.0 + turn) + 10.0 * supported * confirmation
}

///|
/// Show the trade-off between continuity and duration first. In cost order
/// each new duration record is the smoothest cut of at least that length.
/// Leave all other matches in cost order, including stills and short clips.
fn prefer_longer_alternatives(pairs : Array[LoopMatch]) -> Unit {
  let mut longest = 0L
  let mut next = 0
  let rest = []
  for pair in pairs {
    if pair.end - pair.start < 3 {
      break
    }
    if pair.playback_ms > longest {
      pairs[next] = pair
      next += 1
      longest = pair.playback_ms
    } else {
      rest.push(pair)
    }
  }
  for i, pair in rest {
    pairs[next + i] = pair
  }
}

///|
fn rank_continuity(
  pairs : Array[LoopMatch],
  frames : Array[Canvas],
  delays : Array[Int32],
) -> Unit {
  let motion = Continuity::new(frames, delays)
  // Compute the temporal cost only once per pair, outside the comparator.
  let ranked = pairs.map(pair => {
    let gap = pair.end - pair.start
    // Stills and two-frame clips lack independent motion on both sides.
    // Keep both in the results, after the measurable seams.
    let pose = 100.0 - pair.similarity
    let cost = if gap < 3 {
      pose
    } else {
      // The matching pose at end is excluded from the clip.
      let uncertainty = 10.0 / (gap - 2).to_double()
      pose + uncertainty + motion.transition(pair.end - 1, pair.start)
    }
    let key = (-gap.min(3), cost, -pair.playback_ms, -gap, pair.start)
    (key, pair)
  })
  ranked.sort_by_key(item => item.0)
  for i, entry in ranked {
    pairs[i] = entry.1
  }
  prefer_longer_alternatives(pairs)
}
