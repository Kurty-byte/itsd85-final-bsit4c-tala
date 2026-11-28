import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { '/api': { target: 'http://localhost:3000', ws: true, changeOrigin: true } },
    allowedHosts: ['backlash-handlebar-scheme.ngrok-free.dev', '.ngrok-free.dev', '.ngrok-free.app', '.trycloudflare.com'],
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
})
