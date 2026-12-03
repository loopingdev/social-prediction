import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import { defineConfig } from 'vite';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });

const apiBase = process.env.API_BASE_URL || 'http://localhost:3001';
const apiKey =
  process.env.API_INTERNAL_KEY || 'dev-internal-adapter-key-change-me';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: apiBase,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
        headers: {
          'x-api-key': apiKey,
        },
      },
    },
  },
});
