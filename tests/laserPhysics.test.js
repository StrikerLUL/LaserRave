import test from 'node:test';
import assert from 'node:assert/strict';
import { maxDownTilt, clampTiltAboveCrowd, peakJitter, glide, smoothAudio } from '../src/LaserPhysics.js';
import { checkShowRealism, realismReport } from '../src/ShowRealism.js';
import { POOLS } from '../src/ShowGenerator.js';
import { GENRES } from '../src/ShowGenres.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { poseRank, layerGate } from '../src/LaserLayers.js';

const DEG = Math.PI / 180;

test('beams stay above the audience: never below 3 m within 40 m', () => {
    for (const h of [7.5, 11, 14, 18]) {
        const lim = maxDownTilt(h);
        assert.ok(Math.abs(h - 40 * Math.tan(lim) - 3) < 1e-9);
        for (let deg = -60; deg <= 80; deg += 0.5) {
            const t = clampTiltAboveCrowd(deg * DEG, lim);
            assert.ok(t <= lim + 1e-12, `${h} m, ${deg}°`);
            // beams pointing up or well above the limit are untouched
            if (deg * DEG < lim - 0.13) assert.equal(t, deg * DEG);
        }
        // monotonic: a steeper aim never ends up higher than a flatter one
        let prev = -Infinity;
        for (let deg = -10; deg <= 80; deg += 1) { const t = clampTiltAboveCrowd(deg * DEG, lim); assert.ok(t >= prev); prev = t; }
    }
    assert.equal(maxDownTilt(2), 0);
});

test('peak-drop shake only exists for the old behaviour', () => {
    const ctx = { tAnim: 3, energy: 0.95, isPeakDrop: true, kick: 1 };
    assert.deepEqual(peakJitter(ctx, 4, false), { pan: 0, tilt: 0 });
    const j = peakJitter(ctx, 4, true);
    assert.ok(Math.abs(j.pan) > 0 || Math.abs(j.tilt) > 0);
});

test('glide averages, smoothAudio eases', () => {
    assert.equal(glide(t => (t < 0 ? 0 : 1), 0.35, 0.35, 8), 1);
    assert.ok(Math.abs(glide(t => t, 1, 0.4, 5) - 0.8) < 1e-9);
    assert.ok(Number.isNaN(glide(() => NaN, 1)));
    const st = {};
    smoothAudio(st, { bass: 1 }, 0.5);
    assert.equal(st.bass, 1); // first value is taken as is
    smoothAudio(st, { bass: 0 }, 0.25);
    assert.equal(st.bass, 0.75);
});

test('mirror: the right half plays the left half from the outside in', () => {
    const L = { mirror: true };
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(r => poseRank(L, r, 6)), [0, 1, 2, 2, 1, 0]);
    assert.deepEqual([0, 1, 2].map(r => poseRank({}, r, 3)), [0, 1, 2]);
    // a mirrored chase lights both ends together
    const m = { t: 0, beat: 0.01, beatInBar: 0, bar: 0, hits: {}, beatSec: 0.5 };
    const g = r => layerGate({ chase: 'beat', steps: 4, mirror: true }, r, 8, m);
    assert.equal(g(0), g(7));
    assert.equal(g(1), g(6));
});

test('generator pools only use looks a real rig can do', () => {
    const banned = ['random-hits', 'starburst', 'sparkle', 'heartbeat', 'rain', 'scatter'];
    const pools = [POOLS, ...Object.values(GENRES).map(g => g.pools || {})];
    for (const p of pools) for (const list of Object.values(p)) for (const name of list) {
        assert.ok(!banned.includes(name), name);
        assert.ok(ALL_PATTERN_NAMES.includes(name), name);
    }
});

/** 16 bars with a downbeat grid and level maps. */
function gridMap(bpm = 120) {
    const beats = [], b = 60 / bpm;
    for (let i = 0; i < 64; i++) beats.push({ time: i * b, isDownbeat: i % 4 === 0 });
    return { bpm, beats, duration: 64 * b, hopSec: 0.02, energyMap: new Float32Array(1600).fill(0.6), bassMap: new Float32Array(1600).fill(0.5), kickMap: new Float32Array(1600) };
}

test('show check: fast flashes flicker, beat flashes do not; old aim goes into the crowd', () => {
    const map = gridMap();
    const sections = [{ start: 0, type: 'drop' }];
    const beat = checkShowRealism(map, [{ time: 0, action: 'pattern', value: 'fan' }, { time: 0, action: 'laser', value: { lasers: 'alle', hit: 'beat' } }], { lasers: 16, fps: 60, sections });
    assert.equal(beat.flackern, 0);
    assert.ok(beat.aufMusik > 0.9, String(beat.aufMusik));
    assert.equal(beat.publikum, 0);
    // sparkle as it used to run: 2 flashes per beat, at 150 BPM 5 per second
    const fast = checkShowRealism(gridMap(150), [{ time: 0, action: 'pattern', value: 'sparkle' }], { lasers: 16, fps: 60, sections, legacy: true });
    assert.ok(fast.flackern > 0.5, String(fast.flackern));
    const old = checkShowRealism(map, [{ time: 0, action: 'pattern', value: 'fan' }], { lasers: 16, fps: 60, sections, legacy: true });
    assert.ok(old.publikum > 0.5, String(old.publikum));
    // colours: one cue colour + a white lane = 1 colour + white
    const two = checkShowRealism(map, [{ time: 0, action: 'color', value: 0 }, { time: 0, action: 'laser', value: { lasers: 'mitte', color: 'weiss' } }], { lasers: 16, fps: 30, sections });
    assert.ok(two.farben >= 1.9 && two.mehrAls2Farben === 0);
    assert.ok(realismReport(beat, old).some(l => l.includes('Publikum')));
});
