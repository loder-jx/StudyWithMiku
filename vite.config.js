import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { unlink } from 'node:fs/promises'
import { resolve } from 'node:path'

// Keep the source videos in public/, but use the original site's URLs at runtime.
// Remove only these exact copied files before Workbox scans the build output.
const externalBackgrounds = {
  name: 'external-backgrounds',
  apply: 'build',
  async writeBundle(options) {
    if (!options.dir) return
    await Promise.all(['1.mp4', '2.mp4', '3.mp4'].map(async name => {
      try { await unlink(resolve(options.dir, name)) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }))
  },
}
export default defineConfig({
  plugins: [vue(), externalBackgrounds, VitePWA({
    registerType: 'prompt',
    includeAssets: ['favicon.svg'],
    manifest: { name: 'Study With Miku · 私人自习室', short_name: '一起自习', theme_color: '#182923', background_color: '#101b1a', display: 'standalone', start_url: '/', icons: [{ src: '/web-app-manifest-192x192.png', sizes: '192x192', type: 'image/png' }, { src: '/web-app-manifest-512x512.png', sizes: '512x512', type: 'image/png' }] },
    workbox: {
      globPatterns: ['**/*.{js,css,html,ico,svg}'],
      globIgnores: ['**/sticker/**'],
      maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
      cleanupOutdatedCaches: true,
      navigateFallbackDenylist: [/^\/api\//],
      runtimeCaching: [
        { urlPattern: ({ url }) => url.origin === 'https://study.mikumod.com' && /^\/[123]\.mp4$/.test(url.pathname), handler: 'NetworkOnly' },
        { urlPattern: /\.(mp3|mp4)$/, handler: 'CacheFirst', options: { cacheName: 'study-media-v1', rangeRequests: true, cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 2, maxAgeSeconds: 7 * 86400, purgeOnQuotaError: true } } },
      ],
    },
  })],
  server: { port: 3000, proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true } } },
  build: { outDir: 'dist' },
})
