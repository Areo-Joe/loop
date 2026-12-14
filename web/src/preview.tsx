import { createEffect, createSignal, onCleanup, Show } from 'solid-js'
import type { Timeline } from './api'

export type Movie = { url: string; gif: Blob; timeline?: Timeline }

export function Preview(props: { movie: Movie; speed: number; alt: string }) {
  const { movie } = props
  const [state, setState] = createSignal<'native' | 'playing' | 'failed'>('native')
  const pixel = () => ((movie.timeline?.width ?? Infinity) <= 200 ? 'pixel' : '')
  let canvas!: HTMLCanvasElement
  let stop: (() => void) | undefined
  let rate = 1
  let offset = 0
  let changed = performance.now()
  const position = (now: number) => offset + (now - changed) * rate

  // Use the browser's GIF player until the first speed change. Keep our own
  // clock after that, even at 1×, so slowing down near the seam never rewinds.
  createEffect(
    () => [props.speed, movie.timeline] as const,
    ([speed, timeline]) => {
      const now = performance.now()
      offset = position(now)
      changed = now
      rate = speed
      if (stop || rate === 1 || !timeline || timeline.frames.length < 2) return
      stop = play(canvas, movie.gif, timeline, position, setState)
    },
  )
  onCleanup(() => stop?.())

  return (
    <>
      <Show when={state() !== 'playing'}>
        <img
          src={movie.url}
          alt={props.alt}
          class={pixel()}
          onLoad={() => {
            if (!stop) {
              offset = 0
              changed = performance.now()
            }
          }}
        />
      </Show>
      <canvas
        ref={canvas}
        hidden={state() !== 'playing'}
        role="img"
        aria-label={props.alt}
        class={pixel()}
      />
      <Show when={state() === 'failed' && props.speed !== 1}>
        <small class="playback-error" role="status">
          无法变速，正在以原速预览
        </small>
      </Show>
    </>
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

function play(
  canvas: HTMLCanvasElement,
  gif: Blob,
  { width, height, header, frames }: Timeline,
  position: (now: number) => number,
  setState: (state: 'playing' | 'failed') => void,
) {
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const duration = frames[frames.length - 1].until
  const cache = width * height * frames.length <= 8 * 1024 * 1024 ? new Map<number, ImageBitmap>() : null
  let saved: ImageData | undefined
  let shown = -1
  let stopped = false
  let request = 0

  async function draw(index: number) {
    // Skip straight to a full frame, replaying only required partial updates.
    const next = index < shown ? 0 : shown + 1
    let first = index
    while (first > next && !frames[first].independent) first--
    for (let i = first; i <= index; i++) {
      const f = frames[i]
      const bitmap = cache?.get(i) ?? (await decode(gif, header, f))
      if (stopped) return bitmap.close()
      cache?.set(i, bitmap)
      const prev = frames[i - 1]
      if (f.independent) ctx.clearRect(0, 0, width, height)
      else if (prev.disposal === 2) ctx.clearRect(prev.x, prev.y, prev.width, prev.height)
      else if (prev.disposal === 3 && saved) ctx.putImageData(saved, prev.x, prev.y)
      saved = f.disposal === 3 ? ctx.getImageData(f.x, f.y, f.width, f.height) : undefined
      ctx.drawImage(bitmap, f.x, f.y)
      if (!cache) bitmap.close()
    }
    shown = index
  }

  async function tick() {
    const time = position(performance.now()) % duration
    const index = frames.findIndex((f) => time < f.until)
    if (index !== shown) {
      try {
        await draw(index)
      } catch {
        if (!stopped) {
          setState('failed')
          stop()
        }
        return
      }
      if (stopped) return
      setState('playing')
    }
    request = requestAnimationFrame(tick)
  }
  function stop() {
    stopped = true
    cancelAnimationFrame(request)
    cache?.forEach((bitmap) => bitmap.close())
    cache?.clear()
  }
  void tick()
  return stop
}
