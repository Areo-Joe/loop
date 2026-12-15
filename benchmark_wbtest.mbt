///|
/// A test of the temporal term only. Let every possible next shot compete
/// on a four-frame window using the original playback delays.
/// Neither a pose similarity score nor the clip length can reveal
/// which of the competing continuations is the original one.
fn recover_cuts(frames : Array[Canvas], delays : Array[Int32]) -> Double {
  let n = frames.length()
  let motion = Continuity::new(frames, delays)
  let mut hits = 0.0
  for i in 2..<(n - 1) {
    let actual = motion.transition(i - 1, i)
    let mut ties = 1
    for j in 0..<(n - 1) {
      // Exclude distractors that reuse any frame from the true window.
      if j + 1 >= i - 2 && j <= i + 1 {
        continue
      }
      let other = motion.transition(i - 1, j)
      if other < actual {
        ties = 0
        break
      }
      if other == actual {
        ties += 1
      }
    }
    if ties > 0 {
      hits += 1.0 / ties.to_double()
    }
  }
  hits
}

///|
/// Supply one local path per line in LOOP_GIFS. No test GIF is checked in.
/// LOOP_GIFS="$(printf '%s\n' "$PWD"/*.gif)" moon test benchmark_wbtest.mbt --target native --release --include-skipped
#skip
test "benchmark natural continuations" {
  for path in benchmark_files() {
    let (frames, delays) = benchmark_frames(path)
    let hits = recover_cuts(frames, delays)
    println("cuts \{hits} \{frames.length()-3} \{path}")
  }
}

///|
fn benchmark_files() -> Array[String] raise {
  let paths = @env.get_env_var("LOOP_GIFS").unwrap_or("")
  let files = paths
    .split("\n")
    .filter(p => !p.is_empty())
    .map(p => p.to_owned())
    .collect()
  guard !files.is_empty() else {
    fail("Set LOOP_GIFS to one GIF path per line.")
  }
  files
}

///|
fn benchmark_frames(path : String) -> (Array[Canvas], Array[Int32]) raise {
  let bytes = @fs.read_file_to_bytes(path)
  let gif = @gif.decode_all(bytes)
  guard gif.images.length() >= 7 else {
    fail("Need at least seven frames in \{path}.")
  }
  (render_frames(gif, bytes), gif.delays)
}

///|
/// Hide one or three frames, retaining one neighbor on either side. The
/// synthetic order puts the missing interval across the loop boundary.
/// Measure the re-decoded export so palette and transparency errors count.
fn reconstruction_trials(
  frames : Array[Canvas],
  delays : Array[Int32],
  hidden : Int32,
  limit : Int32,
  measure : (ClipPlan, Int32) -> Unit raise,
) -> Int32 raise {
  let available = frames.length() - hidden - 3
  let trials = available.min(limit)
  for sample in 0..<trials {
    let left = 1 + sample * (available - 1) / (trials - 1).max(1)
    let right = left + hidden + 1
    let order = [right, right + 1, left - 1, left, right]
    let times = order.map(i => delays[i])
    let pair : LoopMatch = {
      start: 0,
      end: 4,
      similarity: 100.0,
      duration_ms: times[:4].fold(init=0L, (sum, d) => sum + d.to_int64() * 10L),
      playback_ms: times[:4].fold(init=0L, (sum, d) => {
        sum + ticks(d).to_int64() * 10L
      }),
    }
    let report : LoopAnalysis = {
      seam: None,
      frames: order.map(i => frames[i]),
      delays: times,
      frame_count: 5,
      matches: [pair],
    }
    measure(report.plan_clip(0, interpolate=Fixed(hidden)), left)
  }
  trials
}

///|
fn reconstruction_error(
  frames : Array[Canvas],
  delays : Array[Int32],
  hidden : Int32,
) -> (Int32, Double) raise {
  let mut error = 0L
  let trials = reconstruction_trials(frames, delays, hidden, 16, (plan, left) => {
    let clip = plan.render()
    // A skipped interpolation holds the original frame throughout the gap.
    let tail : LoopClip = { ..clip, frames: clip.frames[3:], }
    let data = tail.export_gif()
    let output = render_frames(@gif.decode_all(data), data)
    for k in 1..<=hidden {
      let predicted = output[k.min(clip.added)]
      for y, row in frames[left + k] {
        for x, color in row {
          error += pixel_distance(color, predicted[y][x]).to_int64()
        }
      }
    }
  })
  let pixels = frames[0].length().to_double() *
    frames[0][0].length().to_double()
  (trials, error.to_double() / (pixels * (trials * hidden * 3).to_double()))
}

///|
/// Same six positions per frame count as the WebGPU study. Score both
/// before quantization and after decoding the actual exported GIF.
#skip
test "benchmark ABC" {
  for path in benchmark_files() {
    let (frames, delays) = benchmark_frames(path)
    for hidden in [1, 3] {
      let _ = reconstruction_trials(frames, delays, hidden, 6, (plan, left) => {
        let baseline = plan.render()
        let curved = plan.render(abc=true)
        assert_eq(
          baseline.frames.map(f => f.delay_ms),
          curved.frames.map(f => f.delay_ms),
        )
        fn errors(clip : LoopClip) -> (Double, Double) raise {
          let tail : LoopClip = { ..clip, frames: clip.frames[3:], }
          let data = tail.export_gif()
          let output = render_frames(@gif.decode_all(data), data)
          let mut raw = 0L
          let mut gif = 0L
          for k in 1..<=hidden {
            let i = k.min(clip.added)
            for y, row in frames[left + k] {
              for x, color in row {
                raw += pixel_distance(color, tail.frames[i].rows[y][x]).to_int64()
                gif += pixel_distance(color, output[i][y][x]).to_int64()
              }
            }
          }
          let n = (plan.width * plan.height * hidden * 3).to_double()
          (raw.to_double() / n, gif.to_double() / n)
        }
        let (s, sg) = errors(baseline)
        let (c, cg) = errors(curved)
        println("ABC \{hidden} \{left} \{s} \{c} \{sg} \{cg} \{path}")
      })
    }
  }
}

///|
#skip
test "benchmark reconstruction" {
  for path in benchmark_files() {
    let (frames, delays) = benchmark_frames(path)
    for hidden in [1, 3] {
      let (trials, mae) = reconstruction_error(frames, delays, hidden)
      println("export_mae \{hidden} \{trials} \{mae} \{path}")
    }
  }
}
