import test from 'node:test';
import assert from 'node:assert/strict';
import { collectHalos, flareOf } from '../src/FixtureHalos.js';

const cam = { x: 0, y: 0, z: 20 };
const lamp = (x, dir, o = {}) => ({ pos: { x, y: 0, z: 0 }, dir, color: { r: 1, g: 0.2, b: 0.2 }, isLaser: false, ...o });

test('a lamp that looks into the camera flares, one that looks away only glows', () => {
    const out = [];
    assert.equal(collectHalos([lamp(0, { x: 0, y: 0, z: 1 }), lamp(5, { x: 0, y: -1, z: 0 })], cam, {}, out), 2);
    assert.ok(out[0].flare > 0.9 && out[0].size > out[1].size);
    assert.equal(out[1].flare, 0);
    assert.ok(out[1].r > 0.2);
});

test('all beams of one laser make one halo', () => {
    const beams = [0, 1, 2, 3].map(i => lamp(2, { x: i * 0.1, y: 0, z: 1 }, { isLaser: true }));
    assert.equal(collectHalos(beams, cam), 1);
});

test('dark lamps have no halo, the limit holds', () => {
    const dark = lamp(0, null, { color: { r: 0.01, g: 0, b: 0 } });
    const lit = Array.from({ length: 9 }, (_, i) => lamp(i, null));
    assert.equal(collectHalos([dark, ...lit, dark], cam), 9);
    assert.equal(collectHalos(lit, cam, { max: 4 }), 4);
});

test('a laser flares only in a narrow angle', () => {
    assert.equal(flareOf(0.99, true), 0);
    assert.ok(flareOf(0.99, false) > 0.5);
});
