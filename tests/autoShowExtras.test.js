import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAutoShow, effectCues, cueCounts, applyAutoShow, undoAutoShow } from '../src/AutoShow.js';
import { GENRES, GENRE_LABELS, guessGenre, resolveGenre } from '../src/ShowGenres.js';
import { generateShow, POOLS } from '../src/ShowGenerator.js';
import { makeAutoCameraPath } from '../src/AutoCamera.js';
import { getCameraBounds, isInBounds } from '../src/CameraDirector.js';
import { sampleCameraPath, shotStarts } from '../src/CameraPath.js';
import { CUE_ACTIONS, CUE_LABELS, EFFECT_CUE_VALUES, ledCueAt, sanitizeCues } from '../src/Cues.js';
import { VISUALS } from '../src/LedVisuals.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { makeGridBeats } from '../src/MusicAnalysis.js';
import { buildShowFile, validateShowFile } from '../src/ShowFile.js';
import { CUE_MARKER_COLORS, EXTRAS_DEFAULTS } from '../src/ShowExtras.js';

const HOP = 0.023;
/** Fake analysed song: intro 8, verse 16, build 8, drop 16, break 8, build 8, drop 16 (louder), outro 8 bars. */
function fakeSong(bpm = 128) {
    const bar = 240 / bpm, first = 0.4;
    const plan = [['intro', 8, 0.15], ['strophe', 16, 0.35], ['buildup', 8, 0.45], ['drop', 16, 0.8], ['strophe', 8, 0.3], ['buildup', 8, 0.45], ['drop', 16, 0.95], ['outro', 8, 0.15]];
    const total = plan.reduce((a, p) => a + p[1], 0);
    const duration = first + total * bar + 1;
    const beats = makeGridBeats(bpm, first, duration, HOP, 0);
    const N = Math.ceil(duration / HOP);
    const energyMap = new Float32Array(N), bassMap = new Float32Array(N), kickMap = new Float32Array(N), buildUpMap = new Float32Array(N);
    const sections = [];
    let b0 = 0;
    for (const [type, n, lvl] of plan) {
        const st = first + b0 * bar, en = first + (b0 + n) * bar;
        for (let f = Math.floor(st / HOP); f < Math.min(N, en / HOP); f++) { energyMap[f] = lvl; bassMap[f] = type === 'drop' ? lvl : lvl * 0.5; kickMap[f] = type === 'drop' ? 0.8 : 0.1; if (type === 'buildup') buildUpMap[f] = 0.7; }
        sections.push({ startTime: b0 === 0 ? 0 : st, endTime: en, startFrame: Math.round(st / HOP), endFrame: Math.round(en / HOP), type, avgEnergy: lvl, isDropStart: type === 'drop' });
        b0 += n;
    }
    return { bpm, beats, sections, energyMap, bassMap, kickMap, buildUpMap, hopSec: HOP, N, duration, bar, first };
}

test('effect cue kinds exist everywhere (labels, markers, menus, show files)', () => {
    for (const a of ['pyro', 'co2', 'fireworks', 'led']) {
        assert.ok(CUE_ACTIONS.includes(a), a);
        assert.ok(CUE_LABELS[a] && CUE_MARKER_COLORS[a], a);
    }
    for (const [v] of EFFECT_CUE_VALUES.led) assert.ok(VISUALS[v], v);
    const cues = sanitizeCues([{ time: 1, action: 'pyro', value: '2' }, { time: 2, action: 'led', value: 'tunnel' }, { time: 3, action: 'fireworks', value: 'gross' }, { time: 4, action: 'co2' }]);
    assert.equal(cues.length, 4);
    const file = buildShowFile({ song: { name: 'x.wav', duration: 10, bpm: 120 }, cues });
    assert.deepEqual(validateShowFile(file, { patternNames: ALL_PATTERN_NAMES }).errors, []);
    assert.equal(ledCueAt(cues, 1.5), null);
    assert.equal(ledCueAt(cues, 2.5), 'tunnel');
    assert.equal(ledCueAt(sanitizeCues([...cues, { time: 5, action: 'led', value: 'auto' }]), 6), null, '"auto" gives the wall back to the menu');
});

test('genres: every pattern exists, guess from tempo, labels', () => {
    for (const [g, spec] of Object.entries(GENRES)) {
        assert.ok(GENRE_LABELS[g], g);
        for (const [type, pool] of Object.entries(spec.pools || {})) {
            assert.ok(POOLS[type], `${g}: part ${type}`);
            for (const p of pool) assert.ok(ALL_PATTERN_NAMES.includes(p), `${g}/${type}: ${p}`);
        }
        for (const v of Object.values(spec.led)) assert.ok(VISUALS[v], `${g}: led ${v}`);
    }
    assert.equal(guessGenre(174), 'dnb');
    assert.equal(guessGenre(150), 'hardstyle');
    assert.equal(guessGenre(130), 'techno');
    assert.equal(guessGenre(122), 'house');
    assert.equal(guessGenre(100), 'pop');
    assert.equal(resolveGenre('auto', 174), 'dnb');
    assert.equal(resolveGenre('pop', 174), 'pop');
    assert.equal(EXTRAS_DEFAULTS.autoShowGenre, 'auto');
});

