///|
#cfg(any(target="native", target="wasm"))
async fn main {
  let result = analyze_input() catch { err => exit_with_error(err) }
  if result is Some((path, report, interpolation, abc)) {
    select_loop(path, report, interpolation, abc~) catch {
      err => exit_with_error(err)
    }
  }
}

///|
#cfg(any(target="js", target="wasm-gc"))
fn main {
  let result = analyze_input() catch { err => exit_with_error(err) }
  if result is Some((_, report, _, _)) {
    show_rows(report.matches, 0, report.matches.length())
  }
}

///|
fn[T] exit_with_error(err : Error) -> T {
  match err {
    Failure::Failure(message) => eprintln(message)
    _ => eprintln(err)
  }
  @env.exit(1)
}

///|
#cfg(target="native")
let usage = "查找相似帧对。↑↓ 选择，←→ 翻页，Enter 预览，再按 Enter 复制 GIF 到剪贴板，s 保存到 ~/Pictures/loop/，Esc 返回。预览时 i 切换插帧，0 关闭，1–8 指定补帧数。将 LOOP_RIFE 设为本机 loop-ai 可执行文件路径可试用 RIFE 插帧。"

///|
#cfg(target="wasm")
let usage = "查找相似帧对。输入序号并回车导出到 ~/Pictures/loop/，n 下一页，p 上一页，q 退出。"

///|
#cfg(any(target="js", target="wasm-gc"))
let usage = "查找相似帧对，列出全部候选后退出。"

///|
fn parse_interpolation(value : String) -> @lib.Interpolation raise {
  match value {
    "off" | "0" => Off
    "auto" => Auto
    _ => {
      let n = @string.parse_int(value) catch { _ => -1 }
      guard n >= 1 && n <= 8 else {
        raise Failure("--interpolate 可选 off、auto 或 1–8")
      }
      Fixed(n)
    }
  }
}

///|
fn analyze_input() -> (String, @lib.LoopAnalysis, @lib.Interpolation, Bool)? raise {
  let args = @argparse.Command(
    "loop",
    about=usage,
    flags=[
      @argparse.FlagArg("list", about="只列出全部候选，直接退出"),
      @argparse.FlagArg(
        "abc",
        about="插帧时使用 ABC 曲线轨迹，优先于 LOOP_RIFE。搭配 --interpolate 或预览时按 1–8",
      ),
    ],
    positionals=[
      @argparse.PositionArg(
        "GIF",
        num_args=@argparse.ValueRange::single(),
        about="输入 GIF 路径",
      ),
    ],
    options=[
      @argparse.OptionArg(
        "sort",
        default_values=["gap"],
        about="排序依据，gap 按帧间隔，similarity 按相似度，quality 优先自然衔接并列出更长的选择",
      ),
      @argparse.OptionArg(
        "threshold",
        default_values=["90"],
        about="最低相似度，含边界（0–100）",
      ),
      @argparse.OptionArg(
        "min-frames",
        default_values=["1"],
        about="裁剪后至少保留的帧数",
      ),
      @argparse.OptionArg(
        "interpolate",
        default_values=["off"],
        about="选定片段后在接缝插帧，off 关闭，auto 自动，1–8 指定帧数",
      ),
    ],
  ).parse()
  let interpolation = parse_interpolation(args.values["interpolate"][0])
  let sort : @lib.SortOrder = match args.values["sort"][0] {
    "similarity" => Similarity
    "gap" => Gap
    "quality" => Quality
    _ => raise Failure("--sort 可选 gap、similarity 或 quality")
  }
  let threshold = @string.parse_double(args.values["threshold"][0]) catch {
    _ => raise Failure("--threshold 必须是 0 到 100 之间的数值")
  }
  let min_frames = @string.parse_int(args.values["min-frames"][0]) catch {
    _ => raise Failure("--min-frames 必须是正整数")
  }
  let path = args.values["GIF"][0]
  let data = @fs.read_file_to_bytes(path) catch {
    @fs.IOError(message) =>
      raise Failure("无法读取 \{path}（\{message}）")
  }
  let report = @lib.analyze_gif(data, threshold~, min_frames~, sort~)
  println(
    "共 \{report.frame_count} 帧（帧号 0–\{report.frame_count - 1}）",
  )
  if report.matches.is_empty() {
    println("没有符合条件的帧对。")
  }
  if threshold > 0.0 &&
    report.frame_count > min_frames.max(3) &&
    !report.matches.any(p => p.end - p.start >= 3) {
    eprintln(
      "未找到至少 3 帧的片段。可用 --threshold 0 --sort quality 取消相似度限制，按循环质量查找。",
    )
  }
  if report.matches.is_empty() {
    return None
  }
  if args.flags.get_or_default("list", false) {
    show_rows(report.matches, 0, report.matches.length())
    return None
  }
  Some((path, report, interpolation, args.flags.get_or_default("abc", false)))
}

///|
fn show_rows(
  matches : Array[@lib.LoopMatch],
  start : Int32,
  end : Int32,
) -> Unit {
  println(
    "序号\t起始帧\t匹配帧\t间隔/帧\t相似度\t时长ms\t保留帧（含两端）",
  )
  for i in start..<end {
    let m = matches[i]
    let percent = (m.similarity * 100.0).to_int().to_double() / 100.0
    println(
      "\{i + 1}\t\{m.start}\t\{m.end}\t\{m.end - m.start}\t\{percent}%\t\{m.playback_ms}\t\{m.start}–\{m.end - 1}",
    )
  }
}
