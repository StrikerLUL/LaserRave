import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMotionPlan, motionAt, motionPlan, partsFromCueNotes, fitTilt, fitTiltAt, mirrorPos, placeLaser, choreoCtx, choreoParts, PoseGlide, PART_MOTION, MAX_UP } from '../src/LaserChoreo.js';
import { laserPatternPose } from '../src/LaserPatterns.js';
import { POOLS } from '../src/ShowGenerator.js';
import { maxDownTilt } from '../src/LaserPhysics.js';
import { checkShowRealism } from '../src/ShowRealism.js';
import { applyShow, extractShow } from '../src/ShowStore.js';
import { buildShowFile, parseShowFile } from '../src/ShowFile.js';
import { resolveGroup, parseGroup } from '../src/LaserLayers.js';
import { decidePattern, createPatternDeciderState, UNREAL } from '../src/PatternDecider.js';

const DEG = Math.PI / 180;
const beatSec = 0.5; // 120 BPM
const PARTS = [['intro', 0, 64], ['strophe', 64, 128], ['buildup', 128, 160], ['drop', 160, 224], ['outro', 224, 256]];
function song() {
    const beats = Array.from({ length: 256 }, (_, i) => ({ time: i * beatSec, beatInBar: i % 4, isDownbeat: i % 4 === 0 }));
    const N = 1280, hopSec = 0.1;
    const m = () => new Float32Array(N).fill(0.6);
    return { beats, bpm: 120, duration: 128, N, hopSec, energyMap: m(), bassMap: m(), kickMap: m(), buildUpMap: new Float32Array(N),
        showParts: PARTS.map(([type, a, b]) => ({ type, start: a * beatSec, end: b * beatSec })) };
}

test('plan: parts and phrases start on their beat, build-up doubles its speed before the drop', () => {
    const plan = buildMotionPlan(song());
    const at = b => ({ ...motionAt(plan, b) });
    assert.equal(at(10).type, 'intro');
    assert.equal(at(64).type, 'strophe');
    assert.equal(at(64).beats, 0, 'movement starts on the part\'s first beat');
    assert.equal(at(96).beats, 0, 'and again every 8 bars');
    assert.ok(at(100).flip && !at(70).flip, 'every second phrase runs the other way');
    const speeds = [130, 150, 158].map(b => at(b).cycHi);
    assert.deepEqual(speeds, [1 / 8, 1 / 4, 1 / 2]);
    assert.ok(at(158).height < at(130).height - 15 * DEG, 'build-up rises');
    assert.ok(at(158).size < at(130).size * 0.7, 'and narrows');
    assert.ok(at(160).size > at(159.9).size * 2, 'drop opens');
    assert.ok(PART_MOTION.intro.cyc[1] < PART_MOTION.drop.cyc[0], 'intro slower than drop');
});

test('plan follows the show parts, falls back to the analysis, and is rebuilt when they change', () => {
    const map = song();
    const a = motionPlan(map);
    assert.equal(motionPlan(map), a);
    map.showParts = undefined;
    map.sections = [{ startTime: 0, endTime: 128, type: 'drop' }];
    assert.equal(choreoParts(map)[0].type, 'drop');
    const b = motionPlan(map);
    assert.notEqual(b, a);
    map.sections[0].type = 'strophe';
    assert.notEqual(motionPlan(map), b);
    assert.equal(buildMotionPlan({ beats: [] }), null);
});

test('shows saved without parts: read from the notes of the generated cues', () => {
    const cues = [[0, 'Intro'], [30, 'Build-up 1'], [40, 'Drop 1'], [50, 'Drop 1'], [60, 'Drop 2'], [70, 'Outro']]
        .map(([time, l]) => ({ time, action: 'pattern', value: 'fan', note: `${l} · Takt 3` }));
    assert.deepEqual(partsFromCueNotes(cues).map(p => [p.start, p.type]), [[0, 'intro'], [30, 'buildup'], [40, 'drop'], [60, 'drop'], [70, 'outro']]);
    assert.deepEqual(partsFromCueNotes([{ time: 0, action: 'pattern', value: 'fan', note: 'mein Look' }]), []);
});

test('fitTilt: always above the audience, never above the top, keeps up / down movement', () => {
    for (const y of [7.5, 11, 14, 18]) for (const c of [4, -7, -24]) {
        const lim = maxDownTilt(y);
        let prev = -Infinity;
        for (let d = -90; d <= 90; d += 2) {
            const t = fitTiltAt(c * DEG, d * DEG, y);
            assert.ok(t <= lim + 1e-9 && t >= MAX_UP - 1e-9);
            assert.ok(t >= prev); prev = t;
        }
    }
    assert.ok(Math.abs(fitTilt(-5 * DEG, 1 * DEG, 16 * DEG) - -4 * DEG) < 0.02 * DEG);
});

