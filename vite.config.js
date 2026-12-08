import { defineConfig } from 'vite';

/**
 * onnxruntime-web references its 22 MB WASM file, so Vite copies it into
 * dist/. transformers.js never loads that copy: it points the runtime at the
 * matching file on jsDelivr (src/ai-worker.js, only for the optional AI lyrics).
 * Dropping the unused copy keeps the build and every deploy small.
 */
export function dropUnusedOrtWasm() {
  return {
    name: 'laserrave-drop-unused-ort-wasm',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm[^/]*\.wasm$/.test(name)) delete bundle[name];
      }
    },
  };
}

export default defineConfig({
  plugins: [dropUnusedOrtWasm()],
  server: {
    headers: {
      // Required for SharedArrayBuffer, which onnxruntime-web (used by the
      // AI song analysis worker) needs for its threaded WASM build.
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  build: {
    // Stale hashed assets from previous builds otherwise pile up in dist/ forever
    // (this directory had grown to 120 MB / 118 files).
    emptyOutDir: true,
    // three.js is ~600 kB on its own and changes only on dependency upgrades.
    // Splitting it out means editing app code no longer invalidates the browser
    // cache entry for the engine.
    // Vite 8 uses Rolldown, whose manualChunks only accepts the function form.
    rollupOptions: {
      // Second page: the phone remote (remote.html)
      input: {
        main: 'index.html',
        remote: 'remote.html',
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'three';
          return null;
        },
      },
    },
    // The vendor chunk is legitimately over the default 500 kB warning limit.
    chunkSizeWarningLimit: 800,
  },
});
