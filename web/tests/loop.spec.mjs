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
  await expect(page.getByRole('img', { name: '原始 GIF' })).toBeVisible()
  await page.locator('.pair').nth(2).click()
  await expect(page.getByRole('img', { name: '循环 GIF 预览' })).toBeVisible()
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

const engine = (page, name) => page.getByRole('checkbox', { name, exact: true })
const variant = (page, name) => page.getByRole('link', { name: '下载 ' + name + ' GIF' })

test.describe('touch comparison', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 800 } })
  test('touching the scrubber pauses and allows single-frame adjustments', async ({ page }) => {
    await page.locator('input[type=file]').setInputFiles(slidingGif())
    await page.getByLabel('插帧数量').fill('3')
    await engine(page, 'ABC 曲线').tap()
    await expect(page.locator('.comparison canvas:visible')).toHaveCount(2)
    const bar = page.getByLabel('播放进度')
    await bar.tap()
    await expect(bar).toHaveValue('3')
    await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '下一帧' }).tap()
    await expect(bar).toHaveValue('4')
    await expect(page.locator('.frame-label')).toHaveText('补帧 1')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test('tap a preview to download it after changing the matching settings', async ({ page }) => {
    await page.locator('input[type=file]').setInputFiles(slidingGif())
    await page.getByLabel('插帧数量').fill('2')
    await engine(page, 'ABC 曲线').tap()
    await expect(page.locator('a.variant')).toHaveCount(2)
    await page.getByLabel('最低相似度').fill('70')
    await expect(page.locator('a.variant')).toHaveCount(2)
    await expect(engine(page, 'ABC 曲线')).toBeChecked()
    const pending = page.waitForEvent('download')
    await variant(page, 'ABC 曲线').tap()
    expect((await pending).suggestedFilename()).toBe('slide-0-3-plus2-abc.gif')
  })
})

test('compare ABC and standard locally and download the corresponding GIF from each preview', async ({ page }) => {
  const downloads = []
  page.on('request', r => {
    if (/\.onnx|ort-wasm-/.test(r.url())) downloads.push(r.url())
  })
  await page.setViewportSize({ width: 320, height: 740 })
  const writer = gifenc.GIFEncoder()
  for (const [x, top] of [[40, 24], [48, 30], [16, 30], [24, 24], [40, 24]]) {
    const pixels = new Uint8Array(96 * 64)
    for (let y = top; y < top + 16; y++) pixels.fill(1, y * 96 + x, y * 96 + x + 16)
    writer.writeFrame(pixels, 96, 64, { palette: [[34, 51, 68], [255, 112, 32]], delay: 60 })
  }
  writer.finish()
  await page.locator('input[type=file]').setInputFiles({
    name: 'arc.gif', mimeType: 'image/gif', buffer: Buffer.from(writer.bytes()),
  })
  await page.getByLabel('插帧数量').fill('1')
  const download = page.locator('a.download')
  async function exported(link = download) {
    return link.evaluate(async el => {
      const data = await (await fetch(el.href)).arrayBuffer()
      const decoder = new ImageDecoder({ type: 'image/gif', data })
      const { image } = await decoder.decode({ frameIndex: 4 })
      const ctx = new OffscreenCanvas(96, 64).getContext('2d')
      ctx.drawImage(image, 0, 0)
      const column = ctx.getImageData(40, 0, 1, 64).data
      const top = column.findIndex((v, i) => i % 4 === 0 && v === 255) / 4
      image.close()
      decoder.close()
      return { bytes: Array.from(new Uint8Array(data)), top }
    })
  }
  await expect(download).toHaveAttribute('download', 'arc-0-3-plus1.gif')
  const baseline = await exported()
  const url = await download.getAttribute('href')
  expect(baseline.top).toEqual(24)
  const engines = page.getByRole('group', { name: '插帧引擎' })
  expect(await engines.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
  const abc = engine(page, 'ABC 曲线')
  const standard = engine(page, '标准')
  await expect(standard).toBeDisabled()
  await abc.check()
  await expect(standard).toBeChecked()
  await expect(download).toHaveCount(0)
  await expect(variant(page, '标准')).toHaveAttribute('href', url)
  await expect(page.locator('.variant canvas:visible')).toHaveCount(2)
  for (const [name, suffix, top] of [['标准', 'standard', 24], ['ABC 曲线', 'abc', 22]]) {
    const link = variant(page, name)
    const output = await exported(link)
    expect(output.top).toBe(top)
    await link.hover()
    await expect(link.locator('.save')).toHaveCSS('opacity', '1')
    const pending = page.waitForEvent('download')
    if (suffix === 'standard') await link.press('Enter')
    else await link.locator('canvas').click()
    const file = await pending
    expect(file.suggestedFilename()).toBe('arc-0-3-plus1-' + suffix + '.gif')
    expect([...await readFile(await file.path())]).toEqual(output.bytes)
  }
  await abc.uncheck()
  await expect(download).toHaveAttribute('href', url)
  expect(await exported()).toEqual(baseline)
  expect(downloads).toEqual([])
})

test('dragging from zero with multiple engines keeps the full slider range', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  await slider.fill('3')
  await engine(page, 'ABC 曲线').check()
  for (const width of [1210, 820, 775]) {
    await page.setViewportSize({ width, height: 1050 })
    await expect(page.locator('a.variant')).toHaveCount(2)
    for (const end of [0, 8]) {
      const box = await slider.boundingBox()
      const left = box.x + 10
      const span = box.width - 20
      const y = box.y + box.height / 2
      await page.mouse.move(left + span * Number(await slider.inputValue()) / 8, y)
      await page.mouse.down()
      await page.mouse.move(left + span * end / 8, y, { steps: 24 })
      await page.mouse.up()
      await expect(slider).toHaveValue(String(end))
      if (end === 0) await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3.gif')
      else await expect(page.locator('a.variant[download*="-plus8-"]')).toHaveCount(2)
    }
  }
})

