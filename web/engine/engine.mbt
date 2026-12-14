///|
/// One worker owns one engine. Keep the input and output live while JS reads
/// their byte buffers; no borrowed view survives the next engine call.
priv struct Session {
  mut input : Bytes
  mut report : @loop.LoopAnalysis?
  mut output : Bytes
}

///|
let session : Session = { input: b"", report: None, output: b"", }

///|
#cfg(target="wasm")
#borrow(buffer)
extern "wasm" fn address(buffer : Bytes) -> Int32 =
  #| (func (param i32) (result i32) (local.get 0))

///|
#cfg(target="wasm")
#export_name("input")
pub fn input(size : Int32) -> Int32 {
  session.input = Bytes::make(size, 0)
  address(session.input)
}

///|
#cfg(target="wasm")
#export_name("output")
pub fn output() -> Int32 {
  address(session.output)
}

///|
#cfg(not(target="wasm"))
#export_name("input")
pub fn input(size : Int32) -> Bytes {
  session.input = Bytes::make(size, 0)
  session.input
}

///|
#cfg(not(target="wasm"))
#export_name("output")
pub fn output() -> Bytes {
  session.output
}

///|
#export_name("analyze")
pub fn analyze(
  threshold : Double,
  min_frames : Int32,
  by_score : Int32,
) -> Int32 {
  session.report = None
  session.output = b""
  let report = @loop.analyze_gif(
    session.input,
    threshold~,
    min_frames~,
    sort=if by_score == 1 { Similarity } else { Gap },
  ) catch {
    _ => return -1
  }
  session.report = Some(report)
  report.frame_count
}

///|
#export_name("count")
pub fn count() -> Int32 {
  session.report.unwrap().matches.length()
}

///|
#export_name("field")
pub fn field(index : Int32, column : Int32) -> Double {
  let pair = session.report.unwrap().matches[index]
  match column {
    0 => pair.start.to_double()
    1 => pair.end.to_double()
    2 => pair.similarity
    _ => pair.duration_ms.to_double()
  }
}

///|
#export_name("encode")
pub fn encode(index : Int32) -> Int32 {
  session.output = b""
  session.output = session.report.unwrap().export_gif(index) catch {
      _ => return -1
    }
  session.output.length()
}
