///|
/// Only an explicitly configured helper receives the two composited RGB
/// frames. Its stdout must contain exactly count images, without a header.
async fn run_rife(
  program : String,
  pair : Bytes,
  width : Int32,
  height : Int32,
  count : Int32,
) -> Bytes {
  @async.with_timeout(30000, () => {
    let mut bytes = b""
    @async.with_task_group(group => {
      let child = @process.spawn(
        group,
        program,
        [width.to_string(), height.to_string(), count.to_string()],
        stdin=FeedFromParent,
        stdout=Collect,
        stderr=Discard,
        cancel_handler=@process.graceful_cancel(timeout=250),
        accepted_exit_code=code => code == 0,
      )
      defer child.stdout.close()
      group.spawn_bg(() => {
        defer child.stdin.close()
        child.stdin.write(pair)
      })
      bytes = child.stdout.read_exactly(width * height * 3 * count)
      guard child.stdout.read() is None else {
        raise Failure("插帧数据过长")
      }
      guard child.wait() == 0 else { raise Failure("插帧进程失败") }
    })
    bytes
  })
}

///|
async fn native_clip(
  report : @lib.LoopAnalysis,
  index : Int32,
  interpolation : @lib.Interpolation,
  program~ : String = @env.get_env_var("LOOP_RIFE").unwrap_or(""),
  abc~ : Bool = false,
) -> (@lib.LoopClip, String) {
  let plan = report.plan_clip(index, interpolate=interpolation)
  if abc && plan.added > 0 {
    return (plan.render(abc=true), "ABC 曲线")
  }
  if program.is_empty() || plan.added == 0 {
    return (plan.render(), "")
  }
  guard plan.rgb_pair() is Some(pair) else {
    return (plan.render(), "透明或超大画面，已使用标准插帧")
  }
  let rgb = run_rife(program, pair, plan.width, plan.height, plan.added) catch {
    err if @async.is_being_cancelled() => raise err
    _ => return (plan.render(), "RIFE 不可用，已使用标准插帧")
  }
  (plan.render(rgb~), "RIFE")
}

///|
async fn text_clip(
  report : @lib.LoopAnalysis,
  index : Int32,
  interpolation : @lib.Interpolation,
  abc~ : Bool,
) -> @lib.LoopClip {
  let (clip, engine) = native_clip(report, index, interpolation, abc~)
  if !engine.is_empty() {
    eprintln(engine)
  }
  clip
}
