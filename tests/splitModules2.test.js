import test from 'node:test';
import assert from 'node:assert/strict';
import { headFrameParams, headSectionIntensity, stepHead, headOpacity, headHue } from '../src/MovingHeads.js';
import { pickVideoCodec, progressText } from '../src/VideoExport.js';

test('moving head springs settle inside the tilt limits', () => {
    const hs = { pan: 0, panVel: 0, tilt: Math.PI * 0.28, tiltVel: 0, adsrState: 0 };
    for (let f = 0; f < 600; f++) {
        const p = headFrameParams({ tAnim: f / 60, energy: 0.6, vocals: 0.4, drums: 0.5, buildUp: 0.2, isPeakDrop: false, mhSpeed: 1 });
        stepHead(hs, 3, p, 0.5, 0.6, f % 30 === 0);
        assert.ok(Number.isFinite(hs.pan) && Number.isFinite(hs.tilt));
    }
    assert.ok(hs.tilt > -0.2 && hs.tilt < 1.4, `tilt ${hs.tilt}`);
    assert.ok(Math.abs(hs.pan) < Math.PI * 3);
});

test('peak drops sweep wider and faster', () => {
    const calm = headFrameParams({ tAnim: 10, energy: 0.5, vocals: 0, drums: 0, buildUp: 0, isPeakDrop: false });
    const peak = headFrameParams({ tAnim: 10, energy: 0.5, vocals: 0, drums: 0, buildUp: 0, isPeakDrop: true });
    assert.ok(peak.sweepAmp > calm.sweepAmp);
    assert.ok(peak.pTime > calm.pTime);
});

test('head brightness follows section, transients and studio mode', () => {
    assert.equal(headSectionIntensity({ type: 'intro' }, 1), 0.01);
    assert.equal(headSectionIntensity({ type: 'drop' }, 1), 1.5);
    assert.equal(headSectionIntensity(null, 0.8), 0.8);
    const hs = { adsrState: 0 };
    const quiet = headOpacity(hs, { playing: true, isSilent: false, vocals: 0, drums: 0, flashDecay: 0, intensity: 1, studio: false });
    assert.equal(quiet, 0);
    assert.equal(headOpacity(hs, { playing: true, isSilent: false, vocals: 0, drums: 0, flashDecay: 0, intensity: 1, studio: true }), 0.6);
    assert.equal(headOpacity(hs, { playing: false, isSilent: true, vocals: 0, drums: 0, flashDecay: 0, intensity: 1, studio: false }), 0.6);
    const h = headHue(2, 0, 0, []);
    assert.ok(h >= 0 && h < 360);
});

test('export picks the first codec the browser supports', async () => {
    const seen = [];
    const codec = await pickVideoCodec(async c => { seen.push(c); return c === 'vp8'; }, { width: 3840, height: 2160, fps: 60 });
    assert.equal(codec, 'vp8');
    assert.deepEqual(seen, ['vp9', 'vp8']);
    assert.equal(await pickVideoCodec(async () => { throw new Error('x'); }, { width: 1, height: 1, fps: 1 }), null);
    const p = progressText(99, 1000, 10);
    assert.equal(p.status, 'Rendern: 99 / 1000 Bilder');
    assert.equal(p.eta, 'noch ca. 1:30');
});
