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
  await page.getByLabel('排序方式').selectOption('quality')
  await expect(page.locator('.pair').first()).toContainText('0 → 4')
  await expect(page.locator('.pair')).toHaveCount(4)
  await expect(page.locator('a.download')).toHaveAttribute('download', 'ramp-0-3.gif')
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

test('threshold, sorting, pagination, no matches, reset and replacement', async ({ page }) => {
  const input = page.locator('input[type=file]')
  await input.setInputFiles(gif())
  await expect(page.getByLabel('排序方式')).toHaveValue('gap')
  await expect(page.getByLabel('最低相似度')).toHaveValue('90')
  await expect(page.locator('a.download')).toBeVisible()
  await page.getByLabel('最低相似度').fill('0')
  await expect(page.locator('.row-heading h2')).toContainText('21')
  await expect(page.locator('.pair').first()).toContainText('0 → 6')
  await page.getByLabel('下一页').click()
  await expect(page.locator('.pager')).toContainText('2 / 4')
  await page.getByLabel('排序方式').selectOption('similarity')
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
