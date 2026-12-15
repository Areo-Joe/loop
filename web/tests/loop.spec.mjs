import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import gifenc from 'gifenc'

function gif(frames = [0, 1, 2, 3, 1, 2, 3]) {
  const palette = [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ]
  const writer = gifenc.GIFEncoder()
  frames.forEach((color, i) =>
    writer.writeFrame(new Uint8Array(48).fill(color), 8, 6, {
      palette,
      delay: 50 * (i + 1),
      repeat: -1,
    }),
  )
  writer.finish()
  return { name: '测试.gif', mimeType: 'image/gif', buffer: Buffer.from(writer.bytes()) }
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
  await page.goto('./')
})

test('pick a local file, switch clips and download the selected animation', async ({ page }) => {
  const unexpected = []
  page.on('request', (r) => {
    if (
      r.method() !== 'GET' ||
      (r.url().startsWith('http') && !r.url().startsWith(new URL('.', page.url()).href))
    )
      unexpected.push(r.url())
  })
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '选择 GIF 文件' }).click()
  await (await chooser).setFiles(gif())
  await expect(page.locator('.fileinfo')).toContainText('共 7 帧')
  await expect(page.locator('.pair')).toHaveCount(3)
  await expect(page.locator('a.download')).toHaveAttribute('download', '测试-3-5.gif')
  await page.getByText('原图', { exact: true }).click()
  await expect(page.getByAltText('原始 GIF')).toBeVisible()
  await page.locator('.pair').nth(2).click()
  await expect(page.getByAltText('循环 GIF 预览')).toBeVisible()
  await expect(page.locator('a.download')).toHaveAttribute('download', '测试-1-3.gif')
  const event = page.waitForEvent('download')
  await page.locator('a.download').click()
  const file = await event
  expect(file.suggestedFilename()).toBe('测试-1-3.gif')
  const bytes = await readFile(await file.path())
  expect(bytes.subarray(0, 6).toString()).toBe('GIF89a')
  expect(bytes.includes(Buffer.from('NETSCAPE2.0\x03\x01\x00\x00\x00'))).toBe(true)
  const durations = await page.evaluate(
    async (bytes) => {
      const decoder = new ImageDecoder({ type: 'image/gif', data: Uint8Array.from(bytes) })
      await decoder.tracks.ready
      const delays = []
      for (let frameIndex = 0; frameIndex < decoder.tracks.selectedTrack.frameCount; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex })
        delays.push(image.duration / 1000)
        image.close()
      }
      decoder.close()
      return delays
    },
    [...bytes],
  )
  expect(durations).toEqual([100, 150, 200])
  expect(unexpected).toEqual([])
})

test('quality keeps all candidates and avoids a reversal at an identical pose', async ({ page }) => {
  const writer = gifenc.GIFEncoder()
  const palette = [30, 40, 50, 60, 70, 80].map(v => [v, v, v])
  for (const [i, index] of [2, 3, 0, 1, 2, 5, 4, 3, 2].entries()) {
    // The final retained frame of the smooth candidate plays for 100 ms.
    writer.writeFrame(new Uint8Array(48).fill(index), 8, 6, { palette, delay: i === 3 ? 10 : 100 })
  }
  writer.finish()
  await page.locator('input[type=file]').setInputFiles({
    name: 'ramp.gif', mimeType: 'image/gif', buffer: Buffer.from(writer.bytes()),
  })
  await page.getByLabel('最低相似度').fill('100')
  await expect(page.locator('.pair')).toHaveCount(4)
  await expect(page.locator('.pair').first()).toContainText('0 → 8')
  await page.getByRole('button', { name: /排序方式/ }).click()
  await page.getByRole('menuitemradio', { name: '循环质量优先' }).click()
  await expect(page.locator('.pair').first()).toContainText('0 → 4')
  await expect(page.locator('.pair')).toHaveCount(4)
  await expect(page.locator('a.download')).toHaveAttribute('download', 'ramp-0-3.gif')
})

