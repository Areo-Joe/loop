///|
/// Encode the candidate at a zero-based index in the sorted results.
/// Start each frame from a clean canvas, including at the loop boundary.
pub fn LoopAnalysis::export_gif(
  self : LoopAnalysis,
  index : Int32,
) -> Bytes raise {
  self.clip(index).export_gif()
}

///|
pub fn LoopClip::export_gif(self : LoopClip) -> Bytes raise {
  let selected = self.frames
  let width = selected[0].width
  let height = selected[0].height
  let has_alpha = selected.any(frame => {
    frame.rows.any(row => row.contains(transparent))
  })
  let images = selected.map(frame => indexed_frame(frame.rows, has_alpha))
  let encoded = @gif.encode_all({
    images,
    delays: selected.map(frame => frame.delay_ms / 10),
    loop_count: 0,
    disposals: Array::make(images.length(), @gif.DISPOSAL_BACKGROUND),
    config: { width, height, color_model: Paletted, },
    background_index: 0,
  })
  // The encoder omits the loop extension for a one-frame GIF.
  if images.length() == 1 {
    let after_palette = 13 + 3 * (2 << (encoded[10].to_int() & 7))
    let repeat = b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00"
    return encoded[:after_palette].to_owned() +
      repeat +
      encoded[after_palette:].to_owned()
  }
  encoded
}

///|
fn indexed_frame(frame : Canvas, has_alpha : Bool) -> @images.Paletted {
  let width = frame[0].length()
  let height = frame.length()
  let counts : Map[Int32, Int32] = Map([])
  for row in frame {
    for pixel in row {
      if pixel != transparent {
        counts[pixel] = counts.get_or_default(pixel, 0) + 1
      }
    }
  }
  let palette : Array[@color.RGBA] = []
  let indices : Map[Int32, Byte] = Map([])
  if has_alpha {
    palette.push(@color.transparent)
    indices[transparent] = 0
  }
  let colors = counts.keys().collect()
  fill_palette(
    colors.mut_view(),
    256 - palette.length(),
    counts,
    palette,
    indices,
  )
  let image = @images.Paletted::new(
    @images.rect(0, 0, width, height),
    @color.Palette::from_rgba(palette),
  )
  for y, row in frame {
    for x, pixel in row {
      image.pix[y * width + x] = indices[pixel]
    }
  }
  image
}

///|
/// Combining patches with different local palettes can yield more than
/// 256 colors. Only then split the widest RGB channel at its median.
fn fill_palette(
  colors : MutArrayView[Int32],
  slots : Int32,
  counts : Map[Int32, Int32],
  palette : Array[@color.RGBA],
  indices : Map[Int32, Byte],
) -> Unit {
  if colors.length() <= slots {
    for rgb in colors {
      indices[rgb] = palette.length().to_byte()
      palette.push({
        r: (rgb >> 16).to_byte(),
        g: (rgb >> 8).to_byte(),
        b: rgb.to_byte(),
        a: 255,
      })
    }
    return
  }
  if slots == 1 {
    let mut red = 0L
    let mut green = 0L
    let mut blue = 0L
    let mut total = 0L
    for rgb in colors {
      indices[rgb] = palette.length().to_byte()
      let n = counts[rgb].to_int64()
      total += n
      red += n * (rgb >> 16).to_int64()
      green += n * ((rgb >> 8) & 255).to_int64()
      blue += n * (rgb & 255).to_int64()
    }
    palette.push({
      r: (red / total).to_int().to_byte(),
      g: (green / total).to_int().to_byte(),
      b: (blue / total).to_int().to_byte(),
      a: 255,
    })
    return
  }
  let mut widest = -1
  let mut shift = 0
  for channel in [16, 8, 0] {
    let mut low = 255
    let mut high = 0
    for rgb in colors {
      let value = (rgb >> channel) & 255
      low = low.min(value)
      high = high.max(value)
    }
    if high - low > widest {
      widest = high - low
      shift = channel
    }
  }
  colors.sort_by_key(rgb => (rgb >> shift) & 255)
  // For odd counts either side can take the median. Keep it with its
  // nearer neighbor, so the last few merges don't tint an isolated edge.
  let mut middle = colors.length() / 2
  if colors.length() % 2 == 1 {
    let lo = (colors[middle - 1] >> shift) & 255
    let mid = (colors[middle] >> shift) & 255
    let hi = (colors[middle + 1] >> shift) & 255
    if mid - lo < hi - mid {
      middle += 1
    }
  }
  fill_palette(colors.mut_view(end=middle), slots / 2, counts, palette, indices)
  fill_palette(
    colors.mut_view(start=middle),
    slots - slots / 2,
    counts,
    palette,
    indices,
  )
}
