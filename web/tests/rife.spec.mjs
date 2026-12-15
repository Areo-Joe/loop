import { expect, test } from '@playwright/test'
import { Tensor } from 'onnxruntime-web'
import { interpolate } from '../src/rife.ts'

test('both RIFE hosts use the original RGB endpoints at each requested time', async () => {
  const pair = Uint8Array.of(255, 0, 0, 0, 0, 255, 0, 255, 0, 255, 255, 255)
  const times = []
  const session = {
    async run({ input }) {
      expect(input.dims).toEqual([1, 7, 1, 2])
      expect([...input.data.slice(0, 12)]).toEqual([1, 0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1])
      const time = input.data[12]
      expect(input.data[13]).toEqual(time)
      times.push(time)
      return { output: new Tensor('float32', [time, 0, 0, 1, 1, 0], [1, 3, 1, 2]) }
    },
  }
  const rgb = await interpolate(session, Tensor, pair, 2, 1, 4)
  expect(times).toEqual([0.2, 0.4, 0.6, 0.8].map(Math.fround))
  expect([...rgb]).toEqual([51, 102, 153, 204].flatMap(r => [r, 0, 255, 0, 255, 0]))
})

test('reject a corrupted frame before handing pixels to the GIF encoder', async () => {
  const session = {
    async run() {
      return { output: new Tensor('float32', [0, NaN, 0], [1, 3, 1, 1]) }
    },
  }
  await expect(interpolate(session, Tensor, new Uint8Array(6), 1, 1, 1)).rejects.toThrow('Invalid RIFE pixel')
})

test('a changed frame count stops after the running frame and releases both tensors', async () => {
  let runs = 0, input, output
  const session = {
    async run(feeds) {
      runs++
      input = feeds.input
      output = new Tensor('float32', [0, 0, 0], [1, 3, 1, 1])
      return { output }
    },
  }
  const result = await interpolate(session, Tensor, new Uint8Array(6), 1, 1, 8, () => runs > 0)
  expect(result).toBeUndefined()
  expect(runs).toBe(1)
  expect(() => input.data).toThrow()
  expect(() => output.data).toThrow()
})