test('sort menu explains quality on hover and supports keyboard selection and dismissal', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles(gif())
  const trigger = page.getByRole('button', { name: /排序方式/ })
  const info = page.getByRole('button', { name: '了解循环质量优先' })
  const tip = page.getByRole('tooltip')
  const menu = page.getByRole('menu')
  const quality = page.getByRole('menuitemradio', { name: '循环质量优先' })
  await trigger.click()
  await expect(page.getByRole('menuitemradio', { checked: true })).toHaveText('间隔从大到小')
  await expect(tip).toBeHidden()
  await info.hover()
  await expect(tip).toContainText('首尾动作')
  await tip.hover()
  await expect(tip).toBeVisible()
  await expect(trigger).toHaveText('间隔从大到小')
  await page.locator('.row-heading h2').hover()
  await expect(tip).toBeHidden()
  await page.locator('.row-heading h2').click()
  await expect(menu).toBeHidden()
  await trigger.press('Enter')
  await expect(page.getByRole('menuitemradio').first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(quality).toBeFocused()
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveText('间隔从大到小')
  await trigger.press('ArrowDown')
  await expect(menu).toBeVisible()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveText('循环质量优先')
  await expect(menu).toBeHidden()
  await info.hover()
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await trigger.hover({ position: { x: 10, y: 10 } })
  await info.hover()
  await expect(tip).toBeVisible()
  await info.click()
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await expect(trigger).toBeFocused()
})

test('leaving the info icon keeps the hint while quality has keyboard focus', async ({ page }) => {
  await page.clock.install()
  await page.locator('input[type=file]').setInputFiles(gif())
  const trigger = page.getByRole('button', { name: /排序方式/ })
  const quality = page.getByRole('menuitemradio', { name: '循环质量优先' })
  const tip = page.getByRole('tooltip')
  await trigger.press('Enter')
  await page.keyboard.press('End')
  await expect(tip).toBeVisible()
  await page.getByRole('button', { name: '了解循环质量优先' }).hover()
  await page.mouse.move(10, 10)
  await page.clock.fastForward(300)
  await expect(quality).toBeFocused()
  await expect(tip).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await expect(tip).toBeHidden()
})

async function positionSort(page, top) {
  await page.locator('input[type=file]').setInputFiles(gif())
  await expect(page.locator('a.download')).toBeVisible()
  const trigger = page.getByRole('button', { name: /排序方式/ })
  await trigger.evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y), top)
  return trigger
}

test('keyboard quality hint stays in view when the viewport shrinks', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 })
  const trigger = await positionSort(page, 133)
  await trigger.press('Enter')
  await page.keyboard.press('End')
  const tip = page.getByRole('tooltip')
  await expect(tip).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 640, height: 320 })
  await expect(tip).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
})

