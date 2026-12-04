import { defineConfig } from 'vite';

// `pnpm dev` serves the game on port 3000 and reloads it when a file is saved.
export default defineConfig({
  server: {
    host: true,
    port: 3000,
    strictPort: true,
    // A hosted sandbox reaches the dev server through its own host name.
    allowedHosts: true,
  },
});
