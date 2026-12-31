import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// The browser tests open the built site (`npm run build` first) with the Chrome of this machine.
const port = 8799;

// Chrome does not start when it cannot write its settings, as in a sandbox with a read-only home.
const settings = mkdtempSync(join(tmpdir(), 'gradina-chrome-'));

// A folder of its own, so that the tests never open the garden of whoever runs them.
const data = mkdtempSync(join(tmpdir(), 'gradina-data-'));

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    channel: 'chrome',
    locale: 'bg-BG',
    launchOptions: {
      env: { ...process.env, XDG_CONFIG_HOME: settings, XDG_CACHE_HOME: settings },
    },
  },
  webServer: {
    command: 'node server/cli.ts import samples/garden.json && node server/main.ts',
    // Without a place the server asks nobody for the weather. The one of whoever runs the tests would
    // come through otherwise, because Playwright adds these to its own environment.
    env: { GRADINA_PORT: String(port), GRADINA_DATA: data, GRADINA_PLACE: '' },
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
  },
});
