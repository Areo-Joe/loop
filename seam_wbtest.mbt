///|
/// At the seam the square moves from x=12 to x=20. Its neighbors move
/// two pixels every 60 ms. The excluded frame at x=14 is never exported.
fn sliding_square(
  alpha~ : Bool = false,
  start~ : Int32 = 20,
  next~ : Int32 = 22,
  last~ : Int32 = 12,
  size~ : Int32 = 8,
) -> LoopAnalysis {
  let positions = [start, next, last - 2, last, last + 2]
  let frames : Array[Canvas] = positions.map(left => {
    FixedArray::makei(32, y => {
      FixedArray::makei(64, x => {
        if x >= left && x < left + size && y >= 12 && y < 12 + size {
          0xff7020
        } else if alpha {
          transparent
        } else {
          0x223344
        }
      })
    })
  })
  {
    frames,
    seam: None,
    frame_count: 5,
    delays: [6, 6, 6, 6, 6],
    matches: [
      {
        start: 0,
        end: 4,
        duration_ms: 240L,
        playback_ms: 240L,
        similarity: 90.0,
      },
    ],
  }
}

///|
test "external RGB uses retained endpoints and preserves timing and fallback" {
  let report = sliding_square()
  let plan = report.plan_clip(0, interpolate=Fixed(3))
  let size = plan.width * plan.height * 3
  let pair = plan.rgb_pair().unwrap()
  assert_eq(pair.length(), 2 * size)
  let left = (12 * plan.width + 12) * 3
  assert_eq(pair[left:left + 3].to_owned(), b"\xff\x70\x20")
  assert_eq(pair[size + left:size + left + 3].to_owned(), b"\x22\x33\x44")
  let right = (12 * plan.width + 20) * 3
  assert_eq(pair[size + right:size + right + 3].to_owned(), b"\xff\x70\x20")
  let rgb = b"\x12\x34\x56".repeat(size / 3) + pair
  let external = plan.render(rgb~)
  let stock = report.clip(0, interpolate=Fixed(3))
  assert_eq(external.duration_ms, stock.duration_ms)
  assert_eq(external.playback_ms, stock.playback_ms)
  assert_eq(
    external.frames.map(f => f.delay_ms),
    stock.frames.map(f => f.delay_ms),
  )
  for i in 0..<4 {
    assert_eq(external.frames[i].rows, stock.frames[i].rows)
  }
  assert_eq(external.frames[4].pixel(0, 0), 0x123456)
  assert_eq(external.frames[5].rows, stock.frames[3].rows)
  assert_eq(external.frames[6].rows, stock.frames[0].rows)
  assert_eq(plan.render().export_gif(), stock.export_gif())
  for bad in [pair, rgb + b"\x00"] {
    let clip = Some(plan.render(rgb=bad)) catch { _ => None }
    assert_true(clip is None)
  }
}

///|
test "one motion estimate serves standard and external plans at different counts" {
  let report = sliding_square()
  let saved = report.plan_clip(0, interpolate=Fixed(1))
  let motion = report.seam.unwrap()
  for mode in [Fixed(3), Auto, Off, Fixed(8), Fixed(1)] {
    let clip = report.clip(0, interpolate=mode)
    let fresh = sliding_square().clip(0, interpolate=mode)
    assert_true(physical_equal(report.seam.unwrap(), motion))
    assert_eq(clip.export_gif(), fresh.export_gif())
    assert_eq(clip.playback_ms, fresh.playback_ms)
  }
  // Replacing a match at the same index must not reuse the old motion.
  let other : LoopMatch = {
    ..report.matches[0],
    start: 1,
    duration_ms: 180L,
    playback_ms: 180L,
  }
  report.matches[0] = other
  let next = report.plan_clip(0, interpolate=Fixed(2))
  assert_false(physical_equal(report.seam.unwrap(), motion))
  let fresh = sliding_square()
  fresh.matches[0] = other
  assert_eq(
    next.render().export_gif(),
    fresh.clip(0, interpolate=Fixed(2)).export_gif(),
  )
  // Evicting the cached seam must not invalidate an outstanding host plan.
  assert_eq(
    saved.render().export_gif(),
    sliding_square().clip(0, interpolate=Fixed(1)).export_gif(),
  )
}

