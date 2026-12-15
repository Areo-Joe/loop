import { createSignal, For, onCleanup, Show } from 'solid-js'
import { Icon } from './icons'
import { defaults, type Reply, type Request, type Settings } from './api'
import { Preview, type Movie } from './preview'
import { SortMenu } from './sort-menu'
import type { RifeVersion } from './rife'

type Analysis = Extract<Reply, { type: 'matches' }>
type Props = { file: File; close: () => void; change: () => void; reject: (message: string) => void }
const pageSize = 6
const speeds = [0.5, 1, 1.25, 1.5, 1.75, 2, 3]
const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MB' : Math.ceil(bytes / 1024) + ' KB'
const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s'

export function Editor(props: Props) {
  const [settings, setSettings] = createSignal(defaults)
  const [report, setReport] = createSignal<Analysis>()
  const [index, setIndex] = createSignal(0)
  const [source, setSource] = createSignal(false)
  const [speed, setSpeed] = createSignal(1)
  const [result, setResult] = createSignal<Movie & { added: number; duration: number; fallback?: string }>()
  const [model, setModel] = createSignal<RifeVersion | null>(null)
  const [modelFailure, setModelFailure] = createSignal('')
  const original: Movie = {
    url: URL.createObjectURL(props.file),
    gif: props.file,
    get timeline() { return report()?.timeline },
  }
  const [interpolation, setInterpolation] = createSignal(0)
  const [problem, setProblem] = createSignal('')
  const count = () => (report()?.pairs.length ?? 0) / 4
  // A three-frame clip is the shortest one with motion on both sides of
  // the cut. Keep every short match and let the user relax the filter.
  function canBroaden() {
    const data = report()
    const { threshold, minFrames } = settings()
    if (!data || threshold === 0 || data.frames <= Math.max(3, minFrames)) return false
    for (let i = 0; i < data.pairs.length; i += 4) {
      if (data.pairs[i + 1] - data.pairs[i] >= 3) return false
    }
    return true
  }
  const page = () => Math.floor(index() / pageSize)
  const row = (i: number) => {
    const a = report()!.pairs
    return { start: a[i * 4], end: a[i * 4 + 1], score: a[i * 4 + 2], duration: a[i * 4 + 3] }
  }
  const selected = () => row(index())
  const rows = () =>
    Array.from(
      { length: Math.min(pageSize, count() - page() * pageSize) },
      (_, i) => page() * pageSize + i,
    )
  const filename = () => {
    const base =
      props.file.name.replace(/\.gif$/i, '') + '-' + selected().start + '-' + (selected().end - 1)
    return base + (result()?.added ? '-plus' + result()!.added : '') + '.gif'
  }

  let worker: Worker | undefined
  let timeout: number | undefined
  let output: string | undefined
  let wanted = { index: 0, interpolation: 0, model: model() }
  let encoding: typeof wanted | undefined
  let cancelling = false
  function discard() {
    if (output) URL.revokeObjectURL(output)
    output = undefined
    setResult(undefined)
  }
  function stop() {
    clearTimeout(timeout)
    worker?.terminate()
    worker = undefined
    encoding = undefined
    discard()
  }
  function post(message: Request) {
    worker?.postMessage(message)
  }
  function encode() {
    cancelling = false
    encoding = wanted
    const { index, interpolation, model } = wanted
    post({
      type: 'encode',
      index,
      interpolation,
      model: model && interpolation
        ? new URL('./models/rife_v' + model + '.onnx', document.baseURI).href
        : undefined,
    })
  }
  function isWanted(index: number, interpolation: number, model: RifeVersion | null) {
    return index === wanted.index && interpolation === wanted.interpolation && model === wanted.model
  }
  function select(next: number, extra = wanted.interpolation, choice?: RifeVersion | null) {
    if (next < 0 || next >= count()) return
    setSource(false)
    const version = choice === undefined ? wanted.model : choice
    if (choice !== undefined || next !== wanted.index) setModelFailure('')
    if (isWanted(next, extra, version) && !problem()) return
    if (!cancelling && encoding?.model && encoding.interpolation) {
      if (extra && encoding.model === version && encoding.index === next) {
        post({ type: 'model-count', count: extra })
      } else {
        cancelling = true
        post({ type: 'cancel-model' })
      }
    }
    setProblem('')
    discard()
    wanted = { index: next, interpolation: extra, model: version }
    setModel(version)
    setInterpolation(extra)
    setIndex(next)
    if (!encoding) encode()
  }

  function start(options: Settings) {
    let instance: Worker
    try {
      instance = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    } catch {
      props.reject('无法启动本地处理，请更换浏览器重试。')
      return
    }
    worker = instance
    instance.onerror = () => {
      if (instance === worker) props.reject('处理模块运行失败，请刷新或使用较小的动图。')
    }
    instance.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (worker !== instance) return
      if (data.type === 'model-error') {
        // A failed model stays off until an explicit engine choice. Changing
        // the frame count during initialization must not restart the timeout.
        if (!cancelling) {
          wanted = { ...wanted, model: null }
          setModel(null)
          setModelFailure(data.message)
        }
        encode()
        return
      }
      // A pending load may have adopted a new count. Compare values so that
      // moving the slider away and back can also reuse a completed result.
      const stale = encoding && 'interpolation' in data && data.interpolation !== null &&
        !isWanted(encoding.index, data.interpolation, encoding.model)
      if (data.type === 'cancelled' || stale) {
        encode()
        return
      }
      switch (data.type) {
        case 'matches':
          setReport(data)
          if (data.pairs.length) encode()
          break
        case 'gif': {
          encoding = undefined
          output = URL.createObjectURL(data.gif)
          setResult({ url: output, ...data })
          break
        }
        case 'error':
          if (encoding) {
            setProblem(data.message)
            encoding = undefined
          } else props.reject(data.message)
      }
    }
    post({ type: 'analyze', file: props.file, settings: options })
  }
  function update(change: Partial<Settings>) {
    const next = { ...settings(), ...change }
    stop()
    setReport(undefined)
    setSettings(next)
    setSource(false)
    setIndex(0)
    setProblem('')
    wanted = { ...wanted, index: 0 }
    timeout = window.setTimeout(() => start(next), 180)
  }
  onCleanup(() => {
    stop()
    URL.revokeObjectURL(original.url)
  })
  start(defaults)

  return (
    <div class="editor">
      <div class="fileline">
        <button onClick={props.close} aria-label="返回首页" class="back">
          <Icon name="back" />
        </button>
        <div class="fileinfo">
          <h1>{props.file.name}</h1>
          <small>
            {size(props.file.size)}
            <Show when={report()}>
              {(data) => (
                <>
                  {' '}
                  · {data().timeline.width} × {data().timeline.height} px · 共 <b>{data().frames}</b> 帧 (0–
                  {data().frames - 1})
                </>
              )}
            </Show>
          </small>
        </div>
        <button class="outline" onClick={props.change}>
          <Icon name="refresh" size={16} />
          更换 GIF
        </button>
      </div>
      <div class="workspace">
        <section class="player box">
          <div class="panel-title">
            <h2>动图预览</h2>
            <button
              type="button"
              class={speed() === 1 ? 'speed' : 'speed active'}
              aria-label={'预览倍速 ' + speed() + '×'}
              title="点击切换预览倍速，不影响下载"
              onClick={() => setSpeed((rate) => speeds[(speeds.indexOf(rate) + 1) % speeds.length])}
            >
              <Icon name="speed" size={16} />
              {speed()}×
            </button>
            <div class="segment">
              <button aria-pressed={source() ? 'true' : 'false'} onClick={() => setSource(true)}>
                原图
              </button>
              <button aria-pressed={source() ? 'false' : 'true'} onClick={() => setSource(false)}>
                循环效果
              </button>
            </div>
          </div>
          <div class="canvas">
            <Show
              when={source() ? original : result()}
              keyed
              fallback={
                <div class="progress" role="status">
                  <Show
                    when={problem() || (report() && !count())}
                    fallback={
                      <>
                        <span class="loader" />
                        {!report() ? '正在匹配相似帧…' : interpolation() && model()
                          ? '正在运行 RIFE ' + model() + '，首次加载可能稍慢…'
                          : '正在生成循环 GIF…'}
                      </>
                    }
                  >
                    {problem() || '暂无循环片段'}
                  </Show>
                </div>
              }
            >
              {(movie) => (
                <Preview
                  movie={movie}
                  speed={speed()}
                  alt={movie === original ? '原始 GIF' : '循环 GIF 预览'}
                />
              )}
            </Show>
          </div>
          <div class="summary">
            <Show
              when={count() > 0}
              fallback={<span>{report() ? '调整筛选条件后重试' : '在浏览器内处理'}</span>}
            >
              <span>
                保留{' '}
                <b>
                  {selected().start}–{selected().end - 1}
                </b>{' '}
                帧
              </span>
              <span>
                {selected().end - selected().start + (result()?.added ?? 0)} 帧
                {selected().end - selected().start === 1 ? '（静图）' : ''} ·{' '}
                {seconds(result()?.duration ?? selected().duration)}
              </span>
            </Show>
          </div>
          <Show when={count() > 0}>
            <div class="seam">
              <label class="seam-slider">
                <b>接缝插帧</b>
                <input
                  type="range"
                  aria-label="插帧数量"
                  aria-valuetext={interpolation() === 0 ? '0 帧，已关闭' : interpolation() + ' 帧'}
                  min="0"
                  max="8"
                  value={interpolation()}
                  style={{ '--value': (interpolation() / 8) * 100 + '%' }}
                  onInput={(e) => select(index(), e.currentTarget.valueAsNumber)}
                />
                <b>{interpolation()} 帧</b>
              </label>
              <Show when={interpolation() > 0}>
                <div class="segment engines" role="group" aria-label="插帧引擎">
                  <For each={[null, '4.25', '4.26'] as const}>
                    {(version) => (
                      <button
                        type="button"
                        aria-pressed={model() === version ? 'true' : 'false'}
                        onClick={() => select(index(), interpolation(), version)}
                      >
                        {version ? 'RIFE ' + version : '标准'}
                      </button>
                    )}
                  </For>
                </div>
                <Show when={result()?.added && (modelFailure() || result()?.fallback)}>
                  <small role="status">{modelFailure() || result()?.fallback}，已使用标准插帧</small>
                </Show>
              </Show>
              <Show when={interpolation() > 0 && result()?.added === 0}>
                <small role="status">首尾画面相同，无需插帧</small>
              </Show>
            </div>
          </Show>
          <Show
            when={result()}
            fallback={
              <button class="primary download" disabled>
                <Icon name="download" />
                下载循环 GIF
              </button>
            }
          >
            {(ready) => (
              <a class="primary download" href={ready().url} download={filename()}>
                <Icon name="download" />
                下载循环 GIF <small>{size(ready().gif.size)}</small>
              </a>
            )}
          </Show>
        </section>
        <section class="choices box">
          <div class="panel-title">
            <h2>
              <Icon name="sliders" />
              匹配设置
            </h2>
            <button
              class="reset"
              onClick={() => {
                setSpeed(1)
                setInterpolation(0)
                setModel(null)
                setModelFailure('')
                wanted = { index: 0, interpolation: 0, model: null }
                update(defaults)
              }}
            >
              <Icon name="reset" size={15} />
              重置
            </button>
          </div>
          <div class="filters">
            <label class="similarity">
              <span>
                最低相似度 <b>{settings().threshold}%</b>
              </span>
              <input
                aria-label="最低相似度"
                type="range"
                min="0"
                max="100"
                value={settings().threshold}
                style={{ '--value': settings().threshold + '%' }}
                onInput={(e) => update({ threshold: e.currentTarget.valueAsNumber })}
              />
            </label>
            <label class="min">
              最小间隔
              <div class="number">
                <input
                  aria-label="最小帧间隔"
                  type="number"
                  min="1"
                  max="1000"
                  value={settings().minFrames}
                  onChange={(e) => {
                    const n = Math.min(1000, Math.max(1, Math.floor(e.currentTarget.valueAsNumber || 1)))
                    e.currentTarget.value = String(n)
                    update({ minFrames: n })
                  }}
                />
                <span>帧</span>
              </div>
            </label>
          </div>
          <div class="row-heading">
            <h2>
              候选片段 <span>{count()}</span>
            </h2>
            <SortMenu value={settings().sort} onChange={(sort) => update({ sort })} />
          </div>
          <Show when={canBroaden()}>
            <div class="broaden">
              {count() ? '当前片段都不足 3 帧。' : '没有符合条件的帧对。'}
              <button onClick={() => update({ threshold: 0, sort: 'quality' })}>
                取消相似度限制，按循环质量查找
              </button>
            </div>
          </Show>
          <Show
            when={count() > 0}
            fallback={
              <Show when={!canBroaden()}>
                <div class="empty">
                  {report() ? '没有符合条件的帧对。试试降低相似度或最小间隔。' : '正在查找候选片段…'}
                </div>
              </Show>
            }
          >
            <div class="table">
              <div class="tr headings">
                <span>起始 → 匹配</span>
                <span>间隔 / 帧</span>
                <span>相似度</span>
                <span>时长</span>
                <span />
              </div>
              <For each={rows()}>
                {(i) => (
                  <button
                    class="tr pair"
                    aria-pressed={i === index() ? 'true' : 'false'}
                    onClick={() => select(i)}
                  >
                    <span>
                      {row(i).start} → {row(i).end}
                    </span>
                    <b>{row(i).end - row(i).start}</b>
                    <span>{(Math.floor(row(i).score * 100) / 100).toFixed(2)}%</span>
                    <span>{seconds(row(i).duration)}</span>
                    <span class="check">
                      <Show when={i === index()}>
                        <Icon name="check" size={15} />
                      </Show>
                    </span>
                  </button>
                )}
              </For>
            </div>
            <div class="pager">
              <button
                aria-label="上一页"
                disabled={page() === 0}
                onClick={() => select((page() - 1) * pageSize)}
              >
                <Icon name="left" size={17} />
              </button>
              <span>
                {page() + 1} / {Math.ceil(count() / pageSize)}
              </span>
              <button
                aria-label="下一页"
                disabled={(page() + 1) * pageSize >= count()}
                onClick={() => select((page() + 1) * pageSize)}
              >
                <Icon name="right" size={17} />
              </button>
            </div>
          </Show>
        </section>
      </div>
      <div class="private">
        <Icon name="lock" size={16} />
        仅在浏览器本地处理，文件不会上传到服务器
      </div>
    </div>
  )
}
