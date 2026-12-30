import { defineConfig } from '@playwright/test';

// The browser tests open the built site (`npm run build` first) with the Chrome of this machine.
const port = 8799;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, channel: 'chrome', locale: 'bg-BG' },
  webServer: {
    command: 'node server/main.ts',
    env: { GRADINA_PORT: String(port) },
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
  },
});
