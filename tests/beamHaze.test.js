import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HAZE_REF, beamThickness, coreLevel, haloLevel } from '../src/BeamHaze.js';
import { nextAutoLod, tierSettings } from '../src/Performance.js';
import { laserVertexShader, laserFragmentShader } from '../src/shaders/laserShaders.js';

test('more haze: brighter beams, no haze: only a trace', () => {
    for (const f of [coreLevel, haloLevel]) {
        let last = -1;
        for (let h = 0; h <= 1.001; h += 0.05) { assert.ok(f(h) >= last, `${f.name} at ${h}`); last = f(h); }
    }
    assert.ok(coreLevel(0) < 0.1 * coreLevel(HAZE_REF) + 1e-9);
    assert.equal(haloLevel(0), 0);
});

test('a missing or wild value does not break the beams', () => {
    assert.equal(coreLevel(undefined), coreLevel(HAZE_REF));
    assert.equal(coreLevel(7), coreLevel(1));
    assert.equal(beamThickness(NaN), 1);
    assert.equal(beamThickness(99), 5);
});

test('the beam shaders read haze and thickness', () => {
    for (const u of ['uHaze', 'uThickness', 'uHalo']) assert.match(laserVertexShader, new RegExp(`uniform float ${u}`));
    assert.match(laserFragmentShader, /fogClouds\(vWorld\)/);
});

test('weak machines get even haze', () => {
    assert.equal(tierSettings('low').fogClouds, false);
    assert.equal(tierSettings('auto', 1, 2).fogClouds, false);
    assert.equal(tierSettings('high').fogClouds, true);
});

test('"Automatisch" goes one step further down on a very slow machine and comes back', () => {
    let lod = 0;
    for (let i = 0; i < 6; i++) lod = nextAutoLod(lod, 30);
    assert.equal(lod, 2, '30 fps: no blur glow lost');
    lod = nextAutoLod(lod, 15);
    assert.equal(lod, 3);
    const st = tierSettings('auto', 2, lod);
    assert.deepEqual([st.lod, st.pixelRatio, st.bloom, st.halos, st.fixed], [2, 0.75, false, false, false]);
    assert.equal(nextAutoLod(lod, 60), 2);
    assert.equal(nextAutoLod(1, 45), 1);
    assert.equal(tierSettings('low').halos, false);
});
