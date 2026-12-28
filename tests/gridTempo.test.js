import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudioData, makeGridBeats, rotateDownbeat, shiftBeatGrid } from '../src/MusicAnalysis.js';
import { barRestarts, relabelBars, tempoStretches } from '../src/TempoMap.js';
import { moveSong, nearestBeat, pinBeat, snapToHit } from '../src/GridWarp.js';

const SR = 11025;
/** Kick on every beat, bass note on the "1", hats between; parts = [[bpm, seconds], …]. */
function song(parts) {
    const total = parts.reduce((s, p) => s + p[1], 0), x = new Float32Array(Math.round(total * SR));
    const beats = [];
    let t0 = 0;
    for (const [bpm, sec] of parts) {
        const per = 60 / bpm;
        for (let k = 0; k * per < sec - 0.05; k++) beats.push({ t: t0 + k * per, one: k % 4 === 0, per });
        t0 += sec;
    }
    let seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
    for (const { t, one, per } of beats) {
        const s = Math.round(t * SR);
        for (let i = 0; i < 0.16 * SR && s + i < x.length; i++) x[s + i] += (one ? 0.9 : 0.7) * Math.sin(2 * Math.PI * (45 + 90 * Math.exp(-i / SR * 35)) * i / SR) * Math.exp(-i / SR * 18);
        const h = Math.round((t + per / 2) * SR);
        for (let i = 0; i < 0.03 * SR && h + i < x.length; i++) x[h + i] += 0.12 * rnd() * Math.exp(-i / SR * 120);
        if (one) for (let i = 0; i < per * 1.6 * SR && s + i < x.length; i++) x[s + i] += 0.25 * Math.sin(2 * Math.PI * 70 * i / SR);
    }
    return { x, beats };
}
const worst = (beats, truth, from, to) => {
    const e = truth.filter(b => b.t > from && b.t < to).map(b => Math.abs(beats[nearestBeat(beats, b.t)].time - b.t)).sort((a, b) => a - b);
    return e[Math.floor(e.length * 0.95)];
};

test('a song that changes its tempo gets a grid for each tempo', () => {
    const { x, beats } = song([[124, 50], [150, 50]]);
    const map = analyzeAudioData(x, SR, { harmony: false });
    assert.equal(map.tempoMap && map.tempoMap.length, 2, JSON.stringify(map.tempoMap));
    assert.ok(Math.abs(map.tempoMap[0].bpm - 124) < 0.4 && Math.abs(map.tempoMap[1].bpm - 150) < 0.4, JSON.stringify(map.tempoMap));
    assert.ok(worst(map.beats, beats, 2, 46) < 0.03, `erster Teil ${worst(map.beats, beats, 2, 46)}`);
    assert.ok(worst(map.beats, beats, 54, 98) < 0.03, `zweiter Teil ${worst(map.beats, beats, 54, 98)}`);
    for (let i = 1; i < map.beats.length; i++) assert.ok(map.beats[i].time - map.beats[i - 1].time > 0.2);
});

test('one tempo stays one grid', () => {
    const { x } = song([[128, 60]]);
    const map = analyzeAudioData(x, SR, { harmony: false });
    assert.equal(map.tempoMap, null);
    assert.ok(Math.abs(map.bpm - 128) < 0.3);
    assert.equal(tempoStretches(new Float32Array(4000), 0.0116, 120, 46).length, 1, 'silence');
});

const grid = (bpm = 120, dur = 200) => ({ beats: makeGridBeats(bpm, 0.5, dur, 0.0116), hopSec: 0.0116, duration: dur, cues: [], sections: [] });

test('a grid that runs away is fixed by one click late in the song', () => {
    // real tempo 120.12, grid 120: 180 ms off after three minutes
    const map = grid(), real = i => 0.5 + i * 60 / 120.12;
    const i = 360, r = pinBeat(map, real(i));
    for (const k of [0, 100, 250, 360, 395]) assert.ok(Math.abs(r.beats[k + (r.beats.length > map.beats.length ? 1 : 0)].time - real(k)) < 0.012 || Math.abs(r.beats[k].time - real(k)) < 0.012, `Beat ${k}`);
});

test('a click in the first bars moves the whole grid', () => {
    const map = grid(), r = pinBeat(map, map.beats[4].time + 0.05);
    for (const t of [10, 100, 190]) assert.ok(Math.abs((r.beats[nearestBeat(r.beats, t)].time - 0.55) % 0.5) < 1e-6 || Math.abs((r.beats[nearestBeat(r.beats, t)].time - 0.55) % 0.5 - 0.5) < 1e-6);
});

test('two clicks: what was right before a cut stays, what follows moves', () => {
    let map = grid();
    map = { ...map, ...pinBeat(map, map.beats[200].time) };
    const r = pinBeat(map, map.beats[204].time + 0.09);
    assert.ok(Math.abs(r.beats[100].time - map.beats[100].time) < 1e-6);
    assert.ok(Math.abs(r.beats[380].time - map.beats[380].time - 0.09) < 1e-6);
    assert.equal(r.gridPins.length, 2);
});

test('"this is the 1" counts the bars from there', () => {
    const map = grid();
    const r = pinBeat(map, map.beats[42].time, { one: true });
    assert.ok(r.beats[42].isDownbeat && r.beats[2].isDownbeat && !r.beats[0].isDownbeat);
    const again = relabelBars(r.beats, [101]);
    assert.deepEqual(barRestarts(again), [101]);
    assert.deepEqual(barRestarts(shiftBeatGrid(again, 0.01, 200, 0.0116)), [101]);
    assert.deepEqual(barRestarts(rotateDownbeat(again, 1, 0.0116)), [102]);
});

test('cues, parts and camera points move with their beat', () => {
    const map = grid();
    map.cues = [{ time: map.beats[300].time }];
    map.sections = [{ startTime: 0, endTime: map.beats[200].time }, { startTime: map.beats[200].time, endTime: 200 }];
    map.showParts = [{ start: map.beats[200].time, type: 'drop' }];
    const r = pinBeat(map, map.beats[300].time + 0.1);
    moveSong(map, r.move);
    assert.ok(Math.abs(map.cues[0].time - r.beats[300].time) < 1e-6);
    assert.ok(Math.abs(map.sections[1].startTime - r.beats[200].time) < 1e-6 && map.sections[0].startTime === 0);
    assert.ok(Math.abs(map.showParts[0].start - r.beats[200].time) < 1e-6);
});

test('clicks snap to a drum hit nearby, impossible pins are refused', () => {
    assert.equal(snapToHit(10.03, [9, 10, 11]), 10);
    assert.equal(snapToHit(10.3, [9, 10, 11]), 10.3);
    const map = grid();
    map.gridPins = [map.beats[100].time];
    assert.equal(pinBeat(map, map.beats[100].time + 0.05, { index: 101 }), null);
    assert.equal(pinBeat({ beats: [] }, 3), null);
});
