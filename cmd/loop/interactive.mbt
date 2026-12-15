///|
#cfg(all(target="native", not(platform="windows")))
extern "C" fn isatty(fd : Int32) -> Int32 = "isatty"

///|
#cfg(all(target="native", platform="windows"))
extern "C" fn isatty(fd : Int32) -> Int32 = "_isatty"

///|
async fn select_loop(
  path : String,
  report : @lib.LoopAnalysis,
  interpolation : @lib.Interpolation,
  abc~ : Bool,
) -> Unit {
  guard choose_loop(report, interpolation, abc~) is Some(clip) else { return }
  let saved = save_loop(path, clip)
  let added = if clip.added == 0 {
    ""
  } else {
    "，含插帧 \{clip.added} 帧"
  }
  println(
    "已保存 \{saved}（\{clip.frames.length()} 帧\{added}，\{clip.playback_ms} ms）",
  )
}

///|
#cfg(target="native")
async fn choose_loop(
  report : @lib.LoopAnalysis,
  interpolation : @lib.Interpolation,
  abc~ : Bool,
) -> @lib.LoopClip? {
  if isatty(0) == 0 {
    guard read_number(report, None) is Some(index) else { return None }
    return Some(text_clip(report, index, interpolation, abc~))
  }
  if isatty(1) == 0 {
    show_rows(report.matches, 0, report.matches.length())
    return None
  }
  browse(report, interpolation, abc~)
}

///|
#cfg(target="wasm")
async fn choose_loop(
  report : @lib.LoopAnalysis,
  interpolation : @lib.Interpolation,
  abc~ : Bool,
) -> @lib.LoopClip? {
  guard read_number(report, Some("导出")) is Some(index) else { return None }
  Some(report.plan_clip(index, interpolate=interpolation).render(abc~))
}

///|
/// Line-based selection for pipes, terminals without raw mode and WASM.
async fn read_number(
  report : @lib.LoopAnalysis,
  prompt : String?,
  on_copy? : async (Int32) -> Unit,
) -> Int32? {
  let count = report.matches.length()
  let page_size = if prompt is Some(_) { 15 } else { count }
  let last_page = (count - 1) / page_size
  let mut page = 0
  let mut redraw = true
  for ;; {
    if redraw {
      let start = page * page_size
      show_rows(report.matches, start, (start + page_size).min(count))
      if last_page > 0 {
        println(
          "第 \{page + 1}/\{last_page + 1} 页 · 共 \{count} 项 · n 下一页 · p 上一页",
        )
      }
      redraw = false
    }
    if prompt is Some(action) {
      @stdio.stderr.text.write(
        "输入序号 1–\{count} \{action}，q 退出 > ",
      )
    }
    guard @stdio.stdin.text.read_line() is Some(line) else { return None }
    let input = line.trim().to_lower()
    match input {
      "q" | "" => return None
      "n" if page < last_page => {
        page += 1
        redraw = true
      }
      "p" if page > 0 => {
        page -= 1
        redraw = true
      }
      _ => {
        let preview = input.strip_prefix("v")
        if preview is Some(_) {
          guard prompt is Some(action) else {
            raise Failure("请在交互式终端中预览")
          }
          eprintln(
            "文本模式无法预览，请输入序号直接\{action}。",
          )
          continue
        }
        let number = @string.parse_int(input) catch { _ => 0 }
        guard number >= 1 && number <= count else {
          eprintln(
            "请输入 1–\{count} 之间的序号，或输入 q 退出。",
          )
          continue
        }
        if on_copy is Some(copy) {
          copy(number - 1)
        } else {
          return Some(number - 1)
        }
      }
    }
  }
}

///|
fn clip_name(stem : StringView, clip : @lib.LoopClip) -> String {
  let pair = clip.pair
  let suffix = if clip.added > 0 { "-plus\{clip.added}" } else { "" }
  "\{stem}-\{pair.start}-\{pair.end - 1}\{suffix}"
}

///|
async fn save_loop(source : String, clip : @lib.LoopClip) -> String {
  let gif = clip.export_gif()
  let user_dir = match @env.get_env_var("HOME") {
    Some(dir) => dir
    None => @env.get_env_var("USERPROFILE").unwrap_or("")
  }
  guard !user_dir.is_empty() else { raise Failure("找不到用户主目录") }
  let folder = @path.Path(user_dir) / "Pictures" / "loop"
  @output.mkdir(folder.to_string(), recursive=true, allow_existing=true)
  let input = @path.Path(source)
  let name = input.basename()
  let stem = name.strip_suffix(input.extname()).unwrap_or(name)
  let base = clip_name(stem, clip)
  for copy = 1; ; copy = copy + 1 {
    let filename = if copy == 1 { "\{base}.gif" } else { "\{base}-\{copy}.gif" }
    let final_path = (folder / filename).to_string()
    let file = @output.create(final_path, allow_existing=false) catch {
      @os_error.OsError(AlreadyExists, ..) => continue
      err => raise err
    }
    errdefer @output.remove(final_path, allow_missing=true)
    defer file.close()
    file.write(gif)
    return final_path
  }
}
