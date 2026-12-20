import test from 'node:test';
import assert from 'node:assert/strict';
import { laserPatternPose, LASER_PATTERNS, snapCyclesPerBeat } from '../src/LaserPatterns.js';
import { warpBeat, pickHits, extractDrumHits, hitEnvelope, partLook, laserLevel, laserInShare } from '../src/LaserDynamics.js';
import { pickMotionRate } from '../src/BeatSync.js';

function ctxFor(i, n, extra = {}) {
    const wn = n > 1 ? i / (n - 1) : 0.5;
    const phaseOff = wn * Math.PI * 2;
    return {
        i, wn, norm2: wn * 2 - 1, iPhase: i % 2 === 0 ? 1 : -1, phaseOff, vOff: 0, freqBias: 0,
        lxf: 0.5 + (i % 3) * 0.04, lyf: 0.47, lzf: 0.55, lxp: phaseOff, lyp: phaseOff * 0.7, lzp: phaseOff * 1.3,
        tAnim: 0, sp: 1, tiltRad: 0.5, buConverge: 0,
        bass: 0.5, mid: 0.4, high: 0.3, kick: 0, energy: 0.5, buildUp: 0, isPeakDrop: false,
        salvoX: 0, salvoZ: 0, tunnelOmega: 0, laserCount: n, strobeOn: true, playing: true,
        ...extra,
    };
}

test('speeds snap to musical values', () => {
    assert.equal(snapCyclesPerBeat(0), 0);
    assert.equal(snapCyclesPerBeat(1.1), 1);
    assert.equal(snapCyclesPerBeat(0.3), 0.25);
    assert.equal(snapCyclesPerBeat(0.0001), 1 / 32);
    assert.equal(snapCyclesPerBeat(50), 4);
});

test('every pattern repeats exactly after 32 beats (whole bars, no drift)', () => {
    const out = { pan: 0, tilt: 0 };
    // rain / random-hits jump to new random spots on every beat on purpose
    for (const pat of LASER_PATTERNS.filter(p => p !== 'rain' && p !== 'random-hits')) {
        for (const mb of [0.37, 5.5, 13.25]) {
            for (let i = 0; i < 6; i++) {
                const a = laserPatternPose(pat, ctxFor(i, 6, { mb, beat: mb }), out);
                const p0 = a.pan, t0 = a.tilt;
                laserPatternPose(pat, ctxFor(i, 6, { mb: mb + 32, beat: mb + 32 }), out);
                assert.ok(Math.abs(out.pan - p0) < 1e-6 && Math.abs(out.tilt - t0) < 1e-6, `${pat} #${i} at ${mb}`);
            }
        }
    }
});

test('warpBeat keeps the tempo but pushes on the beat', () => {
    for (const x of [0, 1, 2, 7]) assert.ok(Math.abs(warpBeat(x, 0.8) - x) < 1e-9); // same on every beat
    const v = (x, a) => (warpBeat(x + 1e-4, a) - warpBeat(x, a)) / 1e-4;
    assert.ok(v(0, 0.8) > 1.7 && v(0.5, 0.8) < 0.3);
    for (let x = 0; x < 2; x += 0.01) assert.ok(warpBeat(x + 0.01, 0.95) > warpBeat(x, 0.95)); // never runs backwards
    assert.equal(warpBeat(1.3, 0), 1.3);
});

function synthMap(sec, bpm, hop = 0.023) {
    const n = Math.round(sec / hop), beat = 60 / bpm;
    const kickMap = new Float32Array(n), snareMap = new Float32Array(n), hatMap = new Float32Array(n);
    for (let f = 0; f < n; f++) {
        const t = f * hop;
        const tb = t % beat, bi = Math.floor(t / beat);
        kickMap[f] = 0.1 + Math.exp(-tb * 30) * 0.9 + (Math.sin(f * 7.1) * 0.02);
        snareMap[f] = 0.05 + (bi % 2 === 1 ? Math.exp(-tb * 25) * 0.8 : 0);
        hatMap[f] = 0.05 + Math.exp(-((t + beat / 2) % beat) * 60) * 0.6;
    }
    return { kickMap, snareMap, hatMap, hopSec: hop };
}

