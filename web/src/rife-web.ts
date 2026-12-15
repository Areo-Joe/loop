import * as ort from 'onnxruntime-web/webgpu'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import type { Request } from './api'
import { interpolate } from './rife'

ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href }

export type InferenceRequest =
  | { type: 'load'; url: string }
  | { type: 'infer'; pair: Uint8Array; width: number; height: number; count: number }
  | Extract<Request, { type: 'model-count' }>

// The parent assigns one model to this worker and sends one frame pair at a time.
const { gpu } = navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }
let session: ort.InferenceSession
let wantedCount = 0
self.onmessage = async ({ data }: MessageEvent<InferenceRequest>) => {
  try {
    if (data.type === 'load') {
      // A browser can expose WebGPU even with hardware acceleration disabled.
      // Check in the inference worker so a stalled probe is cancellable too.
      if (!(await gpu?.requestAdapter())) {
        self.postMessage({ type: 'no-adapter' })
        return
      }
      const response = await fetch(data.url, { mode: 'same-origin' })
      if (!response.ok) throw Error('RIFE model unavailable')
      session = await ort.InferenceSession.create(new Uint8Array(await response.arrayBuffer()), {
        executionProviders: ['webgpu'],
      })
      self.postMessage({ type: 'ready' })
      return
    }
    wantedCount = data.count
    if (data.type === 'model-count') return
    const { pair, width, height, count } = data
    const rgb = await interpolate(session, ort.Tensor, pair, width, height, count, () => count !== wantedCount)
    if (rgb) self.postMessage(rgb, { transfer: [rgb.buffer] })
    else self.postMessage({ type: 'obsolete' })
  } catch (error) {
    self.postMessage(error instanceof Error ? error.message : String(error))
  }
}
