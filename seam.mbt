///|
/// Interpolate only from the last retained frame to the next loop's first.
pub(all) enum Interpolation {
  Off
  Auto
  Fixed(Int32)
}

///|
/// A prepared candidate. Preview and export share frame order and timing.
/// As in LoopMatch, duration_ms is encoded time and playback_ms is 1× time.
pub struct LoopClip {
  pair : LoopMatch
  frames : ArrayView[FrameView]
  added : Int32
  duration_ms : Int64
  playback_ms : Int64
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
    let incoming = before.projection(-m.dx, -m.dy)
    let outgoing = after.projection(m.dx, m.dy)
    if incoming == 0 || outgoing == 0 {
      continue
    }
    let d2 = m.dx * m.dx + m.dy * m.dy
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
  self.plan_clip(index, interpolate~).render()
}

///|
/// Plan timing once, then let an asynchronous host supply the missing
/// frames. The normal renderer stays lazy, including on the fallback path.
pub struct ClipPlan {
  added : Int32
  width : Int32
  height : Int32
  priv original : LoopClip
  priv span : Int32
  priv hold : Int32
  priv fallback : (Int32, Int32) -> Array[Canvas]
}

///|
/// The source frames and delays belong to one analysis. Cache just the last
/// seam, keyed by its frame bounds since callers can reorder matches.
priv struct SeamMotion {
  first : Int32
  last : Int32
  estimate : Int32?
  cadence : Int32
  render : (Int32, Int32) -> Array[Canvas]
}

///|
fn LoopAnalysis::seam_motion(
  self : LoopAnalysis,
  first : Int32,
  last : Int32,
  auto~ : Bool,
) -> SeamMotion? {
  if self.seam is Some(motion) && motion.first == first && motion.last == last {
    return Some(motion)
  }
  self.seam = None
  let a = self.frames[last]
  let b = self.frames[first]
  let neighbors = if last - first < 2 {
    None
  } else {
    let before = self.frames[last - 1]
    let after = self.frames[first + 1]
    // Holds can turn two poses into three or more frames. Matching the
    // same pair again supplies no independent direction or speed.
    if (before == a || before == b) && (after == b || after == a) {
      None
    } else {
      Some((estimate_flow(a, before), estimate_flow(b, after)))
    }
  }
  if neighbors is None && auto {
    return None
  }
  let shaded = shaded_seam(a, b)
  // Without a neighbor to predict large displacements, use the full
  // search radius at the coarsest level even on small canvases.
  let wide = shaded && neighbors is None
  let flow = estimate_flow(a, b, neighbor?=neighbors.map(pair => pair.0), wide~)
  let back = estimate_flow(b, a, neighbor?=neighbors.map(pair => pair.1), wide~)
  refine_reverse(a, b, flow, back)
  refine_reverse(b, a, back, flow)
  let paths = tracks(flow, back, a, b, neighbors, shaded~, reverse=false)
  let tail_delay = ticks(self.delays[last - 1])
  let head_delay = ticks(self.delays[first])
  let estimate = if neighbors is Some((tail, head)) && !paths.is_empty() {
    crossing_ticks(flow, paths, tail, head, tail_delay, head_delay)
  } else {
    None
  }
  // Only the forward tracks vote on timing. Both directions render.
  paths.append(tracks(back, flow, a, b, neighbors, shaded~, reverse=true))
  let motion : SeamMotion = {
    first,
    last,
    estimate,
    cadence: tail_delay.max(head_delay),
    render: (count, curve_span) => {
      let bends = if last - first >= 3 {
        seam_bends(paths, neighbors, tail_delay, head_delay, curve_span)
      } else {
        []
      }
      if !paths.is_empty() && shaded {
        warp_seam(a, b, paths, count, flow, back, bends~)
      } else {
        interpolate_seam(a, b, paths, count, bends)
      }
    },
  }
  self.seam = Some(motion)
  Some(motion)
}

