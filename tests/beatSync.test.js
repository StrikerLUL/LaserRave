import test from 'node:test';
import assert from 'node:assert/strict';
import {
    findBeatIndex, countBeatsInRange, getBeatInfo, BeatCrossingTracker, getOutputLatency,
    computeBandBins, EnvelopeFollower, AutoGain, LiveOnsetDetector, pickMotionRate, rephase, preDropBlackout,
} from '../src/BeatSync.js';
import { makeGridBeats } from '../src/MusicAnalysis.js';

const beats = makeGridBeats(120, 0, 20, 0.023, 0); // beat every 0.5 s, downbeat at 0

test('findBeatIndex / countBeatsInRange use the grid', () => {
    assert.equal(findBeatIndex(beats, -1), -1);
    assert.equal(findBeatIndex(beats, 0), 0);
    assert.equal(findBeatIndex(beats, 1.24), 2);
    assert.equal(countBeatsInRange(beats, 1.0, 3.0), 5);
    assert.equal(countBeatsInRange(beats, 3.0, 1.0), 0);
});

test('getBeatInfo gives a continuous phase and bar position', () => {
    const a = getBeatInfo(beats, 2.25);
    assert.ok(Math.abs(a.phase - 4.5) < 1e-9);
    assert.equal(a.beatInBar, 0);
    assert.equal(a.bar, 1);
    assert.ok(Math.abs(a.barPhase - 0.125) < 1e-9);
});

test('BeatCrossingTracker reports beats and downbeats at any frame rate', () => {
    for (const fps of [60, 144]) {
        const tr = new BeatCrossingTracker();
        let n = 0, d = 0;
        for (let t = 0.01; t < 4; t += 1 / fps) {
            const r = tr.update(beats, t);
            if (r.beat) n++;
            if (r.downbeat) d++;
        }
        assert.equal(n, 7, `${fps} fps beats`);   // beats at 0.5 … 3.5
        assert.equal(d, 1, `${fps} fps downbeats`); // downbeat at 2.0
    }
});

test('BeatCrossingTracker does not fire a burst after a seek', () => {
    const tr = new BeatCrossingTracker();
    tr.update(beats, 1.0);
    const r = tr.update(beats, 15.0);
    assert.equal(r.beat, false);
    assert.equal(tr.update(beats, 15.6).beat, true);
});

test('getOutputLatency adds output and base latency, ignores junk', () => {
    assert.equal(getOutputLatency(null), 0);
    assert.ok(Math.abs(getOutputLatency({ outputLatency: 0.2, baseLatency: 0.01 }) - 0.21) < 1e-9);
    assert.equal(getOutputLatency({ outputLatency: undefined, baseLatency: NaN }), 0);
    assert.equal(getOutputLatency({ outputLatency: 5 }), 1.0);
});

test('band bins follow the real sample rate', () => {
    const a = computeBandBins(44100, 2048);
    const b = computeBandBins(48000, 2048);
    const hz = (bin, sr) => bin * sr / 2048;
    assert.ok(hz(b.kick[0], 48000) <= 45 && hz(b.kick[1], 48000) >= 150);
    assert.ok(b.high[0] < a.high[0], '48 kHz needs lower bin numbers for the same Hz');
    for (const [lo, hi] of Object.values(b)) assert.ok(hi > lo && hi <= 1024);
});

test('EnvelopeFollower attacks fast and releases slowly, independent of fps', () => {
    const run = (fps) => {
        const e = new EnvelopeFollower(0.005, 0.2);
        for (let t = 0; t < 0.05; t += 1 / fps) e.process(1, 1 / fps);
        const peak = e.value;
        for (let t = 0; t < 0.2; t += 1 / fps) e.process(0, 1 / fps);
        return [peak, e.value];
    };
    const [p60, r60] = run(60), [p144, r144] = run(144);
    assert.ok(p60 > 0.95 && p144 > 0.95);
    assert.ok(Math.abs(r60 - r144) < 0.05, `${r60} vs ${r144}`);
    assert.ok(r60 > 0.25 && r60 < 0.5);
});

test('AutoGain lifts a quiet signal to full range', () => {
    const g = new AutoGain(8, 0.05);
    let v = 0;
    for (let i = 0; i < 600; i++) v = g.process(0.2, 1 / 60);
    assert.ok(v > 0.99);
});

test('LiveOnsetDetector finds kicks with a time-based refractory period', () => {
    for (const fps of [60, 144]) {
        const d = new LiveOnsetDetector({ minIntervalSec: 0.2 });
        let hits = 0;
        for (let t = 0; t < 8; t += 1 / fps) {
            const ph = t % 0.5;
            const level = ph < 0.08 ? 0.9 : 0.1;
            if (d.process(level, 1 / fps)) hits++;
        }
        assert.ok(hits >= 14 && hits <= 16, `${fps} fps hits ${hits}`);
        assert.ok(Math.abs(d.estimateBpm() - 120) < 3, `bpm ${d.estimateBpm()}`);
    }
});

test('motion rate is musical and phase stays continuous on change', () => {
    assert.equal(pickMotionRate(0.9, true, 0), 2);
    assert.equal(pickMotionRate(0.6, false, 0), 1);
    assert.equal(pickMotionRate(0.2, false, 0), 0.5);
    const phase = 37.3, off = rephase(phase, 1, 0.4, 2);
    assert.ok(Math.abs((phase * 2 + off) - (phase * 1 + 0.4)) < 1e-9);
});

test('pre-drop blackout ramps in over the last beat only', () => {
    assert.equal(preDropBlackout([30], 28, 0.5), 0);
    assert.ok(preDropBlackout([30], 29.6, 0.5) > 0);
    assert.equal(preDropBlackout([30], 29.99, 0.5), 1);
    assert.equal(preDropBlackout([30], 30.1, 0.5), 0);
});
