import { createSignal, For, onCleanup, Show } from 'solid-js'
import { Icon } from './icons'
import { defaults, type Engine, type Reply, type Settings } from './api'
import { createPlayback, PlaybackControls, Preview, type Movie } from './preview'
import { createVariants, engines, label, type Output } from './variants'
import { SortMenu } from './sort-menu'

type Analysis = Extract<Reply, { type: 'matches' }>
type Props = { file: File; close: () => void; change: () => void; reject: (message: string) => void }
const pageSize = 6
const speeds = [0.5, 1, 1.25, 1.5, 1.75, 2, 3]
const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MB' : Math.ceil(bytes / 1024) + ' KB'
const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s'
const labelForFile = (engine: Engine) =>
  engine === 'standard' || engine === 'abc' ? engine : 'rife-' + engine

function Progress(props: { engine?: Engine; error?: string }) {
  return (
    <div class="progress" role="status">
      <Show when={!props.error} fallback={props.error}>
        <span class="loader" />
        {!props.engine ? '正在匹配相似帧…' : props.engine === 'standard' || props.engine === 'abc'
          ? '正在生成循环 GIF…' : '正在运行 ' + label(props.engine) + '，首次加载可能稍慢…'}
      </Show>
    </div>
  )
}

export function Editor(props: Props) {
  const [settings, setSettings] = createSignal(defaults)
  const [report, setReport] = createSignal<Analysis>()
  let worker: Worker | undefined
  let timeout: number | undefined
  const variants = createVariants(request => worker?.postMessage(request))
  const view = variants.view
  const index = () => view().index
  const interpolation = () => view().interpolation
  const [pendingCount, setPendingCount] = createSignal<number>()
  const sliderCount = () => pendingCount() ?? interpolation()
  const [source, setSource] = createSignal(false)
  const [speed, setSpeed] = createSignal(1)
  const player = createPlayback(speed)
  const result = () => view().active.map(e => view().outputs[e]).find(output => output !== undefined)
  // Keep the comparison columns in place while either slider is held.
  // A failed model still leaves the active set and stops work immediately.
  const [drag, setDrag] = createSignal<{ pointerId: number; columns: Engine[] }>()
  const columns = () => drag()?.columns ?? view().active
  const expanded = () => columns().length > 1
  const comparing = () => expanded() && result()?.added !== 0
  function beginDrag(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !expanded() || drag()) return
    if (event.target instanceof HTMLInputElement && event.target.type === 'range') {
      setDrag({ pointerId: event.pointerId, columns: view().active })
    }
  }
  function endDrag(event: Event) {
    if (event instanceof PointerEvent && event.pointerId !== drag()?.pointerId) return
    if (event.type !== 'pointerup') setPendingCount(undefined)
    setDrag(undefined)
  }
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)
  window.addEventListener('blur', endDrag)
  onCleanup(() => {
    window.removeEventListener('pointerup', endDrag)
    window.removeEventListener('pointercancel', endDrag)
    window.removeEventListener('blur', endDrag)
  })
  const original: Movie = {
    url: URL.createObjectURL(props.file),
    gif: props.file,
    get timeline() { return report()?.timeline },
  }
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
  function filename(output: Output, compare = false) {
    const base = props.file.name.replace(/\.gif$/i, '') + '-' + selected().start + '-' + (selected().end - 1)
    const suffix = compare ? '-' + labelForFile(output.engine) : ''
    return base + (output.added ? '-plus' + output.added : '') + suffix + '.gif'
  }

  function stop(reset = false) {
    clearTimeout(timeout)
    worker?.terminate()
    worker = undefined
    variants.clear(reset)
  }
  function select(next: number, extra = interpolation()) {
    if (next < 0 || next >= count()) return
    if (source() || next !== index() || extra !== interpolation()) player.rewind()
    setSource(false)
    variants.select(next, extra)
  }
  function changeCount(value: number, commit = false) {
    // Crossing zero with multiple engines changes the slider's own layout.
    // Keep its live readout, but defer the layout switch until native change.
    const crossesZero = (value === 0) !== (interpolation() === 0)
    if (!commit && crossesZero && (expanded() || view().checked.length > 1)) {
      setPendingCount(value)
      return
    }
    setPendingCount(undefined)
    if (value !== interpolation()) select(index(), value)
  }
  function showOriginal(value: boolean) {
    if (source() !== value) player.rewind()
    setSource(value)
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
      if (data.type === 'matches') {
        setReport(data)
        if (data.pairs.length) variants.select(0, interpolation())
      } else if (data.type === 'error' && !data.engine) {
        props.reject(data.message)
      } else variants.receive(data)
    }
    instance.postMessage({ type: 'analyze', file: props.file, settings: options })
  }
  function update(change: Partial<Settings>, reset = false) {
    const next = { ...settings(), ...change }
    setDrag(undefined)
    setPendingCount(undefined)
    player.rewind(reset)
    stop(reset)
    setReport(undefined)
    setSettings(next)
    setSource(false)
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
      <div class={expanded() ? 'workspace comparing' : 'workspace'}>
        <section class="player box" onPointerDown={beginDrag}>
          <div class="panel-title">
            <h2>{comparing() && !source() ? '同步对比' : '动图预览'}</h2>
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
              <button aria-pressed={source() ? 'true' : 'false'} onClick={() => showOriginal(true)}>
                原图
              </button>
              <button aria-pressed={source() ? 'false' : 'true'} onClick={() => showOriginal(false)}>
                循环效果
              </button>
            </div>
          </div>
          <Show
            when={comparing() && !source()}
            fallback={
              <div class="canvas">
                <Show
                  when={source() ? original : result()}
                  keyed
                  fallback={
                    <Progress
                      error={view().errors[view().active[0]] || (report() && !count() ? '暂无循环片段' : '')}
                      engine={report() ? view().active[0] : undefined}
                    />
                  }
                >
                  {(movie) => (
                    <Preview
                      movie={movie}
                      player={player}
                      alt={movie === original ? '原始 GIF' : '循环 GIF 预览'}
                    />
                  )}
                </Show>
              </div>
            }
          >
            <div class="comparison" style={{ '--columns': columns().length }}>
              <For each={columns()}>
                {(engine) => (
                  <Show
                    when={view().outputs[engine]}
                    keyed
                    fallback={
                      <div class="variant">
                        <div class="canvas">
                          <Progress
                            engine={report() ? engine : undefined}
                            error={view().errors[engine] || view().notices[engine] ||
                              (report() && !count() ? '暂无循环片段' : '')}
                          />
                        </div>
                        <div class="caption"><b>{label(engine)}</b></div>
                      </div>
                    }
                  >
                    {(output) => (
                      <a
                        class="variant"
                        href={output.url}
                        download={filename(output, true)}
                        aria-label={'下载 ' + label(engine) + ' GIF'}
                      >
                        <div class="canvas">
                          <Preview movie={output} player={player} alt={label(engine) + ' 循环预览'} />
                          <span class="save"><Icon name="download" size={16} />下载 GIF</span>
                        </div>
                        <div class="caption">
                          <b>{label(engine)}</b>
                          <span>{size(output.gif.size)}</span>
                          <Icon name="download" size={15} />
                        </div>
                      </a>
                    )}
                  </Show>
                )}
              </For>
            </div>
          </Show>
          <PlaybackControls
            player={player}
            start={source() || !count() ? 0 : selected().start}
            added={source() ? 0 : result()?.added ?? 0}
          />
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
          <Show when={count() > 0 || expanded()}>
            <div class="seam">
              <label class="seam-slider">
                <b>接缝插帧</b>
                <input
                  type="range"
                  aria-label="插帧数量"
                  disabled={!count()}
                  aria-valuetext={sliderCount() === 0 ? '0 帧，已关闭' : sliderCount() + ' 帧'}
                  min="0"
                  max="8"
                  value={sliderCount()}
                  style={{ '--value': (sliderCount() / 8) * 100 + '%' }}
                  onInput={e => changeCount(e.currentTarget.valueAsNumber)}
                  onChange={e => changeCount(e.currentTarget.valueAsNumber, true)}
                  onPointerCancel={() => setPendingCount(undefined)}
                  onBlur={() => setPendingCount(undefined)}
                />
                <b>{sliderCount()} 帧</b>
              </label>
              <Show when={interpolation() > 0}>
                <div class="engines" role="group" aria-label="插帧引擎">
                  <For each={engines}>
                    {(engine) => (
                      <label title={engine === 'abc' ? '用接缝前后各两帧估计弧线和速度变化，证据不足时沿用直线轨迹' : undefined}>
                        <input
                          type="checkbox"
                          checked={view().checked.includes(engine)}
                          disabled={!count() || (view().checked.length === 1 && view().checked[0] === engine)}
                          onChange={() => {
                            showOriginal(false)
                            variants.toggle(engine)
                          }}
                        />
                        <span><Icon name="check" size={13} /></span>
                        {label(engine)}
                      </label>
                    )}
                  </For>
                </div>
                <For each={Object.values(view().notices)}>
                  {(message) => <small role="status">{message}</small>}
                </For>
              </Show>
              <Show when={interpolation() > 0 && result()?.added === 0}>
                <small role="status">首尾画面相同，无需插帧</small>
              </Show>
            </div>
          </Show>
          <Show when={!comparing()}>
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
                <a class="primary download" href={ready().url} download={filename(ready())}>
                  <Icon name="download" />
                  下载循环 GIF <small>{size(ready().gif.size)}</small>
                </a>
              )}
            </Show>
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
                update(defaults, true)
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
