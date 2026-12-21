import { defineConfig } from '@playwright/test';

/**
 * Browser checks of the built app with real touch events. WebGL runs on the
 * software rasteriser so the checks work on machines without a GPU.
 */
export default defineConfig({
  testDir: 'e2e',
  // Software rendering is slow; a real device needs a fraction of this.
  timeout: 240_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    viewport: { width: 800, height: 900 },
    hasTouch: true,
    screenshot: 'only-on-failure',
    deviceScaleFactor: 1,
    channel: process.env.E2E_CHANNEL || 'chromium',
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
