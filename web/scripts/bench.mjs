// Compare the two release builds in the same browser, with no network or UI.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import gifenc from 'gifenc'

function build(target) {
  execFileSync('moon', ['build', '--target', target, '--release', 'web/engine'], {
    cwd: new URL('../../', import.meta.url),
    stdio: 'inherit',
  })
  return readFileSync(
    new URL(`../../_build/${target}/release/build/web/engine/engine.${target}`, import.meta.url),
  )
}

// A small moving sprite, a scrolling landscape, and a fully changing palette pattern.
// Return to the starting pose on the last frame so every run exports the same long span.
function fixture(width, height, frames, kind) {
  const gif = gifenc.GIFEncoder()
  const palette = Array.from({ length: 128 }, (_, i) => [
    (i * 103) % 256,
    (i * 55) % 256,
    (i * 11) % 256,
  ])
  const pixels = new Uint8Array(width * height)
  for (let t = 0; t < frames; t++) {
    const phase = (2 * Math.PI * t) / (frames - 1)
    const dx = Math.round(width * 0.36 * Math.cos(phase))
    const dy = Math.round(height * 0.3 * Math.sin(phase))
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sprite = (x - width / 2 - dx) ** 2 + (y - height / 2 - dy) ** 2 < (width / 10) ** 2
        const sky = kind === 1 && y > height * 0.47 ? (x + dx + width) >> 4 : y >> 3
        pixels[y * width + x] =
          kind === 2 ? (((x + dx) ^ (y + dy)) + ((x * y) >> 7)) & 127 : sprite ? 107 : sky
      }
    }
    gif.writeFrame(pixels, width, height, { palette, delay: 60 })
  }
  gif.finish()
  return Buffer.from(gif.bytes())
}

const js = build('js')
const wasm = build('wasm')
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  console.log(
    'Chromium',
    browser.version(),
    process.platform,
    process.arch,
    'JS bytes',
    js.length,
    'WASM bytes',
    wasm.length,
  )
  await page.evaluate(
    async ([source, wasm]) => {
      window.engines = [
        await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))),
        (await WebAssembly.instantiate(Uint8Array.fromBase64(wasm))).instance.exports,
      ]
    },
    [js.toString(), wasm.toString('base64')],
  )
  for (const [i, spec] of [
    [128, 96, 30],
    [320, 240, 48],
    [480, 320, 60],
  ].entries()) {
    const data = fixture(...spec, i)
    const stats = await page.evaluate(
      ({ b64, frames }) => {
        const input = Uint8Array.fromBase64(b64)
        const results = [[], []]
        const median = (xs) => +xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)].toFixed(2)
        let matches
        for (let pass = -2; pass < 7; pass++) {
          let expected
          for (const k of pass % 2 ? [0, 1] : [1, 0]) {
            const api = window.engines[k]
            const view = (value, n) => (k === 0 ? value : new Uint8Array(api.memory.buffer, value, n))
            const start = performance.now()
            view(api.input(input.length), input.length).set(input)
            const count = api.analyze(90, 1, 0)
            const split = performance.now()
            if (count !== frames || api.field(0, 1) - api.field(0, 0) !== frames - 1)
              throw Error('unexpected selection: ' + count)
            const length = api.encode(0, 0)
            const bytes = view(api.output(), length).slice()
            const end = performance.now()
            if (pass >= 0) results[k].push([split - start, end - split, end - start])
            matches = Array.from({ length: api.count() }, (_, n) =>
              [0, 1, 2, 3].map((c) => api.field(n, c)),
            )
            if (length < 14 || bytes[0] !== 71) throw Error('broken GIF')
            if (
              expected &&
              (expected.matches !== JSON.stringify(matches) ||
                expected.bytes.length !== bytes.length ||
                bytes.some((b, n) => expected.bytes[n] !== b))
            )
              throw Error('backend mismatch')
            expected = { matches: JSON.stringify(matches), bytes }
          }
        }
        return results.map((r, k) => ({
          engine: k ? 'wasm' : 'js',
          pairs: matches.length,
          analyze: median(r.map((x) => x[0])),
          export: median(r.map((x) => x[1])),
          total: median(r.map((x) => x[2])),
        }))
      },
      { b64: data.toString('base64'), frames: spec[2] },
    )
    console.log(spec.join(' × '), data.length, 'bytes, medians in ms', stats)
  }
} finally {
  await browser.close()
}
