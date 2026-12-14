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
  let frames = warp_seam([row], [row], paths, 1)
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
fn analyze_motion(frames : Array[Canvas]) -> LoopAnalysis raise {
  let data = @gif.encode_all({
    images: frames.map(frame => indexed_frame(frame, false)),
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
