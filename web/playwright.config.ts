import { defineConfig } from '@playwright/test'

const local = 'http://127.0.0.1:4199/'
export default defineConfig({
  testDir: './tests',
  use: { baseURL: process.env.LOOP_URL || local },
  expect: { timeout: 10000 },
  webServer: process.env.LOOP_URL
    ? undefined
    : {
        command: 'npm run preview -- --host 127.0.0.1 --port 4199 --strictPort',
        url: local,
        reuseExistingServer: !process.env.CI,
      },
})
