import test from 'node:test';
import assert from 'node:assert/strict';
import {
    analyzeAudioData, estimateTempo, makeGridBeats, robustNormalize,
    classifySections, getDropStartTimes, makeFallbackSongMap, pickPattern,
} from '../src/MusicAnalysis.js';

// Synthetic club track: kick on every beat, off-beat hats, a chord stab on
// every bar's "1", a break without kick (16–30 s) with a snare roll, then
// the drop comes back.
function synthTrack({ bpm = 128, dur = 48, sr = 22050, offset = 0.2 } = {}) {
    const x = new Float32Array(Math.floor(sr * dur));
    const ib = 60 / bpm;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let k = 0; ; k++) {
        const t0 = offset + k * ib;
        if (t0 >= dur) break;
        const inBreak = t0 > 16 && t0 < 30;
        const s0 = Math.floor(t0 * sr);
        if (!inBreak) {
            for (let i = 0; i < sr * 0.25 && s0 + i < x.length; i++) {
                const tt = i / sr;
                x[s0 + i] += Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 12) * 0.7;
            }
        }
        const h0 = Math.floor((t0 + ib / 2) * sr);
        for (let i = 0; i < sr * 0.04 && h0 + i < x.length; i++) x[h0 + i] += rnd() * Math.exp(-i / sr * 80) * 0.12;
        if (k % 4 === 0) {
            for (let i = 0; i < sr * 0.4 && s0 + i < x.length; i++) {
                x[s0 + i] += (rnd() * 0.08 + Math.sin(2 * Math.PI * 440 * i / sr) * 0.08) * Math.exp(-i / sr * 5);
            }
        }
        if (t0 > 22 && t0 < 30) {
            const sub = t0 > 26 ? 4 : 2;
            for (let q = 0; q < sub; q++) {
                const s1 = Math.floor((t0 + q * ib / sub) * sr);
                for (let i = 0; i < sr * 0.05 && s1 + i < x.length; i++) x[s1 + i] += rnd() * Math.exp(-i / sr * 40) * 0.25;
            }
        }
    }
    return { x, sr, bpm, offset, ib };
}

const track = synthTrack();
const map = analyzeAudioData(track.x, track.sr);

test('detects the tempo of a 128 BPM track', () => {
    assert.ok(Math.abs(map.bpm - 128) < 0.5, `bpm ${map.bpm}`);
});

test('beat grid lands on the kicks (also through the break)', () => {
    let worst = 0;
    for (const b of map.beats) {
        const k = Math.round((b.time - track.offset) / track.ib);
        worst = Math.max(worst, Math.abs(b.time - (track.offset + k * track.ib)));
    }
    assert.ok(worst < 0.03, `worst beat error ${(worst * 1000).toFixed(1)} ms`);
    const expected = Math.floor((48 - track.offset) / track.ib) + 1;
    assert.ok(Math.abs(map.beats.length - expected) <= 1, `${map.beats.length} beats, expected ${expected}`);
});

test('downbeats are every 4th beat and sit on the bar "1"', () => {
    const downs = map.beats.filter(b => b.isDownbeat);
    assert.ok(downs.length > 10);
    for (let i = 1; i < downs.length; i++) assert.equal(downs[i].index - downs[i - 1].index, 4);
    const first = downs[0];
    const k = Math.round((first.time - track.offset) / track.ib);
    assert.equal(((k % 4) + 4) % 4, 0, `first downbeat at beat ${k}`);
    assert.ok(map.beats.some(b => b.isPhraseStart));
});

test('finds the drop after the break and marks it once', () => {
    const drops = getDropStartTimes(map);
    assert.ok(drops.some(t => Math.abs(t - 30) < 2.5), `drop starts ${drops.map(t => t.toFixed(1))}`);
    const breakSec = map.sections.find(s => s.startTime <= 22 && s.endTime > 22);
    assert.notEqual(breakSec.type, 'drop');
    assert.notEqual(breakSec.type, 'intro', 'a mid-song break is not an intro');
});

test('section borders sit on bar lines', () => {
    const downTimes = map.beats.filter(b => b.isDownbeat).map(b => b.time);
    for (const s of map.sections.slice(1)) {
        const nearest = Math.min(...downTimes.map(t => Math.abs(t - s.startTime)));
        assert.ok(nearest < 0.05, `section at ${s.startTime.toFixed(2)} is ${nearest.toFixed(3)} s off a bar`);
    }
});

test('build-up curve rises during the snare roll', () => {
    const at = (sec) => map.buildUpMap[Math.round(sec / map.hopSec)];
    assert.ok(at(28) > at(12) + 0.2, `buildUp 28s=${at(28).toFixed(2)} vs 12s=${at(12).toFixed(2)}`);
});

test('extra bands and maps are present and normalised', () => {
    for (const k of ['bassMap', 'midMap', 'highMap', 'energyMap', 'kickMap', 'snareMap', 'hatMap', 'onsetMap', 'buildUpMap']) {
        const a = map[k];
        assert.equal(a.length, map.N, k);
        let mx = 0;
        for (const v of a) { assert.ok(v >= 0 && v <= 1, `${k} out of range`); if (v > mx) mx = v; }
        assert.ok(mx > 0.5, `${k} max ${mx}`);
    }
});

test('estimateTempo works for other tempos', () => {
    for (const bpm of [100, 140]) {
        const t = synthTrack({ bpm, dur: 30 });
        const m = analyzeAudioData(t.x, t.sr);
        assert.ok(Math.abs(m.bpm - bpm) < 1, `${bpm} → ${m.bpm}`);
    }
    assert.equal(estimateTempo(new Float32Array(10), 0.023), 120);
});

test('robustNormalize ignores a single spike', () => {
    const a = new Float32Array(1000).fill(0.2);
    a[500] = 50;
    robustNormalize(a);
    assert.equal(a[0], 1);
    assert.equal(a[500], 1);
});

test('makeGridBeats keeps the downbeat on the anchor', () => {
    const beats = makeGridBeats(120, 2.0, 10, 0.023, 0);
    const anchor = beats.find(b => Math.abs(b.time - 2.0) < 1e-6);
    assert.ok(anchor.isDownbeat);
    assert.ok(Math.abs(beats[1].time - beats[0].time - 0.5) < 1e-9);
});

test('classifySections: bass coming back after a break is a drop', () => {
    const sec = (id, avgEnergy, avgBass, start) => ({ id, avgEnergy, avgBass, startTime: start, endTime: start + 10, startFrame: start * 10, endFrame: start * 10 + 100 });
    const s = [sec(0, 0.1, 0.1, 0), sec(1, 0.3, 0.3, 10), sec(2, 0.15, 0.05, 20), sec(3, 0.42, 0.5, 30), sec(4, 0.3, 0.3, 40)];
    classifySections(s, new Float32Array(1000), 50);
    assert.equal(s[0].type, 'intro');
    assert.equal(s[2].type, 'buildup');
    assert.equal(s[3].type, 'drop');
    assert.ok(s[3].isDropStart);
});

test('fallback map has a working beat grid', () => {
    const m = makeFallbackSongMap(10);
    assert.equal(m.bpm, 120);
    assert.ok(m.beats.length >= 20);
    assert.ok(m.beats[0].isDownbeat);
});

test('pickPattern has no unreachable branches left', () => {
    assert.equal(pickPattern(0.6, 0.1, 0.2, 0.5, 0), 'fan');
    assert.equal(pickPattern(0.1, 0.2, 0.6, 0.5, 1), 'sparkle');
});
