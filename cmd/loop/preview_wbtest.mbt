///|
test "copy notices keep preview controls visible and fit narrow terminals" {
  assert_true(preview_hint(80, "").contains("Enter 复制"))
  for notice in ["已复制 GIF 到剪贴板", "复制 GIF 失败"] {
    let line = preview_hint(80, notice)
    for part in [notice, "Enter 再复制", "s 保存", "Esc 返回"] {
      assert_true(line.contains(part))
    }
    for cols in 1..<=80 {
      assert_true(cell_width(preview_hint(cols, notice)) <= cols)
    }
  }
}

///|
async test "clipboard files outlive publishing and repeated copies are independent" {
  let report = test_report()
  let paths : Array[String] = []
  defer (for path in paths {
    @output.remove(@path.Path(path).dirname().to_string(), recursive=true)
  })
  for index in 0..<2 {
    let gif = report.export_gif(index)
    copy_gif_file(gif, "loop.gif", path => {
      assert_eq(@output.read_binary(path), gif)
      paths.push(path)
    })
  }
  assert_eq(paths.length(), 2)
  assert_not_eq(paths[0], paths[1])
  for index, path in paths {
    assert_eq(@output.read_binary(path), report.export_gif(index))
  }
}

///|
async test "clipboard failure removes the temporary GIF and its directory" {
  let mut failed_path = ""
  try
    copy_gif_file(test_report().export_gif(0), "loop.gif", path => {
      failed_path = path
      raise Failure("pasteboard unavailable")
    })
  catch {
    Failure::Failure("pasteboard unavailable") => ()
    err => raise err
  } noraise {
    _ => fail("clipboard error was ignored")
  }
  assert_false(failed_path.is_empty())
  assert_false(@output.exists(@path.Path(failed_path).dirname().to_string()))
}

///|
#cfg(not(platform="windows"))
async test "clipboard helpers receive binary GIF data and must succeed" {
  // Compare stdin with a reference file without touching the system clipboard.
  let tmp = @process.run("mktemp", [], stdout=Collect, accepted_exit_code=code => {
    code == 0
  })
  let path = tmp.stdout_text().trim().to_owned()
  defer @output.remove(path)
  let gif = test_report().export_gif(0)
  @output.write_binary(path, gif)
  let args = ["-s", path, "-"]
  write_clipboard("cmp", args, gif)
  try write_clipboard("cmp", args, gif[:gif.length() - 1].to_owned()) catch {
    @process.CommandFailed(1, ..) => ()
    err => raise err
  } noraise {
    _ => fail("clipboard helper failure was ignored")
  }
}

///|
test "graphics probe accepts a matching acknowledgement and cell size" {
  let terminal = parse_terminal(
    "\u001b_Gi=31415;OK\u001b\\\u001b[6;34;16t\u001b[?62;22;52c",
  )
  assert_true(terminal.kitty)
  assert_eq((terminal.cell_height, terminal.cell_width), (34, 16))
  let no_size = parse_terminal("\u001b_Gi=31415;OK\u001b\\")
  assert_true(no_size.kitty)
  assert_eq((no_size.cell_height, no_size.cell_width), (16, 8))
}

///|
test "unrelated, partial or negative graphics replies fall back to ANSI" {
  for
    reply in [
      "", "\u001b[?62;22c", "\u001b_Gi=123;OK\u001b\\", "\u001b_Gi=31415;OK", "\u001b_Gi=31415;EINVAL\u001b\\\u001b[6;0;0t",
      "\u001b[6;9999;16t",
    ] {
    let terminal = parse_terminal(reply)
    assert_false(terminal.kitty)
    assert_eq((terminal.cell_height, terminal.cell_width), (16, 8))
  }
}

///|
test "kitty chunks terminate at 4096 base64 bytes and signal the final packet" {
  let data = String::make(4096, 'A')
  let one = @buffer.Buffer()
  write_chunks(one, data)
  assert_true(one.to_bytes() == @utf8.encode("q=2,m=0;\{data}\u001b\\"))
  let two = @buffer.Buffer()
  write_chunks(two, data + "BBAA")
  assert_true(
    two.to_bytes() ==
    @utf8.encode("q=2,m=1;\{data}\u001b\\\u001b_Gq=2,m=0;BBAA\u001b\\"),
  )
}