test('all patterns of the show pools move left / right mirrored and at one speed', () => {
    const plan = buildMotionPlan(song());
    const pose = (pat, rank, wn, beat) => {
        const ctx = {}, out = { pan: 0, tilt: 0 };
        const m = motionAt(plan, beat, {});
        choreoCtx(ctx, m, { mb: m.mb, spread: 1.2, bass: 0.5, mid: 0.5, high: 0.5, kick: 0.5, energy: 0.6 });
        ctx.laserCount = 40;
        const flip = placeLaser(ctx, pat, rank, 40, wn, 'front');
        laserPatternPose(pat, ctx, out);
        return { pan: flip ? -out.pan : out.pan, tilt: out.tilt };
    };
    for (const pat of new Set(Object.values(POOLS).flat())) {
        if (pat === 'pingpong' || pat === 'sidesweep') continue; // all beams swing the same way
        for (const beat of [70.3, 165.7]) for (const r of [0, 7, 19]) {
            const a = pose(pat, r, r / 39, beat), b = pose(pat, 39 - r, (39 - r) / 39, beat);
            assert.ok(Math.abs(a.pan + b.pan) < 1e-9 && Math.abs(a.tilt - b.tilt) < 1e-9, `${pat} not mirrored`);
        }
    }
    assert.deepEqual(mirrorPos(0.2, 'side-right'), { wn: 0.2, flip: true });
});

test('glide: a new look starts where the beam is, then arrives; seeking drops it', () => {
    const g = new PoseGlide();
    const at = (t, key, pan) => { g.frame(1, t); return g.apply(0, key, null, { pan, tilt: 0 }, t, 0.5).pan; };
    assert.equal(at(0, 1, 1), 1);
    assert.equal(at(0.1, 2, -1), 1, 'no jump');
    const mid = at(0.35, 2, -1);
    assert.ok(mid < 0.5 && mid > -0.5);
    assert.equal(at(0.7, 2, -1), -1);
    assert.equal(at(20, 3, 0.4), 0.4, 'after a seek the new look is there at once');
});

test('lasers above each other: mirror partners sit on the same truss', () => {
    const xs = [-2, -1, 1, 2, -2, -1, 1, 2]; // two trusses of four
    const order = resolveGroup(parseGroup('alle'), 8, xs);
    for (let r = 0; r < 4; r++) {
        const a = order[r], b = order[7 - r];
        assert.equal(xs[a], -xs[b]);
        assert.equal(a >> 2, b >> 2);
    }
});

test('whole show: height is used, drops move faster than calm parts, looks do not jump', () => {
    const map = song();
    const cues = [
        { time: 0, action: 'pattern', value: 'aurora-flow' }, { time: 32, action: 'pattern', value: 'helix' },
        { time: 64, action: 'pattern', value: 'spiral-out' }, { time: 80, action: 'pattern', value: 'quasar-spin' },
        { time: 96, action: 'pattern', value: 'xcross' }, { time: 112, action: 'pattern', value: 'glacier' },
    ];
    const opt = { lasers: 24, fps: 60, sections: map.showParts };
    const now = checkShowRealism(map, cues, opt), old = checkShowRealism(map, cues, { ...opt, legacy: true });
    assert.equal(now.publikum, 0);
    assert.ok(now.amAnschlag < 0.2, `stuck ${now.amAnschlag}`);
    assert.ok(now.hoehe > 15, `height ${now.hoehe}`);
    assert.ok(now.spruenge < 0.01, `jumps ${now.spruenge}`);
    assert.ok(old.publikum > 0.5);
    // the same look in every part: calm parts slow, the drop fastest
    const { tempo } = checkShowRealism(map, [{ time: 0, action: 'pattern', value: 'wave' }], opt);
    assert.ok(tempo.drop > 1.5 * tempo.strophe && tempo.strophe > 1.2 * tempo.intro, JSON.stringify(tempo));
});

test('show parts travel with the show file and the stored show', () => {
    const map = song();
    const file = buildShowFile({ song: { name: 'a.mp3', duration: 128, bpm: 120 }, cues: [{ time: 0, action: 'pattern', value: 'fan' }], sections: map.showParts });
    const { show } = parseShowFile(JSON.parse(JSON.stringify(file)));
    const fresh = applyShow({ cues: [], sections: [] }, show);
    assert.deepEqual(fresh.showParts.map(p => p.type), PARTS.map(p => p[0]));
    const again = applyShow({ cues: [] }, JSON.parse(JSON.stringify(extractShow(fresh))));
    assert.deepEqual(again.showParts, fresh.showParts);
    applyShow(fresh, { cues: [] }); // a show without parts does not keep the old ones
    assert.equal(fresh.showParts, undefined);
});

test('automatic mode with "Wie echte Laser": no random-jump looks', () => {
    const st = createPatternDeciderState();
    for (let f = 0; f < 60 * 240; f++) {
        const e = 0.1 + 0.85 * Math.abs(Math.sin(f / 700)), beat = f % 30 === 0;
        const p = decidePattern(st, { bass: Math.abs(Math.sin(f / 500)), mid: 0.4, high: Math.abs(Math.cos(f / 450)), energy: e, kick: 0.6, buildUp: 0, melody: 0.3, drums: 0.5,
            section: { id: f >> 10, pattern: 'scatter' }, isPeakDrop: e > 0.9, isSilent: false, hasGrid: true, gridCross: { beat, downbeat: f % 120 === 0, phraseStart: false }, dt: 1 / 60, playing: true, realistic: true });
        assert.ok(!UNREAL.has(p), p);
    }
});
