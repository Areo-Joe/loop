// Pin the dynamic-size, seven-channel v2 exports. Only the two verified
// ONNX files and their license belong in the public directory.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const hashes = {
  '4.25': [
    '172fe975c1775134bb87108e4ec6d1a89e861cc5d3be2ac23bf08afe5ed626b8',
    '65c57a5e4abb17ad67faf35054291ac53affab0506d509d2e66698f6ecd75584',
  ],
  '4.26': [
    'dfdabd84a2a3db773f87604b8cc255e94a6a72f13550d910ccd3b4ee2606cd4f',
    'af25762dfec02a4bbb949decea63988b01fa56c46c0ff9dc66ac8e2f12cbb661',
  ],
}
const sha = (data) => createHash('sha256').update(data).digest('hex')
const base = 'https://github.com/AmusementClub/vs-mlrt/releases/download/external-models/'
for (const [version, [archiveHash, modelHash]] of Object.entries(hashes)) {
  const name = 'rife_v' + version
  const target = new URL('../public/models/' + name + '.onnx', import.meta.url)
  if (existsSync(target) && sha(readFileSync(target)) === modelHash) continue
  const dir = mkdtempSync(join(tmpdir(), 'loop-rife-'))
  try {
    const archive = join(dir, name + '.7z')
    execFileSync('curl', ['-fsSL', '--retry', '2', base + name + '.7z', '-o', archive])
    if (sha(readFileSync(archive)) !== archiveHash) throw Error(name + ' archive hash mismatch')
    const member = 'rife_v2/' + name + '.onnx'
    const [tool, ...args] = process.platform === 'linux'
      ? ['7z', 'x', '-so', archive, member]
      : ['tar', '-xOf', archive, member]
    const bytes = execFileSync(tool, args, { maxBuffer: 24 * 1024 * 1024 })
    if (sha(bytes) !== modelHash) throw Error(name + ' model hash mismatch')
    writeFileSync(target, bytes)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
