// Instrument tracks (src/Stems.js), drum patterns per bar (src/DrumPatterns.js),
// instrument lanes (src/InstrumentLanes.js) and the instrument-driven laser
// cues of a generated show (src/ShowLaserLayers.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeStems, fitSteadyGrid, gridHitShare, entryDownbeatPhase, stemLevel, STEM_NAMES } from '../src/Stems.js';
import { findDrumHits, drumStyle, barGrid, meanLevel } from '../src/DrumPatterns.js';
import { chunkActivity, pickRoles, laneGroups, roleLayer, songReference, rolesText } from '../src/InstrumentLanes.js';
import { laserLayerCues } from '../src/ShowLaserLayers.js';
import { normalizeLayer, parseGroup, resolveGroup, layerGate, layerAim } from '../src/LaserLayers.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { simulateLaserMatrix, instrumentFollow } from '../src/LaserMatrix.js';

const BPM = 128, BEAT = 60 / BPM;
const PATTERNS = new Set(ALL_PATTERN_NAMES);

/** 4/4 loop: kick every beat, snare on 2 + 4, hi-hat on the offbeats; from `dropAt` s also a bass note. */
function loop(sec, { sr = 22050, dropAt = Infinity, kickFrom = 0 } = {}) {
    const n = Math.round(sr * sec), mono = new Float32Array(n);
    let seed = 7, prevN = 0;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
    for (let i = 0; i < n; i++) {
        const t = i / sr, tb = t % BEAT, bi = Math.floor(t / BEAT);
        const kick = t >= kickFrom && tb < 0.2 ? Math.sin(2 * Math.PI * (60 + 90 * Math.max(0, 0.12 - tb)) * tb) * Math.exp(-tb * 25) : 0;
        const sn = (bi % 2 === 1 && tb < 0.15) ? (rnd() * 0.5 + Math.sin(2 * Math.PI * 190 * tb) * 0.4) * Math.exp(-tb * 30) : 0;
        const th = (t + BEAT / 2) % BEAT;
        const nz = rnd(), hp = nz - prevN; prevN = nz;
        const hat = th < 0.03 ? hp * Math.exp(-th * 120) * 0.3 : 0;
        const bass = t >= dropAt ? Math.sin(2 * Math.PI * 55 * t) * 0.35 : 0;
        mono[i] = kick + sn + hat + bass + Math.sin(2 * Math.PI * 440 * t) * 0.04;
    }
    return { mono, sr };
}
const grid = (sec, first = 0) => {
    const beats = [];
    for (let i = 0, t = first; t < sec; i++, t += BEAT) beats.push({ time: t, index: i, beatInBar: i % 4, bar: Math.floor(i / 4), isDownbeat: i % 4 === 0 });
    return beats;
};

test('instrument tracks: kick onsets sit on the beats, every track has a level curve', () => {
    const { mono, sr } = loop(10);
    const st = analyzeStems(mono, sr);
    for (const k of STEM_NAMES) assert.equal(st.env[k].length, st.N, k);
    const kicks = [...st.onsets.kick.times];
    assert.ok(Math.abs(kicks.length - 10 / BEAT) <= 3, `kicks ${kicks.length}`);
    const off = kicks.map(t => Math.min(t % BEAT, BEAT - (t % BEAT)));
    assert.ok(off.reduce((a, b) => a + b, 0) / off.length < 0.025, 'kicks on the beat');
    assert.ok(stemLevel(st, 'kick', 0.01 + st.t0) > stemLevel(st, 'kick', BEAT / 2 + st.t0));
});

test('steady grid: tempo and phase come back from kicks, even with misses and extras', () => {
    let seed = 3;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const kicks = [];
    for (let t = 0.31; t < 120; t += 60 / 125.99) if (rnd() > 0.15) kicks.push(t + (rnd() - 0.5) * 0.01);
    for (let k = 0; k < 40; k++) kicks.push(rnd() * 120);
    kicks.sort((a, b) => a - b);
    const fit = fitSteadyGrid(kicks, 125.4, 120);
    assert.ok(fit, 'fits');
    assert.ok(Math.abs(fit.bpm - 125.99) < 0.02, `bpm ${fit.bpm}`);
    const times = [];
    for (let t = fit.anchor; t < 120; t += 60 / fit.bpm) times.push(t);
    assert.ok(gridHitShare(times, kicks) > 0.7, `share ${gridHitShare(times, kicks)}`);
});

