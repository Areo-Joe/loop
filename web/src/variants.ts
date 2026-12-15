import { createSignal } from 'solid-js'
import type { Engine, Reply, Request } from './api'
import type { RifeVersion } from './rife'

export const engines = ['standard', 'abc', '4.25', '4.26'] as const
export const label = (engine: Engine) =>
  engine === 'standard' ? '标准' : engine === 'abc' ? 'ABC 曲线' : 'RIFE ' + engine
const isModel = (engine: Engine): engine is RifeVersion => engine === '4.25' || engine === '4.26'

export type Output = Extract<Reply, { type: 'gif' }> & { url: string }
type ByEngine<T> = Partial<Record<Engine, T>>
type Job = { index: number; interpolation: number; cancelling: boolean }

// One analysis per GIF. Coalesce slider changes independently for each
// engine, keeping completed downloads alive when another engine is added.
export function createVariants(post: (request: Request) => void) {
  let index = 0
  let interpolation = 0
  let checked: Engine[] = ['standard']
  const jobs: ByEngine<Job> = {}
  const outputs: ByEngine<Output> = {}
  const errors: ByEngine<string> = {}
  const notices: ByEngine<string> = {}

  function active(): Engine[] {
    return interpolation ? checked : ['standard']
  }
  const snapshot = () => ({
    index, interpolation, checked, active: active(),
    outputs: { ...outputs }, errors: { ...errors }, notices: { ...notices },
  })
  const [view, publish] = createSignal(snapshot())

  function discard(engine: Engine) {
    const output = outputs[engine]
    if (output) URL.revokeObjectURL(output.url)
    delete outputs[engine]
    delete errors[engine]
  }

  function refresh() {
    for (const engine of engines) {
      const wanted = active().includes(engine)
      const job = jobs[engine]
      if (!wanted) discard(engine)
      if (job) {
        if (isModel(engine) && !job.cancelling) {
          if (!wanted || job.index !== index) {
            job.cancelling = true
            post({ type: 'cancel-model', engine })
          } else if (job.interpolation !== interpolation) {
            job.interpolation = interpolation
            post({ type: 'model-count', engine, count: interpolation })
          }
        }
      } else if (wanted && !outputs[engine] && !errors[engine]) {
        jobs[engine] = { index, interpolation, cancelling: false }
        post({ type: 'encode', index, interpolation, engine, base: document.baseURI })
      }
    }
    publish(snapshot())
  }

  function select(next: number, count: number) {
    if (next !== index || count !== interpolation) {
      for (const engine of engines) {
        discard(engine)
        if (next !== index) delete notices[engine]
      }
    } else {
      for (const engine of engines) delete errors[engine]
    }
    index = next
    interpolation = count
    refresh()
  }

  function toggle(engine: Engine) {
    const remove = checked.includes(engine)
    if (remove && checked.length === 1) return
    checked = engines.filter(e => e === engine ? !remove : checked.includes(e))
    for (const e of engines) delete notices[e]
    if (remove && isModel(engine) && !jobs[engine]) post({ type: 'cancel-model', engine })
    refresh()
  }

  function receive(data: Exclude<Reply, { type: 'matches' }>) {
    const engine = data.engine
    if (!engine) return
    const job = jobs[engine]
    delete jobs[engine]
    if (!job || job.cancelling || job.index !== index || !active().includes(engine) ||
      data.type === 'cancelled' || ('interpolation' in data && data.interpolation !== interpolation)) {
      refresh()
      return
    }
    if (data.type === 'model-error' || (data.type === 'gif' && data.added && data.fallback)) {
      // Never label a standard fallback as a model's output in a comparison.
      checked = checked.filter(e => e !== engine)
      if (!checked.length) checked = ['standard']
      notices[engine] = label(engine) + ' · ' +
        (data.type === 'model-error' ? data.message : data.fallback) +
        (checked.includes('standard') ? '，已使用标准插帧' : '')
    } else if (data.type === 'error') {
      errors[engine] = data.message
    } else {
      outputs[engine] = { ...data, url: URL.createObjectURL(data.gif) }
    }
    refresh()
  }

  function clear(reset = false) {
    index = 0
    if (reset) {
      interpolation = 0
      checked = ['standard']
    }
    for (const engine of engines) {
      discard(engine)
      delete jobs[engine]
      delete notices[engine]
    }
    publish(snapshot())
  }

  return { view, select, toggle, receive, clear }
}
