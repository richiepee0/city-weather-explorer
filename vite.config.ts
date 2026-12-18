import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

// Disable the optional inspector listener; the app's local Worker still runs normally.
export default defineConfig({
  plugins: [react(), cloudflare({ viteEnvironment: { name: 'worker' }, inspectorPort: false })],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
