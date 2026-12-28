import test from 'node:test';
import assert from 'node:assert/strict';
import { fitRect, logoRect, mediaAt, mediaKind, LOGO_PLACES } from '../src/LedMedia.js';
import { createFeatureRegistry } from '../src/FeatureRegistry.js';
import { ledCueAt } from '../src/Cues.js';

test('files: pictures and videos, also without a type', () => {
    assert.equal(mediaKind({ type: 'image/png', name: 'a' }), 'image');
    assert.equal(mediaKind({ type: '', name: 'Clip.MOV' }), 'video');
    assert.equal(mediaKind({ type: 'application/pdf', name: 'a.pdf' }), null);
});

test('cover fills the wall, contain shows the whole picture', () => {
    const c = fitRect(100, 100, 512, 256, 'cover');
    assert.deepEqual([c.w, c.h, c.x, c.y], [512, 512, 0, -128]);
    const k = fitRect(100, 100, 512, 256, 'contain');
    assert.deepEqual([k.w, k.h, k.x, k.y], [256, 256, 128, 0]);
});

test('pictures change every 8 bars, videos stay 16', () => {
    const kinds = ['image', 'video', 'image'];
    assert.equal(mediaAt(kinds, 0), 0);
    assert.equal(mediaAt(kinds, 31.9), 0);
    assert.equal(mediaAt(kinds, 32), 1);
    assert.equal(mediaAt(kinds, 95.9), 1);
    assert.equal(mediaAt(kinds, 96), 2);
    assert.equal(mediaAt(kinds, 128), 0);
    assert.equal(mediaAt([], 5), -1);
});

test('the logo stays on the wall at every place and size', () => {
    for (const place of Object.keys(LOGO_PLACES)) for (const size of [0.4, 1, 1.5]) for (const [w, h] of [[800, 100], [100, 400]]) {
        const r = logoRect(w, h, 512, 256, place, size, 1);
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 512 && r.y + r.h <= 256, `${place} ${size}`);
        assert.ok(Math.abs(r.w / r.h - w / h) < 0.01);
    }
});

test('an LED cue can call the own pictures', () => {
    assert.equal(ledCueAt([{ time: 1, action: 'led', value: 'eigene' }], 2), 'eigene');
});

test('registry: wait() waits for promises, an error does not stop it', async () => {
    const errors = [], done = [];
    const reg = createFeatureRegistry({ onError: id => errors.push(id) });
    reg.load({
        './a.js': { init: () => ({ x: () => new Promise(r => setTimeout(() => { done.push('a'); r(); }, 5)) }) },
        './b.js': { init: () => ({ x: () => { throw new Error('b'); } }) },
        './c.js': { init: () => ({ x: async () => { throw new Error('c'); } }) },
    }, {});
    await reg.wait('x');
    assert.deepEqual(done, ['a']);
    assert.deepEqual(errors.sort(), ['b', 'c']);
});
