///|
test "ABC fits acceleration, curved motion and unequal frame delays" {
  fn motion(x : Int32, y : Int32) -> Motion {
    { dx: x, dy: y, gain: 100, difference: 1, }
  }
  // Constant speed even though the outgoing interval is twice as long.
  assert_eq(
    bezier_bend(12, 0, motion(-3, 0), motion(6, 0), 0.25, 0.5),
    (0.0, 0.0),
  )
  // x(t) = 8t + 4t². The midpoint is x=5 rather than x=6.
  assert_eq(
    bezier_bend(12, 0, motion(-3, 0), motion(9, 0), 0.5, 0.5),
    (-4.0, 0.0),
  )
  // Reversing the direction of playback preserves the physical arc.
  let a = motion(-8, 6)
  let b = motion(8, 6)
  assert_eq(bezier_bend(16, 0, a, b, 0.5, 0.5), (0.0, -8.0))
  assert_eq(bezier_bend(-16, 0, b, a, 0.5, 0.5), (0.0, -8.0))
  for other in [a, { ..b, gain: 0, }, motion(32, 0), motion(0, 0)] {
    assert_eq(bezier_bend(16, 0, a, other, 0.5, 0.5), (0.0, 0.0))
  }
  let (_, cy) = bezier_bend(16, 0, motion(-8, 20), motion(8, 20), 0.5, 0.5)
  assert_true(cy.abs() <= 12.8)
}

///|
test "ABC reconstructs the apex of a curved path in exported GIFs" {
  for (alpha, shaded) in [(false, false), (true, false), (false, true)] {
    fn pose(left : Int32, top : Int32) -> Canvas {
      FixedArray::makei(64, y => {
        FixedArray::makei(96, x => {
          if x >= left && x < left + 16 && y >= top && y < top + 16 {
            if shaded {
              0xe06622 + (x - left) * 6 + (y - top) % 4 * 256
            } else {
              0xff7020
            }
          } else if alpha {
            transparent
          } else {
            0x223344
          }
        })
      })
    }
    let report = analyze_motion(
      [pose(40, 24), pose(48, 30), pose(16, 30), pose(24, 24), pose(40, 24)],
      alpha~,
    )
    assert_eq(shaded_seam(report.frames[3], report.frames[0]), shaded)
    let plan = report.plan_clip(0, interpolate=Fixed(1))
    let standard = plan.render()
    let curve = plan.render(abc=true)
    assert_eq(curve.added, 1)
    assert_eq(curve.duration_ms, standard.duration_ms)
    assert_eq(
      curve.frames.map(f => f.delay_ms),
      standard.frames.map(f => f.delay_ms),
    )
    let bytes = curve.export_gif()
    let output = render_frames(@gif.decode_all(bytes), bytes)
    for i in 0..<4 {
      assert_true(output[i] == report.frames[i])
    }
    let truth = pose(32, 22)
    fn error(frame : Canvas) -> Int32 {
      let mut sum = 0
      for y, row in frame {
        for x, p in row {
          sum += pixel_distance(p, truth[y][x])
        }
      }
      sum
    }
    let before = error(standard.frames[4].rows)
    let after = error(output[4])
    assert_true(
      after < before,
      msg="alpha=\{alpha} shaded=\{shaded} error \{before} -> \{after}",
    )
    assert_eq(plan.render().export_gif(), standard.export_gif())
  }
}

///|
test "varying bend evidence keeps the shared translation intact" {
  let left : Track = {
    tile: 0,
    x0: 0,
    x1: 8,
    y0: 0,
    y1: 8,
    dx: 16,
    dy: 0,
    confidence: 100,
  }
  let right = { ..left, tile: 1, x0: 8, x1: 16, }
  let (gx, gy, _, _) = warp_grid(
    [left, right],
    7,
    4,
    FixedArray::make(28, false),
    1,
    2,
    [(0.0, -8.0), (0.0, 0.0)],
  )
  assert_true(gx.all(v => v == 16 * 64))
  assert_true(gy.all(v => v == 0))
}

///|
test "a sprite can cross the canvas edge between two visible poses" {
  let path : Track = {
    tile: 0,
    x0: 0,
    x1: 1,
    y0: 0,
    y1: 1,
    dx: 8,
    dy: 0,
    confidence: 100,
  }
  let a = FixedArray::make(9, transparent)
  let b = a.copy()
  a[0] = 0xff7020
  b[8] = 0xff7020
  let frames = interpolate_seam([a], [b], [path], 1, [(0.0, -4.0)])
  assert_true(frames[0][0].all(p => p == transparent))
}

///|
test "ABC leaves linear and short clips intact and excludes external frames" {
  for start in [0, 1, 2] {
    let report = sliding_square()
    report.matches[0] = { ..report.matches[0], start, }
    for mode in [Off, Auto, Fixed(3)] {
      let plan = report.plan_clip(0, interpolate=mode)
      assert_eq(plan.render(abc=true).export_gif(), plan.render().export_gif())
    }
  }
  let pair = sliding_square().plan_clip(0, interpolate=Fixed(2))
  let result = Some(pair.render(rgb=pair.rgb_pair().unwrap(), abc=true)) catch {
    _ => None
  }
  assert_true(result is None)
}
