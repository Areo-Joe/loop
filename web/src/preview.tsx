import { createEffect, createSignal, onCleanup, Show } from 'solid-js'
import type { Timeline } from './api'
import { Icon } from './icons'

export type Movie = { url: string; gif: Blob; timeline?: Timeline }
type Playback = ReturnType<typeof createPlayback>

export function Preview(props: { movie: Movie; player: Playback; alt: string }) {
  const { movie } = props
  const [failed, setFailed] = createSignal(false)
  const pixel = () => ((movie.timeline?.width ?? Infinity) <= 200 ? 'pixel' : '')
  const native = () => failed() || (movie.timeline?.frames.length ?? 0) < 2
  let canvas!: HTMLCanvasElement
  createEffect(
    () => movie.timeline,
    timeline => {
      if (!timeline || timeline.frames.length < 2) return
      return props.player.attach(canvas, movie.gif, timeline, () => setFailed(true))
    },
  )
  return (
    <>
      <Show when={native()}>
        <img src={movie.url} alt={props.alt} class={pixel()} />
      </Show>
      <canvas ref={canvas} hidden={native()} role="img" aria-label={props.alt} class={pixel()} />
      <Show when={failed()}>
        <small class="playback-error" role="status">无法逐帧预览，正在以原速播放</small>
      </Show>
    </>
  )
}

export function PlaybackControls(props: { player: Playback; start: number; added: number }) {
  const { frame, length, paused, seek, toggle } = props.player
  const last = () => length() - 1
  const extra = () => frame() - (length() - props.added) + 1
  const label = () => extra() > 0 ? '补帧 ' + extra() : '原帧 ' + (props.start + frame())
  return (
    <Show when={length() > 1}>
      <div class="playback" role="group" aria-label="播放控制">
        <button type="button" aria-label="上一帧" title="上一帧" onClick={() => seek(frame() - 1)}>
          <Icon name="previousFrame" size={16} />
        </button>
        <button type="button" class="toggle" onClick={toggle}
          aria-label={paused() ? '播放' : '暂停'} title={paused() ? '播放' : '暂停'}>
          <Icon name={paused() ? 'play' : 'pause'} size={17} />
        </button>
        <button type="button" aria-label="下一帧" title="下一帧" onClick={() => seek(frame() + 1)}>
          <Icon name="nextFrame" size={16} />
        </button>
        <input
          type="range"
          aria-label="播放进度"
          aria-valuetext={label() + '，第 ' + (frame() + 1) + ' 帧，共 ' + length() + ' 帧'}
          min="0"
          max={last()}
          step="1"
          value={frame()}
          style={{ '--value': (frame() / last()) * 100 + '%' }}
          onPointerDown={e => {
            if (e.button === 0 && !paused()) toggle()
          }}
          onInput={e => seek(e.currentTarget.valueAsNumber)}
          onKeyDown={e => {
            if (e.key === ' ') {
              e.preventDefault()
              if (!e.repeat) toggle()
            }
          }}
        />
        <span class={extra() > 0 ? 'frame-label inserted' : 'frame-label'}>{label()}</span>
        <span class="frame-count">{frame() + 1} / {length()}</span>
      </div>
    </Show>
  )
}

// Give the native decoder a single image rectangle with the original palette,
// transparency and compressed pixels. No re-encoding or delay rounding.
function decode(gif: Blob, header: number, frame: Timeline['frames'][number]) {
  const { start, end, control } = frame
  const patch = new Blob(
    [
      gif.slice(0, 6),
      gif.slice(start + 5, start + 9), // use the rectangle's width and height
      gif.slice(10, header),
      control ? gif.slice(control, control + 8) : '',
      new Uint8Array([0x2c, 0, 0, 0, 0]), // draw at (0, 0) within the patch
      gif.slice(start + 5, end),
      new Uint8Array([0x3b]),
    ],
    { type: 'image/gif' },
  )
  return createImageBitmap(patch)
}

