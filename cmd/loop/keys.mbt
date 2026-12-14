///|
priv enum Key {
  Up
  Down
  Left
  Right
  Enter
  Back
  Quit
  Save
  Interpolate
  Digit(Int32)
  Paste(String)
  Erase
  Resize
  Tick
  Other
}

///|
/// Keep unread bytes across screen changes. A single read can contain several
/// key presses, or just the first part of an arrow key.
priv struct Keyboard {
  tty : @tty.Tty
  buffer : KeyBuffer
}

///|
priv enum PasteState {
  Idle
  Reading
  Discarding
}

///|
priv struct KeyBuffer {
  mut pending : BytesView
  mut after_cr : Bool
  mut paste : PasteState
}

///|
fn KeyBuffer::new() -> KeyBuffer {
  { pending: b"", after_cr: false, paste: Idle, }
}

///|
/// Without paste markers a read is indistinguishable from fast typing.
/// Reject obvious blocks of text, but keep consecutive Enter keys and
/// navigation sequences intact.
fn unmarked_text(bytes : Bytes) -> Bool {
  if bytes.length() < 2 {
    return false
  }
  let mut has_content = false
  let mut next_line = false
  let mut text = false
  for byte in bytes {
    match byte {
      b'\r' | b'\n' => next_line = has_content
      b'\x1b' | b'\x03' | b'\x04' | b'\x7f' | b'\x08' => return false
      b'0'..<=b'9'
      | b'n'
      | b'N'
      | b'p'
      | b'P'
      | b'q'
      | b'Q'
      | b's'
      | b'S'
      | b'i'
      | b'I' => {
        if next_line {
          text = true
        }
        has_content = true
      }
      _ => text = true
    }
  }
  text
}

///|
fn KeyBuffer::feed(self : KeyBuffer, bytes : Bytes) -> Unit {
  if self.paste is Idle && self.pending.is_empty() && unmarked_text(bytes) {
    return
  }
  self.pending = if self.pending.is_empty() {
    bytes[:]
  } else {
    (self.pending.to_owned() + bytes)[:]
  }
}

///|
/// Consume a paste as one event, even when its closing marker is split
/// across reads. Retain only a possible marker prefix for oversized pastes.
fn KeyBuffer::take_paste(self : KeyBuffer) -> Key? {
  let end = b"\x1b[201~"
  guard self.pending.find(end) is Some(i) else {
    let keep = end.length() - 1
    if self.pending.length() > 64 + keep {
      self.paste = Discarding
      self.pending = self.pending[self.pending.length() - keep:]
    }
    return None
  }
  let body = self.pending[:i]
  self.pending = self.pending[i + end.length():]
  let discard = self.paste is Discarding || i > 64
  self.paste = Idle
  if discard {
    return Some(Other)
  }
  let digits = @utf8.decode_lossy(body).trim()
  if digits.is_empty() || digits.length() > 10 {
    return Some(Other)
  }
  for ch in digits {
    if ch < '0' || ch > '9' {
      return Some(Other)
    }
  }
  Some(Paste(digits.to_owned()))
}

///|
/// Act on CR immediately. Its optional LF can arrive on the next screen,
/// even after the terminal has answered the graphics query.
fn KeyBuffer::take(self : KeyBuffer) -> Key? {
  let begin = b"\x1b[200~"
  if self.paste is Idle && self.pending.has_prefix(begin) {
    self.pending = self.pending[begin.length():]
    self.paste = Reading
    self.after_cr = false
  }
  if !(self.paste is Idle) {
    return self.take_paste()
  }
  guard decode_key(self.pending) is Some((key, used)) else { return None }
  let first = self.pending[0]
  self.pending = self.pending[used:]
  if first == b'\x1b' && key is Other {
    return Some(Other)
  }
  let skip = self.after_cr && first == b'\n'
  self.after_cr = first == b'\r' && used == 1
  if skip {
    Some(Other)
  } else {
    Some(key)
  }
}

///|
/// None means an incomplete control sequence. Terminal replies (CSI/APC)
/// are consumed as a unit so their digits never become selection shortcuts.
fn decode_key(data : BytesView) -> (Key, Int32)? {
  match data {
    [] | [b'\x1b'] => None
    [b'\x1b', b'[' | b'O', ..] => {
      for i in 2..<data.length() {
        if data[i] >= 0x40 && data[i] <= 0x7e {
          let key : Key = match data[2:i + 1] {
            b"A" => Up
            b"B" => Down
            b"C" | b"6~" => Right
            b"D" | b"5~" => Left
            _ => Other
          }
          return Some((key, i + 1))
        }
      }
      None
    }
    [b'\x1b', b'_', ..] => data.find(b"\x1b\\").map(i => (Other, i + 2))
    [b'\r', b'\n', ..] => Some((Enter, 2))
    [byte, ..] => {
      let key : Key = match byte {
        b'\x03' | b'\x04' => Quit
        b'q' | b'Q' | b'\x1b' => Back
        b's' | b'S' => Save
        b'i' | b'I' => Interpolate
        b'p' | b'P' => Left
        b'n' | b'N' => Right
        b'\r' | b'\n' => Enter
        b'\x7f' | b'\x08' => Erase
        b'0'..<=b'9' => Digit(byte.to_int() - 48)
        _ => Other
      }
      Some((key, 1))
    }
  }
}

///|
async fn Keyboard::next(self : Keyboard, timeout? : Int32) -> Key {
  let buffer = self.buffer
  for ;; {
    if buffer.take() is Some(key) {
      return key
    }
    // Only an incomplete escape sequence needs a short timeout. A paste
    // can arrive slowly; keep waiting for its end across animation ticks.
    if buffer.paste is Idle && !buffer.pending.is_empty() {
      if buffer.pending.length() < 2048 &&
        @async.with_timeout_opt(40, () => self.tty.read()) is Some(Some(more)) {
        buffer.feed(more)
        continue
      }
      let lone_escape = buffer.pending.length() == 1
      buffer.pending = b""
      if lone_escape {
        buffer.after_cr = false
      }
      return if lone_escape { Back } else { Other }
    }
    let event = match timeout {
      Some(ms) => @async.with_timeout_opt(ms, () => self.tty.wait_resize())
      None => Some(self.tty.wait_resize())
    }
    match event {
      None => return Tick
      Some(Resize) => return Resize
      Some(Input) => {
        guard self.tty.read() is Some(data) else { return Quit }
        buffer.feed(data)
      }
    }
  }
}
