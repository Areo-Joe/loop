///|
async fn copy_selected(report : @lib.LoopAnalysis, index : Int32) -> String {
  let gif = report.export_gif(index) catch {
    _ => return "复制失败，无法生成 GIF"
  }
  if @path.sep == '/' && @fs.path_exists("/usr/bin/osascript") {
    let pair = report.matches[index]
    let name = "loop-\{pair.start}-\{pair.end - 1}.gif"
    copy_gif_file(gif, name, publish_macos_file) catch {
      err if @async.is_being_cancelled() => raise err
      _ => return "复制失败，请检查临时目录和系统剪贴板"
    }
  } else {
    let (program, args) = clipboard_command()
    write_clipboard(program, args, gif) catch {
      err if @async.is_being_cancelled() => raise err
      @os_error.OsError(NotFound, ..) =>
        return "复制失败，找不到剪贴板工具 \{program}"
      _ => return "复制失败，请检查 \{program} 和系统剪贴板"
    }
  }
  "已复制 GIF 到剪贴板"
}

///|
/// Paste may happen after loop exits. Keep a successful copy in the system
/// temp directory and never overwrite a previous clipboard reference.
async fn copy_gif_file(
  gif : Bytes,
  name : String,
  publish : async (String) -> Unit,
) -> Unit {
  let dir = @output.tmpdir(prefix="loop-clipboard")
  errdefer @output.remove(dir, recursive=true, allow_missing=true)
  let path = (@path.Path(dir) / name).to_string()
  @output.write_binary(path, gif, create_mode=CreateNew, permission=0o600)
  publish(path)
}

///|
/// Publish just the file URL. A raster image representation can cause
/// receiving apps to paste only the first frame of the animation.
async fn publish_macos_file(path : String) -> Unit {
  let script =
    #|ObjC.import('AppKit')
    #|function run(argv) {
    #|  const file = $.NSURL.fileURLWithPath(argv[0])
    #|  const board = $.NSPasteboard.generalPasteboard
    #|  board.clearContents
    #|  if (!board.writeObjects($.NSArray.arrayWithObject(file))) throw Error('GIF')
    #|}
  @async.with_timeout(10000, () => {
    let _ = @process.run(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script, "--", path],
      stdin=Empty,
      stdout=Discard,
      stderr=Discard,
      accepted_exit_code=code => code == 0,
    )
  })
}

///|
async fn write_clipboard(
  program : String,
  args : Array[String],
  gif : Bytes,
) -> Unit {
  @async.with_timeout(10000, () => {
    @async.with_task_group() <| group => {
      let child = @process.spawn(
        group,
        program,
        args,
        stdin=FeedFromParent,
        stdout=Discard,
        stderr=Discard,
        accepted_exit_code=code => code == 0,
      )
      defer child.stdin.close()
      child.stdin.write(gif)
    }
  })
}

///|
#cfg(not(platform="windows"))
fn clipboard_command() -> (String, Array[String]) {
  if !@env.get_env_var("WAYLAND_DISPLAY").unwrap_or("").is_empty() {
    ("wl-copy", ["--type", "image/gif"])
  } else {
    ("xclip", ["-selection", "clipboard", "-t", "image/gif", "-i"])
  }
}

///|
#cfg(platform="windows")
fn clipboard_command() -> (String, Array[String]) {
  let windows = @env.get_env_var("SystemRoot").unwrap_or("C:\\Windows")
  let script =
    #|$ErrorActionPreference = 'Stop'
    #|Add-Type -AssemblyName System.Windows.Forms
    #|$gif = [System.IO.MemoryStream]::new()
    #|[Console]::OpenStandardInput().CopyTo($gif)
    #|$gif.Position = 0
    #|$data = [System.Windows.Forms.DataObject]::new()
    #|$data.SetData('GIF', $false, $gif)
    #|$data.SetData('image/gif', $false, $gif)
    #|[System.Windows.Forms.Clipboard]::SetDataObject($data, $true)
  (
    "\{windows}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    ["-NoProfile", "-NonInteractive", "-STA", "-Command", script],
  )
}
