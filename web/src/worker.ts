import wasmURL from './generated/engine.wasm?url'
import type { Request, Reply, Timeline } from './api'

interface Engine {
  memory: WebAssembly.Memory
  input(length: number): number
  analyze(threshold: number, minFrames: number, order: number): number
  count(): number
  field(index: number, column: number): number
  encode(index: number, interpolation: number): number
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
async function analyze({ file, settings }: Extract<Request, { type: 'analyze' }>) {
  if (file.size > 64 * 1024 * 1024) throw new InputError('请选择 64 MB 以内的 GIF。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const timeline = inspect(bytes, true)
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

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'analyze') return await analyze(data)
    const n = api.encode(data.index, data.interpolation)
    if (n < 0)
      throw new InputError(
        data.interpolation ? '导出失败，请减少插帧数或关闭插帧。' : '导出失败，请尝试其他片段。',
      )
    const start = api.output()
    const bytes = new Uint8Array(api.memory.buffer, start, n)
    const gif = new Blob([bytes], { type: 'image/gif' })
    send({
      type: 'gif',
      gif,
      timeline: inspect(bytes, false),
      added: api.added(),
      duration: api.duration(),
    })
  } catch (error) {
    send({
      type: 'error',
      message:
        error instanceof InputError ? error.message : '处理失败，请尝试较小的 GIF 或重新加载页面。',
    })
  }
}
