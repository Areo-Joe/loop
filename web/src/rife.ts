import type { InferenceSession, Tensor } from 'onnxruntime-web'

export type RifeVersion = '4.25' | '4.26'

// Both hosts use the same vs-mlrt v2 graph. It pads and crops internally.
// The input is NCHW [tail RGB, head RGB, time], all in [0, 1].
export async function interpolate(
  session: InferenceSession,
  TensorClass: typeof Tensor,
  pair: Uint8Array,
  width: number,
  height: number,
  count: number,
  obsolete?: () => boolean,
) {
  const area = width * height
  if (pair.length !== area * 6 || count < 1 || count > 8) throw Error('Invalid seam')
  const channels = new Float32Array(area * 7)
  for (let i = 0; i < area * 2; i++) {
    const p = i < area ? i : i + 2 * area
    channels[p] = pair[3 * i] / 255
    channels[p + area] = pair[3 * i + 1] / 255
    channels[p + 2 * area] = pair[3 * i + 2] / 255
  }
  const input = new TensorClass('float32', channels, [1, 7, height, width])
  const result = new Uint8ClampedArray(area * 3 * count)
  try {
    for (let k = 0; k < count; k++) {
      // Evaluate every time directly from the same two real frames.
      channels.fill((k + 1) / (count + 1), area * 6)
      const { output } = await session.run({ input })
      try {
        // A running WebGPU call cannot be interrupted. Stop before reading
        // its pixels or scheduling another frame if the slider has moved.
        if (obsolete?.()) return
        const pixels = output.data
        if (!(pixels instanceof Float32Array) || output.dims.join() !== [1, 3, height, width].join())
          throw Error('Unexpected RIFE output')
        for (let i = 0; i < area; i++) {
          const offset = 3 * (k * area + i)
          const r = pixels[i], g = pixels[area + i], b = pixels[2 * area + i]
          if (!Number.isFinite(r + g + b)) throw Error('Invalid RIFE pixel')
          result[offset] = r * 255
          result[offset + 1] = g * 255
          result[offset + 2] = b * 255
        }
      } finally {
        output.dispose()
      }
    }
  } finally {
    input.dispose()
  }
  return new Uint8Array(result.buffer)
}
