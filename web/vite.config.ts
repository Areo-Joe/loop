import { defineConfig } from 'vite'
import solid from '@solidjs/vite-plugin'

export default defineConfig({
  base: './',
  plugins: [solid()],
  build: { target: 'es2022', license: { fileName: 'notices/packages.md' } },
  worker: { format: 'es' },
})