test.describe('touch sorting', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 700 } })
  for (const [width, height, top] of [[320, 240, 60], [340, 300, 100]]) {
    test(`a second tap at the same spot closes the menu at ${width} × ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      const trigger = await positionSort(page, top)
      const { x, y, width: w, height: h } = await trigger.boundingBox()
      const tap = () => page.touchscreen.tap(x + w / 2, y + h / 2)
      await tap()
      await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
      await tap()
      await expect(page.getByRole('menu')).toBeHidden()
      await expect(trigger).toHaveText('间隔从大到小')

      await trigger.tap()
      await page.getByRole('menuitemradio', { name: '循环质量优先' }).tap()
      await expect(page.locator('a.download')).toBeVisible()
      const selected = await trigger.boundingBox()
      const tapLabel = () => page.touchscreen.tap(selected.x + 10, selected.y + selected.height / 2)
      await tapLabel()
      await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
      await tapLabel()
      await expect(page.getByRole('menu')).toBeHidden()
      await expect(trigger).toHaveText('循环质量优先')
    })
  }

  test('all options fit when neither side of the trigger has enough height', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 240 })
    const trigger = await positionSort(page, 102)
    const menu = page.getByRole('menu')
    const info = page.getByRole('button', { name: '了解循环质量优先' })
    await trigger.tap()
    await expect(menu).toBeInViewport({ ratio: 1 })
    await expect(info).toBeInViewport({ ratio: 1 })
    const before = await menu.boundingBox()
    await info.tap()
    const tip = page.getByRole('tooltip')
    await expect(tip).toBeInViewport({ ratio: 1 })
    expect(await menu.boundingBox()).toEqual(before)
    await page.evaluate(() => window.scrollBy(0, -12))
    await page.setViewportSize({ width: 640, height: 200 })
    await expect(menu).toBeInViewport({ ratio: 1 })
    await expect(tip).toBeInViewport({ ratio: 1 })
    await page.getByRole('menuitemradio', { name: '循环质量优先' }).tap()
    await expect(trigger).toHaveText('循环质量优先')
  })

  test('quality hint stays in view while scrolling a landscape menu', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 320 })
    const trigger = await positionSort(page, 165)
    await trigger.tap()
    await page.getByRole('button', { name: '了解循环质量优先' }).tap()
    const tip = page.getByRole('tooltip')
    await expect(tip).toBeInViewport({ ratio: 1 })
    await page.evaluate(() => window.scrollBy(0, 100))
    await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
    await expect(tip).toBeInViewport({ ratio: 1 })
    await expect(trigger).toHaveText('间隔从大到小')
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.getByRole('menu')).toBeHidden()
    await expect(tip).toBeHidden()
  })

  test('tapping the info icon preserves the current sort and fits a narrow screen', async ({ page }) => {
    await page.locator('input[type=file]').setInputFiles(gif())
    const trigger = page.getByRole('button', { name: /排序方式/ })
    await trigger.tap()
    const info = page.getByRole('button', { name: '了解循环质量优先' })
    await info.tap()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await expect(trigger).toHaveText('间隔从大到小')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await info.tap()
    await expect(page.getByRole('tooltip')).toBeHidden()
    await page.getByRole('menuitemradio', { name: '循环质量优先' }).tap()
    await expect(trigger).toHaveText('循环质量优先')
    await expect(page.locator('a.download')).toBeVisible()
    await info.tap()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await info.tap()
    await expect(page.getByRole('tooltip')).toBeHidden()
  })
})

test('short GIF delays show the same playback time before and after interpolation', async ({ page }) => {
  const writer = gifenc.GIFEncoder()
  const palette = [60, 80, 100, 120].map(v => [v, v, v])
  for (const index of [2, 3, 0, 1, 2]) {
    writer.writeFrame(new Uint8Array(48).fill(index), 8, 6, { palette, delay: 10 })
  }
  writer.finish()
  await page.locator('input[type=file]').setInputFiles({
    name: 'short.gif', mimeType: 'image/gif', buffer: Buffer.from(writer.bytes()),
  })
  await expect(page.locator('.pair').first()).toContainText('0.40 s')
  await expect(page.locator('.summary')).toContainText('4 帧 · 0.40 s')
  await page.getByLabel('插帧数量').fill('1')
  await expect(page.locator('.summary')).toContainText('5 帧 · 0.40 s')
})

test('broaden a short or empty result only on request, preserving the minimum gap', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const broaden = page.getByRole('button', { name: '取消相似度限制，按循环质量查找' })
  await page.locator('input[type=file]').setInputFiles(gif([0, 0, 1, 2, 3]))
  await expect(page.locator('.pair')).toHaveCount(1)
  await expect(broaden).toBeVisible()
  await expect(page.getByLabel('最低相似度')).toHaveValue('90')
  await page.getByLabel('最小帧间隔').fill('3')
  await page.getByLabel('最小帧间隔').press('Tab')
  await expect(page.locator('.broaden')).toContainText('没有符合条件的帧对')
  await broaden.click()
  await expect(page.getByLabel('排序方式')).toHaveText('循环质量优先')
  await expect(page.getByLabel('最低相似度')).toHaveValue('0')
  await expect(page.getByLabel('最小帧间隔')).toHaveValue('3')
  await expect(page.locator('.pair')).toHaveCount(3)
  await expect(broaden).toHaveCount(0)
  await expect(page.locator('a.download')).toBeVisible()
  await expect(page.getByLabel('插帧数量')).toHaveValue('0')
  await page.getByText('重置').click()
  await expect(page.locator('.pair')).toHaveCount(1)
  await expect(broaden).toBeVisible()
  await expect(page.getByLabel('排序方式')).toHaveText('间隔从大到小')
})

test('threshold, sorting, pagination, no matches, reset and replacement', async ({ page }) => {
  const input = page.locator('input[type=file]')
  await input.setInputFiles(gif())
  await expect(page.getByLabel('排序方式')).toHaveText('间隔从大到小')
  await expect(page.getByLabel('最低相似度')).toHaveValue('90')
  await expect(page.locator('a.download')).toBeVisible()
  await page.getByLabel('最低相似度').fill('0')
  await expect(page.locator('.row-heading h2')).toContainText('21')
  await expect(page.locator('.pair').first()).toContainText('0 → 6')
  await page.getByLabel('下一页').click()
  await expect(page.locator('.pager')).toContainText('2 / 4')
  await page.getByRole('button', { name: /排序方式/ }).click()
  await page.getByRole('menuitemradio', { name: '相似度从高到低' }).click()
  await expect(page.locator('.pair').first()).toContainText('100.00%')
  await expect(page.locator('.pager')).toContainText('1 / 4')
  await page.getByLabel('最小帧间隔').fill('7')
  await page.getByLabel('最小帧间隔').press('Tab')
  await expect(page.locator('.empty')).toContainText('没有符合条件的帧对')
  await expect(page.locator('.download')).toBeDisabled()
  await page.getByText('重置').click()
  await expect(page.locator('.pair')).toHaveCount(3)
  await input.setInputFiles(gif([1, 1, 2]))
  await expect(page.locator('.fileinfo')).toContainText('共 3 帧')
  await expect(page.locator('.summary')).toContainText('1 帧（静图）')
  await expect(page.locator('a.download')).toHaveAttribute('download', '测试-0-0.gif')
  await page.getByLabel('返回首页').click()
  await expect(page.locator('.welcome')).toBeVisible()
})

function slidingGif(tailDelay = 60) {
  const writer = gifenc.GIFEncoder()
  for (const x of [20, 22, 10, 12, 14]) {
    const pixels = new Uint8Array(64 * 64)
    for (let y = 12; y < 20; y++) pixels.fill(1, y * 64 + x, y * 64 + x + 8)
    writer.writeFrame(pixels, 64, 64, {
      palette: [
        [34, 51, 68],
        [255, 112, 32],
      ],
      delay: x === 12 ? tailDelay : 60,
    })
  }
  writer.finish()
  return { name: 'slide.gif', mimeType: 'image/gif', buffer: Buffer.from(writer.bytes()) }
}

test('preview speed follows the original and the interpolated GIF without changing the export', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'))
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const speed = page.getByRole('button', { name: /预览倍速/ })
  const download = page.locator('a.download')
  const canvas = page.locator('.canvas canvas')
  const edge = () =>
    canvas.evaluate((el) => {
      const pixels = el.getContext('2d').getImageData(0, 15, 64, 1).data
      return pixels.findIndex((red, i) => i % 4 === 0 && red === 255) / 4
    })
  async function advance(ms, x) {
    await page.clock.fastForward(ms)
    await expect.poll(edge).toBe(x)
  }

  await expect(speed).toHaveText('1×')
  await expect(download).toHaveAttribute('download', 'slide-0-3.gif')
  for (const rate of ['1.25×', '1.5×', '1.75×', '2×', '3×']) {
    await speed.click()
    await expect(speed).toHaveText(rate)
  }
  await expect(canvas).toBeVisible()
  await advance(45, 10) // 135 ms into the 240 ms clip
  await page.getByText('原图', { exact: true }).click()
  await expect(canvas).toHaveAccessibleName('原始 GIF')
  await expect.poll(edge).toBe(20)
  await advance(85, 14) // fifth frame, only in the source

  await page.getByLabel('插帧数量').fill('3')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus3.gif')
  const url = await download.getAttribute('href')
  await expect(speed).toHaveText('3×')
  await expect(canvas).toHaveAccessibleName('循环 GIF 预览')
  await expect.poll(edge).toBe(20)
  await advance(67, 12)
  // Slow down just before the seam. The three new frames lead back to the first.
  await speed.click()
  await expect(speed).toHaveText('0.5×')
  for (const x of [14, 16, 18, 20]) await advance(120, x)
  for (const [rate, ms, x] of [
    ['1', 60, 22],
    ['1.25', 48, 10],
    ['1.5', 40, 12],
    ['1.75', 34, 14],
    ['2', 30, 16],
  ]) {
    await speed.click()
    await expect(speed).toHaveText(rate + '×')
    await advance(ms, x)
  }
  await expect(download).toHaveAttribute('href', url)
  await expect(page.locator('.summary')).toContainText('7 帧 · 0.42 s')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.locator('.pair').nth(1).click()
  await expect(download).not.toHaveAttribute('href', url)
  await expect(speed).toHaveText('2×')
  await expect(canvas).toBeVisible()
  await page.getByText('重置').click()
  await expect(speed).toHaveText('1×')
})

test('variable delays and transparent partial frames stay composited at speed', async ({ page }) => {
  const writer = gifenc.GIFEncoder()
  const palette = [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ]
  const frame = (colors, delay, dispose) =>
    writer.writeFrame(Uint8Array.from(colors), colors.length, 1, {
      palette,
      delay,
      dispose,
      transparent: true,
    })
  frame([1, 0, 0], 100, 1)
  frame([2], 300, 3) // restore the red pixel after this pause
  frame([0, 3], 100, 2) // clear both pixels after display
  frame([0, 0, 1], 100, 1)
  writer.finish()
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'))
  await page.locator('input[type=file]').setInputFiles({
    name: 'partial.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from(writer.bytes()),
  })
  await expect(page.locator('.fileinfo')).toContainText('共 4 帧')
  await page.getByText('原图', { exact: true }).click()
  const speed = page.getByRole('button', { name: /预览倍速/ })
  for (let i = 0; i < 4; i++) await speed.press('Enter')
  await expect(speed).toHaveText('2×')
  const canvas = page.locator('.canvas canvas')
  const pixels = () =>
    canvas.evaluate((el) => {
      const p = el.getContext('2d').getImageData(0, 0, 3, 1).data
      return [0, 4, 8].map((i) => (p[i] ? 'R' : p[i + 1] ? 'G' : p[i + 2] ? 'B' : '.')).join('')
    })
  await expect(canvas).toBeVisible()
  await expect.poll(pixels).toBe('R..')
  for (const [ms, expected] of [
    [60, 'G..'],
    [120, 'G..'],
    [40, 'RB.'],
    [50, '..R'],
    [50, 'R..'],
  ]) {
    await page.clock.fastForward(ms)
    await expect.poll(pixels).toBe(expected)
  }
})

test('manual interpolation preserves a final pause in the preview and export', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles(slidingGif(5000))
  await expect(page.locator('.summary')).toContainText('4 帧 · 5.18 s')
  await page.getByLabel('插帧数量').fill('3')
  const download = page.locator('a.download')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus3.gif')
  await expect(page.locator('.summary')).toContainText('7 帧 · 5.18 s')
  const delay = await download.evaluate(async (link) => {
    const data = await (await fetch(link.href)).arrayBuffer()
    const decoder = new ImageDecoder({ type: 'image/gif', data })
    const { image } = await decoder.decode({ frameIndex: 3 })
    const ms = image.duration / 1000
    image.close()
    decoder.close()
    return ms
  })
  expect(delay).toBe(4820)
})

test('RIFE is opt-in and falls back to the same standard GIF if unavailable', async ({ page }) => {
  await mockAdapter(page, true)
  const models = []
  await page.route('**/models/*.onnx', route => {
    models.push(route.request().url())
    return route.abort()
  })
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  const download = page.locator('a.download')
  const bytes = () => download.evaluate(async el => [...new Uint8Array(await (await fetch(el.href)).arrayBuffer())])
  await slider.fill('3')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus3.gif')
  const standard = await bytes()
  expect(models).toHaveLength(0)
  await page.getByRole('button', { name: 'RIFE 4.25' }).click()
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  expect(models).toHaveLength(1)
  expect(await bytes()).toEqual(standard)
  await page.getByRole('button', { name: 'RIFE 4.26' }).click()
  await page.getByRole('button', { name: '标准', exact: true }).click()
  await slider.fill('1')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus1.gif')
  await expect(page.locator('.engines button[aria-pressed=true]')).toHaveText('标准')
  await expect(page.locator('.seam')).not.toContainText('已使用标准插帧')
  await slider.fill('0')
  await expect(page.locator('.engines')).toHaveCount(0)
})

const rifeWorker = /\/rife-web(?:-[\w-]+\.js|\.ts)(?:\?.*)?$/

// The inference worker has its own navigator. Exercise both adapter outcomes
// on CI without relying on the host GPU or downloading real weights.
async function mockAdapter(page, available) {
  await page.route(rifeWorker, async route => {
    const response = await route.fetch()
    const setup = `Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter: async () => ${available ? '({})' : 'null'} }
    });\n`
    await route.fulfill({ response, body: setup + await response.text() })
  })
}

test('without an adapter RIFE skips both the model and ORT downloads', async ({ page }) => {
  await mockAdapter(page, false)
  const requests = []
  await page.route(/(\.onnx|ort-wasm-.*\.wasm)$/, route => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  await slider.fill('2')
  await page.getByRole('button', { name: 'RIFE 4.25' }).click()
  await expect(page.locator('.seam')).toContainText('未找到可用的 WebGPU 适配器')
  await slider.fill('4')
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus4.gif')
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await page.getByRole('button', { name: 'RIFE 4.25' }).click()
  await expect(page.locator('.seam')).toContainText('未找到可用的 WebGPU 适配器')
  expect(requests).toEqual([])
})

async function controlRife(page) {
  // Pause the child at each step, keeping the real editor, GIF worker and WASM encoder.
  await page.route(rifeWorker, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const control = new BroadcastChannel('rife-test')
      let job
      self.onmessage = ({ data }) => {
        if (data.type !== 'model-count') job = data
        control.postMessage([data.type, data.count])
      }
      control.onmessage = ({ data }) => {
        if (data !== 'resume') return
        if (job.type === 'load') self.postMessage({ type: 'ready' })
        else self.postMessage(new Uint8Array(job.width * job.height * 3 * job.count))
      }
    `,
  }))
  await page.evaluate(() => {
    window.control = new BroadcastChannel('rife-test')
    window.jobs = []
    window.control.onmessage = ({ data }) => window.jobs.push(data)
  })
  return {
    jobs: () => page.evaluate(() => window.jobs),
    resume: () => page.evaluate(() => window.control.postMessage('resume')),
  }
}

