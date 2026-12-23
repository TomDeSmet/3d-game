import { defineConfig } from 'vite';

import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  // expose on the LAN so phones can test touch dragging
  server: { host: true },

  build: {
    chunkSizeWarningLimit: 800, // three.js alone is ~540 kB minified (~135 kB gzipped)
  },

  plugins: [cloudflare()]
});