test('drum patterns per bar: kicks on every beat, snare on 2 and 4, hats between', () => {
    const { mono, sr } = loop(12);
    const st = analyzeStems(mono, sr);
    const beats = grid(12);
    assert.equal(barGrid(beats)[0].sixteenths.length, 16);
    const d = findDrumHits(st, beats);
    const full = d.bars.slice(1, -1);
    const four = full.filter(b => drumStyle(b) === 'four').length;
    assert.ok(four >= full.length * 0.8, full.map(b => b.pattern).join(' '));
    const onTwoFour = [...d.snare].filter(t => Math.abs(((t / BEAT) % 2) - 1) < 0.12).length;
    assert.ok(d.snare.length > 0 && onTwoFour >= d.snare.length * 0.7, `snares ${onTwoFour}/${d.snare.length}`);
    assert.ok(d.hat.length >= full.length * 2, `hats ${d.hat.length}`);
});

test('drum patterns: no kicks where the kick track is silent', () => {
    const { mono, sr } = loop(16, { kickFrom: 8 });
    const st = analyzeStems(mono, sr);
    const d = findDrumHits(st, grid(16));
    const early = [...d.kick].filter(t => t < 7.5).length, late = [...d.kick].filter(t => t > 8.5).length;
    assert.ok(late >= 10, `late ${late}`);
    assert.ok(early <= 1, `early ${early}`);
    assert.ok(meanLevel(st, 'kick', 9, 15) > 3 * meanLevel(st, 'kick', 1, 7));
});

test('downbeat from the entries: kick + bass come in on beat 3 of the grid → phase 2', () => {
    const hop = 0.01, N = 6000, env = {};
    for (const k of STEM_NAMES) env[k] = new Float32Array(N);
    const beatTimes = [];
    for (let i = 0; i * 0.5 < 59; i++) beatTimes.push(i * 0.5);
    // entries at beat 18 and 50 (18 % 4 = 2): kick + bass on from there for 16 beats
    for (const b0 of [18, 50]) for (let f = Math.round(b0 * 0.5 / hop); f < Math.round((b0 + 16) * 0.5 / hop); f++) { env.kick[f] = 0.8; env.bass[f] = 0.7; }
    const r = entryDownbeatPhase({ env, hopSec: hop, t0: 0 }, beatTimes);
    assert.equal(r.phase, 2);
    assert.ok(r.share > 0.7 && r.entries >= 2);
});

test('roles: drops play kick + snare first, quiet parts the vocal and melody', () => {
    const lv = (o) => ({ kick: 0, snare: 0, hat: 0, bass: 0, lead: 0, vocal: 0, ...o });
    const drop = { lv: lv({ kick: 1, bass: 0.9, lead: 0.8, hat: 0.7, vocal: 0.2 }), vocalAbs: 0.1, kicks: 4, kickOnly: 4, hats: 8, backbeat: 1, roll: 0, four: 1 };
    assert.deepEqual(pickRoles(drop, 'drop', 3), ['kick', 'snare', 'lead']);
    const verse = { lv: lv({ lead: 0.9, vocal: 1, bass: 0.7 }), vocalAbs: 0.4, kicks: 0, kickOnly: 0, hats: 0, backbeat: 0, roll: 0, four: 0 };
    assert.deepEqual(pickRoles(verse, 'strophe', 3), ['vocal', 'lead', 'bass']);
    // a vocal over big drums keeps a lane
    assert.ok(pickRoles({ ...drop, lv: { ...drop.lv, vocal: 1 }, vocalAbs: 0.4 }, 'drop', 3).includes('vocal'));
    // a thin vocal (quiet in absolute terms) is no role
    assert.ok(!pickRoles({ ...verse, vocalAbs: 0.1 }, 'strophe', 3).includes('vocal'));
    assert.deepEqual(pickRoles({ lv: lv({}), vocalAbs: 0, kicks: 0, kickOnly: 0, hats: 0, backbeat: 0, roll: 0, four: 0 }, 'intro', 3), []);
    assert.equal(rolesText(['kick', 'lead']), 'Kick + Melodie');
});

test('lanes split the rig without overlap, cover every laser and are mirrored blocks', () => {
    for (const layout of ['block', 'verteilt']) for (let n = 1; n <= 3; n++) for (const count of [24, 180]) {
        const groups = laneGroups(n, layout);
        assert.equal(groups.length, n);
        const seen = new Array(count).fill(0);
        for (const g of groups) {
            const idx = resolveGroup(parseGroup(g), count);
            const set = new Set(idx);
            // like real projector groups: the same lasers on both sides of the stage …
            for (const i of idx) assert.ok(set.has(count - 1 - i), `${g}: laser ${i} has no mirror partner`);
            // … and neighbours, never every 2nd / 3rd beam
            const left = idx.filter(i => i < count / 2);
            assert.ok(left.length && left[left.length - 1] - left[0] === left.length - 1, `${g} is not one block per side`);
            for (const i of idx) seen[i]++;
        }
        assert.ok(seen.every(c => c === 1), `${layout} ${n}: ${seen.join('')}`);
    }
});

