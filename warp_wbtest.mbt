///|
/// A lit sphere at different depths with an off-center moving highlight.
/// Its projected radius and brightness change throughout the motion.
fn sphere_pose(t : Int32) -> Canvas {
  let r = 24 + t / 2
  FixedArray::makei(87, y => {
    FixedArray::makei(109, x => {
      let dx = x - 44 - t * 2
      let dy = y - 42 - t / 2
      let d = r * r - dx * dx - dy * dy
      if d < 0 {
        0xf5f5f6
      } else {
        let light = (90 + d.to_double().sqrt().to_int() * 4 - dx - dy).clamp(
          min=0,
          max=220,
        )
        let spot = (dx - 6 + t) * (dx - 6 + t) + (dy + 6) * (dy + 6)
        if spot < 20 {
          0x352230
        } else {
          ((light + 32) << 16) | (light << 8) | (light / 3)
        }
      }
    })
  })
}

///|
test "continuous inverse motion preserves the changing outline of a shaded surface" {
  let report = sliding_square()
  for i, k in [8, 10, -2, 0, 2] {
    report.frames[i] = sphere_pose(k)
  }
  assert_true(shaded_seam(report.frames[3], report.frames[0]))
  let clip = report.clip(0, interpolate=Fixed(3))
  let bytes = clip.export_gif()
  let frames = render_frames(@gif.decode_all(bytes), bytes)
  for i in 0..<3 {
    let k = (i + 1) * 2
    let reference = sphere_pose(k)
    let mut error = 0
    let mut holes = 0
    for y, row in frames[i + 4] {
      for x, pixel in row {
        error += pixel_distance(pixel, reference[y][x])
        let dx = x - 44 - k * 2
        let dy = y - 42 - k / 2
        let r = 24 + k / 2 - 3
        if dx * dx + dy * dy < r * r && (pixel & 255) > 160 {
          holes += 1
        }
      }
    }
    // Mean absolute error below three levels per channel after GIF palette
    // reduction. A simple crossfade produces two distinct silhouettes.
    assert_true(error < 109 * 87 * 3 * 3)
    assert_eq(holes, 0)
  }
}

///|
test "texture detection preserves flat sprites on static detailed backgrounds" {
  let flat = sliding_square()
  assert_false(shaded_seam(flat.frames[3], flat.frames[0]))
  let a = sphere_pose(0)
  let b = sphere_pose(0)
  for y in 0..<12 {
    for x in 0..<12 {
      b[y][x] = 0
    }
  }
  assert_false(shaded_seam(a, b))
}

///|
test "warping handles clipped paths, single-pixel dimensions and transparency" {
  let row : FixedArray[Int32] = [transparent, 0xffcc22]
  assert_eq(sample_bilinear([row], -64, 1000), transparent)
  assert_eq(sample_bilinear([row], 1000, -64), 0xffcc22)
  assert_eq(sample_bilinear([row], 32, 0), 0xffcc22)
  fn field(dx : Int32) -> Flow {
    { cols: 1, rows: 1, tiles: [{ dx, dy: 0, gain: 100, difference: 1, }], }
  }
  let paths = tracks(
    field(12),
    field(-12),
    [row],
    [row],
    None,
    shaded=true,
    reverse=false,
  )
  assert_true(paths.is_empty())
  let frames = warp_seam([row], [row], paths, 1, field(0), field(0))
  assert_true(frames[0] == [row])
}

///|
test "inverse map limits sudden strain around a large displacement" {
  let field : FixedArray[Int32] = [0, 0, 0, 0, 64 * 32, 0, 0, 0, 0]
  limit_strain(field, 3, 3, FixedArray::make(9, false))
  assert_eq(field[4], 64 * 32)
  for i, v in field {
    if i % 3 > 0 {
      assert_true((v - field[i - 1]).abs() <= 4 * 64)
    }
    if i >= 3 {
      assert_true((v - field[i - 3]).abs() <= 4 * 64)
    }
  }
}

///|
/// Use real GIF palettes, matching and timing in the seam regressions.
fn analyze_motion(
  frames : Array[Canvas],
  alpha~ : Bool = false,
) -> LoopAnalysis raise {
  let data = @gif.encode_all({
    images: frames.map(frame => indexed_frame(frame, alpha)),
    delays: Array::make(frames.length(), 6),
    loop_count: 0,
    disposals: Array::make(frames.length(), @gif.DISPOSAL_BACKGROUND),
    config: {
      width: frames[0][0].length(),
      height: frames[0].length(),
      color_model: Paletted,
    },
    background_index: 0,
  })
  analyze_gif(data)
}

