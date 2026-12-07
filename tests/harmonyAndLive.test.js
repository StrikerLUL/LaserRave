import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudioData, makeGridBeats, shiftBeatGrid, rotateDownbeat, scaleBeatGrid, toggleDropAt, beatsBpm } from '../src/MusicAnalysis.js';
import { fft, detectKey, detectChord, chordAt, chordHueOffset, keyMoodShift } from '../src/Harmony.js';
import { LiveTempoTracker } from '../src/BeatSync.js';

const hz = m => 440 * Math.pow(2, (m - 69) / 12);

// Am – F – C – G, one chord per 2 s bar at 120 BPM, kick on every beat
// (no accent, so only the chords tell where the "1" is)
function chordTrack(sr = 22050, dur = 32) {
    const prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const x = new Float32Array(sr * dur);
    for (let i = 0; i < x.length; i++) {
        const t = i / sr, bar = Math.floor(t / 2) % 4;
        let v = 0;
        for (const m of prog[bar]) v += Math.sin(2 * Math.PI * hz(m) * t) + 0.4 * Math.sin(2 * Math.PI * hz(m + 12) * t);
        x[i] = v * 0.05;
        const bt = t % 0.5;
        if (bt < 0.2) x[i] += Math.sin(2 * Math.PI * 60 * bt) * Math.exp(-bt * 15) * 0.6;
    }
    return { x, sr };
}

test('fft finds a pure tone', () => {
    const n = 1024, re = new Float32Array(n), im = new Float32Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.sin(2 * Math.PI * 64 * i / n);
    fft(re, im);
    let best = 0;
    for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
    assert.equal(best, 64);
});

test('chord and key templates', () => {
    const c = new Float32Array(12); c[0] = 1; c[4] = 1; c[7] = 1;
    assert.equal(detectChord(c).name, 'C');
    const am = new Float32Array(12); am[9] = 1; am[0] = 1; am[4] = 1;
    assert.equal(detectChord(am).name, 'Am');
    const scale = new Float32Array(12); [0, 2, 4, 5, 7, 9, 11].forEach(i => scale[i] = 1); scale[0] = 2; scale[7] = 1.5;
    assert.equal(detectKey(scale).name, 'C');
});

test('chords per bar and the bar "1" from the harmony', () => {
    const { x, sr } = chordTrack();
    const m = analyzeAudioData(x, sr);
    assert.ok(Math.abs(m.bpm - 120) < 0.5);
    const cycle = ['Am', 'F', 'C', 'G'];
    const names = m.chords.map(c => c.name);
    assert.ok(names.length >= 12, names.join(' '));
    for (let i = 1; i < names.length; i++) {
        assert.equal(cycle[(cycle.indexOf(names[i - 1]) + 1) % 4], names[i], names.join(' '));
    }
    for (const c of m.chords.slice(0, 8)) assert.ok(Math.abs(c.time / 2 - Math.round(c.time / 2)) < 0.05, `chord at ${c.time}`);
    assert.ok(['C', 'Am'].includes(m.key.name), m.key.name);
    assert.equal(chordAt(m.chords, 4.5).name, 'C');
    assert.equal(m.vocalMap.length, m.N);
});

test('chord colour offsets stay small and minor keys are cooler', () => {
    const key = { tonic: 0, mode: 'major' };
    for (let r = 0; r < 12; r++) for (const minor of [false, true]) {
        const o = chordHueOffset({ root: r, minor }, key);
        assert.ok(Math.abs(o) <= 60, `${r} ${minor} → ${o}`);
    }
    assert.ok(keyMoodShift({ mode: 'minor' }) > keyMoodShift({ mode: 'major' }));
    assert.equal(chordHueOffset(null), 0);
});

test('beat editor: shift, rotate, half and double tempo', () => {
    const beats = makeGridBeats(120, 0.5, 20, 0.023, 0);
    const later = shiftBeatGrid(beats, 0.01, 20, 0.023);
    assert.ok(Math.abs(later.find(b => b.isDownbeat).time - 0.51) < 1e-9 || later.some(b => b.isDownbeat && Math.abs(b.time - 0.51) < 1e-9));
    const rot = rotateDownbeat(beats, 1, 0.023);
    const d0 = beats.find(b => b.isDownbeat).index, d1 = rot.find(b => b.isDownbeat).index;
    assert.equal((d1 - d0 + 4) % 4, 1);
    assert.equal(beatsBpm(scaleBeatGrid(beats, 2, 0.023)), 240);
    const half = scaleBeatGrid(beats, 0.5, 0.023);
    assert.equal(beatsBpm(half), 60);
    assert.ok(half.some(b => b.isDownbeat && Math.abs(b.time - 0.5) < 1e-9), 'the anchored "1" stays a downbeat');
});

test('toggleDropAt marks and unmarks a drop', () => {
    const secs = [0, 10, 20].map((t, i) => ({ id: i, startTime: t, endTime: t + 10, type: 'strophe', avgEnergy: 0.4 }));
    toggleDropAt(secs, 12);
    assert.equal(secs[1].type, 'drop'); assert.ok(secs[1].isDropStart);
    toggleDropAt(secs, 12);
    assert.equal(secs[1].type, 'strophe'); assert.ok(!secs[1].isDropStart);
});

test('live tempo tracker locks onto tempo, phase and bar, and spots a drop', () => {
    for (const [bpm, fps] of [[128, 60], [100, 144]]) {
        const tr = new LiveTempoTracker();
        const ib = 60 / bpm, off = 0.13;
        const errs = []; let drop = null; const downPos = [];
        for (let t = 0; t < 40; t += 1 / fps) {
            const rel = t - off, k = Math.floor(rel / ib), ph = rel - k * ib;
            const brk = t > 20 && t < 28;
            const kick = (!brk && rel >= 0 && ph < 0.08) ? 0.9 : 0.05;
            const accent = (((k % 4) + 4) % 4 === 0) ? 1 : 0.5;
            const r = tr.update(kick, 0.1, kick * accent, brk ? 0.2 : 0.7, 1 / fps);
            if (r.beat && t > 10 && t < 20) {
                const e = ph < ib / 2 ? ph : ph - ib; errs.push(Math.abs(e));
                if (r.downbeat) downPos.push(((Math.round(rel / ib) % 4) + 4) % 4);
            }
            if (r.drop) drop = t;
        }
        assert.ok(Math.abs(tr.bpm - bpm) < 1, `${bpm}: ${tr.bpm}`);
        errs.sort((a, b) => a - b);
        assert.ok(errs[errs.length >> 1] < 0.04, `${bpm}: median phase error ${errs[errs.length >> 1]}`);
        assert.ok(downPos.length > 0 && downPos.every(p => p === 0), `${bpm}: downbeats ${downPos}`);
        assert.ok(drop !== null && drop > 28 && drop < 31, `${bpm}: drop at ${drop}`);
    }
});