test('"|" joins groups (both ends of the rig)', () => {
    assert.deepEqual(resolveGroup(parseGroup('teil1/4|teil4/4'), 8), [0, 1, 6, 7]);
    assert.deepEqual(resolveGroup(parseGroup('teil1/4|teil4/4'), 8), resolveGroup(parseGroup('aussen'), 8));
    assert.throws(() => parseGroup('|'), /zwei Gruppen/);
});

test('every role gives a valid laser cue', () => {
    const act = { kickOnly: 4, hats: 8 };
    for (const role of ['kick', 'snare', 'roll', 'hat', 'bass', 'lead', 'vocal']) for (const type of ['drop', 'strophe']) for (const look of [0, 1, 3]) {
        const v = roleLayer(role, 'mitte&gerade', { type, look, hue: 300, act });
        const r = normalizeLayer(v, { patternNames: PATTERNS });
        assert.deepEqual(r.errors, [], JSON.stringify(v));
    }
    // one partner colour opposite the show colour; white only for the snare in a drop
    assert.equal(roleLayer('lead', 'alle', { hue: 300 }).color, 120);
    assert.equal(roleLayer('vocal', 'mitte', { hue: 300 }).color, 120);
    assert.equal(roleLayer('snare', 'mitte', { type: 'drop', hue: 300 }).color, 'weiss');
    assert.equal(roleLayer('snare', 'mitte', { type: 'strophe', hue: 300 }).color, undefined);
    assert.equal(roleLayer('kick', 'alle', { act: { kickOnly: 1 } }).hit, 'beat');
    // nothing flashes faster than the beat: no hi-hat / note flashes
    for (const role of ['kick', 'snare', 'roll', 'hat', 'bass', 'lead', 'vocal']) for (const type of ['drop', 'strophe']) {
        const v = roleLayer(role, 'mitte', { type, hue: 0, act });
        assert.ok(!['hat', 'lead', 'bass', 'vocal'].includes(v.hit), `${role}: hit ${v.hit}`);
        assert.equal(v.mirror, true);
    }
});

/** Song map with instrument tracks drawn by hand: 32 bars, drums + bass from bar 17, vocal in bars 1–16. */
function handMap() {
    const bars = 32, sec = bars * 4 * BEAT + 1, hop = 0.0116, N = Math.ceil(sec / hop);
    const env = {}, onsets = {};
    for (const k of STEM_NAMES) { env[k] = new Float32Array(N); onsets[k] = { times: new Float64Array(0), strength: new Float32Array(0) }; }
    const drop = 16 * 4 * BEAT;
    for (let f = 0; f < N; f++) {
        const t = f * hop;
        // the melody plays in half-beat notes in the drop: its lane's brightness follows them
        env.lead[f] = t < 16 * 4 * BEAT || (t % BEAT) < BEAT / 2 ? 0.6 : 0.1;
        if (t < drop) env.vocal[f] = 0.7;
        else { env.kick[f] = 0.8; env.bass[f] = 0.7; env.hat[f] = 0.5; }
    }
    const beats = grid(sec);
    const kick = [], snare = [], hat = [];
    const drumBars = [];
    for (const b of beats.filter(x => x.isDownbeat)) {
        const on = b.time >= drop - 0.01;
        drumBars.push({ time: b.time, kick: on ? 4 : 0, snare: on ? 2 : 0, hat: on ? 4 : 0, pattern: on ? 'K.h.X.h.K.h.X.h.' : '................' });
        if (on) for (let k = 0; k < 4; k++) { kick.push(b.time + k * BEAT); hat.push(b.time + (k + 0.5) * BEAT); if (k % 2) snare.push(b.time + k * BEAT); }
    }
    const lead = [];
    for (let t = 0; t < sec; t += BEAT / 2) lead.push(t);
    onsets.lead = { times: Float64Array.from(lead), strength: new Float32Array(lead.length).fill(1) };
    const drums = { kick: Float64Array.from(kick), kickStrength: new Float32Array(kick.length).fill(1), snare: Float64Array.from(snare), snareStrength: new Float32Array(snare.length).fill(1), hat: Float64Array.from(hat), hatStrength: new Float32Array(hat.length).fill(1), bars: drumBars };
    return { bpm: BPM, beats, duration: sec, stems: { hopSec: hop, t0: 0, N, env, onsets, pitch: { lead: new Float32Array(N).fill(0.7), bass: new Float32Array(N).fill(NaN) }, drums } };
}