test('a pending RIFE load uses the latest count and reuses a matching render', async ({ page }) => {
  const { jobs, resume } = await controlRife(page)
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  const download = page.locator('a.download')
  await slider.fill('8')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus8.gif')
  await page.getByRole('button', { name: 'RIFE 4.25' }).click()
  await expect.poll(jobs).toEqual([['load', undefined]])
  await slider.fill('1')
  await resume()
  await expect.poll(jobs).toEqual([['load', undefined], ['infer', 1]])
  await resume()
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus1.gif')
  await expect(page.locator('.summary')).toContainText('5 帧 · 0.42 s')

  await slider.fill('8')
  await expect.poll(jobs).toHaveLength(3)
  await slider.fill('5')
  await slider.fill('8')
  await expect.poll(jobs).toHaveLength(5)
  await resume()
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus8.gif')
  expect(await jobs()).toEqual([
    ['load', undefined], ['infer', 1], ['infer', 8], ['model-count', 5], ['model-count', 8],
  ])
})

for (const back of [false, true]) {
  const sequence = back ? '1 → 8 → 1' : '1 → 8'
  test(`RIFE export failure follows the actual count (${sequence})`, async ({ page }) => {
    const { jobs, resume } = await controlRife(page)
    // Fail one external export and hold the reply until the slider is in position.
    await page.route(/\/worker(?:-[\w-]+\.js|\.ts)(?:\?.*)?$/, async route => {
      const response = await route.fetch()
      const setup = `{
        const instantiate = WebAssembly.instantiate
        WebAssembly.instantiate = async (...args) => {
          const { instance } = await instantiate(...args)
          const api = { ...instance.exports }
          api.finish = external => {
            api.finish = instance.exports.finish
            api.finish(external)
            return -1
          }
          return { instance: { exports: api } }
        }
        const send = self.postMessage.bind(self)
        self.postMessage = (reply, ...args) => {
          if (reply.type !== 'error') return send(reply, ...args)
          const control = new BroadcastChannel('rife-test')
          control.onmessage = ({ data }) => {
            if (data !== 'deliver') return
            control.close()
            send(reply, ...args)
          }
          control.postMessage(['failed', reply.interpolation])
        }
      }\n`
      await route.fulfill({ response, body: setup + await response.text() })
    })
    await page.locator('input[type=file]').setInputFiles(slidingGif())
    const slider = page.getByLabel('插帧数量')
    const download = page.locator('a.download')
    await slider.fill('1')
    await expect(download).toHaveAttribute('download', 'slide-0-3-plus1.gif')
    await page.getByRole('button', { name: 'RIFE 4.25' }).click()
    await expect.poll(jobs).toEqual([['load', undefined]])
    await slider.fill('8')
    await resume()
    await expect.poll(jobs).toContainEqual(['infer', 8])
    await resume()
    await expect.poll(jobs).toHaveLength(3)
    if (back) await slider.fill('1')
    await page.evaluate(() => window.control.postMessage('deliver'))
    if (back) {
      await expect.poll(jobs).toContainEqual(['infer', 1])
      await resume()
      await expect(download).toHaveAttribute('download', 'slide-0-3-plus1.gif')
    } else {
      await expect(page.locator('.progress')).toContainText('导出失败')
      await expect(download).toHaveCount(0)
    }
    expect(await jobs()).toEqual([
      ['load', undefined], ['infer', 8], ['failed', 8], ...(back ? [['infer', 1]] : []),
    ])
  })
}

