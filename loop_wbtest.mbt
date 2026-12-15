///|
test "frames composed from multiple palettes fit the GIF color limit" {
  let row = FixedArray::makei(513, i => i * 1023)
  row[512] = transparent
  let image = indexed_frame([row], true)
  assert_eq(image.palette.length(), 256)
  assert_eq(image.at(512, 0).to_rgba().a, b'\x00')
  for x in 0..<512 {
    assert_eq(image.at(x, 0).to_rgba().a, b'\xff')
  }
}

///|
test "quality follows elapsed time at the cut and retains short candidates" {
  let samples : Array[FixedArray[Double]] = [
    [30.0],
    [40.0],
    [0.0],
    [20.0],
    [30.0],
  ]
  let pair : LoopMatch = {
    start: 0,
    end: 4,
    similarity: 100.0,
    duration_ms: 300L,
    playback_ms: 300L,
  }
  // The 20-unit incoming change takes twice as long as each 10-unit step.
  fn score(delay : Int32) -> Double {
    let motion : Continuity = {
      samples,
      delays: [5, 5, delay, 5, 5],
      noise: 6.0,
      strength: Array::make(4, 1.0),
    }
    motion.transition(pair.end - 1, pair.start)
  }
  let even = score(10)
  let uneven = score(5)
  assert_true(even < uneven)
  assert_eq(score(1), even)
  assert_eq(score(0), even)
  assert_true(score(2) > even)
  let frames : Array[Canvas] = [[[transparent]], [[0]], [[0]], [[0]], [[0]]]
  assert_true(motion_thumbnail(frames[0]) != motion_thumbnail(frames[1]))
  let pairs = [{ ..pair, end: 1, }, { ..pair, end: 2, }, pair]
  rank_continuity(pairs, frames, [0, 0, 0, 0, 0])
  assert_eq(pairs.map(p => p.end), [4, 2, 1])
}

///|
test "quality distinguishes a local flicker from a turn on both sides of the cut" {
  // The first channel moves steadily. Only the second flashes for one frame.
  // A short clip without this flicker has a slightly worse pose match.
  let frames : Array[Canvas] = [
    100, 106, 170, 176, 0, 158, 164, 188, 88, 94, 100,
  ].map(v => [[(v << 16) + (if v == 100 { 0x0a00 } else { 0 })]])
  let report = analyze_motion(frames)
  let matches = report.matches.filter(p => {
    (p.start, p.end) is ((0, 10) | (2, 7))
  })
  assert_eq(matches.length(), 2)
  rank_continuity(matches, report.frames, report.delays)
  assert_eq(matches[0].start, 0)
}

///|
test "quality prefers a smooth cut to a small subject bouncing back for one step" {
  // Both candidates match exactly. Across 0 → 8 the square goes
  // 92 → 95 → 92 → 95, while 0 → 6 continues 86 → 89 → 92 → 95.
  let frames : Array[Canvas] = [92, 95, 92, 89, 86, 89, 92, 95, 92].map(left => {
    FixedArray::makei(180, y => {
      FixedArray::makei(320, x => {
        if y >= 80 && y < 86 && x >= left && x < left + 6 {
          0xffffff
        } else {
          0
        }
      })
    })
  })
  let report = analyze_motion(frames)
  rank_continuity(report.matches, report.frames, report.delays)
  let best = report.matches[0]
  assert_eq((best.start, best.end), (0, 6))
}

///|
test "longer alternatives use playback time and keep every match" {
  let pairs : Array[LoopMatch] = [300L, 300L, 240L, 750L, 400L, 900L, 2000L].mapi((
      i,
      playback_ms,
    ) => {
      let gap = if i == 6 { 2 } else { 9 - i }
      {
        start: i,
        end: i + gap,
        similarity: 95.0,
        duration_ms: 300L,
        playback_ms,
      }
    },
  )
  prefer_longer_alternatives(pairs)
  assert_eq(pairs.map(p => p.start), [0, 3, 5, 1, 2, 4, 6])
}

///|
test "quality detects a reversal inside one cell even at equal luminance" {
  for width in [128, 320] {
    for vertical in [false, true] {
      for (line, background) in [(0xffffff, 0), (0xff0000, 0x0000ff)] {
        let frames : Array[Canvas] = [4, 5, 1, 2, 3, 4, 0, 6, 5, 4].map(left => {
          FixedArray::makei(if vertical { width } else { 8 }, y => {
            FixedArray::makei(if vertical { 8 } else { width }, x => {
              if (if vertical { y } else { x }) == left {
                line
              } else {
                background
              }
            })
          })
        })
        let gif = analyze_motion(frames)
        let pairs = gif.matches.filter(p => p.similarity == 100.0)
        rank_continuity(pairs, gif.frames, gif.delays)
        // 2 → 3 → 4 → 5 continues, while 6 → 5 → 4 → 5 immediately reverses.
        assert_eq((pairs[0].start, pairs[0].end), (0, 5))
      }
    }
  }
}

///|
test "a one-pixel line keeps its direction at high resolution" {
  for width in [640, 960, 1280] {
    for line in [0xffffff, 0xff0000] {
      let frames : Array[Canvas] = [4, 5, 1, 2, 3, 4, 0, 6, 5, 4].map(left => {
        let row = FixedArray::make(
          width,
          if line == 0xffffff {
            0
          } else {
            255
          },
        )
        row[width / 2 + left] = line
        FixedArray::make(width * 9 / 16, row)
      })
      let pairs : Array[LoopMatch] = [9, 5].map(end => {
        let ms = end.to_int64() * 60L
        { start: 0, end, similarity: 100.0, duration_ms: ms, playback_ms: ms, }
      })
      rank_continuity(pairs, frames, Array::make(frames.length(), 6))
      assert_eq(pairs[0].end, 5)
    }
  }
}

///|
test "an isolated speck is distinct from a moving one-pixel subject" {
  let a : Canvas = [[0, 0xffffff, 0]]
  assert_eq(motion_strength(a, [[0, 0, 0]]), 0.0)
  assert_eq(motion_strength(a, [[0, 0, 0xffffff]]), 1.0)
  assert_eq(motion_strength([[0]], [[0xffffff]]), 1.0)
}

///|
test "one level of palette noise cannot outweigh a full-frame brightness jump" {
  for level in [103, 102] {
    // Only a small patch differs between the two inputs. Both have the same
    // three exact matches. At 0 → 9 the entire frame jumps from 66 to 100.
    for
      (size, speck) in [
        (1, 100),
        (4, 100),
        (8, 100),
        (16, 100),
        (16, 106),
        (16, 115),
      ] {
      let frames : Array[Canvas] = [
        100, 101, 158, 104, level, 100, 110, 32, 66, 100,
      ].map(v => {
        let base = if v > 100 && v <= 104 { 100 } else { v }
        let frame = FixedArray::makei(48, _ => {
          FixedArray::make(64, base * 0x010101)
        })
        for y in 0..<size {
          for x in 0..<size {
            frame[15 + y][10 + x] = v * 0x010101
          }
        }
        // A single unrelated pixel must not boost the entire patch.
        if v == 101 {
          frame[47][63] = speck * 0x010101
        }
        frame
      })
      let gif = analyze_motion(frames)
      let pairs = gif.matches.filter(p => p.similarity == 100.0)
      rank_continuity(pairs, gif.frames, gif.delays)
      assert_eq(pairs.length(), 3)
      assert_eq((pairs[0].start, pairs[0].end), (0, 5))
    }
  }
}
