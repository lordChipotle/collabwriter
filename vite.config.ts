import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// In development the Node server runs on :3001 and Vite proxies API and
// WebSocket traffic to it, so the browser only ever talks to one origin.
const backend = process.env.BACKEND_URL || 'http://localhost:3001'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
