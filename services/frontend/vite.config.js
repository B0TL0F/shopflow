import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // "npm run dev" sends API calls to the Docker Compose gateway.
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
