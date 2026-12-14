///|
/// Interpolate only from the last retained frame to the next loop's first.
pub(all) enum Interpolation {
  Off
  Auto
  Fixed(Int32)
}

///|
/// A prepared candidate. Preview and export share frame order and timing.
/// The source range, match score and unmodified duration stay in pair.
pub struct LoopClip {
  pair : LoopMatch
  frames : ArrayView[FrameView]
  added : Int32
  duration_ms : Int64
}

///|
fn ticks(delay : Int32) -> Int32 {
  if delay == 0 {
    10
  } else {
    delay
  }
}

///|
/// Estimate crossing time in GIF ticks by projecting neighboring motion
/// onto the seam displacement. Motions on the tail are measured backwards.
/// Reject opposing or nearly perpendicular motion on either side.
fn crossing_ticks(
  seam : Flow,
  forward : Array[Track],
  tail : Flow,
  head : Flow,
  tail_delay : Int32,
  head_delay : Int32,
) -> Int32? {
  let samples : Array[(Int32, Int32)] = []
  let mut total = 0L
  let mut support = 0L
  // Keep rejected tiles in the denominator, so a few surviving matches
  // cannot stand in for a scene where most of the change is unexplained.
  for m in seam.tiles {
    total += m.difference.to_int64()
  }
  for path in forward {
    let i = path.tile
    let m = seam.tiles[i]
    let x = i % seam.cols * 8 + 4
    let y = i / seam.cols * 8 + 4
    let before = tail.tiles[i]
    let after = head.at(x + m.dx, y + m.dy)
    if before.gain < 20 || after.gain < 20 {
      continue
    }
    let d2 = m.dx * m.dx + m.dy * m.dy
    let incoming = -(m.dx * before.dx + m.dy * before.dy)
    let outgoing = m.dx * after.dx + m.dy * after.dy
    if incoming <= 0 ||
      outgoing <= 0 ||
      incoming * incoming * 2 <
      d2 * (before.dx * before.dx + before.dy * before.dy) ||
      outgoing * outgoing * 2 < d2 * (after.dx * after.dx + after.dy * after.dy) {
      continue
    }
    let rate = incoming.to_double() / tail_delay.to_double() +
      outgoing.to_double() / head_delay.to_double()
    let time = (2.0 * d2.to_double() / rate + 0.5).to_int()
    samples.push((time, m.difference))
    support += m.difference.to_int64()
  }
  // Use the weighted median so a few fast edges cannot dictate the delay.
  if support == 0L || support * 3L < total {
    return None
  }
  samples.sort_by_key(s => s.0)
  let mut weight = 0L
  for sample in samples {
    weight += sample.1.to_int64()
    if weight * 2L >= support {
      return Some(sample.0)
    }
  }
  None
}

///|
pub fn LoopAnalysis::clip(
  self : LoopAnalysis,
  index : Int32,
  interpolate~ : Interpolation = Off,
) -> LoopClip raise {
  guard self.matches.get(index) is Some(pair) else {
    raise Failure("候选序号超出范围")
  }
  if interpolate is Fixed(n) && (n < 1 || n > 8) {
    raise Failure("手动插帧数量必须在 1 到 8 之间")
  }
  let frames = self.preview_frames(index)
  let original : LoopClip = {
    pair,
    frames: frames[:],
    added: 0,
    duration_ms: pair.duration_ms,
  }
  if interpolate is Off ||
    frames.length() < 2 ||
    (interpolate is Auto && frames.length() < 3) {
    return original
  }
  let first = pair.start
  let last = pair.end - 1
  let a = self.frames[last]
  let b = self.frames[first]
  if a == b {
    return original
  }
  let height = a.length()
  let width = a[0].length()
  // Bound temporary memory before allocating motion fields and extra frames.
  let area = height.to_int64() * width.to_int64()
  if area > 4194304L ||
    (interpolate is Fixed(n) && area * n.to_int64() > 16777216L) {
    if interpolate is Auto {
      return original
    }
    raise Failure("插帧画面过大，请减少插帧数或降低分辨率")
  }
  let neighbors = if frames.length() >= 3 {
    Some(
      (
        estimate_flow(a, self.frames[last - 1]),
        estimate_flow(b, self.frames[first + 1]),
      ),
    )
  } else {
    None
  }
  let flow = estimate_flow(a, b, neighbor?=neighbors.map(pair => pair.0))
  let back = estimate_flow(b, a, neighbor?=neighbors.map(pair => pair.1))
  refine_reverse(a, b, flow, back)
  refine_reverse(b, a, back, flow)
  let shaded = shaded_seam(a, b)
  let paths = tracks(flow, back, a, b, neighbors, shaded~, reverse=false)
  let delay = ticks(self.delays[last])
  let tail_delay = ticks(self.delays[last - 1])
  let head_delay = ticks(self.delays[first])
  let estimate = if neighbors is Some((tail, head)) && !paths.is_empty() {
    crossing_ticks(flow, paths, tail, head, tail_delay, head_delay)
  } else {
    None
  }
  let count = match interpolate {
    Off => return original
    Fixed(n) => n
    Auto => {
      guard estimate is Some(time) else { return original }
      let intervals = (time + delay / 2) / delay
      if intervals < 2 || intervals > 9 {
        return original
      }
      (intervals - 1).min((16777216L / area).to_int())
    }
  }
  // Only the forward tracks vote on timing. Both directions render.
  paths.append(tracks(back, flow, a, b, neighbors, shaded~, reverse=true))
  let steps = count + 1
  // Keep any excess delay on the real last frame. Without a usable
  // estimate, limit each new frame to the cadence of the neighbors.
  let fallback = delay.min(steps * tail_delay.max(head_delay))
  let transition = match estimate {
    Some(time) if (time + delay / 2) / delay <= 9 => time
    _ => fallback
  }
  // At least two ticks per step avoids short-delay clamping in GIF players.
  let span = transition.clamp(min=steps * 2, max=65535)
  let hold = (delay - span).max(0)
  let extra = if !paths.is_empty() && shaded {
    warp_seam(a, b, paths, count)
  } else {
    interpolate_seam(a, b, paths, count)
  }
  let tail = frames.length() - 1
  for i in 0..<steps {
    let delay_ms = ((i + 1) * span / steps - i * span / steps) * 10
    if i == 0 {
      frames[tail] = { ..frames[tail], delay_ms: delay_ms + hold * 10, }
    } else {
      frames.push({ width, height, delay_ms, rows: extra[i - 1], })
    }
  }
  {
    pair,
    frames: frames[:],
    added: count,
    duration_ms: pair.duration_ms +
    (span + hold - self.delays[last]).to_int64() * 10L,
  }
}
