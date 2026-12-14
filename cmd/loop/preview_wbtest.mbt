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