test('generated laser cues follow the instruments: vocal + melody before the drop, kick + snare in it', () => {
    const map = handMap();
    const barSec = 4 * BEAT;
    const parts = [
        { start: 0, end: 16 * barSec, type: 'strophe', label: 'Strophe' },
        { start: 16 * barSec, end: map.duration, type: 'drop', label: 'Drop 1', isDropStart: true },
    ];
    const cues = laserLayerCues(map, parts, { style: 'normal', barNo: t => Math.floor(t / barSec) + 1, hueAt: () => 300 });
    for (const c of cues) assert.deepEqual(normalizeLayer(c.value, { patternNames: PATTERNS }).errors, [], JSON.stringify(c.value));
    const before = cues.filter(c => c.time < 16 * barSec - 0.01).map(c => c.value);
    assert.ok(before.some(v => v.follow === 'vocal'), 'vocal lane');
    assert.ok(before.some(v => v.follow === 'lead' && v.aim === 'lead'), 'melody lane');
    assert.ok(!before.some(v => v.hit === 'kick' || v.hit === 'beat'), 'no kick before the drums come in');
    const inDrop = cues.filter(c => Math.abs(c.time - 16 * barSec) < 0.01).map(c => c.value);
    assert.ok(inDrop.some(v => v.hit === 'kick' || v.hit === 'beat'), JSON.stringify(inDrop));
    assert.ok(inDrop.some(v => v.hit === 'snare' && v.color === 'weiss'));
    // the drop gets a new layout after 8 bars
    assert.ok(cues.some(c => Math.abs(c.time - 24 * barSec) < 0.01 && !c.value.reset));
    // no cue repeats an unchanged line-up inside the verse
    assert.ok(cues.filter(c => c.time > 0.01 && c.time < 16 * barSec - 0.01).length === 0, 'verse holds');

    // and in the matrix those lanes really follow different instruments
    const m = simulateLaserMatrix(map, [{ time: 0, action: 'pattern', value: 'fan' }, ...cues], { lasers: 24, fps: 40, from: 16 * barSec, to: 24 * barSec });
    m.hits = map.stems.drums;
    const r = instrumentFollow(m, map);
    assert.ok(r.instruments >= 2, JSON.stringify(r.count));
});

test('without instrument tracks the old templates are used', () => {
    const map = handMap();
    delete map.stems;
    const barSec = 4 * BEAT;
    const cues = laserLayerCues(map, [{ start: 0, end: 16 * barSec, type: 'strophe', label: 'Strophe' }]);
    assert.ok(cues.some(c => c.value.lasers === 'aussen'));
    assert.deepEqual(laserLayerCues(handMap(), [{ start: 0, end: 16 * barSec, type: 'strophe', label: 'S' }], { instruments: false }).map(c => c.value.lasers), ['aussen', 'mitte']);
});

test('song reference: a track counts as loud against its own song', () => {
    const map = handMap();
    const dbs = map.beats.filter(b => b.isDownbeat).map(b => b.time);
    const { ref } = songReference(map.stems, dbs);
    const a = chunkActivity(map, dbs[20], dbs[24], ref);
    assert.ok(a.lv.kick > 0.9 && a.kicks === 4 && a.backbeat === 1);
    const b = chunkActivity(map, dbs[4], dbs[8], ref);
    assert.equal(b.kicks, 0);
});

test('layer: follow and aim read the instrument tracks', () => {
    const map = handMap();
    const m = { t: 1, beat: 2, beatSec: BEAT, stems: map.stems, hits: {} };
    const L = normalizeLayer({ lasers: 'alle', follow: 'vocal', aim: 'lead' }).layer;
    assert.ok(Math.abs(layerGate(L, 0, 4, m) - Math.min(1, 0.08 + 0.7 * 1.1)) < 1e-6);
    assert.ok(layerGate(L, 0, 4, { ...m, t: 40 }) < 0.1, 'vocal gone after the drop');
    assert.ok(layerAim(L, m) < 0, 'high melody lifts the beams');
    const H = normalizeLayer({ lasers: 'alle', hit: 'lead' }).layer;
    assert.ok(layerGate(H, 0, 4, { ...m, t: BEAT / 2 + 0.001 }) > 0.8);
    assert.ok(layerGate(H, 0, 4, { ...m, t: BEAT / 2 + 0.2 }) < layerGate(H, 0, 4, { ...m, t: BEAT / 2 + 0.01 }));
    assert.deepEqual(resolveGroup(parseGroup('mitte&gerade'), 8), [3, 5]);
});
