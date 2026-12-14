///|
#cfg(all(target="native", not(platform="windows")))
extern "C" fn isatty(fd : Int32) -> Int32 = "isatty"

///|
#cfg(all(target="native", platform="windows"))
extern "C" fn isatty(fd : Int32) -> Int32 = "_isatty"

///|
#cfg(target="wasm")
fn isatty(_fd : Int32) -> Int32 {
  1
}

///|
async fn select_loop(path : String, report : @lib.LoopAnalysis) -> Unit {
  let count = report.matches.length()
  let interactive = isatty(0) != 0
  if interactive && isatty(1) == 0 {
    show_rows(report.matches, 0, count)
    return
  }
  let page_size = if interactive { 15 } else { count }
  let last_page = (count - 1) / page_size
  let mut page = 0
  let mut redraw = true
  while true {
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
    if interactive {
      @stdio.stderr.text.write(
        "输入序号 1–\{count} 导出，v 序号预览，q 退出 > ",
      )
    }
    guard @stdio.stdin.text.read_line() is Some(line) else { return }
    let input = line.trim().to_lower()
    match input {
      "q" | "" => return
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
        let number = @string.parse_int(preview.unwrap_or(input).trim()) catch {
          _ => 0
        }
        guard number >= 1 && number <= count else {
          eprintln(
            "请输入 1–\{count} 之间的序号，或输入 q 退出。",
          )
          continue
        }
        if preview is Some(_) {
          if !interactive {
            raise Failure("请在交互式终端中预览")
          }
          let save = preview_loop(report, number - 1) catch {
            err => {
              eprintln("预览失败（\{err}）")
              continue
            }
          }
          if !save {
            continue
          }
        }
        let pair = report.matches[number - 1]
        let gif = report.export_gif(number - 1)
        let saved = save_loop(path, pair, gif)
        println(
          "已保存 \{saved}（\{pair.end - pair.start} 帧，\{pair.duration_ms} ms）",
        )
        return
      }
    }
  }
}

///|
#cfg(target="wasm")
async fn preview_loop(_report : @lib.LoopAnalysis, _index : Int32) -> Bool {
  @stdio.stderr.text.write("请使用 native 版本预览。\n")
  false
}

///|
async fn save_loop(
  source : String,
  pair : @lib.LoopMatch,
  gif : Bytes,
) -> String {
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
  let base = "\{stem}-\{pair.start}-\{pair.end - 1}"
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
