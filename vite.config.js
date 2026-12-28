import { createServer } from 'node:http';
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

/**
 * Spotify sends its login back to 127.0.0.1 only ("localhost" is refused, see
 * src/SpotifyAuth.js). On some computers "localhost" means just the IPv6
 * address ::1, and nothing answers on 127.0.0.1. Then this small extra server
 * passes the login on to localhost; it serves nothing else.
 */
export function spotifyLoopback() {
  const attach = server => {
    const main = server.httpServer;
    if (!main) return;
    main.once('listening', () => {
      const { address, port } = main.address() || {};
      if (address !== '::1') return;
      const extra = createServer((req, res) => {
        if (!/^\/(?:[^?]*\/)?spotify-callback\.html(?:\?|$)/.test(req.url || '') || req.url.startsWith('//')) { res.writeHead(404).end(); return; }
        res.writeHead(302, { Location: `http://localhost:${port}${req.url}`, 'Cache-Control': 'no-store' }).end();
      });
      extra.on('error', () => {}); // port taken: only the Spotify login is affected
      extra.listen(port, '127.0.0.1');
      extra.unref();
      main.once('close', () => extra.close());
    });
  };
  return { name: 'laserrave-spotify-loopback', configureServer: attach, configurePreviewServer: attach };
}

export default defineConfig({
  plugins: [dropUnusedOrtWasm(), spotifyLoopback()],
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
