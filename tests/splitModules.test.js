import test from 'node:test';
import assert from 'node:assert/strict';
import { laserPatternPose, laserPatternOpacity, LASER_PATTERNS } from '../src/LaserPatterns.js';
import { createPatternDeciderState, decidePattern } from '../src/PatternDecider.js';
import { laserVertexShader, laserFragmentShader, laserSpotsVertexShader } from '../src/shaders/laserShaders.js';

function ctxFor(i, n, extra = {}) {
    const wn = n > 1 ? i / (n - 1) : 0.5;
    const phaseOff = wn * Math.PI * 2;
    return {
        i, wn, norm2: wn * 2 - 1, iPhase: i % 2 === 0 ? 1 : -1, phaseOff, vOff: 0, freqBias: 0.3,
        lxf: 0.5, lyf: 0.5, lzf: 0.5, lxp: phaseOff, lyp: phaseOff * 0.7, lzp: phaseOff * 1.3,
        tAnim: 3.7, sp: 1, tiltRad: 0.5, buConverge: 0,
        bass: 0.5, mid: 0.4, high: 0.3, kick: 0.6, energy: 0.7, buildUp: 0.2, isPeakDrop: false,
        salvoX: 0.1, salvoZ: 0.2, tunnelOmega: 1.1, laserCount: n,
        strobeOn: true, playing: true,
        ...extra,
    };
}

test('every built-in laser pattern gives a finite pose', () => {
    assert.ok(LASER_PATTERNS.length >= 25);
    const out = { pan: 0, tilt: 0 };
    for (const pat of [...LASER_PATTERNS, 'unknown']) {
        for (const peak of [false, true]) {
            for (let i = 0; i < 6; i++) {
                laserPatternPose(pat, ctxFor(i, 6, { isPeakDrop: peak, buildUp: peak ? 0.9 : 0.1 }), out);
                assert.ok(Number.isFinite(out.pan) && Number.isFinite(out.tilt), `${pat} #${i}`);
            }
        }
    }
});

test('fan pattern still spreads lasers left to right and reuses the out object', () => {
    const out = { pan: 0, tilt: 0 };
    const pans = [0, 1, 2, 3, 4].map(i => laserPatternPose('fan', ctxFor(i, 5, { mid: 0, tAnim: 0, lxp: 0 }), out).pan);
    for (let k = 1; k < pans.length; k++) assert.ok(pans[k] > pans[k - 1]);
    assert.equal(laserPatternPose('fan', ctxFor(0, 5), out), out);
    laserPatternPose('unknown', ctxFor(4, 5), out);
    assert.equal(out.tilt, 0.5);
    assert.equal(out.pan, 0.5);
});

test('pattern opacity gates match the old inline rules', () => {
    assert.equal(laserPatternOpacity('fan', ctxFor(0, 4)), 1);
    assert.equal(laserPatternOpacity('strobe', ctxFor(0, 4, { strobeOn: false })), 0);
    assert.equal(laserPatternOpacity('strobe', ctxFor(0, 4, { strobeOn: false, playing: false })), 1);
    const lit = [...Array(20).keys()].filter(i => laserPatternOpacity('chase', ctxFor(i, 20, { tAnim: 1 })) > 0.5);
    assert.ok(lit.length > 0 && lit.length < 20);
    const p = laserPatternOpacity('pulse', ctxFor(1, 4));
    assert.ok(p >= 0 && p <= 1);
});

const base = {
    bass: 0.3, mid: 0.3, high: 0.3, energy: 0.5, kick: 0.2, buildUp: 0, melody: 0, drums: 0,
    section: { id: 0, pattern: 'wave' }, isPeakDrop: false, isSilent: false,
    hasGrid: false, gridCross: null, dt: 1 / 60, vocal: 0, forced: null, playing: true, theme: 'dynamic',
};
function run(st, inp, seconds) {
    let p;
    for (let k = 0; k < Math.round(seconds * 60); k++) p = decidePattern(st, inp);
    return p;
}

test('decider: forced pattern wins at once, silence falls back to sidesweep', () => {
    const st = createPatternDeciderState();
    assert.equal(decidePattern(st, { ...base, forced: 'custom:x' }), 'custom:x');
    assert.equal(run(st, { ...base, isSilent: true }, 2), 'sidesweep');
    // forced is ignored while paused
    assert.equal(decidePattern(createPatternDeciderState(), { ...base, forced: 'strobe', playing: false }), 'fan');
});

test('decider: peak drop switches immediately, then holds', () => {
    const st = createPatternDeciderState();
    run(st, { ...base, energy: 0.5 }, 2);
    const drop = decidePattern(st, { ...base, isPeakDrop: true, energy: 0.95, section: { id: 0, pattern: 'fan' } });
    assert.equal(drop, 'scatter');
    // within the hold time nothing else can take over
    assert.equal(run(st, { ...base, isSilent: true }, 0.5), 'scatter');
    assert.equal(run(st, { ...base, isSilent: true }, 2), 'sidesweep');
});

test('decider: with a beat grid, changes wait for a downbeat', () => {
    const st = createPatternDeciderState();
    run(st, { ...base, isSilent: true }, 2);           // settle on sidesweep
    const inp = { ...base, energy: 0.1, hasGrid: true, gridCross: { downbeat: false } };
    assert.equal(run(st, inp, 1), 'sidesweep');          // wanted "pulse", no downbeat yet
    assert.equal(decidePattern(st, { ...inp, gridCross: { downbeat: true } }), 'pulse');
});

test('decider: theme signature patterns', () => {
    const st = createPatternDeciderState();
    assert.equal(run(st, { ...base, theme: 'synthwave' }, 2), 'vortex');
    assert.equal(run(createPatternDeciderState(), { ...base, theme: 'ocean', section: { id: 1 } }, 2), 'ocean-wave');
});

test('laser shaders moved intact', () => {
    for (const src of [laserVertexShader, laserSpotsVertexShader]) {
        assert.match(src, /void main\(\)/);
        assert.match(src, /aMapped\.x > 1\.5/);
    }
    assert.match(laserFragmentShader, /gl_FragColor|out vec4|vColor/);
});
