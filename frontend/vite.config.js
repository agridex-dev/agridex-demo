import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // The backend's own settings (backend/.env.local) decide its port, so the proxy always matches.
  const backend = loadEnv(mode, fileURLToPath(new URL('../backend', import.meta.url)), '')
  return {
    plugins: [react()],
    server: {
      port: 5174, // agridex-edge uses 5173; both can run side by side
      host: true, // reachable from a phone or tablet on the same network
      // Dev only: forward /api (including the /api/stream push) to the demo backend.
      proxy: {
        '/api': `http://localhost:${backend.PORT || 3002}`,
      },
    },
  }
})