///|
pub fn LoopAnalysis::plan_clip(
  self : LoopAnalysis,
  index : Int32,
  interpolate~ : Interpolation,
) -> ClipPlan raise {
  guard self.matches.get(index) is Some(pair) else {
    raise Failure("候选序号超出范围")
  }
  if interpolate is Fixed(n) && (n < 1 || n > 8) {
    raise Failure("手动插帧数量必须在 1 到 8 之间")
  }
  let frames = self.preview_frames(index)
  let source : LoopClip = {
    pair,
    frames: frames[:],
    added: 0,
    duration_ms: pair.duration_ms,
    playback_ms: pair.playback_ms,
  }
  let original : ClipPlan = {
    width: frames[0].width,
    height: frames[0].height,
    original: source,
    added: 0,
    span: 0,
    hold: 0,
    fallback: (_, _) => [],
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
  guard self.seam_motion(first, last, auto=interpolate is Auto) is Some(motion) else {
    return original
  }
  let delay = ticks(self.delays[last])
  let estimate = motion.estimate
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
  let steps = count + 1
  // Keep any excess delay on the real last frame. Without a usable
  // estimate, limit each new frame to the cadence of the neighbors.
  let fallback = delay.min(steps * motion.cadence)
  let transition = match estimate {
    Some(time) if (time + delay / 2) / delay <= 9 => time
    _ => fallback
  }
  // At least two ticks per step avoids short-delay clamping in GIF players.
  let span = transition.clamp(min=steps * 2, max=65535)
  let hold = (delay - span).max(0)
  {
    original: source,
    width,
    height,
    added: count,
    span,
    hold,
    fallback: motion.render,
  }
}

///|
/// Packed RGB, last retained frame followed by first. Keep alpha seams
/// in the built-in renderer and bound the host's inference buffers.
pub fn ClipPlan::rgb_pair(self : ClipPlan) -> Bytes? {
  guard self.added > 0 else { return None }
  let source = self.original.frames
  let a = source[source.length() - 1]
  let b = source[0]
  let size = a.width * a.height
  guard size <= 1048576 &&
    a.width <= 2048 &&
    a.height <= 2048 &&
    !a.rows.any(row => row.contains(transparent)) &&
    !b.rows.any(row => row.contains(transparent)) else {
    return None
  }
  let bytes = FixedArray::make(size * 6, b'\x00')
  let mut i = 0
  for frame in [a, b] {
    for row in frame.rows {
      for p in row {
        bytes[i] = (p >> 16).to_byte()
        bytes[i + 1] = (p >> 8).to_byte()
        bytes[i + 2] = p.to_byte()
        i += 3
      }
    }
  }
  Some(Bytes::from_array(bytes))
}

///|
/// Accept exactly one packed RGB image per planned time, in playback order.
/// With abc=true the built-in renderer fits quadratic paths using four
/// retained frames. The original cut, hold and GIF delays stay unchanged.
pub fn ClipPlan::render(
  self : ClipPlan,
  rgb? : Bytes,
  abc~ : Bool = false,
) -> LoopClip raise {
  if abc && rgb is Some(_) {
    raise Failure("ABC 曲线插帧不能同时使用外部补帧")
  }
  let count = self.added
  let width = self.width
  let height = self.height
  if rgb is Some(bytes) && bytes.length() != width * height * 3 * count {
    raise Failure("插帧数据长度错误")
  }
  guard count > 0 else { return self.original }
  let frames = self.original.frames.to_owned()
  let extra = match rgb {
    None => (self.fallback)(count, if abc { self.span } else { 0 })
    Some(bytes) =>
      Array::makei(count, k => {
        FixedArray::makei(height, y => {
          FixedArray::makei(width, x => {
            let i = ((k * height + y) * width + x) * 3
            (bytes[i].to_int() << 16) |
            (bytes[i + 1].to_int() << 8) |
            bytes[i + 2].to_int()
          })
        })
      })
  }
  let pair = self.original.pair
  let steps = count + 1
  let span = self.span
  let hold = self.hold
  let tail = frames.length() - 1
  let encoded = frames[tail].delay_ms / 10
  let delay = ticks(encoded)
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
    duration_ms: pair.duration_ms + (span + hold - encoded).to_int64() * 10L,
    // The replaced tail may have had a short encoded delay. All new
    // intervals are at least two ticks and play at their encoded duration.
    playback_ms: pair.playback_ms + (span + hold - delay).to_int64() * 10L,
  }
}
