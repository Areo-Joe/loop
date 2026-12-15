import wasmURL from './generated/engine.wasm?url'
import type { Request, Reply, Timeline } from './api'
import type { InferenceRequest } from './rife-web'
import type { RifeVersion } from './rife'

interface Engine {
  memory: WebAssembly.Memory
  input(length: number): number
  analyze(threshold: number, minFrames: number, order: number): number
  count(): number
  field(index: number, column: number): number
  encode(index: number, interpolation: number): number
  encode_abc(index: number, interpolation: number): number
  prepare(index: number, interpolation: number): number
  finish(external: number): number
  added(): number
  duration(): number
  output(): number
}

class InputError extends Error {}
function invalid(): never {
  throw new InputError('无法读取这个 GIF，请检查文件是否完整。')
}

// Index the actual GIF blocks once, including the pauses and frames added by
// interpolation. Only inputs are subject to the analysis limits.
function inspect(bytes: Uint8Array, input: boolean): Timeline {
  if (!['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.subarray(0, 6)))) {
    throw new InputError('请选择 GIF 格式的动图。')
  }
  if (bytes.length < 13) invalid()
  const word = (i: number) => bytes[i] | (bytes[i + 1] << 8)
  const width = word(6)
  const height = word(8)
  const palette = (flags: number) => (flags & 128 ? 6 << (flags & 7) : 0)
  const header = 13 + palette(bytes[10])
  const frames: Timeline['frames'] = []
  let pos = header
  let control = 0
  let until = 0
  while (pos < bytes.length) {
    const start = pos
    const tag = bytes[pos++]
    if (tag === 0x3b) {
      if (!frames.length || !width || !height) invalid()
      if (input && frames.length === 1) throw new InputError('这张 GIF 只有一帧，请选择包含多帧的动图。')
      return { width, height, header, frames }
    }
    if (tag === 0x2c) {
      if (pos + 10 > bytes.length) invalid()
      const count = frames.length + 1
      if (input && (count > 1000 || width * height * count > 64 * 1024 * 1024)) {
        throw new InputError('动图过大，请缩短时长、降低分辨率，或使用命令行版。')
      }
      pos += 10 + palette(bytes[pos + 8])
    } else if (tag === 0x21) {
      if (bytes[pos] === 0xf9 && bytes[pos + 1] === 4) control = start
      pos++ // extension label
    } else invalid()
    while (pos < bytes.length && bytes[pos]) pos += 1 + bytes[pos]
    pos++
    if (tag === 0x2c) {
      const flags = control ? bytes[control + 3] : 0
      const delay = control ? word(control + 4) * 10 : 0
      const disposal = (flags >> 2) & 7
      const w = word(start + 5)
      const h = word(start + 7)
      const prev = frames.at(-1)
      // Match browser playback for missing, zero and 10 ms delays.
      until += delay < 20 ? 100 : delay
      frames.push({
        start,
        end: pos,
        control,
        until,
        disposal,
        x: word(start + 1),
        y: word(start + 3),
        width: w,
        height: h,
        // An opaque full frame can still need the previous screen for disposal 3.
        independent:
          !prev ||
          (prev.disposal === 2 && prev.width === width && prev.height === height) ||
          (w === width && h === height && !(flags & 1) && disposal !== 3),
      })
      control = 0
    }
  }
  return invalid()
}

function send(message: Reply, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer })
}

let api: Engine
let width: number
let height: number
async function analyze({ file, settings }: Extract<Request, { type: 'analyze' }>) {
  if (file.size > 64 * 1024 * 1024) throw new InputError('请选择 64 MB 以内的 GIF。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const timeline = inspect(bytes, true)
  width = timeline.width
  height = timeline.height
  const response = await fetch(wasmURL)
  if (!response.ok) throw new InputError('处理模块加载失败，请刷新页面重试。')
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer())
  api = instance.exports as unknown as Engine
  // Allocating may grow memory. Read the memory buffer only after each call.
  const start = api.input(bytes.length)
  new Uint8Array(api.memory.buffer, start, bytes.length).set(bytes)
  const frames = api.analyze(
    settings.threshold,
    settings.minFrames,
    { gap: 0, similarity: 1, quality: 2 }[settings.sort],
  )
  if (frames < 0) invalid()
  const pairs = new Float64Array(api.count() * 4)
  for (let i = 0; i < pairs.length; i++) pairs[i] = api.field(i >> 2, i % 4)
  send({ type: 'matches', frames, pairs, timeline }, [pairs.buffer])
}

// ORT initialization and inference can't be aborted, and a failed backend can
// stay failed for the lifetime of its JS realm. Keep only a healthy worker.
type Session = {
  worker: Worker
  active?: { cancel(): void; update(count: number): void }
}
const sessions = new Map<RifeVersion, Session>()

function stopInference(version: RifeVersion) {
  const session = sessions.get(version)
  session?.active?.cancel()
  session?.worker.terminate()
  sessions.delete(version)
}

type RenderResult = { rgb: Uint8Array; count: number } | 'no-adapter' | null