test('dragging pauses at a frame, keyboard stepping and playback cross the seam', async ({ page }) => {
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'))
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  await page.getByLabel('插帧数量').fill('3')
  const download = page.locator('a.download')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus3.gif')
  const url = await download.getAttribute('href')
  const bar = page.getByRole('slider', { name: '播放进度' })
  const button = name => page.getByRole('button', { name, exact: true })
  const edge = () => page.locator('.canvas canvas').evaluate(el => {
    const line = el.getContext('2d').getImageData(0, 15, 64, 1).data
    return line.findIndex((v, i) => !(i % 4) && v === 255) / 4
  })
  await expect(bar).toHaveAttribute('step', '1')
  await expect(bar).toHaveAttribute('max', '6')
  await expect.poll(edge).toBe(20)
  await page.clock.fastForward(80)
  await expect(bar).toHaveValue('1')
  await button('暂停').click()
  await page.clock.fastForward(1200)
  await expect.poll(edge).toBe(22)
  await button('播放').click()
  await page.clock.fastForward(45)
  await expect.poll(edge).toBe(10) // 40 ms remained in the paused frame

  const { x, y, width, height } = await bar.boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width - 2, y + height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(button('播放')).toBeVisible()
  await expect(bar).toHaveValue('6')
  await expect(page.locator('.frame-label')).toHaveText('补帧 3')
  await expect.poll(edge).toBe(18)
  await page.clock.fastForward(600)
  await expect(bar).toHaveValue('6')
  await button('下一帧').click()
  await expect.poll(edge).toBe(20)
  await expect(page.locator('.frame-label')).toHaveText('原帧 0')
  await button('上一帧').click()
  await expect.poll(edge).toBe(18)
  await bar.press('ArrowLeft')
  await expect.poll(edge).toBe(16)
  await bar.press('ArrowRight')
  await expect.poll(edge).toBe(18)
  await bar.press('Space')
  await expect(button('暂停')).toBeVisible()
  await page.clock.fastForward(65)
  await expect.poll(edge).toBe(20)
  await expect(download).toHaveAttribute('href', url)
})

