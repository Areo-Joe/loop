///|
fn screen_size(tty : @tty.Tty) -> (Int32, Int32) raise {
  let (rows, cols) = tty.size()
  (if rows > 0 { rows } else { 24 }, if cols > 0 { cols } else { 80 })
}

///|
fn page_size(rows : Int32) -> Int32 {
  (rows - 6).clamp(min=1, max=15)
}

///|
/// Width of the plain UI labels before adding ANSI styles. Chinese characters
/// take two cells, the digits, arrows and punctuation used here take one.
fn char_width(ch : Char) -> Int32 {
  if ch.to_int() >= 0x2e80 {
    2
  } else {
    1
  }
}

///|
fn fit_text(text : String, cols : Int32) -> String {
  let mut cells = 0
  for i, ch in text {
    cells += char_width(ch)
    if cells > cols {
      return text[:i].to_owned()
    }
  }
  text
}

///|
fn cell_width(text : String) -> Int32 {
  let mut width = 0
  for ch in text {
    width += char_width(ch)
  }
  width
}

///|
/// Never cut off digits in frame numbers, durations or page counts.
fn fit_label(choices : Array[String], cols : Int32) -> String {
  for label in choices {
    if cell_width(label) <= cols {
      return label
    }
  }
  "…"
}

///|
fn move_selection(
  index : Int32,
  count : Int32,
  size : Int32,
  key : Key,
) -> Int32 {
  match key {
    Up => (index - 1).max(0)
    Down => (index + 1).min(count - 1)
    Left if index >= size => index - size
    Right if index / size < (count - 1) / size => (index + size).min(count - 1)
    _ => index
  }
}

///|
fn similarity_text(score : Double) -> String {
  let hundredths = (score * 100.0).to_int()
  let fraction = (hundredths % 100).to_string().pad_start(2, '0')
  "\{hundredths / 100}.\{fraction}%"
}

///|
fn jump_index(digits : String, count : Int32) -> Int32? {
  let n = @string.parse_int(digits) catch { _ => return None }
  if n > 0 && n <= count {
    Some(n - 1)
  } else {
    None
  }
}

///|
priv struct Column {
  title : String
  values : Array[String]
  width : Int32
}

///|
fn column(title : String, values : Array[String]) -> Column {
  let label_width = cell_width(title)
  let width = values.fold(init=label_width, (w, value) => w.max(value.length()))
  { title: String::make(width - label_width, ' ') + title, values, width, }
}

///|
/// Pick one layout for the whole page. All data cells contain only digits,
/// punctuation and the one-cell range separator.
fn table_lines(layouts : Array[Array[Column]], width : Int32) -> Array[String] {
  for fields in layouts {
    let free = width -
      fields.fold(init=0, (total, field) => total + field.width)
    let gaps = fields.length() - 1
    if free < gaps {
      continue
    }
    let sep = String::make((free / gaps.max(1)).min(3), ' ')
    let lines = [fields.map(field => field.title).join(sep)]
    for i in 0..<fields[0].values.length() {
      lines.push(
        fields
        .map(field => field.values[i].pad_start(field.width, ' '))
        .join(sep),
      )
    }
    return lines
  }
  Array::make(
    layouts[0][0].values.length() + 1,
    if width > 0 {
      "…"
    } else {
      ""
    },
  )
}

///|
fn candidate_table(
  pairs : ArrayView[@lib.LoopMatch],
  start : Int32,
  width : Int32,
) -> Array[String] {
  let number = column(
    "序号",
    pairs.mapi((i, _) => (start + i + 1).to_string()),
  )
  let first = column("起始帧", pairs.map(p => p.start.to_string()))
  let last = column("匹配帧", pairs.map(p => p.end.to_string()))
  let gap = column("间隔/帧", pairs.map(p => (p.end - p.start).to_string()))
  let short_gap = column("间隔", gap.values)
  let score = column("相似度", pairs.map(p => similarity_text(p.similarity)))
  let time = column("时长 ms", pairs.map(p => p.playback_ms.to_string()))
  let span = column("保留帧", pairs.map(p => "\{p.start}–\{p.end-1}"))
  table_lines(
    [
      [number, first, last, gap, score, time, span],
      [number, span, short_gap, score, time],
      [number, short_gap, score, span],
      [number, short_gap, span],
      [number, short_gap],
      [number],
    ],
    width,
  )
}

