///|
test "interpolation flags and preview shortcuts" {
  assert_true(parse_interpolation("off") is Off)
  assert_true(parse_interpolation("0") is Off)
  assert_true(parse_interpolation("auto") is Auto)
  assert_true(parse_interpolation("1") is Fixed(1))
  assert_true(parse_interpolation("8") is Fixed(8))
  for bad in ["foo", "9", "-1", "1.5"] {
    let mode = Some(parse_interpolation(bad)) catch { _ => None }
    assert_true(mode is None)
  }
  let keys = KeyBuffer::new()
  keys.feed(b"iI80")
  assert_true(keys.take() is Some(Interpolate))
  assert_true(keys.take() is Some(Interpolate))
  assert_true(keys.take() is Some(Digit(8)))
  assert_true(keys.take() is Some(Digit(0)))
}

///|
test "bracketed paste can only select a number, never activate a shortcut" {
  for
    body in [
      b"2\rsample", b"1\n2", b"\r\r", b"s", b"q", b"\x1b[A", b"12345678901",
    ] {
    let keys = KeyBuffer::new()
    keys.feed(b"\x1b[200~" + body + b"\x1b[201~\x1b[B")
    assert_true(keys.take() is Some(Other))
    assert_true(keys.take() is Some(Down))
    assert_true(keys.take() is None)
  }
  let keys = KeyBuffer::new()
  keys.feed(b"\x1b[200~ 17\r\n\x1b[201~\r")
  assert_true(keys.take() is Some(Paste("17")))
  assert_true(keys.take() is Some(Enter))
  assert_true(keys.take() is None)
}

///|
test "paste boundaries survive split reads and discard oversized text" {
  let frame = b"\x1b[200~123\x1b[201~"
  for i in 1..<frame.length() {
    let keys = KeyBuffer::new()
    keys.feed(frame[:i].to_owned())
    assert_true(keys.take() is None)
    keys.feed(frame[i:].to_owned())
    assert_true(keys.take() is Some(Paste("123")))
    assert_true(keys.take() is None)
  }
  let keys = KeyBuffer::new()
  keys.feed(b"\x1b[200~")
  assert_true(keys.take() is None)
  keys.feed(b"2\rsample".repeat(1024) + b"\x1b[20")
  assert_true(keys.take() is None)
  assert_true(keys.pending.length() <= 5)
  keys.feed(b"1~\r\r")
  assert_true(keys.take() is Some(Other))
  assert_true(keys.take() is Some(Enter))
  assert_true(keys.take() is Some(Enter))
}

///|
test "obvious unmarked text is ignored without consuming real keys" {
  let keys = KeyBuffer::new()
  for body in [b"2\rsample", b"sample", b"2\n3\n"] {
    keys.feed(body)
    assert_true(keys.take() is None)
  }
  keys.feed(b"2\r\r")
  assert_true(keys.take() is Some(Digit(2)))
  assert_true(keys.take() is Some(Enter))
  assert_true(keys.take() is Some(Enter))
  keys.feed(b"\nq")
  assert_true(keys.take() is Some(Other))
  assert_true(keys.take() is Some(Back))
}

///|
test "CRLF is one Enter across reads, graphics replies and screen transitions" {
  let keys = KeyBuffer::new()
  keys.feed(b"\r")
  assert_true(keys.take() is Some(Enter))
  keys.feed(b"\n")
  assert_true(keys.take() is Some(Other))
  keys.feed(b"\r")
  assert_true(keys.take() is Some(Enter))
  keys.feed(b"\x1b_Gi=31415;OK\x1b\\\x1b[?62c\n\x1b[B")
  assert_true(keys.take() is Some(Other))
  assert_true(keys.take() is Some(Other))
  assert_true(keys.take() is Some(Other))
  assert_true(keys.take() is Some(Down))
  assert_true(keys.take() is None)
}

///|
test "preview Enter and save remain distinct keys" {
  for enter in [b"\r", b"\n", b"\r\n"] {
    assert_true(decode_key(enter) is Some((Enter, _)))
  }
  for save in [b"s", b"S"] {
    assert_true(decode_key(save) is Some((Save, _)))
  }
}

///|
test "consecutive physical Enter keys stay separate" {
  for data in [b"\r\r", b"\r\n\r\n", b"\n\n"] {
    let keys = KeyBuffer::new()
    keys.feed(data)
    assert_true(keys.take() is Some(Enter))
    assert_true(keys.take() is Some(Enter))
    assert_true(keys.take() is None)
  }
  let keys = KeyBuffer::new()
  keys.feed(b"\r")
  assert_true(keys.take() is Some(Enter))
  keys.feed(b"\r")
  assert_true(keys.take() is Some(Enter))
  keys.feed(b"\x1b[D\n")
  assert_true(keys.take() is Some(Left))
  assert_true(keys.take() is Some(Enter))
}

///|
fn test_report() -> @lib.LoopAnalysis raise {
  // One-pixel GIF. Each frame lasts 190 ms except frame 69 (240 ms),
  // so both of the 20-frame windows below last exactly 3850 ms.
  let header = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff"
  let pixel = b"\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x44\x01\x00"
  let normal = b"\x21\xf9\x04\x00\x13\x00\x00\x00" + pixel
  let longer = b"\x21\xf9\x04\x00\x18\x00\x00\x00" + pixel
  let data = header + normal.repeat(69) + longer + normal.repeat(14) + b";"
  @lib.analyze_gif(data)
}

