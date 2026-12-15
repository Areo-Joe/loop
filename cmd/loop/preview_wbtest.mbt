///|
async test "leaving or adjusting a pending preview cancels the loader and retains the key" {
  for key in [Key::Back, Quit, Digit(0), Digit(3), Interpolate] {
    let mut cancelled = false
    let result = @async.with_timeout(1000, () => {
      wait_for_preview(
        () => {
          defer {
            cancelled = @async.is_being_cancelled()
          }
          @async.sleep(5000)
          fail("preview should have been cancelled")
        },
        () => {
          @async.pause()
          key
        },
        @queue.Queue([]),
      )
    })
    assert_true(cancelled)
    match (key, result) {
      (Back, Err(Back)) | (Quit, Err(Quit)) | (Interpolate, Err(Interpolate)) =>
        ()
      (Digit(n), Err(Digit(m))) => assert_eq(n, m)
      _ => fail("unexpected preview action")
    }
  }
}

///|
async test "340s switches straight to off and keeps save for the original clip" {
  let keys : @queue.Queue[Key] = @queue.Queue([Digit(4), Digit(0), Save])
  let pending = @queue.Queue([])
  let result = adjust_preview(Digit(3), Fixed(2), Fixed(2), pending, () => {
    keys.pop().unwrap()
  })
  assert_true(result is Ok((Off, Fixed(4))))
  assert_true(keys.pop() is Some(Save))
  assert_true(pending.is_empty())
}

///|
async test "rapid counts stop at the next copy or save, including buffered keys" {
  let pending : @queue.Queue[Key] = @queue.Queue([
    Digit(4),
    Enter,
    Digit(6),
    Save,
  ])
  let result = adjust_preview(Digit(3), Fixed(2), Fixed(2), pending, () => {
    fail("must drain buffered changes before reading more input")
  })
  assert_true(result is Ok((Fixed(4), Fixed(4))))
  assert_true(pending.to_array() is [Enter, Digit(6), Save])
  let live = @queue.Queue([])
  let keys : @queue.Queue[Key] = @queue.Queue([Digit(5), Digit(6), Save])
  let latest = adjust_preview(Digit(3), Auto, Auto, live, () => {
    keys.pop().unwrap()
  })
  assert_true(latest is Ok((Fixed(6), Fixed(6))))
  assert_true(live.to_array() is [Save])
}

///|
async test "early copy and save shortcuts survive asynchronous preview loading" {
  let clip = test_report().clip(0)
  let keys : @queue.Queue[Key] = @queue.Queue([Resize, Enter, Digit(3), Save])
  let pending = @queue.Queue([])
  let result = wait_for_preview(
    () => {
      @async.pause()
      (clip, "RIFE")
    },
    () => {
      if keys.pop() is Some(key) {
        return key
      }
      @async.sleep(5000)
      fail("keyboard listener should have been cancelled")
    },
    pending,
  )
  assert_true(result is Ok((_, "RIFE")))
  assert_true(pending.to_array() is [Enter, Digit(3), Save])
}

///|
async test "missing helper falls back unless ABC or disabled interpolation bypasses it" {
  let header = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff"
  let black = b"\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x44\x01\x00"
  let white = b"\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x4c\x01\x00"
  let report = @lib.analyze_gif(header + black + white + black + b";")
  let (clip, status) = native_clip(
    report,
    0,
    Fixed(2),
    program="/missing/loop-ai",
  )
  assert_true(status.contains("标准插帧"))
  assert_eq(clip.added, 2)
  assert_eq(
    clip.export_gif(),
    report.clip(0, interpolate=Fixed(2)).export_gif(),
  )
  let (_, off) = native_clip(report, 0, Off, program="/missing/loop-ai")
  assert_eq(off, "")
  let (abc, engine) = native_clip(
    report,
    0,
    Fixed(2),
    program="/missing/loop-ai",
    abc=true,
  )
  assert_eq(engine, "ABC 曲线")
  assert_eq(abc.added, 2)
  let (original, disabled) = native_clip(
    report,
    0,
    Off,
    program="/missing/loop-ai",
    abc=true,
  )
  assert_eq(disabled, "")
  assert_eq(original.added, 0)
}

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
