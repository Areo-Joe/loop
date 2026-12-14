import wasmURL from './generated/engine.wasm?url'
import type { Request, Reply } from './api'

interface Engine {
  memory: WebAssembly.Memory
  input(length: number): number
  analyze(threshold: number, minFrames: number, byScore: number): number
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

// Count image descriptors without decoding pixels. The decoder also has a pixel
// budget, but small partial frames can still produce an enormous comparison set.
function inspect(bytes: Uint8Array) {
  if (!['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.subarray(0, 6)))) {
    throw new InputError('请选择 GIF 格式的动图。')
  }
  if (bytes.length < 13) invalid()
  const width = bytes[6] | (bytes[7] << 8)
  const height = bytes[8] | (bytes[9] << 8)
  const palette = (flags: number) => (flags & 128 ? 6 << (flags & 7) : 0)
  let pos = 13 + palette(bytes[10])
  let count = 0
  while (pos < bytes.length) {
    const tag = bytes[pos++]
    if (tag === 0x3b) {
      if (!count || !width || !height) invalid()
      if (count === 1) throw new InputError('这张 GIF 只有一帧，请选择包含多帧的动图。')
      return { width, height }
    }
    if (tag === 0x2c) {
      if (pos + 10 > bytes.length) invalid()
      if (++count > 1000 || width * height * count > 64 * 1024 * 1024) {
        throw new InputError('动图过大，请缩短时长、降低分辨率，或使用命令行版。')
      }
      pos += 10 + palette(bytes[pos + 8])
    } else if (tag === 0x21) {
      pos++ // extension label
    } else invalid()
    while (pos < bytes.length && bytes[pos]) pos += 1 + bytes[pos]
    pos++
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
  const size = inspect(bytes)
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
    Number(settings.sort === 'similarity'),
  )
  if (frames < 0) invalid()
  const pairs = new Float64Array(api.count() * 4)
  for (let i = 0; i < pairs.length; i++) pairs[i] = api.field(i >> 2, i % 4)
  send({ type: 'matches', frames, pairs, ...size }, [pairs.buffer])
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
    const gif = new Blob([new Uint8Array(api.memory.buffer, start, n)], { type: 'image/gif' })
    send({ type: 'gif', gif, added: api.added(), duration: api.duration() })
  } catch (error) {
    send({
      type: 'error',
      message:
        error instanceof InputError ? error.message : '处理失败，请尝试较小的 GIF 或重新加载页面。',
    })
  }
}
