import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import './art.mjs'

const root = new URL('../../', import.meta.url)
execFileSync('moon', ['build', '--target', 'wasm', '--release', 'web/engine'], {
  cwd: root,
  stdio: 'inherit',
})
const generated = new URL('web/src/generated/', root)
mkdirSync(generated, { recursive: true })
copyFileSync(
  new URL('_build/wasm/release/build/web/engine/engine.wasm', root),
  new URL('engine.wasm', generated),
)

const notices = new URL('web/public/notices/', root)
mkdirSync(notices, { recursive: true })
copyFileSync(new URL('LICENSE', root), new URL('loop.txt', notices))
const core = join(process.env.MOON_HOME || join(homedir(), '.moon'), 'lib', 'core')
for (const file of ['LICENSE', 'NOTICE']) {
  copyFileSync(join(core, file), new URL('core-' + file + '.txt', notices))
  copyFileSync(
    new URL('.mooncakes/bobzhang/images/' + file, root),
    new URL('images-' + file + '.txt', notices),
  )
}