///|
test "skip host interpolation for disabled, identical or transparent endpoints" {
  assert_true(sliding_square().plan_clip(0, interpolate=Off).rgb_pair() is None)
  for report in [sliding_square(alpha=true), sliding_square(last=20)] {
    let plan = report.plan_clip(0, interpolate=Fixed(2))
    assert_true(plan.rgb_pair() is None)
    assert_eq(
      plan.render().export_gif(),
      report.clip(0, interpolate=Fixed(2)).export_gif(),
    )
  }
}

///|
test "motion-compensated seam reconstructs solid pixels on opaque and transparent backgrounds" {
  for alpha in [false, true] {
    let report = sliding_square(alpha~)
    for mode in [Fixed(3), Auto] {
      let clip = report.clip(0, interpolate=mode)
      assert_eq(clip.added, 3)
      assert_eq(clip.frames.length(), 7)
      assert_eq(clip.duration_ms, 420L)
      assert_eq(clip.playback_ms, 420L)
      for i in 0..<3 {
        let left = 14 + i * 2
        let frame = clip.frames[4 + i]
        for y in 0..<32 {
          for x in 0..<64 {
            let expected = if x >= left && x < left + 8 && y >= 12 && y < 20 {
              0xff7020
            } else if alpha {
              transparent
            } else {
              0x223344
            }
            assert_eq(
              frame.pixel(x, y),
              expected,
              msg="at \{x},\{y} frame \{i}",
            )
          }
        }
      }
      let bytes = clip.export_gif()
      let gif = @gif.decode_all(bytes)
      assert_eq(gif.loop_count, 0)
      assert_eq(gif.delays, [6, 6, 6, 6, 6, 6, 6])
      assert_eq(render_frames(gif, bytes), clip.frames.map(f => f.rows))
    }
  }
}

///|
test "flat background stays clear for different displacements" {
  for
    (last, distance, size) in [
      (7, 6, 5),
      (5, 12, 10),
      (11, 8, 12),
      (9, 4, 14),
      (11, 20, 6),
      (12, 2, 9),
      (1, 6, 4),
      (2, 24, 12),
    ] {
    let report = sliding_square(start=last + distance, last~, size~)
    let clip = report.clip(0, interpolate=Fixed(1))
    let midpoint = last + distance / 2
    let frame = clip.frames[4]
    let mut errors = 0
    for y in 0..<32 {
      for x in 0..<64 {
        let expected = if x >= midpoint &&
          x < midpoint + size &&
          y >= 12 &&
          y < 12 + size {
          0xff7020
        } else {
          0x223344
        }
        if frame.pixel(x, y) != expected {
          errors += 1
        }
      }
    }
    assert_eq(errors, 0, msg="left=\{last} distance=\{distance} size=\{size}")
  }
}

///|
test "auto rejects reversal, normal steps and static seams, fixed mode obeys bounds" {
  for
    report in [
      sliding_square(next=18),
      sliding_square(start=14, next=16),
      sliding_square(start=12),
    ] {
    let clip = report.clip(0, interpolate=Auto)
    assert_eq(clip.added, 0)
    assert_eq(clip.export_gif(), report.export_gif(0))
  }
  let report = sliding_square()
  @test.assert_raise(() => report.clip(0, interpolate=Fixed(9)))
  @test.assert_raise(() => report.clip(0, interpolate=Fixed(0)))
  @test.assert_raise(() => report.clip(-1, interpolate=Auto))
  let bytes = report.export_gif(0)
  let manual = report.clip(0, interpolate=Fixed(2))
  assert_eq(manual.added, 2)
  assert_eq(manual.frames.map(f => f.delay_ms), [60, 60, 60, 80, 80, 80])
  assert_eq(report.export_gif(0), bytes)
}

///|
test "a cut or single retained frame never triggers automatic interpolation" {
  let report = sliding_square()
  for i, frame in report.frames {
    for row in frame {
      row.fill(if i == 0 { 0xffffff } else { 0 })
    }
  }
  assert_eq(report.clip(0, interpolate=Auto).added, 0)
  report.delays[3] = 11
  report.matches[0] = {
    ..report.matches[0],
    duration_ms: 290L,
    playback_ms: 290L,
  }
  let clip = report.clip(0, interpolate=Fixed(2))
  assert_eq(clip.duration_ms, 290L)
  assert_eq(clip.frames.map(f => f.delay_ms), [60, 60, 60, 30, 40, 40])
  assert_eq(clip.frames[4].pixel(0, 0), 0x555555)
  assert_eq(clip.frames[5].pixel(0, 0), 0xaaaaaa)
  report.matches[0] = {
    ..report.matches[0],
    end: 1,
    duration_ms: 60L,
    playback_ms: 60L,
  }
  assert_eq(report.clip(0, interpolate=Fixed(3)).added, 0)
}

