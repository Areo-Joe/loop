///|
/// Rows are shared by snapshots until an image rectangle touches them.
type Canvas = FixedArray[FixedArray[Int32]]

///|
let transparent = -1

///|
/// Browser playback treats zero and one centisecond as ten. Keep the
/// original GIF delay for export and use this rule for preview and scoring.
fn ticks(delay : Int32) -> Int32 {
  if delay < 2 {
    10
  } else {
    delay
  }
}

///|
/// A read-only view of a displayed GIF frame after composition.
pub struct FrameView {
  width : Int32
  height : Int32
  delay_ms : Int32
  priv rows : Canvas
}

///|
pub fn FrameView::playback_ms(self : FrameView) -> Int32 {
  ticks(self.delay_ms / 10) * 10
}

///|
/// The displayed frames of one result, in the same order as the export.
pub fn LoopAnalysis::preview_frames(
  self : LoopAnalysis,
  index : Int32,
) -> Array[FrameView] raise {
  guard self.matches.get(index) is Some(pair) else {
    raise Failure("候选序号超出范围")
  }
  Array::makei(pair.end - pair.start, offset => {
    let i = pair.start + offset
    let rows = self.frames[i]
    {
      width: rows[0].length(),
      height: rows.length(),
      delay_ms: self.delays[i] * 10,
      rows,
    }
  })
}

///|
/// Packed 0xRRGGBB, or -1 for a transparent pixel.
pub fn FrameView::pixel(self : FrameView, x : Int32, y : Int32) -> Int32 {
  self.rows[y][x]
}

///|
/// The decoder keeps local palettes, but the logical screen background index
/// always refers to the global palette in the GIF header.
fn background_color(data : Bytes) -> Int32 {
  let flags = data[10].to_int()
  let index = data[11].to_int()
  if (flags & 128) == 0 || index >= 2 << (flags & 7) {
    return transparent
  }
  let offset = 13 + index * 3
  (data[offset].to_int() << 16) |
  (data[offset + 1].to_int() << 8) |
  data[offset + 2].to_int()
}

///|
fn render_frames(gif : @gif.Gif, data : Bytes) -> Array[Canvas] {
  let width = gif.config.width
  let height = gif.config.height
  let background = background_color(data)
  let first_palette = gif.images[0].palette.to_array()
  let initial = if first_palette.any(color => color.to_rgba().a == 0) {
    transparent
  } else {
    background
  }
  let mut base : Canvas = FixedArray::make(
    height,
    FixedArray::make(width, initial),
  )
  let frames : Array[Canvas] = []
  for i, image in gif.images {
    let palette = image.palette
      .to_array()
      .map(fn(color) {
        let c = color.to_rgba()
        if c.a == 0 {
          transparent
        } else {
          (c.r.to_int() << 16) | (c.g.to_int() << 8) | c.b.to_int()
        }
      })
    let displayed = base.copy()
    let rect = image.rect
    for y in rect.min.y..<rect.max.y {
      let row = base[y].copy()
      let offset = image.pix_offset(rect.min.x, y)
      for x in rect.min.x..<rect.max.x {
        let color = palette[image.pix[offset + (x - rect.min.x)].to_int()]
        if color != transparent {
          row[x] = color
        }
      }
      if row != base[y] {
        displayed[y] = row
      }
    }
    frames.push(displayed)
    match gif.disposals[i] {
      @gif.DISPOSAL_PREVIOUS => () // The next frame starts from the old base.
      @gif.DISPOSAL_BACKGROUND => {
        let clear = if palette.contains(transparent) {
          transparent
        } else {
          background
        }
        base = base.copy()
        for y in rect.min.y..<rect.max.y {
          let row = base[y].copy()
          row.fill(clear, start=rect.min.x, end=rect.max.x)
          base[y] = row
        }
      }
      _ => base = displayed
    }
  }
  frames
}