// Stop at ORT startup, after the model fetch has completed.
async function openRife(page, runtime) {
  await mockAdapter(page, true)
  await page.route('**/models/*.onnx', route => route.fulfill({ body: Buffer.from([1]) }))
  await page.route('**/ort-wasm-*.wasm', runtime)
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  await page.getByLabel('插帧数量').fill('3')
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus3.gif')
  const rife = page.getByRole('button', { name: 'RIFE 4.25' })
  await rife.click()
  return rife
}

test('switching clips, selecting standard or switching off cancels stalled ORT', async ({ page }) => {
  let requests = 0
  let release
  const stalled = new Promise(resolve => { release = resolve })
  try {
    const rife = await openRife(page, async route => {
      requests++
      await stalled
      await route.abort()
    })
    await expect.poll(() => requests).toBe(1)
    await page.getByLabel('下一页').click()
    await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-0.gif')
    await expect(page.locator('.summary')).toContainText('静图')
    await page.getByLabel('上一页').click()
    await expect.poll(() => requests).toBe(2)
    await page.getByRole('button', { name: '标准', exact: true }).click()
    await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus3.gif')
    await rife.click()
    await expect.poll(() => requests).toBe(3)
    await page.getByLabel('插帧数量').fill('0')
    await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3.gif')
  } finally {
    release()
  }
})

