import type { Plugin } from 'vite'
import { env } from 'node:process'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { createSnapshotRoutes } from './src/server/service.js'

function dashboardDev(): Plugin {
  let renderIndex: ((html: string) => string) | undefined
  return {
    name: 'magpie-dashboard-dev',
    apply: 'serve',
    configureServer(server) {
      const routes = createSnapshotRoutes(env.MAGPIE_ADDR || '127.0.0.1:3425')
      renderIndex = routes.renderIndex
      server.middlewares.use((req, res, next) => {
        const address = server.httpServer?.address()
        if (!req.url?.startsWith('/snapshot/') || !address || typeof address === 'string')
          return next()
        void routes.handle(req, res, `127.0.0.1:${address.port}`)
      })
    },
    transformIndexHtml(html) {
      return renderIndex?.(html)
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [
    vue(),
    dashboardDev(),
  ],
  server: { host: '127.0.0.1' },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: { modulePreload: false },
})
