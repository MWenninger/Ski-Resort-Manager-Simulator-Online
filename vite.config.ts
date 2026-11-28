import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative Pfade: die gebaute Seite läuft unter jedem Unterpfad (GitHub Pages: https://<name>.github.io/Ski-Sim/) und lokal.
  base: './',
  server: { port: 5173, strictPort: true },
  // Three.js liegt in einem eigenen Chunk (besseres Caching bei Updates); die Warnschwelle bleibt knapp über dessen Größe.
  build: {
    chunkSizeWarningLimit: 650,
    rolldownOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three/')) return 'three';
          return undefined;
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Eine Bergerzeugung dauert rund 0,6 s; Tests mit mehreren Seeds laufen bei voller Last länger als die üblichen 5 s.
    testTimeout: 20_000,
  },
});
