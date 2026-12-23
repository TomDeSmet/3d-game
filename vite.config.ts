import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true }, // expose on the LAN so phones can test touch dragging
  build: {
    chunkSizeWarningLimit: 800, // three.js alone is ~540 kB minified (~135 kB gzipped)
  },
});