// Loop exports are independent frames. An original GIF may need to restore
// earlier pixels when seeking. Composite its patches offscreen so rewinding
// never flashes the intermediate steps on the visible canvas.
function createTrack(canvas: HTMLCanvasElement, gif: Blob, timeline: Timeline, fail: () => void) {
  const { width, height, header, frames } = timeline
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const buffer = frames.some(f => !f.independent) ? document.createElement('canvas') : undefined
  if (buffer) {
    buffer.width = width
    buffer.height = height
  }
  const back = buffer?.getContext('2d', { willReadFrequently: true })
  const cache = width * height * frames.length <= 2 * 1024 * 1024 ? new Map<number, ImageBitmap>() : undefined
  let saved: ImageData | undefined
  let cursor = -1
  let shown = -1
  let closed = false
  let stopWaiting: (() => void) | undefined

  // Each track decodes one patch at a time. createImageBitmap can't be
  // cancelled, but an unmounted track can leave the shared draw immediately.
  function read(frame: Timeline['frames'][number]) {
    return new Promise<ImageBitmap | undefined>((resolve, reject) => {
      stopWaiting = () => resolve(undefined)
      decode(gif, header, frame).then(bitmap => {
        if (closed) bitmap.close()
        else resolve(bitmap)
      }, reject)
    })
  }

  async function prepare(index: number, valid: () => boolean) {
    if (index === shown) return
    // An interrupted seek can leave this frame ready offscreen. Drawing it
    // twice would overwrite the background saved for restore-to-previous.
    if (index === cursor) return buffer
    const next = index < cursor ? 0 : cursor + 1
    let first = index
    while (first > next && !frames[first].independent) first--
    for (let i = first; i <= index; i++) {
      const f = frames[i]
      const bitmap = cache?.get(i) ?? await read(f)
      stopWaiting = undefined
      if (!bitmap) return
      if (closed || !valid()) {
        if (!cache?.has(i)) bitmap.close()
        return
      }
      cache?.set(i, bitmap)
      if (!back) return bitmap

      const prev = frames[i - 1]
      if (f.independent) back.clearRect(0, 0, width, height)
      else if (prev.disposal === 2) back.clearRect(prev.x, prev.y, prev.width, prev.height)
      else if (prev.disposal === 3 && saved) back.putImageData(saved, prev.x, prev.y)
      saved = f.disposal === 3 ? back.getImageData(f.x, f.y, f.width, f.height) : undefined
      back.drawImage(bitmap, f.x, f.y)
      cursor = i
      if (!cache) bitmap.close()
    }
    return buffer
  }

  return {
    fail,
    prepare,
    paint(index: number, image: ImageBitmap | HTMLCanvasElement, valid: boolean) {
      try {
        if (!closed && valid) {
          ctx.clearRect(0, 0, width, height)
          ctx.drawImage(image, 0, 0)
          shown = index
        }
      } finally {
        if (!cache && 'close' in image) image.close()
      }
    },
    close() {
      closed = true
      stopWaiting?.()
      cache?.forEach(bitmap => bitmap.close())
      cache?.clear()
    },
  }
}

// A single clock drives the visible previews. Keep elapsed GIF time separate
// from the frame slider so unequal delays, pauses and speed changes compose.
export function createPlayback(speed: () => number) {
  const [frame, setFrame] = createSignal(0)
  const [length, setLength] = createSignal(0)
  const [paused, setPaused] = createSignal(false)
  type Track = ReturnType<typeof createTrack>
  const tracks = new Set<Track>()
  let frames: Timeline['frames'] = []
  let rate = speed()
  let elapsed = 0
  let last = performance.now()
  let current = 0
  let playing = true
  let animation = 0
  let revision = 0
  let drawing = false
  const start = (index: number) => index ? frames[index - 1].until : 0

  function advance() {
    const now = performance.now()
    if (playing && tracks.size) elapsed = (elapsed + (now - last) * rate) % start(frames.length)
    last = now
  }
  createEffect(speed, next => {
    advance()
    rate = next
  })

  function remove(track: Track) {
    if (!tracks.delete(track)) return
    track.close()
    if (!tracks.size) {
      cancelAnimationFrame(animation)
      setLength(0)
      revision++
    }
  }

  function fallback(track: Track) {
    if (!tracks.has(track)) return
    track.fail()
    remove(track)
  }

  async function draw() {
    if (drawing || !tracks.size) return
    drawing = true
    const ticket = revision
    const valid = () => ticket === revision
    advance()
    const index = playing ? frames.findIndex(f => elapsed < f.until) : current
    const prepared = await Promise.all(Array.from(tracks, async track => {
      try {
        const image = await track.prepare(index, valid)
        if (image) return { track, image }
      } catch {
        if (valid()) fallback(track)
      }
    }))
    // Paint every ready variant together. A seek issued during decoding
    // supersedes the pending paint, including when playback is paused.
    for (const item of prepared) {
      if (!item) continue
      try {
        item.track.paint(index, item.image, valid())
      } catch {
        fallback(item.track)
      }
    }
    drawing = false
    if (!valid()) return void draw()
    current = index
    setFrame(index)
    if (playing && tracks.size) animation = requestAnimationFrame(draw)
  }

  function refresh() {
    revision++
    cancelAnimationFrame(animation)
    if (!drawing) queueMicrotask(draw)
  }

  function seek(index: number) {
    if (!tracks.size) return
    playing = false
    setPaused(true)
    current = (index + frames.length) % frames.length
    elapsed = start(current)
    setFrame(current)
    refresh()
  }

  function toggle() {
    if (!tracks.size) return
    advance()
    // Freeze exactly the displayed frame even if the next decode is late.
    if (playing && (elapsed < start(current) || elapsed >= frames[current].until)) {
      elapsed = start(current)
    }
    playing = !playing
    setPaused(!playing)
    refresh()
  }

  function rewind(autoplay = false) {
    current = elapsed = 0
    last = performance.now()
    setFrame(0)
    if (autoplay) {
      playing = true
      setPaused(false)
    }
    refresh()
  }

  function attach(canvas: HTMLCanvasElement, gif: Blob, timeline: Timeline, fail: () => void) {
    const track = createTrack(canvas, gif, timeline, fail)
    frames = timeline.frames
    current = Math.min(current, frames.length - 1)
    // Switching comparison layouts remounts the same clip. Only rewind()
    // or seek() should reset the elapsed time within a paused frame.
    if (!tracks.size) last = performance.now()
    tracks.add(track)
    setLength(frames.length)
    setFrame(current)
    refresh()
    return () => remove(track)
  }
  onCleanup(() => tracks.forEach(remove))
  return { frame, length, paused, seek, toggle, rewind, attach }
}