test('drum hits are found on the kicks and snares of a synthetic loop', () => {
    const map = synthMap(16, 128);
    const hits = extractDrumHits(map);
    const beat = 60 / 128;
    assert.ok(Math.abs(hits.kick.length - 16 / beat) <= 2, `kicks ${hits.kick.length}`);
    for (const t of hits.kick) {
        const off = Math.min(t % beat, beat - (t % beat));
        assert.ok(off < 0.05, `kick ${t} off grid by ${off}`);
    }
    assert.ok(Math.abs(hits.snare.length - 16 / beat / 2) <= 2, `snares ${hits.snare.length}`);
    assert.equal(extractDrumHits(map), hits, 'cached');
    assert.equal(pickHits(null, 0.02).times.length, 0);
});

test('hit envelope: 1 on the hit, fades, 0 before the first', () => {
    const times = Float64Array.from([1, 2]);
    assert.equal(hitEnvelope(times, 0.5), 0);
    assert.ok(hitEnvelope(times, 1.0) > 0.99);
    assert.ok(hitEnvelope(times, 1.3) < 0.1);
    assert.ok(hitEnvelope(times, 2.0) > 0.99);
    assert.equal(hitEnvelope(new Float64Array(0), 1), 0);
});

test('song parts look clearly different', () => {
    const intro = partLook({ sectionType: 'intro', energy: 0.2 });
    const normal = partLook({ energy: 0.6 });
    const drop = partLook({ isPeakDrop: true, energy: 0.95 });
    const bu = partLook({ sectionType: 'buildup', buildUp: 0.9 });
    assert.ok(intro.base < normal.base && normal.base < drop.base);
    assert.ok(intro.width < normal.width && normal.width < drop.width);
    assert.ok(intro.share < 1 && drop.share === 1);
    assert.ok(bu.width < normal.width, 'build-up tightens');
    // a kick lifts the level a lot, between kicks it is dark
    assert.ok(laserLevel(normal, { kick: 1 }) - laserLevel(normal, { kick: 0 }) > 0.4);
    assert.ok(laserLevel(intro, { kick: 0 }) < 0.2);
    assert.ok(laserLevel(drop, { kick: 1 }) <= 1);
    assert.equal(partLook({ playing: false }).base, 0.85);
});

test('share: every 3rd laser in calm parts, all in the drop', () => {
    const on = s => [...Array(12).keys()].filter(i => laserInShare(i, s)).length;
    assert.equal(on(1), 12);
    assert.equal(on(0.34), 4);
    assert.equal(on(0.5), 6);
});

test('build-ups speed up in steps, breakdowns slow down', () => {
    assert.equal(pickMotionRate(0.5, false, 0.75), 2);
    assert.equal(pickMotionRate(0.5, false, 0.95), 4);
    assert.equal(pickMotionRate(0.1, false, 0), 0.25);
});

test('real analysis: kicks of a 128 BPM loop land within a few ms of the beat', async () => {
    const { analyzeAudioData } = await import('../src/MusicAnalysis.js');
    const sr = 22050, sec = 12, n = sr * sec, beat = 60 / 128, mono = new Float32Array(n);
    let seed = 1, prevN = 0;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
    for (let i = 0; i < n; i++) {
        const t = i / sr, tb = t % beat, bi = Math.floor(t / beat);
        const kick = tb < 0.2 ? Math.sin(2 * Math.PI * (60 + 90 * Math.max(0, 0.12 - tb)) * tb) * Math.exp(-tb * 25) : 0; // fades out (no click)
        // snare: noise + a 190 Hz body; hi-hat: high-passed noise (like real ones)
        const sn = (bi % 2 === 1 && tb < 0.15) ? (rnd() * 0.5 + Math.sin(2 * Math.PI * 190 * tb) * 0.4) * Math.exp(-tb * 30) : 0;
        const th = (t + beat / 2) % beat;
        const nz = rnd(), hp = nz - prevN; prevN = nz;
        const hat = th < 0.03 ? hp * Math.exp(-th * 120) * 0.3 : 0;
        mono[i] = kick + sn + hat + Math.sin(2 * Math.PI * 220 * t) * 0.05;
    }
    const hits = extractDrumHits(analyzeAudioData(mono, sr, {}));
    assert.ok(Math.abs(hits.kick.length - sec / beat) <= 2, `kicks ${hits.kick.length}`);
    const offs = [...hits.kick].map(t => Math.min(t % beat, beat - (t % beat)));
    assert.ok(offs.reduce((a, b) => a + b, 0) / offs.length < 0.03);
    const onTwoFour = [...hits.snare].filter(t => Math.abs(((t / beat) % 2) - 1) < 0.12).length;
    assert.ok(onTwoFour >= hits.snare.length * 0.6, `snares ${onTwoFour}/${hits.snare.length}`);
});

