import test from 'node:test';
import assert from 'node:assert/strict';
import { laserPatternPose, laserPatternOpacity, LASER_PATTERNS, BEAT_PATTERNS, SNAPPY_PATTERNS } from '../src/LaserPatterns.js';
import { createPatternDeciderState, decidePattern, DROP_POOL } from '../src/PatternDecider.js';
import {
    laserOutputGain, sanitizeBrightness, loadBrightness, saveBrightness, BRIGHTNESS_DEFAULTS, AUTO_LIMIT_REF_BEAMS,
} from '../src/LaserBrightness.js';
import { laserFragmentShader } from '../src/shaders/laserShaders.js';

function ctxFor(i, n, extra = {}) {
    const wn = n > 1 ? i / (n - 1) : 0.5;
    const phaseOff = wn * Math.PI * 2;
    return {
        i, wn, norm2: wn * 2 - 1, iPhase: i % 2 === 0 ? 1 : -1, phaseOff, vOff: 0, freqBias: 0,
        lxf: 0.5, lyf: 0.5, lzf: 0.5, lxp: 0, lyp: 0, lzp: 0,
        tAnim: 2, sp: 1, tiltRad: 0.5, buConverge: 0,
        bass: 0.5, mid: 0.4, high: 0.3, kick: 0.6, energy: 0.7, buildUp: 0, isPeakDrop: false,
        salvoX: 0, salvoZ: 0, tunnelOmega: 0, laserCount: n, strobeOn: true, playing: true,
        ...extra,
    };
}

test('beat patterns are registered, finite and gated within 0..1', () => {
    assert.ok(BEAT_PATTERNS.length >= 16);
    for (const p of BEAT_PATTERNS) assert.ok(LASER_PATTERNS.includes(p), p);
    for (const p of SNAPPY_PATTERNS) assert.ok(BEAT_PATTERNS.includes(p), p);
    const out = { pan: 0, tilt: 0 };
    for (const p of BEAT_PATTERNS) {
        for (let b = -1; b < 9; b += 0.13) {
            for (let i = 0; i < 8; i++) {
                const c = ctxFor(i, 8, { beat: b });
                laserPatternPose(p, c, out);
                assert.ok(Number.isFinite(out.pan) && Number.isFinite(out.tilt), `${p} beat ${b}`);
                const g = laserPatternOpacity(p, c);
                assert.ok(g >= 0 && g <= 1, `${p} gate ${g}`);
            }
        }
    }
});

test('beat patterns really move with the beat (pose differs between beats)', () => {
    const out = { pan: 0, tilt: 0 };
    for (const p of BEAT_PATTERNS) {
        const poses = [0, 0.5, 1, 1.5, 2, 2.5, 3].map(b => {
            laserPatternPose(p, ctxFor(1, 8, { beat: b }), out);
            return out.pan.toFixed(4) + '|' + out.tilt.toFixed(4);
        });
        const gates = [0, 0.5, 1, 1.5].map(b => laserPatternOpacity(p, ctxFor(1, 8, { beat: b })).toFixed(3));
        assert.ok(new Set(poses).size > 1 || new Set(gates).size > 1, `${p} is static`);
    }
});

test('kick-snap lands on its new position early in the beat', () => {
    const out = { pan: 0, tilt: 0 };
    const at = b => laserPatternPose('kick-snap', ctxFor(7, 8, { beat: b }), out).pan;
    const end = at(1.99);
    assert.ok(Math.abs(at(1.3) - end) < 1e-6, 'should already hold after ~30% of the beat');
    assert.notEqual(at(0.99).toFixed(4), end.toFixed(4));
});

const base = {
    bass: 0.6, mid: 0.2, high: 0.2, energy: 0.8, kick: 0.2, buildUp: 0, melody: 0, drums: 0,
    section: { id: 0, pattern: 'fan' }, isPeakDrop: false, isSilent: false,
    hasGrid: true, gridCross: { downbeat: false }, dt: 1 / 60, vocal: 0, forced: null, playing: true, theme: 'dynamic',
};