test('a failed model falls back at the latest count until explicitly retried', async ({ page }) => {
  await mockAdapter(page, true)
  let requests = 0
  let release
  const stalled = new Promise(resolve => { release = resolve })
  await page.route('**/models/*.onnx', async route => {
    requests++
    await stalled
    await route.abort()
  })
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  const download = page.locator('a.download')
  const rife = page.getByRole('button', { name: 'RIFE 4.25' })
  await slider.fill('2')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus2.gif')
  try {
    await rife.click()
    await expect.poll(() => requests).toBe(1)
    await slider.fill('5')
    await slider.fill('6')
  } finally {
    release()
  }
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus6.gif')
  await expect(page.locator('.summary')).toContainText('10 帧')
  await expect(page.locator('.engines button[aria-pressed=true]')).toHaveText('标准')
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await slider.fill('4')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus4.gif')
  expect(requests).toBe(1)
  await rife.click()
  await expect.poll(() => requests).toBe(2)
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await page.getByRole('button', { name: '标准', exact: true }).click()
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus4.gif')
  await expect(page.locator('.seam')).not.toContainText('已使用标准插帧')
})

test('retrying the same model retries a failed ORT backend', async ({ page }) => {
  let requests = 0
  const rife = await openRife(page, route => {
    requests++
    return route.abort()
  })
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  const first = requests
  expect(first).toBeGreaterThan(0)
  await rife.click()
  await expect.poll(() => requests).toBeGreaterThan(first)
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus3.gif')
})

