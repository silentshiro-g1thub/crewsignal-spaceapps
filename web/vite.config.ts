import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function crewSignalServiceWorkerPlugin(): Plugin {
  return {
    name: 'crewsignal-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const precachePaths = new Set<string>(['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png']);
      for (const fileName of Object.keys(bundle)) {
        if (fileName === 'sw.js' || fileName.endsWith('.map')) continue;
        precachePaths.add(`./${fileName.replace(/^\.\//, '')}`);
      }
      const swChunk = bundle['sw.js'];
      if (swChunk && swChunk.type === 'chunk') {
        swChunk.code = swChunk.code.replace(
          /(['"`])__CREWSIGNAL_PRECACHE_MANIFEST__\1/g,
          JSON.stringify([...precachePaths]),
        );
      }
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? '/',
  plugins: [react(), crewSignalServiceWorkerPlugin()],
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
  },
  preview: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: 'index.html',
        sw: 'src/sw.ts',
      },
      output: {
        entryFileNames: (chunkInfo) =>
          chunkInfo.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