test('reaction settings: cleaned, stored, variety maps to bars', async () => {
    const { sanitizeReaction, loadReaction, saveReaction, varietyBars, REACTION_DEFAULTS } = await import('../src/LaserReaction.js');
    assert.deepEqual(sanitizeReaction({ laserPunch: 7, laserDrumMoves: 'x', laserVariety: -1 }),
        { ...REACTION_DEFAULTS, laserPunch: 1, laserVariety: 0 });
    const mem = new Map();
    const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    assert.deepEqual(loadReaction(store), { ...REACTION_DEFAULTS });
    saveReaction(store, { ...REACTION_DEFAULTS, laserPunch: 0.2, laserCalmShare: false });
    assert.equal(loadReaction(store).laserPunch, 0.2);
    assert.equal(loadReaction(store).laserCalmShare, false);
    assert.deepEqual(varietyBars(0), { calm: 16, hot: 8 });
    assert.deepEqual(varietyBars(0.5), { calm: 8, hot: 4 });
    assert.deepEqual(varietyBars(1), { calm: 4, hot: 2 });
});

test('variety slider changes how often the decider switches', async () => {
    const { createPatternDeciderState, decidePattern } = await import('../src/PatternDecider.js');
    const base = {
        bass: 0.6, mid: 0.2, high: 0.2, energy: 0.8, kick: 0.2, buildUp: 0, melody: 0, drums: 0,
        section: { id: 0, pattern: 'fan' }, isPeakDrop: false, isSilent: false,
        hasGrid: true, dt: 1 / 60, vocal: 0, forced: null, playing: true, theme: 'dynamic',
    };
    const changes = variety => {
        const st = createPatternDeciderState();
        let prev = null, n = 0;
        for (let k = 0; k < 60 * 120; k++) {
            const p = decidePattern(st, { ...base, variety, gridCross: { downbeat: k % 113 === 0 } });
            if (prev && p !== prev) n++;
            prev = p;
        }
        return n;
    };
    assert.ok(changes(1) > changes(0.5) && changes(0.5) > changes(0), `${changes(0)} ${changes(0.5)} ${changes(1)}`);
});

test('sensitivity: lower = fewer hits, all hits on the beat grid', () => {
    const beat = 60 / 128, hop = 0.023, sec = 16, n = Math.round(sec / hop);
    const kickMap = new Float32Array(n), snareMap = new Float32Array(n), hatMap = new Float32Array(n);
    let seed = 3;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let f = 0; f < n; f++) {
        const t = f * hop, tb = t % beat;
        // kicks of random loudness on the beats, plus a wobbling bass line in the same band
        kickMap[f] = 0.3 + 0.15 * Math.sin(t * 9) + Math.exp(-tb * 30) * (0.3 + 0.7 * ((Math.floor(t / beat) * 7919) % 10) / 10);
        snareMap[f] = 0.05 + rnd() * 0.05;
        hatMap[f] = 0.05 + rnd() * 0.05;
    }
    const beats = [];
    for (let t = 0; t < sec; t += beat) beats.push({ time: t });
    const map = { kickMap, snareMap, hatMap, hopSec: hop, beats };
    const lo = extractDrumHits(map, 0.1), mid = extractDrumHits(map, 0.5), hi = extractDrumHits(map, 0.9);
    assert.ok(lo.kick.length <= mid.kick.length && mid.kick.length <= hi.kick.length, `${lo.kick.length} ${mid.kick.length} ${hi.kick.length}`);
    for (const t of hi.kick) assert.ok(beats.some(b => Math.abs(b.time - t) < 1e-9), 'snapped to a beat');
    for (const s of mid.kickStrength) assert.ok(s > 0 && s <= 1);
});