const comparisonEdges = page => page.locator('.comparison canvas:visible').evaluateAll(canvases =>
  canvases.map(el => {
    const row = el.getContext('2d').getImageData(0, 15, 64, 1).data
    return row.findIndex((red, i) => !(i % 4) && red === 255) / 4
  }),
)

test('comparison stays in sync when a variant joins, the speed changes or the source is toggled', async ({ page }) => {
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'))
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  await page.getByLabel('插帧数量').fill('3')
  await page.locator('a.download').waitFor()
  await engine(page, 'ABC 曲线').check()
  await expect(page.locator('a.variant')).toHaveCount(2)
  const edges = () => comparisonEdges(page)
  await page.clock.fastForward(133)
  await expect.poll(edges).toEqual([10, 10])
  await page.getByRole('button', { name: /预览倍速/ }).click()
  await page.clock.fastForward(96)
  await expect.poll(edges).toEqual([14, 14])
  await page.clock.fastForward(144)
  await expect.poll(edges).toEqual([20, 20])
  const bar = page.getByLabel('播放进度')
  await bar.fill('5')
  await expect.poll(edges).toEqual([16, 16])
  await engine(page, 'ABC 曲线').uncheck()
  await expect(bar).toHaveValue('5')
  await engine(page, 'ABC 曲线').check()
  await expect.poll(edges).toEqual([16, 16])
  await page.getByRole('button', { name: /预览倍速/ }).click()
  await page.clock.fastForward(500)
  await expect.poll(edges).toEqual([16, 16])
  await page.getByRole('button', { name: '下一帧' }).click()
  await expect.poll(edges).toEqual([18, 18])
  const links = () => page.locator('a.variant').evaluateAll(all => all.map(a => a.href))
  const urls = await links()
  await page.getByText('原图', { exact: true }).click()
  await expect(page.locator('.comparison')).toHaveCount(0)
  await expect(bar).toHaveAttribute('max', '4')
  await expect(bar).toHaveValue('0')
  await page.getByText('循环效果', { exact: true }).click()
  expect(await links()).toEqual(urls)
  await page.getByLabel('插帧数量').fill('0')
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3.gif')
  await expect(page.locator('.comparison')).toHaveCount(0)
  await page.getByLabel('插帧数量').fill('2')
  await expect(page.locator('a.variant[download*="-plus2-"]')).toHaveCount(2)
  await page.getByText('重置', { exact: true }).click()
  await page.clock.fastForward(200) // matching settings are debounced for 180 ms
  await page.getByLabel('插帧数量').fill('2')
  await expect(engine(page, 'ABC 曲线')).not.toBeChecked()
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus2.gif')
})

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

async function openPartialGif(page) {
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
  const canvas = page.locator('.canvas canvas')
  const pixels = () =>
    canvas.evaluate((el) => {
      const p = el.getContext('2d').getImageData(0, 0, 3, 1).data
      return [0, 4, 8].map((i) => (p[i] ? 'R' : p[i + 1] ? 'G' : p[i + 2] ? 'B' : '.')).join('')
    })
  await expect(canvas).toBeVisible()
  await expect.poll(pixels).toBe('R..')
  return pixels
}

// Hold one bitmap until another seek has superseded its draw.
async function holdDecode(page, nth) {
  await page.evaluate(n => {
    const decode = window.createImageBitmap
    window.createImageBitmap = async (...args) => {
      if (--n === 0) {
        window.createImageBitmap = decode
        const fail = await new Promise(resolve => { window.releaseDecode = resolve })
        if (fail) throw new Error('Failed to decode')
        window.delayedBitmap = await decode(...args)
        return window.delayedBitmap
      }
      return decode(...args)
    }
  }, nth)
}