test('genres change the show: own patterns, Pop has no strobe in "normal", Hardstyle a long one', () => {
    const map = fakeSong();
    const used = g => new Set(generateShow(map, { genre: g, seed: 1 }).cues.filter(c => c.action === 'pattern').map(c => c.value));
    const techno = used('techno');
    const dropPool = new Set([...GENRES.techno.pools.drop, ...GENRES.techno.pools.strophe, ...POOLS.intro, ...POOLS.buildup, ...POOLS.outro, ...POOLS.break]);
    for (const p of techno) assert.ok(dropPool.has(p), p);
    assert.ok(!generateShow(map, { genre: 'pop', style: 'normal' }).cues.some(c => c.action === 'strobe'));
    const hs = generateShow(map, { genre: 'hardstyle', style: 'normal' }).cues.filter(c => c.action === 'strobe');
    assert.ok(hs.length && hs.every(c => c.beats === 7));
    // without a genre the generator stays as before
    assert.deepEqual(generateShow(map, { seed: 2 }).cues, generateShow(map, { seed: 2, genre: null }).cues);
});

test('effect cues: LED per part, pyro + CO₂ on drops, fireworks at the strongest drop only', () => {
    const map = fakeSong();
    const { parts } = generateShow(map, { genre: 'techno' });
    const fx = effectCues(map, parts, { style: 'normal', genre: 'techno' });
    const of = a => fx.filter(c => c.action === a);
    assert.equal(of('led').length, parts.length);
    const drops = parts.filter((p, i) => p.type === 'drop' && parts[i - 1].type !== 'drop');
    assert.equal(drops.length, 2);
    for (const d of drops) {
        assert.ok(of('pyro').some(c => Math.abs(c.time - d.start) < 1e-3), 'pyro at drop');
        assert.ok(of('co2').some(c => Math.abs(c.time - d.start) < 1e-3), 'co2 at drop');
    }
    assert.equal(of('fireworks').length, 1);
    assert.ok(Math.abs(of('fireworks')[0].time - drops[1].start) < 1e-3, 'the louder second drop');
    const calm = effectCues(map, parts, { style: 'ruhig', genre: 'techno' });
    assert.equal(calm.filter(c => c.action === 'co2').length, 0);
    assert.equal(calm.filter(c => c.action === 'pyro').length, 1);
    const wild = effectCues(map, parts, { style: 'wild', genre: 'hardstyle' });
    assert.ok(wild.filter(c => c.action === 'pyro').length > of('pyro').length);
    // the whole show with effects is a valid show file
    const show = makeAutoShow(map, { genre: 'techno', effects: true, duration: map.duration });
    assert.match(show.summary, /^Techno: \d+ Cues \(\d+ Effekte\)/);
    assert.match(cueCounts(show.cues), /Pyro \d+/);
    const file = buildShowFile({ song: { name: 'x.wav', duration: map.duration, bpm: map.bpm }, cues: show.cues });
    assert.deepEqual(validateShowFile(file, { patternNames: ALL_PATTERN_NAMES, duration: map.duration }).errors, []);
    assert.ok(!makeAutoShow(map, { genre: 'techno' }).cues.some(c => c.action === 'pyro'), 'effects only on request');
});

test('camera path: inside the audience zone, push-in before the drop, cuts in the drop', () => {
    const map = fakeSong();
    for (const preset of ['openair', 'berghain', 'arena', 'basement']) {
        const bounds = getCameraBounds(preset);
        const show = makeAutoShow(map, { genre: 'house', cameraBounds: bounds, duration: map.duration });
        const path = show.cameraPath;
        assert.ok(path.length > 8, preset);
        for (const k of path) {
            const p = { x: k.pos[0], y: k.pos[1], z: k.pos[2] };
            assert.ok(isInBounds(p, bounds, 1e-3), `${preset}: ${k.pos}`);
            assert.ok(k.time >= 0 && k.time <= map.duration + 1e-3);
        }
        for (let i = 1; i < path.length; i++) assert.ok(path[i].time > path[i - 1].time);
        const drop = show.parts.find(p => p.type === 'drop');
        const starts = shotStarts(path);
        assert.ok(starts.some(t => Math.abs(t - drop.start) < 1e-3), `${preset}: cut exactly on the drop`);
        assert.ok(starts.filter(t => t >= drop.start - 1e-3 && t < drop.end).length >= 2, `${preset}: cuts in the drop`);
        const before = path.filter(k => k.time < drop.start).pop();
        assert.ok(before.fov < 45, `${preset}: zoomed in just before the drop`);
        assert.ok(sampleCameraPath(path, drop.start + 0.1));
    }
    assert.deepEqual(makeAutoCameraPath([], { bounds: getCameraBounds('openair') }), []);
    assert.equal(makeAutoShow(map, {}).cameraPath, null);
});

test('undo also brings back the old camera path', () => {
    const map = fakeSong();
    map.cameraPath = [{ id: 'a', time: 1, pos: [0, 2, 10], target: [0, 2, 0], fov: 50, ease: 'smooth' }];
    const before = JSON.stringify(map.cameraPath);
    const show = makeAutoShow(map, { cameraBounds: getCameraBounds('openair'), effects: true, duration: map.duration });
    const undo = applyAutoShow(map, show, sanitizeCues);
    assert.notEqual(JSON.stringify(map.cameraPath), before);
    undoAutoShow(map, undo);
    assert.equal(JSON.stringify(map.cameraPath), before);
    const m2 = fakeSong();
    const u2 = applyAutoShow(m2, makeAutoShow(m2, { cameraBounds: getCameraBounds('openair') }), sanitizeCues);
    undoAutoShow(m2, u2);
    assert.equal(m2.cameraPath, undefined);
});