test('decider: a long part of the song goes through many different looks', () => {
    const st = createPatternDeciderState();
    const seen = new Set();
    // 64 bars at 128 bpm, 60 fps: downbeat every 1.875 s
    const framesPerBar = Math.round(1.875 * 60);
    for (let bar = 0; bar < 64; bar++) {
        for (let f = 0; f < framesPerBar; f++) {
            seen.add(decidePattern(st, { ...base, gridCross: { downbeat: f === 0, phraseStart: false } }));
        }
    }
    assert.ok(seen.size >= 5, `only ${[...seen].join(', ')}`);
});

test('decider: changes still land on a downbeat', () => {
    const st = createPatternDeciderState();
    let prev = null, changes = 0;
    for (let k = 0; k < 60 * 60; k++) {
        const down = k % 113 === 0;
        const p = decidePattern(st, { ...base, gridCross: { downbeat: down } });
        if (prev && p !== prev) { changes++; assert.ok(down, `switch at frame ${k} without downbeat`); }
        prev = p;
    }
    assert.ok(changes >= 3);
});

test('decider: without a beat grid it still varies over time', () => {
    const st = createPatternDeciderState();
    const seen = new Set();
    for (let k = 0; k < 60 * 60; k++) seen.add(decidePattern(st, { ...base, hasGrid: false, gridCross: null }));
    assert.ok(seen.size >= 3, [...seen].join(', '));
});

test('decider: different drops get different looks, first drop stays scatter', () => {
    assert.equal(DROP_POOL[0], 'scatter');
    const looks = new Set();
    for (let id = 0; id < 6; id++) {
        const st = createPatternDeciderState();
        looks.add(decidePattern(st, { ...base, isPeakDrop: true, energy: 0.95, section: { id, pattern: 'fan' } }));
    }
    assert.ok(looks.size >= 4);
});

test('brightness: default is lower than before and the slider scales linearly', () => {
    assert.ok(BRIGHTNESS_DEFAULTS.laserBrightness < 1);
    assert.equal(laserOutputGain({ brightness: 0.5, autoLimit: false, beamCount: 500 }), 0.5);
    assert.equal(laserOutputGain({ brightness: 0, beamCount: 10 }), 0);
    assert.equal(laserOutputGain({ brightness: 9, autoLimit: false }), 1.5);
    assert.equal(laserOutputGain({ brightness: NaN, autoLimit: false }), BRIGHTNESS_DEFAULTS.laserBrightness);
});

test('brightness: auto limit only kicks in for many beams and stays gentle', () => {
    const few = laserOutputGain({ brightness: 1, beamCount: AUTO_LIMIT_REF_BEAMS });
    const many = laserOutputGain({ brightness: 1, beamCount: AUTO_LIMIT_REF_BEAMS * 4 });
    assert.equal(few, 1);
    assert.ok(many < 1 && many > 0.5, String(many));
});

test('brightness: stored values are cleaned and round-trip', () => {
    assert.deepEqual(sanitizeBrightness({ laserBrightness: -3, laserGlow: 'x', laserAutoLimit: 'yes' }),
        { laserBrightness: 0, laserGlow: BRIGHTNESS_DEFAULTS.laserGlow, laserAutoLimit: true });
    const mem = new Map();
    const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    assert.deepEqual(loadBrightness(store), { ...BRIGHTNESS_DEFAULTS });
    assert.ok(saveBrightness(store, { laserBrightness: 0.35, laserGlow: 1.2, laserAutoLimit: false }));
    assert.deepEqual(loadBrightness(store), { laserBrightness: 0.35, laserGlow: 1.2, laserAutoLimit: false });
    store.setItem('laserrave.laserBrightness', '{broken');
    assert.deepEqual(loadBrightness(store), { ...BRIGHTNESS_DEFAULTS });
});

test('beam shader multiplies with the master brightness', () => {
    assert.match(laserFragmentShader, /uniform float uBrightness/);
    assert.match(laserFragmentShader, /\* uBrightness/);
});