test('an unmounted original cannot block the comparison or repaint it on completion', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  await page.getByLabel('插帧数量').fill('3')
  await engine(page, 'ABC 曲线').check()
  await expect(page.locator('a.variant')).toHaveCount(2)
  const bar = page.getByLabel('播放进度')
  await bar.fill('2')
  await expect.poll(() => comparisonEdges(page)).toEqual([10, 10])
  await holdDecode(page, 1)
  await page.getByText('原图', { exact: true }).click()
  await page.waitForFunction(() => !!window.releaseDecode)
  await page.getByText('循环效果', { exact: true }).click()
  await bar.fill('5')
  await expect.poll(() => comparisonEdges(page)).toEqual([16, 16])
  await page.evaluate(() => window.releaseDecode(false))
  await page.waitForFunction(() => window.delayedBitmap?.width === 0)
  await expect(bar).toHaveValue('5')
  expect(await comparisonEdges(page)).toEqual([16, 16])
})

test('seeking to a partially composited frame preserves its restore pixels', async ({ page }) => {
  const pixels = await openPartialGif(page)
  const bar = page.getByLabel('播放进度')
  await holdDecode(page, 2)
  await bar.fill('2')
  await page.waitForFunction(() => !!window.releaseDecode, null, { polling: 20 })
  await bar.fill('1')
  await page.evaluate(() => window.releaseDecode(false))
  await expect.poll(pixels).toBe('G..')
  await bar.fill('2')
  await expect.poll(pixels).toBe('RB.')
})

test('a superseded decode failure keeps the new seek paused and playable', async ({ page }) => {
  const pixels = await openPartialGif(page)
  const bar = page.getByLabel('播放进度')
  await holdDecode(page, 1)
  await bar.fill('1')
  await page.waitForFunction(() => !!window.releaseDecode, null, { polling: 20 })
  await bar.fill('2')
  await page.evaluate(() => window.releaseDecode(true))
  await expect(bar).toHaveValue('2')
  await expect.poll(pixels).toBe('RB.')
  await page.getByRole('button', { name: '播放', exact: true }).click()
  await page.clock.fastForward(110)
  await expect.poll(pixels).toBe('..R')
})

