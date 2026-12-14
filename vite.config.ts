import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: ['three-gpu-pathtracer', 'three-mesh-bvh', 'three/examples/jsm/loaders/FBXLoader.js', 'three/examples/jsm/loaders/GLTFLoader.js'],
  },
  base: process.env.VITE_BASE_PATH ?? '/',
  build: {
    rollupOptions: {
      output: { manualChunks: (id) => (id.includes('/node_modules/three/') ? 'three' : undefined) },
    },
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