async function render(version: RifeVersion, base: string, pair: Uint8Array, wantedCount: number) {
  const cached = sessions.get(version)
  const session: Session = cached ?? {
    worker: new Worker(new URL('./rife-web.ts', import.meta.url), { type: 'module' }),
  }
  sessions.set(version, session)
  const { worker } = session
  let runningCount: number | undefined
  function post(message: InferenceRequest) {
    worker.postMessage(message, message.type === 'infer' ? [message.pair.buffer] : [])
  }
  function infer() {
    runningCount = wantedCount
    post({ type: 'infer', pair, width, height, count: runningCount })
  }
  let timeout: number | undefined
  try {
    return await new Promise<RenderResult>((resolve, reject) => {
      session.active = {
        cancel: () => resolve(null),
        update(next) {
          wantedCount = next
          if (runningCount) post({ type: 'model-count', count: next })
        },
      }
      timeout = setTimeout(() => reject(Error('RIFE timed out')), 60000)
      worker.onerror = event => {
        event.preventDefault()
        reject(Error(event.message))
      }
      worker.onmessageerror = () => reject(Error('Unreadable RIFE response'))
      worker.onmessage = ({ data }) => {
        if (!runningCount && data?.type === 'ready') infer()
        else if (data?.type === 'no-adapter') resolve('no-adapter')
        else if (data?.type === 'obsolete') resolve(null)
        else if (
          runningCount && data instanceof Uint8Array &&
          data.length === width * height * 3 * runningCount
        ) {
          // The last frame may have finished while a slider update was in transit.
          resolve(runningCount === wantedCount ? { rgb: data, count: runningCount } : null)
        } else reject(Error(typeof data === 'string' ? data : 'Invalid RIFE response'))
      }
      if (cached) infer()
      else post({ type: 'load', url: new URL('./models/rife_v' + version + '.onnx', base).href })
    })
  } finally {
    clearTimeout(timeout)
    session.active = undefined
    worker.onmessage = worker.onmessageerror = worker.onerror = null
  }
}

async function encode(job: Extract<Request, { type: 'encode' }>) {
  const { index, interpolation, engine } = job
  if (engine === 'standard' || !interpolation) return { n: api.encode(index, interpolation) }
  if (engine === 'abc') return { n: api.encode_abc(index, interpolation) }
  const count = api.prepare(index, interpolation)
  if (count < 0) return { n: -1 }
  if (!count) return { n: api.finish(0), fallback: '透明或超大画面暂不支持 RIFE' }
  if (!('gpu' in navigator) || !navigator.gpu)
    return { modelError: '当前浏览器不支持 WebGPU' }

  try {
    // Transfer only the endpoints. The analyzed GIF stays in this worker.
    const pair = new Uint8Array(api.memory.buffer, api.output(), width * height * 6).slice()
    const result = await render(engine, job.base, pair, count)
    if (!result) return
    if (result === 'no-adapter') {
      stopInference(engine)
      return { modelError: '未找到可用的 WebGPU 适配器' }
    }
    // Keep the adopted count on this worker's job before replanning or
    // exporting, so failures and successes identify the same slider value.
    job.interpolation = result.count
    // Other variants can use the single WASM session during inference.
    // Restore our cached clip plan before writing RGB and finishing synchronously.
    if (api.prepare(index, result.count) !== result.count) return { n: -1 }
    const { rgb } = result
    const start = api.input(rgb.length)
    new Uint8Array(api.memory.buffer, start, rgb.length).set(rgb)
  } catch (error) {
    stopInference(engine)
    console.warn('RIFE', error)
    return { modelError: 'RIFE 加载或推理失败' }
  }
  return { n: api.finish(1) }
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'analyze') return await analyze(data)
    if (data.type === 'cancel-model') return stopInference(data.engine)
    if (data.type === 'model-count') return sessions.get(data.engine)?.active?.update(data.count)
    const { engine } = data
    const result = await encode(data)
    if (!result) return send({ type: 'cancelled', engine })
    // The editor may already have another clip or engine queued.
    if (result.modelError !== undefined) {
      return send({ type: 'model-error', engine, message: result.modelError })
    }
    const { n, fallback } = result
    if (n < 0)
      throw new InputError(
        data.interpolation ? '导出失败，请减少插帧数或关闭插帧。' : '导出失败，请尝试其他片段。',
      )
    const start = api.output()
    const bytes = new Uint8Array(api.memory.buffer, start, n)
    const gif = new Blob([bytes], { type: 'image/gif' })
    send({
      type: 'gif',
      engine,
      gif,
      interpolation: data.interpolation,
      timeline: inspect(bytes, false),
      added: api.added(),
      duration: api.duration(),
      fallback,
    })
  } catch (error) {
    send({
      type: 'error',
      engine: data.type === 'encode' ? data.engine : undefined,
      interpolation: data.type === 'encode' ? data.interpolation : null,
      message:
        error instanceof InputError ? error.message : '处理失败，请尝试较小的 GIF 或重新加载页面。',
    })
  }
}
