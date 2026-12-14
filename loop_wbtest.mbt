///|
test "frames composed from multiple palettes fit the GIF color limit" {
  let row = FixedArray::makei(513, i => i * 1023)
  row[512] = transparent
  let image = indexed_frame([row], true)
  assert_eq(image.palette.length(), 256)
  assert_eq(image.at(512, 0).to_rgba().a, b'\x00')
  for x in 0..<512 {
    assert_eq(image.at(x, 0).to_rgba().a, b'\xff')
  }
}