test('variable delays and transparent partial frames stay composited at speed', async ({ page }) => {
  const pixels = await openPartialGif(page)
  const speed = page.getByRole('button', { name: /预览倍速/ })
  for (let i = 0; i < 4; i++) await speed.press('Enter')
  await expect(speed).toHaveText('2×')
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
  const bar = page.getByLabel('播放进度')
  for (const [frame, expected] of [['3', '..R'], ['2', 'RB.'], ['1', 'G..'], ['0', 'R..']]) {
    await bar.fill(frame)
    await expect.poll(pixels).toBe(expected)
  }
  await bar.evaluate(el => {
    for (const index of [3, 0, 1, 3, 2]) {
      el.value = String(index)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await expect.poll(pixels).toBe('RB.')
  await bar.press('Space')
  await page.clock.fastForward(60)
  await expect.poll(pixels).toBe('..R')
})

test('changing comparison mode preserves the remaining duration of a paused frame', async ({ page }) => {
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'))
  await page.locator('input[type=file]').setInputFiles(slidingGif(5000))
  await page.getByLabel('插帧数量').fill('3')
  await expect(page.getByLabel('播放进度')).toHaveAttribute('max', '6')
  const label = page.locator('.frame-label')
  // The first inserted frame starts at 5000 ms. Pause with 60 ms left.
  await page.clock.fastForward(4940)
  await expect(label).toHaveText('原帧 3')
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await engine(page, 'ABC 曲线').check()
  await expect(page.locator('a.variant')).toHaveCount(2)
  await page.clock.fastForward(1000)
  await expect(label).toHaveText('原帧 3')
  await page.getByRole('button', { name: '播放', exact: true }).click()
  await page.clock.fastForward(40)
  await expect(label).toHaveText('原帧 3')
  await page.clock.fastForward(40)
  await expect(label).toHaveText('补帧 1')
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
  await engine(page, 'RIFE 4.25').click()
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  expect(models).toHaveLength(1)
  expect(await bytes()).toEqual(standard)
  await engine(page, 'RIFE 4.26').click()
  await expect(page.locator('.seam')).toContainText('RIFE 4.26')
  await expect(engine(page, 'RIFE 4.26')).not.toBeChecked()
  await slider.fill('1')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus1.gif')
  await expect(engine(page, '标准')).toBeChecked()
  expect(models).toHaveLength(2)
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
  await engine(page, 'RIFE 4.25').click()
  await expect(page.locator('.seam')).toContainText('未找到可用的 WebGPU 适配器')
  await slider.fill('4')
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus4.gif')
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await engine(page, 'RIFE 4.25').click()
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
        if (data === 'fail') return self.postMessage({ type: 'no-adapter' })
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
    fail: () => page.evaluate(() => window.control.postMessage('fail')),
  }
}

test('a RIFE failure during a drag preserves the slider until release', async ({ page }) => {
  await page.setViewportSize({ width: 1210, height: 1050 })
  const { jobs, fail } = await controlRife(page)
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  await slider.fill('3')
  await engine(page, 'RIFE 4.25').check()
  await expect.poll(jobs).toEqual([['load', undefined]])
  const { x, y, width, height } = await slider.boundingBox()
  const move = value => page.mouse.move(x + 10 + (width - 20) * value / 8, y + height / 2, { steps: 5 })
  await move(3)
  await page.mouse.down()
  await move(4)
  await expect(slider).toHaveValue('4')
  await fail()
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await expect(engine(page, 'RIFE 4.25')).not.toBeChecked()
  await expect(page.locator('.workspace')).toHaveClass(/comparing/)
  await move(8)
  await page.mouse.up()
  await expect(slider).toHaveValue('8')
  await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus8.gif')
  await expect(page.locator('.workspace')).not.toHaveClass(/comparing/)
})

test('the two RIFE versions finish out of order and keep distinct exports alongside local variants', async ({ page }) => {
  // Control when each model returns and give the two outputs visibly different pixels.
  await page.route(rifeWorker, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const channel = new BroadcastChannel('compare')
      let version, job
      self.onmessage = ({ data }) => {
        if (data.type === 'load') {
          version = data.url.includes('4.25') ? 25 : 26
          self.postMessage({ type: 'ready' })
        } else {
          job = data
          channel.postMessage([version, job.count])
        }
      }
      channel.onmessage = ({data}) => {
        if (data !== version) return
        self.postMessage(new Uint8Array(job.width * job.height * 3 * job.count).fill(version))
      }
    `,
  }))
  await page.evaluate(() => {
    window.models = new BroadcastChannel('compare')
    window.started = []
    window.models.onmessage = e => window.started.push(e.data)
  })
  const resume = version => page.evaluate(v => window.models.postMessage(v), version)
  const started = () => page.evaluate(() => window.started)
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  await page.getByLabel('插帧数量').fill('3')
  for (const version of [25, 26]) {
    await engine(page, 'RIFE 4.' + version).check()
    await expect.poll(started).toContainEqual([version, 3])
  }
  // A local encode replaces the pending WASM plan while both models are busy.
  await engine(page, 'ABC 曲线').check()
  await expect(variant(page, 'ABC 曲线')).toBeVisible()
  await resume(26)
  await expect(variant(page, 'RIFE 4.26')).toBeVisible()
  await expect(variant(page, 'RIFE 4.25')).toHaveCount(0)
  await resume(25)
  await expect(page.locator('a.variant')).toHaveCount(4)
  for (const version of [25, 26]) {
    const link = variant(page, 'RIFE 4.' + version)
    await expect(link).toHaveAttribute('download', 'slide-0-3-plus3-rife-4.' + version + '.gif')
    const red = await link.evaluate(async el => {
      const data = await (await fetch(el.href)).arrayBuffer()
      const decoder = new ImageDecoder({ type: 'image/gif', data })
      const { image } = await decoder.decode({ frameIndex: 4 })
      const ctx = new OffscreenCanvas(64, 64).getContext('2d')
      ctx.drawImage(image, 0, 0)
      image.close()
      decoder.close()
      return ctx.getImageData(0, 0, 1, 1).data[0]
    })
    expect(red).toBe(version)
  }
  const links = page.locator('a.variant')
  const row = () => links.evaluateAll(all => all.map(a => a.getBoundingClientRect().top))
  expect(new Set(await row()).size).toBe(1)
  await page.setViewportSize({ width: 320, height: 760 })
  expect(new Set(await row()).size).toBe(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByLabel('插帧数量').fill('1')
  await expect.poll(started).toHaveLength(4)
  await engine(page, 'RIFE 4.25').uncheck()
  await resume(26)
  await expect(page.locator('a.variant[download*="-plus1-"]')).toHaveCount(3)
  await expect(variant(page, 'RIFE 4.25')).toHaveCount(0)
})

test('a pending RIFE load uses the latest count and reuses a matching render', async ({ page }) => {
  const { jobs, resume } = await controlRife(page)
  await page.locator('input[type=file]').setInputFiles(slidingGif())
  const slider = page.getByLabel('插帧数量')
  const download = page.locator('a.download')
  await slider.fill('8')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus8.gif')
  await engine(page, 'RIFE 4.25').check()
  await engine(page, '标准').uncheck()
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
    await engine(page, 'RIFE 4.25').check()
    await engine(page, '标准').uncheck()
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
  const rife = engine(page, 'RIFE 4.25')
  await rife.click()
  return rife
}

test('a stalled model leaves local engines usable and is cancelled independently', async ({ page }) => {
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
    await rife.uncheck()
    await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus3.gif')
    await rife.click()
    await expect.poll(() => requests).toBe(3)
    await engine(page, 'ABC 曲线').check()
    await expect(variant(page, '标准')).toBeVisible()
    await expect(variant(page, 'ABC 曲线')).toBeVisible()
    await expect(variant(page, 'RIFE 4.25')).toHaveCount(0)
    await engine(page, '标准').uncheck()
    await rife.uncheck()
    await expect(page.locator('a.download')).toHaveAttribute('download', 'slide-0-3-plus3.gif')
    await expect(engine(page, 'ABC 曲线')).toBeChecked()
    await rife.click()
    await expect.poll(() => requests).toBe(4)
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
  const rife = engine(page, 'RIFE 4.25')
  await slider.fill('2')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus2.gif')
  try {
    await rife.click()
    await expect.poll(() => requests).toBe(1)
    await engine(page, '标准').uncheck()
    await slider.fill('5')
    await slider.fill('6')
  } finally {
    release()
  }
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus6.gif')
  await expect(page.locator('.summary')).toContainText('10 帧')
  await expect(engine(page, '标准')).toBeChecked()
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await slider.fill('4')
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus4.gif')
  expect(requests).toBe(1)
  await rife.click()
  await expect.poll(() => requests).toBe(2)
  await expect(page.locator('.seam')).toContainText('已使用标准插帧')
  await page.locator('.pair').first().click()
  await expect(download).toHaveAttribute('download', 'slide-0-3-plus4.gif')
  await page.getByRole('button', { name: '重置' }).click()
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
  const preview = page.getByRole('img', { name: '循环 GIF 预览' })
  await expect(preview).toBeVisible()
  await page.getByLabel('播放进度').fill('5')
  await expect.poll(() => preview.evaluate(el =>
    el.getContext('2d').getImageData(0, 15, 64, 1).data.findIndex((v, i) => !(i % 4) && v === 255) / 4,
  )).toBe(16)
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
  await expect(page.getByLabel('播放进度')).toHaveCount(0)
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