///|
test "a short seam without neighbors shares the final delay with a minimum of two ticks" {
  let report = sliding_square()
  report.matches[0] = {
    ..report.matches[0],
    end: 2,
    duration_ms: 60L,
    playback_ms: 160L,
  }
  report.delays[1] = 0
  assert_eq(report.clip(0, interpolate=Auto).added, 0)
  let manual = report.clip(0, interpolate=Fixed(8))
  assert_eq(manual.duration_ms, 240L)
  assert_eq(manual.playback_ms, 240L)
  assert_eq(@gif.decode_all(manual.export_gif()).delays, [
    6, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  ])
}

///|
test "auto recovers two small objects moving in opposite directions over a static landscape" {
  fn scene(distance : Int32) -> Canvas {
    FixedArray::makei(80, y => {
      FixedArray::makei(144, x => {
        if 26 <= y && y < 38 && (x - 60 - distance).abs() < 9 {
          if y < 32 {
            0x78ddff
          } else {
            0xff923c
          }
        } else if 50 <= y && y < 60 && (x - 84 + distance).abs() < 6 {
          0xff5580
        } else if y < 20 || y > 63 + x % 8 {
          0x292453
        } else {
          0x39316a
        }
      })
    })
  }
  let report = sliding_square()
  for i, dx in [24, 28, -4, 0, 4] {
    report.frames[i] = scene(dx)
  }
  let clip = report.clip(0, interpolate=Auto)
  assert_eq(clip.added, 5)
  for i in 0..<5 {
    assert_true(
      clip.frames[i + 4].rows == scene((i + 1) * 4),
      msg="intermediate frame \{i}",
    )
  }
}

///|
test "diagonal motion respects partial tiles, uneven input delays and a nonzero start" {
  fn pose(k : Int32) -> Canvas {
    FixedArray::makei(39, y => {
      FixedArray::makei(51, x => {
        if (x - 17 - k).abs() <= 4 && (y - 20 + k).abs() <= 4 {
          0xdd8866
        } else {
          transparent
        }
      })
    })
  }
  // Both neighbors move 1 pixel per 30 ms, with different frame delays.
  let report : LoopAnalysis = {
    seam: None,
    frame_count: 6,
    frames: [-10, 8, 9, -3, 0, 2].map(pose),
    matches: [
      {
        start: 1,
        end: 5,
        duration_ms: 240L,
        playback_ms: 240L,
        similarity: 95.0,
      },
    ],
    delays: [1, 3, 6, 9, 6, 6],
  }
  let clip = report.clip(0, interpolate=Auto)
  assert_eq(clip.added, 3)
  assert_eq(clip.frames.map(f => f.delay_ms), [30, 60, 90, 60, 60, 60, 60])
  for i in 0..<3 {
    assert_true(clip.frames[4 + i].rows == pose((i + 1) * 2))
  }
}

///|
test "manual interpolation preserves a deliberate final hold and the loop duration" {
  let report = sliding_square()
  report.delays[3] = 500
  report.matches[0] = {
    ..report.matches[0],
    duration_ms: 5180L,
    playback_ms: 5180L,
  }
  let clip = report.clip(0, interpolate=Fixed(3))
  assert_eq(clip.duration_ms, 5180L)
  assert_eq(clip.playback_ms, 5180L)
  assert_eq(clip.frames.map(f => f.delay_ms), [60, 60, 60, 4820, 60, 60, 60])
  assert_eq(@gif.decode_all(clip.export_gif()).delays, [6, 6, 6, 482, 6, 6, 6])
  assert_eq(report.clip(0, interpolate=Auto).added, 0)
  // Even without a velocity estimate, hold on the original image, not on
  // the intermediate frames.
  let paused = sliding_square(next=20)
  paused.delays[3] = 500
  paused.matches[0] = report.matches[0]
  let fallback = paused.clip(0, interpolate=Fixed(3))
  assert_eq(fallback.frames.map(f => f.delay_ms), [60, 60, 60, 4820, 60, 60, 60])
}
