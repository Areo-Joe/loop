///|
priv struct Terminal {
  kitty : Bool
  cell_height : Int32
  cell_width : Int32
}

///|
/// A graphics query, a cell-size request, then primary device attributes.
/// The last reply terminates the probe even on terminals that ignore APC.
async fn probe_terminal(keys : Keyboard) -> Terminal {
  let tty = keys.tty
  tty.write(b"\x1b_Gi=31415,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[16t\x1b[c")
  let mut reply = ""
  let _ = @async.with_timeout_opt(300, () => {
    while reply.length() < 2048 {
      guard tty.read() is Some(bytes) else { break }
      // A second Enter or Esc may arrive alongside the protocol replies.
      keys.buffer.feed(bytes)
      reply += @utf8.decode_lossy(bytes)
      if reply.after("\u001b[?") is Some(da) && da.contains("c") {
        break
      }
    }
  })
  parse_terminal(reply)
}

///|
fn parse_terminal(reply : String) -> Terminal {
  let kitty = reply.contains("\u001b_Gi=31415;OK\u001b\\")
  if reply.after("\u001b[6;") is Some(rest) &&
    rest.before("t") is Some(size) &&
    size.split_once(";") is Some((h, w)) {
    let cell_height = @string.parse_int(h) catch { _ => 0 }
    let cell_width = @string.parse_int(w) catch { _ => 0 }
    if cell_height > 0 &&
      cell_height <= 512 &&
      cell_width > 0 &&
      cell_width <= 512 {
      return { kitty, cell_height, cell_width, }
    }
  }
  { kitty, cell_height: 16, cell_width: 8, }
}

///|
fn fit_frame(
  frame : @lib.FrameView,
  terminal : Terminal,
  rows : Int32,
  cols : Int32,
) -> (Int32, Int32) {
  let max_cols = (cols - 1).clamp(min=1, max=160)
  let max_rows = (rows - 3).clamp(min=1, max=80)
  let ratio = frame.width.to_double() *
    terminal.cell_height.to_double() /
    (frame.height.to_double() * terminal.cell_width.to_double())
  let width = (ratio * max_rows.to_double() + 0.5)
    .to_int()
    .clamp(min=1, max=max_cols)
  let height = (max_cols.to_double() / ratio + 0.5)
    .to_int()
    .clamp(min=1, max=max_rows)
  (width, height)
}

///|
/// One placement is replaced at each frame. The CLI controls timing so the
/// terminal only needs to implement basic image transmission and display.
fn kitty_frame(
  frame : @lib.FrameView,
  cols : Int32,
  rows : Int32,
  terminal : Terminal,
) -> Bytes {
  let width = frame.width.min(cols * terminal.cell_width).min(800)
  let height = frame.height.min(rows * terminal.cell_height).min(600)
  let pixels = @buffer.Buffer(capacity=width * height * 4)
  for y in 0..<height {
    let sy = y * frame.height / height
    for x in 0..<width {
      let rgb = frame.pixel(x * frame.width / width, sy)
      pixels.write_uint_be(
        if rgb < 0 {
          0U
        } else {
          (rgb.reinterpret_as_uint() << 8) | 255U
        },
      )
    }
  }
  let data = @base64.encode(
    @zlib.compress(pixels.to_bytes(), strategy=Standard(level=1)),
  )
  let result = @buffer.Buffer()
  result.write_bytesview(b"\x1b[3;1H\x1b_G")
  result.write_string_utf8(
    "a=T,i=31415,f=32,o=z,s=\{width},v=\{height},c=\{cols},r=\{rows},C=1,",
  )
  write_chunks(result, data)
  result.to_bytes()
}

///|
fn write_chunks(result : @buffer.Buffer, data : String) -> Unit {
  for offset = 0; offset < data.length(); offset = offset + 4096 {
    let end = (offset + 4096).min(data.length())
    let more = if end < data.length() { 1 } else { 0 }
    if offset > 0 {
      result.write_bytesview(b"\x1b_G")
    }
    result.write_string_utf8("q=2,m=\{more};")
    result.write_string_utf8(data[offset:end])
    result.write_bytesview(b"\x1b\\")
  }
}

