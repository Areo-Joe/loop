///|
/// A one-row patch positioned at x, with its own colour table.
fn patch(
  x : Int32,
  pixels : Array[Byte],
  colors : Array[@color.RGBA],
) -> @images.Paletted {
  let image = @images.Paletted::new(
    @images.rect(x, 0, x + pixels.length(), 1),
    @color.Palette::from_rgba(colors),
  )
  for i, index in pixels {
    image.pix[i] = index
  }
  image
}

///|
fn animation(
  images : Array[@images.Paletted],
  delays : Array[Int32],
  disposals : Array[Byte],
) -> Bytes raise {
  @gif.encode_all({
    images,
    delays,
    disposals,
    config: { width: 2, height: 1, color_model: Paletted, },
    loop_count: -1,
    background_index: 0,
  })
}

///|
test "all non-adjacent matches, half-open duration, longest first on ties" {
  let a = patch(0, [0, 1], [@color.black, @color.white])
  let b = patch(0, [1, 0], [@color.black, @color.white])
  let data = animation([a, b, a, b, a], [1, 4, 8, 2, 7], [])
  let pairs = @loop.find_loops(data, threshold=100)
  assert_eq(pairs.map(p => (p.start, p.end, p.duration_ms)), [
    (0, 4, 150L),
    (1, 3, 120L),
    (2, 4, 100L),
    (0, 2, 50L),
  ])
  assert_true(pairs.all(p => p.similarity == 100.0))
  assert_eq(@loop.find_loops(data, min_frames=3).length(), 1)
  assert_eq(@loop.find_loops(data, threshold=0).length(), 10)
}

///|
fn ramp_frames() -> Array[@images.Paletted] {
  [50, 60, 30, 40, 50, 80, 70, 60, 50].map(v => {
    let c = v.to_byte()
    patch(0, [0, 0], [{ r: c, g: c, b: c, a: 255, }, @color.white])
  })
}

///|
test "quality picks the continuous ramp over a longer reversal without dropping matches" {
  let frames = ramp_frames()
  let data = animation(frames, Array::make(frames.length(), 6), [])
  let gap = @loop.find_loops(data, threshold=100)
  let quality = @loop.find_loops(data, threshold=100, sort=Quality)
  assert_eq((gap[0].start, gap[0].end), (0, 8))
  assert_eq((quality[0].start, quality[0].end), (0, 4))
  let a = gap.map(p => (p.start, p.end))
  let b = quality.map(p => (p.start, p.end))
  a.sort()
  b.sort()
  assert_eq(a, b)
  assert_true(quality.all(p => p.similarity == 100.0))
}

///|
test "quality uses playback timing for short delays and preserves original GIF ticks" {
  let frames = ramp_frames()
  for delay in [0, 1, 10] {
    let data = animation(frames, [10, 10, 10, delay, 10, 10, 10, 10, 10], [])
    let report = @loop.analyze_gif(data, threshold=100, sort=Quality)
    let pair = report.matches[0]
    assert_eq((pair.start, pair.end), (0, 4))
    assert_eq(@gif.decode_all(report.export_gif(0)).delays, [10, 10, 10, delay])
  }
}

///|
test "playback time includes short delays without rewriting untouched GIF ticks" {
  let frames = ramp_frames()[:5].to_owned()
  for delay in [0, 1, 2, 10] {
    let data = animation(frames, Array::make(5, delay), [])
    let report = @loop.analyze_gif(data, threshold=100)
    let pair = report.matches[0]
    let effective = if delay == 2 { 20L } else { 100L }
    assert_eq(pair.duration_ms, 40L * delay.to_int64())
    assert_eq(pair.playback_ms, 4L * effective)
    let modes : Array[@loop.Interpolation] = [Off, Fixed(1)]
    for mode in modes {
      let clip = report.clip(0, interpolate=mode)
      let gif = @gif.decode_all(clip.export_gif())
      assert_eq(gif.delays[:3].to_owned(), [delay, delay, delay])
      let mut raw = 0L
      let mut playback = 0L
      for i, frame in clip.frames {
        raw += gif.delays[i].to_int64() * 10L
        playback += frame.playback_ms().to_int64()
      }
      assert_eq(clip.duration_ms, raw)
      assert_eq(clip.playback_ms, playback)
      // Only a 20 ms tail needs more time for two 20 ms intervals.
      assert_eq(
        playback,
        if mode is Fixed(_) && delay == 2 {
          100L
        } else {
          4L * effective
        },
      )
    }
  }
}

///|
test "defaults filter at 90 percent and rank larger gaps first" {
  let black = patch(0, [0, 0], [@color.black, @color.white])
  // Compared with black, these greys score 90.20% and 89.80%.
  let near = patch(0, [0, 0], [{ r: 25, g: 25, b: 25, a: 255, }, @color.white])
  let far = patch(0, [0, 0], [{ r: 26, g: 26, b: 26, a: 255, }, @color.white])
  let data = animation([black, black, near, far], [1, 1, 1, 1], [])
  let expected = [(0, 2), (0, 1), (2, 3), (1, 2)]
  assert_eq(@loop.find_loops(data).map(p => (p.start, p.end)), expected)
  assert_eq(
    @loop.analyze_gif(data).matches.map(p => (p.start, p.end)),
    expected,
  )
}