///|
test "shaded motion leaves a separate stationary stripe intact after export" {
  let frames = [40, 44, 20, 24, 28].map(left => {
    FixedArray::makei(96, y => {
      FixedArray::makei(160, x => {
        if y >= 32 && y < 52 && x >= left && x < left + 24 {
          0xe06622 + (x - left) * 6 + (y - 32) % 4 * 256
        } else if y >= 6 && y < 16 && x >= 46 && x < 49 {
          0xffffff
        } else {
          0x222222
        }
      })
    })
  })
  let report = analyze_motion(frames)
  for mode in [Auto, Fixed(3)] {
    let clip = report.clip(0, interpolate=mode)
    assert_eq(clip.added, 3)
    let bytes = clip.export_gif()
    let output = render_frames(@gif.decode_all(bytes), bytes)
    for i in 4..<7 {
      for y in 0..<20 {
        assert_true(
          clip.frames[i].rows[y] == frames[0][y],
          msg="preview frame \{i}, row \{y}",
        )
        assert_true(
          output[i][y] == frames[0][y],
          msg="export frame \{i}, row \{y}",
        )
      }
      assert_true(output[i][42][38] >> 16 > 180)
    }
  }
}

///|
test "auto keeps the cut when the renderer cannot use the matched motion" {
  // The patch changes color. The warp rejects weak long displacements,
  // and in the flat variant no foreground pixel passes the color check.
  for shaded in [true, false] {
    let frames : Array[Canvas] = []
    for i, left in [48, 56, 8, 16, 24] {
      let base = [0x5151c5, 0x373737, 0x373737, 0xc56565, 0x6065c5][i]
      frames.push(
        FixedArray::makei(40, y => {
          FixedArray::makei(84, x => {
            if y >= 16 && y < 22 && x >= left && x < left + 6 {
              if shaded {
                base + ((x - left) * 2 + (y - 16)) * 0x010101
              } else {
                base
              }
            } else {
              0x101010
            }
          })
        }),
      )
    }
    let report = analyze_motion(frames)
    assert_eq(shaded_seam(report.frames[3], report.frames[0]), shaded)
    let clip = report.clip(0, interpolate=Auto)
    assert_eq(clip.pair.end, 4)
    assert_eq(clip.added, 0)
    assert_eq(clip.export_gif(), report.export_gif(0))
    assert_eq(report.clip(0, interpolate=Fixed(3)).added, 3)
  }
}

///|
test "opposing displacements obey the same four-pixel limit across sign changes" {
  let field : FixedArray[Int32] = [512, 0, 0, -512]
  limit_strain(field, 2, 2, FixedArray::make(4, false))
  for i in [1, 2] {
    assert_true((field[0] - field[i]).abs() <= 4 * 64)
    assert_true((field[i] - field[3]).abs() <= 4 * 64)
  }
  assert_true(field[0] > 0 && field[3] < 0)
  assert_eq(field[0], -field[3])
  let opposite : FixedArray[Int32] = [192, -192]
  limit_strain(opposite, 2, 1, FixedArray::make(2, false))
  assert_true((opposite[0] - opposite[1]).abs() <= 4 * 64)
}

///|
test "palette noise does not unpin a stationary edge or anchor empty space" {
  let a = FixedArray::makei(16, _ => {
    FixedArray::makei(16, x => if x < 8 { 0x111111 } else { 0xeeeeee })
  })
  let b = FixedArray::makei(16, y => {
    FixedArray::makei(16, x => a[y][x] + 0x010101)
  })
  let pinned = stationary_nodes(a, b, 3, 3)
  assert_true(pinned[4])
  assert_false(pinned[0])
  for row in b {
    row.fill(0x111111)
  }
  assert_false(stationary_nodes(a, b, 3, 3)[4])
}

///|
test "a spurious displacement across a stationary edge loses its weight" {
  let a = FixedArray::makei(16, _ => {
    FixedArray::makei(16, x => if x < 8 { 0 } else { 0xffffff })
  })
  let still = FixedArray::make(9, 0)
  let jump = FixedArray::make(9, 8 * 64)
  assert_eq(warp_rejection(a, a, still, still, 3, 1, 2)[4], 0)
  assert_eq(warp_rejection(a, a, jump, still, 3, 1, 2)[4], 100)
}

///|
test "stationary one-pixel lines reject false shifts at both pixel parities" {
  let still = FixedArray::make(25, 0)
  let jump = FixedArray::make(25, 8 * 64)
  for x0 in [15, 16, 17, 18] {
    for vertical in [true, false] {
      let a = FixedArray::makei(32, y => {
        FixedArray::makei(32, x => {
          if (if vertical { x } else { y }) == x0 {
            0xffffff
          } else {
            0
          }
        })
      })
      let (dx, dy) = if vertical { (jump, still) } else { (still, jump) }
      assert_eq(warp_rejection(a, a, dx, dy, 5, 1, 2)[12], 100)
    }
  }
}

