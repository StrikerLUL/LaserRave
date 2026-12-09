import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudioData } from '../src/MusicAnalysis.js';
import { simulateShow } from '../src/ShowSimulation.js';
import { createPatternDeciderState, decidePattern } from '../src/PatternDecider.js';

// Synthetic song with a structure: quiet pad intro without drums (0–8 s),
// groove (8–20 s), break without kick (20–30 s), drop (30–52 s).
function structuredSong({ bpm = 126, dur = 52, sr = 22050 } = {}) {
    const x = new Float32Array(Math.floor(sr * dur));
    const ib = 60 / bpm, off = 0.1;
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < x.length; i++) {
        const t = i / sr;
        x[i] += Math.sin(2 * Math.PI * 220 * t) * Math.sin(2 * Math.PI * 0.25 * t) * 0.05; // pad
    }
    const kicks = [], drumHits = [];
    for (let k = 0; ; k++) {
        const t0 = off + k * ib;
        if (t0 >= dur) break;
        const s0 = Math.floor(t0 * sr);
        const drums = t0 >= 8 && !(t0 > 20 && t0 < 30);
        const drop = t0 >= 30;
        if (drums) {
            kicks.push(t0); drumHits.push(t0);
            for (let i = 0; i < sr * 0.25 && s0 + i < x.length; i++) {
                const tt = i / sr;
                x[s0 + i] += Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 12) * (drop ? 0.8 : 0.55);
            }
            const h0 = Math.floor((t0 + ib / 2) * sr);
            for (let i = 0; i < sr * 0.04 && h0 + i < x.length; i++) x[h0 + i] += rnd() * Math.exp(-i / sr * 80) * 0.12;
        }
        if (drop) { // loud saw lead in the drop
            for (let i = 0; i < ib * sr && s0 + i < x.length; i++) x[s0 + i] += ((i * 330 / sr) % 1 - 0.5) * 0.12;
        }
        if (t0 > 24 && t0 < 30) { // snare roll in the break
            drumHits.push(t0);
            const s1 = Math.floor(t0 * sr);
            for (let i = 0; i < sr * 0.05 && s1 + i < x.length; i++) x[s1 + i] += rnd() * Math.exp(-i / sr * 40) * 0.25;
        }
    }
    return { x, sr, kicks, drumHits };
}

const song = structuredSong();
const map = analyzeAudioData(song.x, song.sr);
const sim = simulateShow(map);

test('show: no kick hits in the drumless intro', () => {
    const early = [...sim.hits.kick].filter(t => t < 7.5);
    assert.ok(early.length <= 1, `hits in intro: ${early.map(t => t.toFixed(2)).join(', ')}`);
});

// The laser hits follow kicks and on-beat snares, so a hit on the snare roll is right.
test('show: laser hits land on real drum hits (precision and recall)', () => {
    const near = (arr, t, tol) => arr.some(k => Math.abs(k - t) <= tol);
    const hits = [...sim.hits.kick];
    const good = hits.filter(t => near(song.drumHits, t, 0.05)).length;
    const found = song.kicks.filter(k => near(hits, k, 0.05)).length;
    assert.ok(hits.length > 0);
    assert.ok(good / hits.length >= 0.9, `precision ${good}/${hits.length}`);
    assert.ok(found / song.kicks.length >= 0.8, `recall ${found}/${song.kicks.length}`);
});

test('show: drop looks (strobe / scatter / random hits) only in drops', () => {
    assert.equal(sim.dropLooksOutsideDrops, 0, JSON.stringify(sim.byType));
});

test('show: several different looks over the song', () => {
    assert.ok(sim.patterns.size >= 4, [...sim.patterns].join(', '));
    assert.ok(sim.switches >= 4 && sim.switches < 60, `switches ${sim.switches}`);
});

test('decider: flickering band levels do not keep the drop look on', () => {
    const st = createPatternDeciderState();
    const base = {
        bass: 0.5, mid: 0.3, high: 0.3, energy: 0.6, kick: 0.3, buildUp: 0, melody: 0.2, drums: 0.3,
        section: { id: 0, type: 'strophe', pattern: 'fan' }, isSilent: false, hasGrid: true,
        dt: 1 / 60, vocal: 0, forced: null, playing: true, theme: 'dynamic', variety: 0.5,
    };
    assert.equal(decidePattern(st, { ...base, isPeakDrop: true, energy: 0.95, gridCross: { downbeat: true } }), 'scatter');
    let p;
    for (let k = 0; k < 60 * 4; k++) {
        const flip = k % 2 === 0; // bass-heavy and treble-heavy every other frame
        p = decidePattern(st, {
            ...base, isPeakDrop: false, bass: flip ? 0.8 : 0.1, high: flip ? 0.1 : 0.8,
            gridCross: { downbeat: k % 60 === 0 },
        });
    }
    assert.notEqual(p, 'scatter');
});
