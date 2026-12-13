import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, API and Socket.io calls are proxied to the local server on port 3000,
// so the browser code can always use same-origin URLs (VITE_API_URL stays empty).
export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // reachable from a phone on the same Wi-Fi
    proxy: {
      '/api': 'http://localhost:3000',
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
});