///|
test "isolated long motion needs local agreement" {
  let m : Motion = { dx: 32, dy: 1, gain: 80, difference: 600, }
  let flow : Flow = {
    cols: 3,
    rows: 3,
    tiles: FixedArray::make(9, { ..m, dx: 0, }),
  }
  flow.tiles[4] = m
  assert_false(m.supported(flow, 4))
  flow.tiles[3] = m
  flow.tiles[7] = { ..m, dx: 30, }
  assert_true(m.supported(flow, 4))
}

///|
test "isolated matches require a reliable inverse and any neighbors must agree" {
  fn single(tile : Int32, dx : Int32, gain : Int32) -> Flow {
    let tiles : FixedArray[Motion] = FixedArray::make(5, {
      dx: 0,
      dy: 0,
      gain: 0,
      difference: 0,
    })
    tiles[tile] = { dx, dy: 0, gain, difference: 500, }
    { cols: 5, rows: 1, tiles, }
  }
  let canvas : Canvas = FixedArray::make(8, FixedArray::make(40, 0))
  let flow = single(1, 16, 100)
  let prev = single(1, -4, 100)
  // With only two retained frames, a weak or inexact inverse is ambiguous.
  for
    (dx, gain, keep) in [(-16, 100, true), (-15, 100, false), (-16, 85, false)] {
    let paths = tracks(
      flow,
      single(3, dx, gain),
      canvas,
      canvas,
      None,
      shaded=true,
      reverse=false,
    )
    assert_eq(paths.length(), if keep { 1 } else { 0 })
  }
  // Only an exact round trip with strong neighboring motion earns
  // enough credit to rescue the lower-contrast match.
  for
    (inverse, back_dx, next, gain, keep) in [
      (100, -16, 4, 100, true),
      (85, -16, 4, 100, true),
      (85, -15, 4, 100, false),
      (85, -16, 4, 85, false),
      (85, -16, 4, 20, false),
      (60, -16, 4, 100, false),
      (100, -16, -4, 100, false),
      (100, -16, 0, 100, false),
    ] {
    let back = single(3, back_dx, inverse)
    let neighbors = Some((prev, single(3, next, gain)))
    for rev in [false, true] {
      let (f, r) = if rev { (back, flow) } else { (flow, back) }
      let paths = tracks(
        f,
        r,
        canvas,
        canvas,
        neighbors,
        shaded=true,
        reverse=rev,
      )
      assert_eq(paths.length(), if keep { 1 } else { 0 })
    }
  }
}

///|
test "only a consistent brightness shift explains a lighting change" {
  let path : Track = {
    tile: 0,
    x0: 0,
    x1: 2,
    y0: 0,
    y1: 1,
    dx: 0,
    dy: 0,
    confidence: 100,
  }
  let a : Canvas = [[0x404040, 0x202020]]
  assert_true(path.lighting_change(a, [[0x464646, 0x262626]]))
  assert_false(path.lighting_change(a, [[0x524040, 0x322020]]))
  assert_false(path.lighting_change(a, [[0x464646, 0x1a1a1a]]))
  assert_false(path.lighting_change(a, [[0x464646, transparent]]))
  assert_false(path.lighting_change(a, a))
}

///|
fn shaded_square(
  left : Int32,
  light : Int32,
  top~ : Int32 = 17,
  background~ : Int32 = 0x111111,
) -> Canvas {
  FixedArray::makei(40, y => {
    FixedArray::makei(80, x => {
      if x >= left && x < left + 6 && y >= top && y < top + 6 {
        0xd58820 + (x - left) * 3 + (y - top) * 256 + light * 0x010101
      } else {
        background
      }
    })
  })
}

///|
fn check_square(clip : LoopClip, distance : Int32) -> Unit raise {
  assert_eq(clip.added, 3)
  let bytes = clip.export_gif()
  let output = render_frames(@gif.decode_all(bytes), bytes)
  let mid = 20 + distance / 2
  let index = clip.frames.length() - 2
  for row in [clip.frames[index].rows[20], output[index][20]] {
    assert_true(row[mid] >> 16 > 190)
    assert_eq(row[20], 0x111111)
    assert_eq(row[20 + distance], 0x111111)
  }
}

///|
test "two retained frames can interpolate a verified one-tile translation" {
  let a = shaded_square(17, 0)
  let b = shaded_square(33, 0)
  for frames in [[b, a, b], [a, b, a]] {
    let report = analyze_motion(frames)
    assert_eq(report.clip(0, interpolate=Auto).added, 0)
    check_square(report.clip(0, interpolate=Fixed(3)), 16)
  }
}