///|
test "the table and selection detail use playback time for short delays" {
  let header = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff"
  let delay = b"\x21\xf9\x04\x00\x01\x00\x00\x00"
  let pixel = b"\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x44\x01\x00"
  let report = @lib.analyze_gif(header + (delay + pixel).repeat(5) + b";")
  assert_eq(report.matches[0].duration_ms, 40L)
  let table = candidate_table(report.matches[:], 0, 72)
  assert_true(table[1].contains("400"))
  let screen = @utf8.decode_lossy(list_screen(report, 0, 15, 80, ""))
  assert_true(screen.contains("400 ms"))
}

///|
test "an invalid jump is always visible, even without a status row" {
  let report = test_report()
  for rows in 1..<8 {
    let bad = @utf8.decode_lossy(list_screen(report, 0, rows, 80, "9999"))
    assert_true(bad.contains("#9999 超出范围"))
    assert_eq(bad.split("\r\n").count(), rows)
    assert_eq(bad.contains("Enter 预览"), rows >= 5)
    let ok = @utf8.decode_lossy(list_screen(report, 0, rows, 80, ""))
    assert_false(ok.contains("超出范围"))
    assert_eq(ok.contains("Enter 预览"), rows >= 3)
  }
}

///|
test "narrow tables keep complete values across the 9999 to 10000 boundary" {
  let pairs = test_report().matches.filter(p => {
    (p.start == 56 || p.start == 63) && p.end - p.start == 20
  })
  assert_eq(pairs.length(), 2)
  // Reserve the final cell and three cells for the selection marker.
  let medium = candidate_table(pairs, 9998, 47 - 4)
  assert_true(medium[0].contains("时长"))
  assert_true(medium[2].contains("10000"))
  assert_true(medium[2].contains("3850"))
  let narrow = candidate_table(pairs, 9998, 31 - 4)
  assert_false(narrow[0].contains("时长"))
  assert_true(narrow[2].contains("63–82"))
  for width in 0..<=72 {
    let lines = candidate_table(pairs, 9998, width)
    assert_true(lines.all(line => cell_width(line) <= width))
    if lines[0].contains("保留帧") {
      assert_true(lines[1].contains("56–75"))
      assert_true(lines[2].contains("63–82"))
    }
    if lines[0].contains("时长") {
      assert_true(lines[2].contains("3850"))
    }
  }
  assert_eq(fit_label(["#10000 3850 ms", "#10000"], 10), "#10000")
}

///|
test "numeric shortcuts jump to a valid candidate or wait for correction" {
  assert_eq(jump_index("1", 21), Some(0))
  assert_eq(jump_index("21", 21), Some(20))
  assert_eq(jump_index("22", 21), None)
  assert_eq(jump_index("0", 21), None)
  assert_eq(jump_index("", 21), None)
}

///|
test "arrows move across page boundaries and stop at the ends" {
  assert_eq(move_selection(0, 33, 15, Up), 0)
  assert_eq(move_selection(14, 33, 15, Down), 15)
  assert_eq(move_selection(15, 33, 15, Up), 14)
  assert_eq(move_selection(32, 33, 15, Down), 32)
  assert_eq(move_selection(3, 33, 15, Left), 3)
  assert_eq(move_selection(3, 33, 15, Right), 18)
  assert_eq(move_selection(18, 33, 15, Left), 3)
  assert_eq(move_selection(18, 33, 15, Right), 32)
  assert_eq(move_selection(30, 33, 15, Right), 30)
  assert_eq(move_selection(0, 1, 1, Right), 0)
}

///|
test "resizing changes page size without changing the selected index" {
  assert_eq(page_size(24), 15)
  assert_eq(page_size(12), 6)
  assert_eq(page_size(4), 1)
  assert_eq(move_selection(16, 33, page_size(12), Left), 10)
  assert_eq(fit_text("序号  3", 5), "序号 ")
  assert_eq(fit_text("Enter 预览", 7), "Enter ")
  assert_eq(similarity_text(100.0), "100.00%")
  assert_eq(similarity_text(98.056), "98.05%")
}

///|
test "incomplete arrow sequences wait for continuation and batched keys stay separate" {
  assert_true(decode_key(b"\x1b") is None)
  assert_true(decode_key(b"\x1b[") is None)
  assert_true(decode_key(b"\x1bO") is None)
  let data = b"\x1b[B\x1bOC\r\r"
  assert_true(decode_key(data) is Some((Down, 3)))
  assert_true(decode_key(data[3:]) is Some((Right, 3)))
  assert_true(decode_key(data[6:]) is Some((Enter, 1)))
  assert_true(decode_key(data[7:]) is Some((Enter, 1)))
  assert_true(decode_key(b"\r\n") is Some((Enter, 2)))
  assert_true(decode_key(b"\x1b[A") is Some((Up, 3)))
  assert_true(decode_key(b"\x1b[D") is Some((Left, 3)))
  assert_true(decode_key(b"\x1b[5~") is Some((Left, 4)))
  assert_true(decode_key(b"\x1b[6~") is Some((Right, 4)))
  assert_true(decode_key(b"\x1b\x1b[B") is Some((Back, 1)))
  assert_true(decode_key(b"\x03") is Some((Quit, 1)))
}

///|
test "terminal replies never act as key presses" {
  for response in [b"\x1b_Gi=31415;OK\x1b\\", b"\x1b[6;34;16t", b"\x1b[?62;22c"] {
    let data = response + b"\r"
    guard decode_key(data) is Some((Other, consumed)) else {
      fail("terminal reply parsed as a key")
    }
    assert_eq(consumed, response.length())
    assert_true(decode_key(data[consumed:]) is Some((Enter, 1)))
  }
}
