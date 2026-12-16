import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readAppSource } from './appSource.js';

test('pyro update runs after the audio values of the frame are known', () => {
    const src = readAppSource();
    const expose = src.search(/_pyroIsPeak = \((appState\.)?playing/);
    const update = src.indexOf('// ── Pyrotechnik update ──');
    assert.ok(expose > 0 && update > 0);
    assert.ok(update > expose, 'pyro must read _pyroKick/_pyroIsPeak after they are set');
    // no sound before the first click must not crash update()
    assert.match(src, /isPeak && kick > 0\.8 && this\.sound && this\.sound\.context/);
});

test('pyro worker fires on a peak and works without SharedArrayBuffer', async () => {
    const posted = [];
    globalThis.self = { postMessage: m => posted.push(m) };
    await import('../src/pyro-worker.js?test=' + Date.now());
    const onmessage = globalThis.self.onmessage;
    assert.equal(typeof onmessage, 'function');
    onmessage({ data: { type: 'init', id: 1, config: { x: 0, y: 0, z: -12, type: 'flame', maxParticles: 300, emitDir: { x: 0, y: 1, z: 0 }, spread: 0.2, shared: false } } });
    const quiet = { dt: 1 / 60, globalT: 0, energy: 0.1, bass: 0.1, mid: 0.1, high: 0.1, kick: 0, windX: 0, windY: 0, pyroIntensity: 1, isPeak: false };
    onmessage({ data: { type: 'update', id: 1, data: quiet } });
    let last = posted.at(-1);
    assert.equal(last.type, 'updated');
    assert.ok(last.arrays, 'copies are sent back when memory is not shared');
    assert.equal(last.arrays.size.reduce((a, b) => a + b, 0), 0, 'nothing burns without music');
    const peak = { ...quiet, energy: 0.9, bass: 0.9, kick: 1, isPeak: true };
    for (let i = 0; i < 10; i++) onmessage({ data: { type: 'update', id: 1, data: { ...peak, globalT: i / 60 } } });
    last = posted.at(-1);
    assert.ok(last.burstIntensity > 0.5);
    assert.ok(last.arrays.size.some(v => v > 0), 'flames are emitted on a peak');
    delete globalThis.self;
});
