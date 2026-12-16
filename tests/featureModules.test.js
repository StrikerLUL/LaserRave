import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createFeatureRegistry, HOOKS } from '../src/FeatureRegistry.js';
import { evaluateChecks, openCount } from '../src/SetupChecks.js';
import { probeBridge } from '../src/features/setupChecklist.js';
import { readAppSource } from './appSource.js';

test('registry: loads in file order, call/first, isolates errors', () => {
    const errors = [];
    const reg = createFeatureRegistry({ onError: (id) => errors.push(id) });
    const seen = [];
    const ids = reg.load({
        './features/b.js': { init: () => ({ frame: n => seen.push('b' + n), transitionPlan: () => ({ mode: 'cut' }) }) },
        './features/a.js': { id: 'alpha', init: () => ({ frame: n => seen.push('a' + n), transitionPlan: () => null }) },
        './features/c.js': { init: () => { throw new Error('boom'); } },
        './features/d.js': { notAFeature: true },
        './features/e.js': { init: () => ({ frame: () => { throw new Error('x'); } }) },
    }, {});
    assert.deepEqual(ids, ['alpha', 'b', 'e']);
    reg.call('frame', 1);
    assert.deepEqual(seen, ['a1', 'b1']);
    assert.deepEqual(reg.first('transitionPlan'), { mode: 'cut' });
    assert.equal(reg.first('cameraSample', 0), null);
    assert.deepEqual(errors, ['c', 'e']);
});

test('every file in src/features exports init and only known hooks are used by main.js', () => {
    const files = readdirSync(new URL('../src/features/', import.meta.url)).filter(f => f.endsWith('.js'));
    assert.ok(files.length >= 2);
    for (const f of files) assert.match(readFileSync(new URL('../src/features/' + f, import.meta.url), 'utf8'), /export function init\(host\)/, f);
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    const used = [...readAppSource().matchAll(/features\.(?:call|first)\('([a-zA-Z]+)'/g)].map(m => m[1]);
    assert.ok(used.length >= 6);
    for (const h of used) assert.ok(h in HOOKS, `hook ${h} missing in HOOKS`);
    // the feature host must stay the last block of main.js
    assert.match(main.trimEnd(), /features\.load\(import\.meta\.glob\('\.\/features\/\*\.js', \{ eager: true \}\), appHost\);\nupdatePlaylistUI\(\);$/);
});

test('setup checklist: what is needed depends on what is switched on', () => {
    const base = { webgl2: true, songLoaded: false, midi: { supported: true, permission: 'prompt' }, webcodecs: true, indexedDB: true, bridge: { state: 'down' } };
    let c = evaluateChecks(base);
    assert.equal(c[0].id, 'song'); // open items first
    assert.equal(openCount(c), 1);
    assert.equal(c.find(x => x.id === 'bridge').status, 'optional');
    c = evaluateChecks({ ...base, songLoaded: true, dmxEnabled: true, linkEnabled: true });
    assert.equal(c.find(x => x.id === 'bridge').status, 'todo');
    assert.equal(c.find(x => x.id === 'bridge').cmd, 'npm run bridge -- --link');
    assert.equal(c.find(x => x.id === 'dmx').status, 'todo');
    c = evaluateChecks({ ...base, songLoaded: true, linkEnabled: true, bridge: { state: 'ok', link: true, linkModule: false } });
    const link = c.find(x => x.id === 'link');
    assert.equal(link.status, 'todo');
    assert.equal(link.cmd, 'npm install abletonlink');
    c = evaluateChecks({ ...base, songLoaded: true, linkEnabled: true, bridge: { state: 'ok', link: false } });
    assert.equal(c.find(x => x.id === 'link').cmd, 'npm run bridge -- --link');
    c = evaluateChecks({ ...base, songLoaded: true, midiNeeded: true, midi: { supported: false } });
    assert.equal(c.find(x => x.id === 'midi').status, 'unsupported');
    c = evaluateChecks({ ...base, webcodecs: false, remotes: 2, outputLatency: 0.25 });
    assert.equal(c.find(x => x.id === 'export').status, 'unsupported');
    assert.equal(c.find(x => x.id === 'remote').status, 'ok');
    assert.match(c.find(x => x.id === 'latency').detail, /250 ms/);
});

test('bridge probe sees the bridge and a missing Link module', async (t) => {
    if (typeof WebSocket === 'undefined') { t.skip('no WebSocket'); return; }
    const { startBridge } = await import('../bridge/artnet-bridge.mjs');
    const down = await probeBridge('ws://127.0.0.1:1', { timeoutMs: 500 });
    assert.equal(down.state, 'down');
    const plain = await startBridge({ ws: 0, host: '127.0.0.1', port: 9, quiet: true });
    const r1 = await probeBridge(`ws://127.0.0.1:${plain.port}`);
    assert.equal(r1.state, 'ok'); assert.equal(r1.link, false);
    await plain.close();
    const failing = function () { throw new Error('no native module'); };
    const withLink = await startBridge({ ws: 0, host: '127.0.0.1', port: 9, quiet: true, link: true, linkModule: failing });
    const r2 = await probeBridge(`ws://127.0.0.1:${withLink.port}`);
    assert.equal(r2.state, 'ok'); assert.equal(r2.link, true); assert.equal(r2.linkModule, false);
    await withLink.close();
});
