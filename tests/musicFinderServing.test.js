import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { spotifyLoopback } from '../vite.config.js';

const freePort = async () => {
    const s = createServer().listen(0, '127.0.0.1');
    await once(s, 'listening');
    const { port } = s.address();
    s.close();
    await once(s, 'close');
    return port;
};

/** A dev server that says it listens on `address` (IPv6 is missing on some test machines). */
const fakeServer = (address, port) => Object.assign(new EventEmitter(), { address: () => ({ address, port }) });
const get = async (port, path) => {
    for (let i = 0; ; i++) {
        try { return await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' }); }
        catch (e) { if (i > 20) throw e; await new Promise(r => setTimeout(r, 20)); }
    }
};

test('dev server only on ::1: the Spotify login on 127.0.0.1 is passed on to localhost', async () => {
    const port = await freePort();
    const main = fakeServer('::1', port);
    spotifyLoopback().configureServer({ httpServer: main });
    main.emit('listening');
    const res = await get(port, '/spotify-callback.html?code=a&state=b.l');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), `http://localhost:${port}/spotify-callback.html?code=a&state=b.l`);
    assert.equal((await get(port, '/index.html')).status, 404);
    assert.equal((await get(port, '//example.com/spotify-callback.html')).status, 404);
    main.emit('close');
});

test('dev server already on 127.0.0.1: no extra server', async () => {
    const port = await freePort();
    const main = fakeServer('127.0.0.1', port);
    spotifyLoopback().configurePreviewServer({ httpServer: main });
    main.emit('listening');
    await new Promise(r => setTimeout(r, 50));
    await assert.rejects(fetch(`http://127.0.0.1:${port}/spotify-callback.html`));
});

test('service worker: only the app itself becomes the offline page, the login answer is left alone', async () => {
    const stored = [];
    const on = {};
    const self = { location: { origin: 'http://localhost:4173' }, addEventListener: (n, f) => { on[n] = f; }, clients: {} };
    vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
        self, URL, Response, console,
        fetch: async r => new Response(`page ${r.url}`),
        caches: { open: async () => ({ put: async (k, res) => { stored.push([k, await res.text()]); } }), match: async () => null },
    });
    const visit = async path => {
        let answer = null;
        on.fetch({ request: { method: 'GET', mode: 'navigate', headers: new Headers(), url: `http://localhost:4173${path}` }, respondWith: p => { answer = p; } });
        await answer;
        await new Promise(r => setTimeout(r, 5));
        return !!answer;
    };
    assert.equal(await visit('/remote.html?room=x'), true);
    assert.equal(await visit('/spotify-callback.html?code=a'), false);
    assert.deepEqual(stored, []);
    assert.equal(await visit('/'), true);
    assert.deepEqual(stored, [['./index.html', 'page http://localhost:4173/']]);
});