///|
test "near matches pass inclusively and 100 requires identical pixels" {
  let a = patch(0, [0, 0], [@color.black, @color.white])
  let grey : @color.RGBA = { r: 51, g: 51, b: 51, a: 255, }
  let b = patch(0, [0, 0], [grey, @color.white])
  let data = animation([a, b], [1, 2], [])
  let pairs = @loop.find_loops(data, threshold=80)
  assert_eq(pairs.length(), 1)
  assert_eq(pairs[0].similarity, 80.0)
  assert_true(@loop.find_loops(data, threshold=80.01).is_empty())
  assert_true(@loop.find_loops(data, threshold=100).is_empty())
}

///|
test "displayed pixels include inherited patches, transparency and both disposals" {
  // Displayed frames: white/black, white/white, white/black, white/white,
  // white/black. Frame 1 restores its predecessor. Frame 3 clears just
  // its right-hand patch to the global background (black).
  let a = patch(0, [1, 0], [@color.black, @color.white])
  let right = patch(1, [0], [@color.white, @color.black])
  let clear_overlay = patch(0, [0, 0], [@color.transparent, @color.white])
  let data = animation(
    [a, right, clear_overlay, right, clear_overlay],
    [1, 1, 1, 1, 1],
    [1, 3, 1, 2, 1],
  )
  let pairs = @loop.find_loops(data, threshold=100)
  assert_eq(pairs.map(p => (p.start, p.end)), [(0, 4), (0, 2), (1, 3), (2, 4)])
}

///|
test "transparent pixels differ from opaque black" {
  let clear = patch(0, [0, 0], [@color.transparent, @color.white])
  let black = patch(0, [0, 0], [@color.black, @color.white])
  let data = animation([clear, black, clear], [1, 1, 1], [1, 3, 1])
  assert_eq(@loop.find_loops(data, threshold=100).map(p => (p.start, p.end)), [
    (0, 2),
  ])
}

///|
test "report counts unmatched frames and includes adjacent matches by default" {
  let a = patch(0, [0, 0], [@color.black, @color.white])
  let b = patch(0, [1, 1], [@color.black, @color.white])
  let data = animation([a, a, b], [1, 1, 1], [])
  let report = @loop.analyze_gif(data)
  assert_eq(report.frame_count, 3)
  assert_eq(report.matches.map(p => (p.start, p.end)), [(0, 1)])
  let filtered = @loop.analyze_gif(data, min_frames=3)
  assert_eq(filtered.frame_count, 3)
  assert_true(filtered.matches.is_empty())
  let still = @gif.decode_all(report.export_gif(0))
  assert_eq(still.delays, [1])
  assert_eq(still.loop_count, 0)
  @test.assert_raise(() => report.export_gif(1))
}

///|
test "gap takes priority over score and duration, retaining all matching pairs" {
  let a = patch(0, [0, 0], [@color.black, @color.white])
  let b = patch(0, [1, 1], [@color.black, @color.white])
  let data = animation([a, a, b, b], [1, 1, 50, 2], [])
  let report = @loop.analyze_gif(data, threshold=0, sort=Gap)
  assert_eq(report.matches.map(p => (p.start, p.end)), [
    (0, 3),
    (1, 3),
    (0, 2),
    (2, 3),
    (0, 1),
    (1, 2),
  ])
  assert_eq(@gif.decode_all(report.export_gif(1)).delays, [1, 50])
  let by_similarity = @loop.find_loops(data, threshold=0, sort=Similarity)
  assert_eq((by_similarity[0].start, by_similarity[0].end), (2, 3))
}

///|
test "export restores pixels before the cut, transparency and original delays" {
  let colors = [@color.transparent, @color.white]
  let left = patch(0, [1, 0], colors)
  let right = patch(1, [1], colors)
  let blank = patch(0, [0, 0], colors)
  let data = animation([left, right, blank, right], [2, 7, 11, 4], [1, 3, 1, 1])
  let report = @loop.analyze_gif(data, sort=Gap, threshold=100)
  let index = report.matches.search_by(p => p.start == 1 && p.end == 3).unwrap()
  let preview = report.preview_frames(index)
  assert_eq(preview.map(frame => frame.delay_ms), [70, 110])
  assert_eq(preview[0].pixel(0, 0), 0xffffff)
  assert_eq(preview[0].pixel(1, 0), 0xffffff)
  assert_eq(preview[1].pixel(1, 0), -1)
  @test.assert_raise(() => report.preview_frames(-1))
  let gif = @gif.decode_all(report.export_gif(index))
  assert_eq(gif.loop_count, 0)
  assert_eq(gif.delays, [7, 11])
  assert_eq(gif.disposals, [@gif.DISPOSAL_BACKGROUND, @gif.DISPOSAL_BACKGROUND])
  assert_eq(gif.images[0].at(0, 0).to_rgba(), @color.white)
  assert_eq(gif.images[0].at(1, 0).to_rgba(), @color.white)
  assert_eq(gif.images[1].at(0, 0).to_rgba(), @color.white)
  assert_eq(gif.images[1].at(1, 0).to_rgba(), @color.transparent)
}

///|
test "single frame, excessive span, bad input and invalid filters" {
  let a = patch(0, [0, 0], [@color.black, @color.white])
  let data = animation([a], [0], [])
  assert_true(@loop.find_loops(data).is_empty())
  assert_true(@loop.find_loops(data, min_frames=2147483647).is_empty())
  @test.assert_raise(() => @loop.find_loops(b"not a gif"))
  @test.assert_raise(() => @loop.find_loops(data[:15].to_owned()))
  @test.assert_raise(() => @loop.find_loops(data, min_frames=0))
  @test.assert_raise(() => @loop.find_loops(data, threshold=101))
}
