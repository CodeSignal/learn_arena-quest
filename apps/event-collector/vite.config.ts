import { defineConfig } from 'vite';

// The service is built into one file with everything it imports, so the
// image that runs it needs no node_modules.
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    target: 'node26',
    minify: false,
  },
  ssr: {
    noExternal: true,
  },
});
