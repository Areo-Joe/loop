import { createSignal, For, onCleanup, Show } from 'solid-js'
import { render } from '@solidjs/web'
import { Icon, Spark, GitHub } from './icons'
import { Editor } from './editor'
import '@fontsource-variable/outfit'
import './styles.css'

const base = import.meta.env.BASE_URL
const repo = 'https://github.com/Areo-Joe/loop'
const samples = [
  ['milk-frog', '奶蛙'],
  ['sunset', '海边日落'],
  ['orbit', '星际旅行'],
  ['lily', '池塘小憩'],
]
const key = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

function App() {
  const [file, setFile] = createSignal<File>()
  const [error, setError] = createSignal('')
  const [drag, setDrag] = createSignal(false)
  const [pending, setPending] = createSignal('')
  let sampleFetch: AbortController | undefined
  let input!: HTMLInputElement
  let help!: HTMLDialogElement

  function reset(message = '') {
    sampleFetch?.abort()
    setFile(undefined)
    setError(message)
    setPending('')
    window.scrollTo(0, 0)
  }

  function open(gif?: File) {
    if (!gif) return
    if (gif.type !== 'image/gif' && !/\.gif$/i.test(gif.name)) {
      setError('请选择 GIF 格式的动图。')
      return
    }
    reset()
    setFile(gif)
  }

  async function example(id: string, title: string) {
    sampleFetch?.abort()
    const controller = (sampleFetch = new AbortController())
    setError('')
    setPending(id)
    try {
      const r = await fetch('./art/' + id + '.gif', { signal: controller.signal })
      if (!r.ok) throw Error()
      const gif = new File([await r.blob()], title + '.gif', { type: 'image/gif' })
      if (!controller.signal.aborted) open(gif)
    } catch {
      if (!controller.signal.aborted) {
        setPending('')
        setError('示例加载失败，请重试。')
      }
    }
  }

  function over(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    if (!help.open) setDrag(true)
  }
  function leave(e: DragEvent) {
    if (!e.relatedTarget) setDrag(false)
  }
  function drop(e: DragEvent) {
    e.preventDefault()
    setDrag(false)
    if (!help.open) open(e.dataTransfer?.files[0])
  }
  function paste(e: ClipboardEvent) {
    if (help.open || !e.clipboardData?.files.length) return
    e.preventDefault()
    const files = Array.from(e.clipboardData.files)
    open(files.find((f) => f.type === 'image/gif') ?? files[0])
  }

  window.addEventListener('dragover', over)
  window.addEventListener('dragleave', leave)
  window.addEventListener('drop', drop)
  window.addEventListener('paste', paste)
  onCleanup(() => {
    sampleFetch?.abort()
    window.removeEventListener('dragover', over)
    window.removeEventListener('dragleave', leave)
    window.removeEventListener('drop', drop)
    window.removeEventListener('paste', paste)
  })

  return (
    <>
      <input
        ref={input}
        type="file"
        aria-label="选择 GIF 文件"
        accept=".gif,image/gif"
        hidden
        onChange={(e) => {
          open(e.currentTarget.files?.[0])
          e.currentTarget.value = ''
        }}
      />
      <header class="top">
        <nav>
          <a
            class="logo"
            href="./"
            aria-label="Loop 首页"
            onClick={(e) => {
              e.preventDefault()
              reset()
            }}
          >
            <img src={base + 'mark.svg'} width="45" alt="" />
            Loop
          </a>
          <div class="links">
            <button onClick={() => help.showModal()}>
              <Icon name="help" size={18} />
              使用指南
            </button>
            <span class="divide" />
            <a href={repo} target="_blank" rel="noopener noreferrer" aria-label="GitHub 仓库">
              <GitHub />
              <span>GitHub</span>
              <Icon name="external" size={16} />
            </a>
          </div>
        </nav>
      </header>
      <main>
        <Show when={error()}>
          <div class="error" role="alert">
            {error()}
            <button aria-label="关闭提示" onClick={() => setError('')}>
              <Icon name="close" />
            </button>
          </div>
        </Show>
        <Show
          when={file()}
          keyed
          fallback={
            <div class="welcome">
              <div class="title">
                <h1>
                  <i class="spark left">
                    <Spark />
                  </i>
                  让 GIF <span>无缝循环</span>
                  <i class="spark right">
                    <Spark />
                  </i>
                </h1>
                <p>自动匹配相似帧，制作首尾相接的循环动图</p>
              </div>
              <section class="land" aria-label="上传 GIF">
                <picture>
                  <source media="(max-width: 620px)" srcset={base + 'art/meadow-small.gif'} />
                  <img src={base + 'art/meadow.gif'} alt="" fetchpriority="high" />
                </picture>
                <div class="upload">
                  <button class="primary select" onClick={() => input.click()}>
                    <Icon name="upload" size={24} />
                    选择 GIF 文件
                  </button>
                  <div class="drop-hint">
                    拖放 GIF 到这里，或按 <kbd>{key}</kbd>
                    <kbd>V</kbd> 粘贴
                  </div>
                </div>
              </section>
              <div class="private">
                <Icon name="lock" size={16} />
                仅在浏览器本地处理，文件不会上传到服务器
              </div>
              <section class="examples" aria-label="示例">
                <h2>
                  <span class="mini-play" aria-hidden="true" />
                  试试示例
                </h2>
                <div class="cards">
                  <For each={samples}>
                    {([id, title]) => (
                      <button
                        class="sample"
                        aria-label={'使用示例：' + title}
                        onClick={() => example(id, title)}
                      >
                        <img src={'./art/' + id + '.gif'} alt="" />
                        <span class="sample-cover">
                          <span>
                            {pending() === id ? '加载中…' : title}
                            <Icon name="external" size={16} />
                          </span>
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </section>
            </div>
          }
        >
          {(source) => (
            <Editor file={source} close={() => reset()} change={() => input.click()} reject={reset} />
          )}
        </Show>
      </main>
      <Show when={drag()}>
        <div class="drag">
          <div>
            <Icon name="upload" size={30} />
            松开以打开 GIF
          </div>
        </div>
      </Show>
      <dialog
        ref={help}
        aria-labelledby="guide"
        onClick={(e) => {
          if (e.target === help) help.close()
        }}
      >
        <div class="guide">
          <button class="x" aria-label="关闭指南" onClick={() => help.close()}>
            <Icon name="close" size={23} />
          </button>
          <h2 id="guide">使用指南</h2>
          <ol>
            <li>
              <b>打开动图</b>
              <p>选择或拖入一个 GIF，也可以直接粘贴 GIF 文件，或点击示例试用。</p>
            </li>
            <li>
              <b>选择循环片段</b>
              <p>
                Loop
                会寻找相似的两帧。间隔越大，保留的帧越多。没有合适的结果时，可以调低相似度，或缩小最小帧间隔。
              </p>
            </li>
            <li>
              <b>让接缝更自然</b>
              <p>拖动「接缝插帧」滑块补 1–8 帧，调回 0 帧关闭。勾选多个引擎即可同步对比，点击喜欢的动图下载对应版本。挥手、转身等动作可以试试「ABC 曲线」。首次选择 RIFE 会下载推理模块和模型，GIF 留在本机。</p>
            </li>
            <li>
              <b>预览并下载</b>
              <p>
                片段包含起始帧，不包含匹配帧。下一轮由起始帧接替匹配帧。间隔为 1
                时只保留一帧。拖动进度条会暂停播放，可用左右方向键逐帧查看，按空格继续播放。多选时所有版本同步，暂停和变速都不影响下载。
              </p>
            </li>
          </ol>
          <button class="primary" onClick={() => help.close()}>
            知道了
          </button>
        </div>
      </dialog>
    </>
  )
}

render(() => <App />, document.getElementById('root')!)
