///|
/// Quadratic Bézier motion P(t) = t D + t(1-t) C, where C = 2 B - D.
/// The tail neighbor is at -a and the head neighbor at 1+b. Their measured
/// velocities, in pixels per crossing, should be D+(1+a)C and D-(1+b)C.
/// Solve for a shared bend so both endpoints sample the same moving point.
/// See ABC-Inter, equations 5–7, https://arxiv.org/abs/2609.23408.
fn bezier_bend(
  dx : Int32,
  dy : Int32,
  prev : Motion,
  next : Motion,
  a : Double,
  b : Double,
) -> (Double, Double) {
  if prev.gain < 20 ||
    next.gain < 20 ||
    prev.dx * dx + prev.dy * dy >= 0 ||
    next.dx * dx + next.dy * dy <= 0 {
    return (0.0, 0.0)
  }
  let vx = -prev.dx.to_double() / a
  let vy = -prev.dy.to_double() / a
  let cx = (vx - next.dx.to_double() / b) / (2.0 + a + b)
  let cy = (vy - next.dy.to_double() / b) / (2.0 + a + b)
  let length = (dx * dx + dy * dy).to_double().sqrt()
  // Check the chord predicted by the neighbors against the observed one.
  // Allow for integer motion estimates, then fade conflicting evidence out.
  let ex = vx - (1.0 + a) * cx - dx.to_double()
  let ey = vy - (1.0 + a) * cy - dy.to_double()
  let error = (ex * ex + ey * ey).sqrt()
  let trust = (2.0 - error / (1.0 + length * 0.25)).clamp(min=0.0, max=1.0)
  let size = (cx * cx + cy * cy).sqrt()
  if trust == 0.0 || size < 0.03125 {
    return (0.0, 0.0)
  }
  // Keep both endpoint tangents pointing along the chord. Even at t=1/2
  // the offset is at most one fifth of the distance between the poses.
  let scale = trust * (0.8 * length / size).min(1.0)
  (cx * scale, cy * scale)
}

///|
/// Both forward and reverse tracks use the last retained frame as origin.
/// An empty array selects the original linear renderer without extra grids.
fn seam_bends(
  paths : Array[Track],
  neighbors : (Flow, Flow)?,
  tail_delay : Int32,
  head_delay : Int32,
  span : Int32,
) -> FixedArray[(Double, Double)] {
  guard span > 0 && neighbors is Some((tail, head)) else { return [] }
  let a = tail_delay.to_double() / span.to_double()
  let b = head_delay.to_double() / span.to_double()
  let bends = FixedArray::makei(paths.length(), i => {
    let p = paths[i]
    let x = (p.x0 + p.x1) / 2
    let y = (p.y0 + p.y1) / 2
    bezier_bend(p.dx, p.dy, tail.at(x, y), head.at(x + p.dx, y + p.dy), a, b)
  })
  if bends.all(v => v == (0.0, 0.0)) {
    []
  } else {
    bends
  }
}