test('seam controls preview and download the latest interpolation only', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const input = page.locator('input[type=file]')
  await input.setInputFiles(slidingGif())
  const download = page.locator('a.download')
  const summary = page.locator('.summary')
  const slider = page.getByRole('slider', { name: '插帧数量' })
  await expect(download).toHaveAttribute('download', 'slide-0-3.gif')
  await expect(summary).toContainText('4 帧 · 0.24 s')
  await expect(slider).toBeVisible()
  await expect(slider).toHaveValue('0')
  await expect(page.locator('.seam button')).toHaveCount(0)
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('1')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus1.gif')
  await expect(summary).toContainText('5 帧 · 0.42 s')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await slider.evaluate((el) => {
    for (const value of ['3', '1', '8']) {
      el.value = value
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus8.gif')
  await page.getByText('原图', { exact: true }).click()
  await slider.fill('3')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus3.gif')
  await expect(summary).toContainText('7 帧 · 0.42 s')
  await expect(page.locator('.seam')).toContainText('3 帧')
  const preview = page.getByAltText('循环 GIF 预览')
  await expect(preview).toHaveAttribute('src', await download.getAttribute('href'))
  const event = page.waitForEvent('download')
  await download.click()
  const bytes = await readFile(await (await event).path())
  const leftEdges = await page.evaluate(
    async (bytes) => {
      const decoder = new ImageDecoder({ type: 'image/gif', data: Uint8Array.from(bytes) })
      await decoder.tracks.ready
      const ctx = new OffscreenCanvas(64, 64).getContext('2d')
      const edges = []
      for (let frameIndex = 0; frameIndex < decoder.tracks.selectedTrack.frameCount; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex })
        ctx.drawImage(image, 0, 0)
        const line = ctx.getImageData(0, 15, 64, 1).data
        edges.push([line.findIndex((red, i) => i % 4 === 0 && red === 255) / 4, image.duration / 1000])
        image.close()
      }
      decoder.close()
      return edges
    },
    [...bytes],
  )
  expect(leftEdges).toEqual([20, 22, 10, 12, 14, 16, 18].map((x) => [x, 60]))
  await slider.press('Home')
  await expect(slider).toHaveValue('0')
  await expect(download).toHaveAttribute('download', 'slide-0-3.gif')
  await expect(summary).toContainText('4 帧 · 0.24 s')
  await slider.press('End')
  await expect(slider).toHaveValue('8')
  await page.getByText('重置').click()
  await expect(slider).toHaveValue('0')
  await expect(download).toHaveAttribute('download', 'slide-0-3.gif')
  await input.setInputFiles(gif([1, 1, 2]))
  await expect(download).toHaveAttribute('download', '测试-0-0.gif')
  await slider.fill('3')
  await expect(page.locator('.seam')).toContainText('首尾画面相同，无需插帧')
  await expect(download).toHaveAttribute('download', '测试-0-0.gif')
})