///|
fn ansi_frame(frame : @lib.FrameView, cols : Int32, rows : Int32) -> Bytes {
  let result = @buffer.Buffer()
  let previous = [-1, -1]
  for y in 0..<rows {
    result.write_string_utf8("\u001b[\{y + 3};1H")
    for x in 0..<cols {
      let sx = x * frame.width / cols
      for half in 0..<2 {
        let sy = (y * 2 + half) * frame.height / (rows * 2)
        let pixel = frame.pixel(sx, sy)
        let rgb = if pixel < 0 { 0x303030 } else { pixel }
        if rgb == previous[half] {
          continue
        }
        previous[half] = rgb
        let code = if half == 0 { 38 } else { 48 }
        result.write_string_utf8(
          "\u001b[\{code};2;\{rgb >> 16};\{(rgb >> 8) & 255};\{rgb & 255}m",
        )
      }
      result.write_char_utf8('▀')
    }
  }
  result.write_bytesview(b"\x1b[0m")
  result.to_bytes()
}

///|
fn preview_hint(cols : Int32, notice : String) -> String {
  if notice.is_empty() {
    fit_label(
      [
        " Enter 复制 GIF 到剪贴板   s 保存   Esc 返回", " Enter 复制   s 保存   Esc 返回",
        "Enter 复制  Esc 返回", "Enter 复制",
      ],
      cols,
    )
  } else {
    fit_label(
      [
        " \{notice}   Enter 再复制   s 保存   Esc 返回",
        " \{notice}   Esc 返回",
        fit_text(notice, cols),
      ],
      cols,
    )
  }
}

///|
async fn preview_loop(
  report : @lib.LoopAnalysis,
  index : Int32,
  keys : Keyboard,
  terminal : Terminal,
) -> Key {
  let frames = report.preview_frames(index)
  let tty = keys.tty
  let pair = report.matches[index]
  let mode = if terminal.kitty { "Kitty" } else { "ANSI" }
  let span = if frames.length() == 1 {
    "第 \{pair.start} 帧（静图）"
  } else {
    "保留 \{pair.start}–\{pair.end-1} 帧"
  }
  defer @async.protect_from_cancel(() => {
    if terminal.kitty {
      tty.write(b"\x1b_Ga=d,d=I,i=31415,q=2\x1b\\")
    }
  })
  let mut current = 0
  let mut notice = ""
  for ;; {
    let (rows, cols) = screen_size(tty)
    let (width, height) = fit_frame(frames[0], terminal, rows, cols)
    let cache : Map[Int32, Bytes] = Map([])
    let mut cached = 0
    let title = fit_label(
      [
        " #\{index+1}   \{span}   \{pair.duration_ms} ms   \{mode}",
        "#\{index+1}  \{span}  \{pair.duration_ms} ms",
        "#\{index+1}  \{span}",
        "#\{index+1}",
      ],
      cols,
    )
    let hint = preview_hint(cols, notice)
    tty.write(
      @utf8.encode("\u001b[2J\u001b[H\u001b[1;36m\{title}\u001b[0m\r\n\{hint}"),
    )
    while true {
      let start = @async.now()
      let frame = frames[current]
      let bytes = match cache.get(current) {
        Some(data) => data
        None => {
          let data = if terminal.kitty {
            kitty_frame(frame, width, height, terminal)
          } else {
            ansi_frame(frame, width, height)
          }
          if cached + data.length() <= 16 * 1024 * 1024 {
            cache[current] = data
            cached += data.length()
          }
          data
        }
      }
      tty.write(bytes)
      let delay = if frame.delay_ms == 0 { 100 } else { frame.delay_ms }
      let resize = for ;; {
        let key = if frames.length() == 1 {
          keys.next()
        } else {
          let wait = (delay - (@async.now() - start).to_int()).max(1)
          keys.next(timeout=wait)
        }
        match key {
          Enter => {
            // Only repaint the hint so copying preserves the frame and cache.
            let pending = fit_text(" 正在复制…", cols)
            tty.write(@utf8.encode("\u001b[2;1H\u001b[2K\{pending}"))
            notice = copy_selected(report, index)
            let updated = preview_hint(cols, notice)
            tty.write(@utf8.encode("\u001b[2;1H\u001b[2K\{updated}"))
          }
          Save | Back | Quit => return key
          Resize => break true
          Tick => break false
          _ => ()
        }
      }
      if resize {
        break
      }
      current = (current + 1) % frames.length()
    }
  }
}
