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

test('threshold, sorting, pagination, no matches, reset and replacement', async ({ page }) => {
  const input = page.locator('input[type=file]')
  await input.setInputFiles(gif())
  await expect(page.locator('select')).toHaveValue('gap')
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
