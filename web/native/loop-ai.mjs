#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as ort from 'onnxruntime-node'
import { interpolate } from '../src/rife.ts'

// stdin and stdout contain only packed RGB. Never pass a source file path.
const [width, height, count] = process.argv.slice(2).map(Number)
const version = process.env.LOOP_RIFE_VERSION || '4.25'
if (![width, height, count].every(n => Number.isSafeInteger(n) && n > 0)
    || count > 8 || width * height > 1048576 || width > 2048 || height > 2048
    || !['4.25', '4.26'].includes(version)) {
  throw Error('Invalid frame dimensions, count or model version')
}
const pair = readFileSync(0)
if (pair.length !== width * height * 6) throw Error('Invalid frame pair')
const model = fileURLToPath(new URL('../public/models/rife_v' + version + '.onnx', import.meta.url))
const session = await ort.InferenceSession.create(model, { executionProviders: ['webgpu', 'cpu'] })
try {
  process.stdout.write(await interpolate(session, ort.Tensor, pair, width, height, count))
} finally {
  await session.release()
}