test('invalid, truncated and still images can be replaced', async ({ page }) => {
  const input = page.locator('input[type=file]')
  await input.setInputFiles({ ...gif(), buffer: Buffer.from('oops') })
  await expect(page.getByRole('alert')).toContainText('GIF 格式')
  await input.setInputFiles({ ...gif(), buffer: gif().buffer.subarray(0, -3) })
  await expect(page.getByRole('alert')).toContainText('是否完整')
  await input.setInputFiles(gif([0]))
  await expect(page.getByRole('alert')).toContainText('只有一帧')
  await input.setInputFiles(gif())
  await expect(page.locator('a.download')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('drag and drop, then paste', async ({ page }) => {
  for (const action of ['drop', 'paste']) {
    await page.evaluate(
      ({ action, bytes }) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([Uint8Array.from(bytes)], action + '.gif', { type: 'image/gif' }))
        window.dispatchEvent(
          action === 'paste'
            ? new ClipboardEvent('paste', { clipboardData: transfer })
            : new DragEvent('drop', { dataTransfer: transfer }),
        )
      },
      { action, bytes: [...gif().buffer] },
    )
    await expect(page.locator('a.download')).toHaveAttribute('download', action + '-3-5.gif')
  }
})

test('all samples on a phone-sized screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  expect(await fits()).toBe(true)
  await expect(page.locator('.sample').first()).toHaveAccessibleName('使用示例：奶蛙')
  for (const [i, frames] of [55, 33, 29, 21].entries()) {
    await page.locator('.sample').nth(i).click()
    await expect(page.locator('.fileinfo')).toContainText('共 ' + frames + ' 帧')
    await expect(page.locator('a.download')).toBeVisible()
    await expect(page.locator('.pair').first()).toContainText('0 → ' + (frames - 1))
    await expect(page.locator('.pair').first()).toContainText('100.00%')
    expect(await fits()).toBe(true)
    await page.getByLabel('返回首页').click()
  }
})
