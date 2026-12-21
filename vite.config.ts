import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base keeps the build usable from any sub-path (static hosting)
// and from the file-based origin a Capacitor shell serves.
export default defineConfig({
  base: './',
  plugins: [
    preact(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['fonts/*.woff2', 'icons/*'],
      // The privacy page is its own document: the app shell must not be served in its place.
      workbox: { globPatterns: ['**/*.{js,css,html,woff2,svg,png}'], navigateFallbackDenylist: [/privacy\.html$/] },
      manifest: {
        name: 'واسطي | WASITI',
        short_name: 'واسطي',
        description: 'فنّ عريق بأدوات المستقبل. تطبيق رسم رقمي احترافي يعمل دون اتصال، بدعم كامل للقلم.',
        lang: 'ar',
        dir: 'rtl',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        scope: './',
        background_color: '#16171b',
        theme_color: '#16171b',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
