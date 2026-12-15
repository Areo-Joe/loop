///|
/// One worker owns one engine. Keep the input and output live while JS reads
/// their byte buffers; no borrowed view survives the next engine call.
priv struct Session {
  mut input : Bytes
  mut report : @loop.LoopAnalysis?
  mut plan : @loop.ClipPlan?
  mut output : Bytes
  mut added : Int32
  mut duration : Double
}

///|
let session : Session = {
  input: b"",
  report: None,
  plan: None,
  output: b"",
  added: 0,
  duration: 0.0,
}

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
pub fn analyze(threshold : Double, min_frames : Int32, order : Int32) -> Int32 {
  session.report = None
  session.plan = None
  session.output = b""
  let report = @loop.analyze_gif(
    session.input,
    threshold~,
    min_frames~,
    sort=match order {
      1 => Similarity
      2 => Quality
      _ => Gap
    },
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
    _ => pair.playback_ms.to_double()
  }
}

///|
#export_name("encode")
pub fn encode(index : Int32, extra : Int32) -> Int32 {
  encode_clip(index, extra, abc=false)
}

///|
#export_name("encode_abc")
pub fn encode_abc(index : Int32, extra : Int32) -> Int32 {
  encode_clip(index, extra, abc=true)
}

///|
fn encode_clip(index : Int32, extra : Int32, abc~ : Bool) -> Int32 {
  session.plan = None
  session.output = b""
  let mode : @loop.Interpolation = match extra {
    -1 => Auto
    0 => Off
    n => Fixed(n)
  }
  let clip = session.report
    .unwrap()
    .plan_clip(index, interpolate=mode)
    .render(abc~) catch {
      _ => return -1
    }
  store(clip)
}

///|
/// Hand off only the two endpoints, retaining the timing and lazy fallback.
/// The worker consumes this plan exactly once with finish().
#export_name("prepare")
pub fn prepare(index : Int32, extra : Int32) -> Int32 {
  session.output = b""
  session.plan = None
  let plan = session.report.unwrap().plan_clip(index, interpolate=Fixed(extra)) catch {
      _ => return -1
    }
  session.plan = Some(plan)
  guard plan.rgb_pair() is Some(pair) else { return 0 }
  session.output = pair
  plan.added
}

///|
#export_name("finish")
pub fn finish(external : Int32) -> Int32 {
  guard session.plan is Some(plan) else { return -1 }
  session.plan = None
  session.output = b""
  let rgb = if external == 1 { Some(session.input) } else { None }
  let clip = plan.render(rgb?) catch { _ => return -1 }
  store(clip)
}

///|
fn store(clip : @loop.LoopClip) -> Int32 {
  session.added = clip.added
  session.duration = clip.playback_ms.to_double()
  session.output = clip.export_gif() catch { _ => return -1 }
  session.output.length()
}

///|
#export_name("added")
pub fn added() -> Int32 {
  session.added
}

///|
#export_name("duration")
pub fn duration() -> Double {
  session.duration
}
