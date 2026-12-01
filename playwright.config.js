import { defineConfig } from '@playwright/test'
import os from 'node:os'
import path from 'node:path'
export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: 'http://localhost:3000',
    channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium'),
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream=fps=30', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'] },
    screenshot: 'only-on-failure',
  },
  webServer: [
    { command: 'node server/index.js', url: 'http://127.0.0.1:8787/api/health', reuseExistingServer: false, env: { HOST: '127.0.0.1', PORT: '8787', ADMIN_SECRET: 'test-only-admin-secret-not-for-production-32', ALLOWED_ORIGINS: 'http://localhost:3000', ROOM_STATE_FILE: path.join(os.tmpdir(), `miku-e2e-${Date.now()}`, 'room.json'), TURN_SECRET: '', TURN_URLS: '', RELAY_STATUS_URL: '' } },
    { command: 'npm run dev -- --host 127.0.0.1', url: 'http://localhost:3000', reuseExistingServer: false },
  ],
})