///|
fn list_screen(
  report : @lib.LoopAnalysis,
  selected : Int32,
  rows : Int32,
  columns : Int32,
  jump : String,
) -> Bytes {
  // Keep the last cell clear so clearing to end of line can't erase text.
  let cols = (columns - 1).clamp(min=1, max=72)
  let size = page_size(rows)
  let count = report.matches.length()
  let page = selected / size
  let pages = (count - 1) / size + 1
  let start = page * size
  let lines : Array[String] = []
  let title = fit_label(
    [
      "  LOOP    共 \{report.frame_count} 帧    \{count} 个候选    第 \{page+1}/\{pages} 页",
      " \{report.frame_count} 帧  \{count} 项  \{page+1}/\{pages} 页",
      " \{report.frame_count} 帧  \{page+1}/\{pages} 页",
      "\{report.frame_count} 帧",
    ],
    cols,
  )
  let rule = "\u001b[2m\{String::make(cols, '─')}\u001b[0m"
  if rows >= 2 {
    lines.push("\u001b[1;36m\{title}\u001b[0m")
  }
  if rows >= 7 {
    lines.push(rule)
  }
  let pairs = report.matches[start:(start + size).min(count)]
  let margin = cols.min(3)
  let indent = String::make(margin, ' ')
  let table = candidate_table(pairs, start, cols - margin)
  if rows >= 4 {
    lines.push("\u001b[1m\{indent}\{table[0]}\u001b[0m")
  }
  for i in 0..<size.min(count) {
    if i >= pairs.length() {
      lines.push("")
      continue
    }
    let row = table[i + 1]
    if start + i == selected {
      let highlight = (fit_text(" › ", margin) + row).pad_end(cols, ' ')
      lines.push("\u001b[1;30;106m\{highlight}\u001b[0m")
    } else {
      lines.push(indent + row)
    }
  }
  if rows >= 6 {
    lines.push(rule)
  }
  let pair = report.matches[selected]
  let invalid = !jump.is_empty() && jump_index(jump, count) is None
  let detail = if invalid {
    [
      "  #\{jump} 超出范围，请输入 1–\{count}    Backspace 删除",
      "#\{jump} 超出范围，限 1–\{count}",
      "序号超出范围",
      "错误",
      "!",
    ]
  } else if !jump.is_empty() {
    ["  跳至 #\{jump}    Backspace 删除", "跳至 #\{jump}", "#\{jump}"]
  } else {
    [
      "  #\{selected+1}   保留 \{pair.start}–\{pair.end-1} 帧，共 \{pair.end-pair.start} 帧    \{pair.playback_ms} ms",
      " #\{selected+1}   \{pair.start} → \{pair.end}   \{pair.playback_ms} ms",
      "#\{selected+1}  \{pair.playback_ms} ms",
      "#\{selected+1}",
    ]
  }
  let hint = if cols >= 46 {
    "  ↑↓ 选择    ←→ 翻页    Enter 预览    Esc 退出"
  } else if cols >= 35 {
    " ↑↓ 选  ←→ 页  Enter 预览  Esc 退出"
  } else {
    " ↑↓  ←→  Enter 预览  Esc"
  }
  // An invalid number blocks Enter. Keep the reason visible even when
  // there is no room for a separate status line.
  if invalid {
    let error = "\u001b[1;33m\{fit_label(detail, cols)}\u001b[0m"
    if rows < 3 {
      lines[lines.length() - 1] = error
    } else {
      lines.push(error)
    }
  } else if rows >= 5 {
    lines.push(fit_label(detail, cols))
  }
  if rows >= 3 && (rows >= 5 || !invalid) {
    lines.push("\u001b[36m\{fit_text(hint, cols)}\u001b[0m")
  }
  @utf8.encode("\u001b[H" + lines.join("\u001b[K\r\n") + "\u001b[J")
}

///|
async fn close_tui(tty : @tty.Tty) -> Unit {
  defer tty.leave_raw_mode()
  tty.write(b"\x1b[?2004l\x1b[0m\x1b[?25h\x1b[?1049l")
}

///|
async fn open_tui() -> @tty.Tty {
  let tty = @tty.open()
  let _ = tty.size()
  tty.enter_raw_mode()
  errdefer @async.protect_from_cancel(() => close_tui(tty))
  tty.write(b"\x1b[?1049h\x1b[?25l\x1b[?2004h")
  tty
}

///|
async fn browse(
  report : @lib.LoopAnalysis,
  interpolation : @lib.Interpolation,
  abc~ : Bool,
) -> @lib.LoopClip? {
  // TTY descriptors do not guarantee that a controlling terminal is available.
  let tty = open_tui() catch {
    err if @async.is_being_cancelled() => raise err
    _ => {
      eprintln("无法启动全屏界面，已切换到文本模式。")
      ignore(
        read_number(report, Some("复制 GIF 到剪贴板"), on_copy=i => {
          println(copy_selected(text_clip(report, i, interpolation, abc~)))
        }),
      )
      return None
    }
  }
  defer @async.protect_from_cancel(() => close_tui(tty))
  let keys : Keyboard = { tty, buffer: KeyBuffer::new(), }
  let mut terminal : Terminal? = None
  let count = report.matches.length()
  let mut selected = 0
  let mut jump = ""
  for ;; {
    let (rows, cols) = screen_size(tty)
    tty.write(list_screen(report, selected, rows, cols, jump))
    match keys.next() {
      Quit | Back => return None
      Up | Down | Left | Right as key => {
        selected = move_selection(selected, count, page_size(rows), key)
        jump = ""
      }
      Paste(digits) => {
        jump = digits
        selected = jump_index(jump, count).unwrap_or(selected)
      }
      Digit(_) | Erase as key => {
        match key {
          Digit(n) if jump.length() < 10 => jump += n.to_string()
          Erase if !jump.is_empty() =>
            jump = jump[:jump.length() - 1].to_owned()
          _ => ()
        }
        selected = jump_index(jump, count).unwrap_or(selected)
      }
      Enter => {
        if !jump.is_empty() && jump_index(jump, count) is None {
          continue
        }
        jump = ""
        if terminal is None {
          terminal = Some(probe_terminal(keys))
        }
        match
          preview_loop(
            report,
            selected,
            keys,
            terminal.unwrap(),
            interpolation,
            abc~,
          ) {
          (Save, Some(clip)) => return Some(clip)
          (Quit, _) => return None
          _ => ()
        }
      }
      _ => ()
    }
  }
}