///|
test "holding either endpoint preserves a verified manual translation" {
  let a = shaded_square(17, 0)
  let b = shaded_square(33, 0)
  for
    frames in [
      [b, b, a, b],
      [b, a, a, b],
      [b, b, a, a, b],
      [b, shaded_square(37, 0), a, a, b],
      [b, b, shaded_square(13, 0), a, b],
    ] {
    let report = analyze_motion(frames)
    assert_eq(report.clip(0, interpolate=Auto).added, 0)
    check_square(report.clip(0, interpolate=Fixed(3)), 16)
  }
}

///|
test "two retained frames can translate a patch despite a brightness shift" {
  for distance in [16, 24, 32] {
    for light in [-10, -6, 5, 6, 10] {
      let a = shaded_square(17, 0)
      let b = shaded_square(17 + distance, light)
      for frames in [[b, a, b], [a, b, a]] {
        let report = analyze_motion(frames)
        check_square(report.clip(0, interpolate=Fixed(3)), distance)
      }
    }
  }
}

///|
test "warped foreground stays visible while crossing an empty background" {
  for (left, top, step) in [(16, 16, 6), (19, 16, 5), (17, 22, 6)] {
    for background in [transparent, 0x111111] {
      let frames = [4, 5, -1, 0, 4].map(i => {
        shaded_square(left + i * step, 0, top~, background~)
      })
      // Keep static detail in one case to exercise the constrained
      // grid as well as the constant translation.
      if left == 19 {
        for frame in frames {
          frame[2][73] = 0xffffff
        }
      }
      let report = analyze_motion(frames, alpha=background == transparent)
      for mode in [Auto, Fixed(3)] {
        let clip = report.clip(0, interpolate=mode)
        assert_eq(clip.added, 3)
        let bytes = clip.export_gif()
        let output = render_frames(@gif.decode_all(bytes), bytes)
        for i in 1..<4 {
          let x0 = left + step * i
          let frame = output[3 + i]
          assert_true(frame == clip.frames[3 + i].rows)
          if left == 19 {
            assert_eq(frame[2][73], 0xffffff)
          } else {
            // A single translation with no other motion preserves the
            // complete silhouette, including the background it uncovers.
            assert_true(frame == shaded_square(x0, 0, top~, background~))
          }
          // Allow small rounding errors at the edges of the 6x6 subject.
          let mut visible = 0
          for y in top..<(top + 6) {
            for x in x0..<(x0 + 6) {
              if frame[y][x] >> 16 > 180 {
                visible += 1
              }
            }
          }
          assert_true(
            visible >= 24,
            msg="at \{left},\{top} step \{step}, background \{background} frame \{i} has \{visible} bright pixels",
          )
        }
      }
    }
  }
}

///|
test "a fast shaded object smaller than one tile survives preview and export" {
  for distance in [16, 24, 32] {
    for light in [0, 6, 10, -10] {
      let step = distance / 4
      let start = 17 + distance
      let frames : Array[Canvas] = [
        start,
        start + step,
        17 - step,
        17,
        17 + step,
      ].map(left => shaded_square(left, if left >= start { light } else { 0 }))
      let report = analyze_motion(frames)
      assert_true(shaded_seam(report.frames[3], report.frames[0]))
      for mode in [Auto, Fixed(3)] {
        check_square(report.clip(0, interpolate=mode), distance)
      }
    }
  }
}

///|
test "continuous lighting changes preserve motion across the cut" {
  for delta in [-6, 6] {
    for distance in [16, 24, 32] {
      let step = distance / 4
      let head = shaded_square(17 + distance, delta)
      let report = analyze_motion([
        head,
        shaded_square(17 + distance + step, delta * 2),
        shaded_square(17 - step, -delta),
        shaded_square(17, 0),
        head,
      ])
      for mode in [Auto, Fixed(3)] {
        check_square(report.clip(0, interpolate=mode), distance)
      }
    }
  }
}

///|
test "foreground weighting is symmetric under time reversal and preserves alpha" {
  let red = 0xff0000
  let blue = 0x0000ff
  assert_eq(visible_mix(red, blue, 1, 2, 0), mix_rgb(red, blue, 1, 2))
  assert_true(visible_mix(red, blue, 1, 2, 80) >> 16 > 128)
  assert_eq(visible_mix(red, blue, 1, 3, 80), visible_mix(blue, red, 2, 3, -80))
  assert_eq(visible_mix(transparent, blue, 1, 3, -100), transparent)
  assert_eq(visible_mix(transparent, blue, 2, 3, 100), blue)
}
