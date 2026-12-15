///|
/// A loop keeps frames [start, end) in their original order. Frame end is
/// the matching pose that start will replace on the next pass.
/// duration_ms sums encoded delays. playback_ms is the 1× preview duration.
pub struct LoopMatch {
  start : Int32
  end : Int32
  similarity : Double
  duration_ms : Int64
  playback_ms : Int64
}

///|
pub struct LoopAnalysis {
  frame_count : Int32
  matches : Array[LoopMatch]
  priv frames : Array[Canvas]
  priv delays : Array[Int32]
  priv mut seam : SeamMotion?
}

///|
pub(all) enum SortOrder {
  Similarity
  Gap
  Quality
}

///|
/// Compare every eligible pair of displayed frames. Scores range from 0 to
/// 100, with 100 reserved for identical visible pixels.
pub fn find_loops(
  data : Bytes,
  threshold~ : Double = 90.0,
  min_frames~ : Int32 = 1,
  sort~ : SortOrder = Gap,
) -> Array[LoopMatch] raise {
  analyze_gif(data, threshold~, min_frames~, sort~).matches
}

///|
/// Report the total number of input frames even when no pairs qualify.
pub fn analyze_gif(
  data : Bytes,
  threshold~ : Double = 90.0,
  min_frames~ : Int32 = 1,
  sort~ : SortOrder = Gap,
) -> LoopAnalysis raise {
  guard threshold >= 0.0 && threshold <= 100.0 else {
    raise Failure("--threshold 必须是 0 到 100 之间的数值")
  }
  guard min_frames >= 1 else {
    raise Failure("--min-frames 必须是正整数")
  }
  let gif = @gif.decode_all(data)
  guard gif.config.width > 0 && gif.config.height > 0 else {
    raise Failure("GIF 画布宽高必须大于 0")
  }
  let count = gif.images.length()
  if count <= min_frames {
    return {
      frame_count: count,
      matches: [],
      frames: [],
      delays: [],
      seam: None,
    }
  }
  let frames = render_frames(gif, data)
  let starts : Array[Int64] = [0L]
  let playback : Array[Int64] = [0L]
  for i, delay in gif.delays {
    starts.push(starts[i] + delay.to_int64() * 10L)
    playback.push(playback[i] + ticks(delay).to_int64() * 10L)
  }
  let channels = gif.config.width.to_double() *
    gif.config.height.to_double() *
    3.0
  let matches : Array[LoopMatch] = []
  for start in 0..<(count - min_frames) {
    for end in (start + min_frames)..<count {
      if score_pair(frames[start], frames[end], channels, threshold)
        is Some(similarity) {
        matches.push({
          start,
          end,
          similarity,
          duration_ms: starts[end] - starts[start],
          playback_ms: playback[end] - playback[start],
        })
      }
    }
  }
  if sort is Quality && matches.length() > 1 {
    rank_continuity(matches, frames, gif.delays)
  } else {
    matches.sort_by(fn(a, b) {
      if sort is Gap {
        let by_gap = (b.end - b.start).compare(a.end - a.start)
        if by_gap != 0 {
          return by_gap
        }
      }
      let by_score = b.similarity.compare(a.similarity)
      if by_score != 0 {
        return by_score
      }
      let by_duration = b.duration_ms.compare(a.duration_ms)
      if by_duration != 0 {
        return by_duration
      }
      let by_start = a.start.compare(b.start)
      if by_start != 0 {
        by_start
      } else {
        a.end.compare(b.end)
      }
    })
  }
  { frame_count: count, matches, frames, delays: gif.delays, seam: None, }
}

///|
fn score_pair(
  a : Canvas,
  b : Canvas,
  channels : Double,
  threshold : Double,
) -> Double? {
  let max_rmse = 255.0 * (1.0 - threshold / 100.0)
  let limit = max_rmse * max_rmse * channels
  let mut sum = 0L
  for y in 0..<a.length() {
    let left = a[y]
    let right = b[y]
    if physical_equal(left, right) {
      continue
    }
    for x in 0..<left.length() {
      let p = left[x]
      let q = right[x]
      if p == q {
        continue
      }
      if p == transparent || q == transparent {
        sum += 195075L // 3 * 255²
      } else {
        let dr = (p >> 16) - (q >> 16)
        let dg = ((p >> 8) & 255) - ((q >> 8) & 255)
        let db = (p & 255) - (q & 255)
        sum += (dr * dr + dg * dg + db * db).to_int64()
      }
    }
    // The remaining squared differences cannot lower the total. Allow one
    // unit of roundoff here and apply the inclusive cutoff to the final score.
    if sum.to_double() > limit + 1.0 {
      return None
    }
  }
  let similarity = (255.0 - (sum.to_double() / channels).sqrt()) * 100.0 / 255.0
  if similarity >= threshold {
    Some(similarity)
  } else {
    None
  }
}
