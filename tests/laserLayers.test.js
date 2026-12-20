import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    parseGroup, resolveGroup, normalizeLayer, laserLayersAt, layerGate, layerHsl, eventClock,
    kickOnly, parseLayerColor, describeLayer, LAYER_PRESETS, fitCtx, restoreCtx,
} from '../src/LaserLayers.js';
import { sanitizeCues, cueStateAt, CUE_ACTIONS } from '../src/Cues.js';
import { validateShowFile, buildShowFile, parseShowFile } from '../src/ShowFile.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { simulateLaserMatrix, drumFollow, laserSpread } from '../src/LaserMatrix.js';
import { laserLayerCues } from '../src/ShowLaserLayers.js';
import { generateShow } from '../src/ShowGenerator.js';
import { laserVertexShader, laserSpotsVertexShader } from '../src/shaders/laserShaders.js';

const names = new Set(ALL_PATTERN_NAMES);

test('laser groups: names, blocks, every n-th, number lists, left → right by position', () => {
    const g = s => resolveGroup(parseGroup(s), 8);
    assert.deepEqual(g('alle'), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual(g('links'), [0, 1, 2, 3]);
    assert.deepEqual(g('rechts'), [4, 5, 6, 7]);
    assert.deepEqual(g('mitte'), [2, 3, 4, 5]);
    assert.deepEqual(g('aussen'), [0, 1, 6, 7]);
    assert.deepEqual(g('ungerade'), [0, 2, 4, 6]); // laser 1, 3, 5, 7
    assert.deepEqual(g('gerade'), [1, 3, 5, 7]);
    assert.deepEqual(g('teil2/4'), [2, 3]);
    assert.deepEqual(g('jeder3+1'), [1, 4, 7]);
    assert.deepEqual(g('1,3-4'), [0, 2, 3]);
    assert.deepEqual(resolveGroup(parseGroup([2, 8]), 8), [1, 7]);
    assert.deepEqual(resolveGroup(parseGroup('1-20'), 4), [0, 1, 2, 3], 'numbers beyond the rig are skipped');
    // rig built right → left: "links" follows the x position, not the index
    assert.deepEqual(resolveGroup(parseGroup('links'), 4, [9, 3, -3, -9]), [3, 2]);
    assert.deepEqual(resolveGroup(parseGroup('links'), 1), [0]);
    for (const bad of ['oben', 'teil5/4', 'jeder1', '0', '', null]) assert.throws(() => parseGroup(bad), /Laser|teil|jeder|Nummer|Bereich|fehlt/);
});

test('laser cue values are checked, angles become radians', () => {
    const ok = normalizeLayer({ lasers: 'links', pattern: 'fan', color: 'rot', dim: 0.5, tilt: 10, hit: 'kick' }, { patternNames: names });
    assert.deepEqual(ok.errors, []);
    assert.equal(ok.layer.color, 0);
    assert.ok(Math.abs(ok.layer.tilt - 10 * Math.PI / 180) < 1e-9);
    const bad = normalizeLayer({ lasers: 'links', pattern: 'nope', color: 'lachs', dim: 2, hit: 'bassdrum', speed: 9 }, { patternNames: names });
    assert.equal(bad.layer, null);
    assert.equal(bad.errors.length, 5);
    assert.ok(normalizeLayer({ lasers: 'alle' }).warnings.some(w => /ändert nichts/.test(w)));
    assert.ok(normalizeLayer({ lasers: 'alle', farbe: 'rot', color: 'blau' }).warnings.some(w => /farbe/.test(w)));
    assert.equal(parseLayerColor('weiss'), 'white');
    assert.equal(parseLayerColor(315), 315);
    assert.equal(parseLayerColor('grün'), 120);
    assert.equal(parseLayerColor('regenbogen'), 'rainbow');
    assert.equal(parseLayerColor(400), undefined);
    for (const [, , v] of LAYER_PRESETS) assert.deepEqual(normalizeLayer(v, { patternNames: names }).errors, [], JSON.stringify(v));
    assert.match(describeLayer({ lasers: 'links', hit: 'kick', color: 0 }), /links · rot · auf kick/);
});

test('layers hold until the next laser cue; timed cues are short accents; reset clears', () => {
    const cues = sanitizeCues([
        { time: 0, action: 'pattern', value: 'fan' },
        { time: 1, action: 'laser', value: { lasers: 'links', color: 'rot' } },
        { time: 2, action: 'laser', value: { lasers: 'teil1/4', hit: 'kick' }, beats: 2 },
        { time: 5, action: 'laser', value: { lasers: 'alle', reset: true } },
    ]);
    assert.equal(cues[1].beats, null, 'no beats = holds');
    assert.equal(cues[2].beats, 2);
    assert.equal(laserLayersAt(cues, 0.5, 0.5, 8), null, 'before the first laser cue');
    let st = laserLayersAt(cues, 1.5, 0.5, 8);
    assert.equal(st.active, 4);
    assert.equal(st.layer[0].color, 0);
    assert.equal(st.layer[5], null);
    assert.deepEqual([st.rank[2], st.size[2]], [2, 4]);
    st = laserLayersAt(cues, 2.5, 0.5, 8); // accent on top of the colour, for 2 beats (1 s)
    assert.equal(st.layer[0].hit, 'kick');
    assert.equal(st.layer[0].color, 0, 'accent keeps the held colour');
    assert.equal(st.layer[2].hit, undefined);
    st = laserLayersAt(cues, 3.5, 0.5, 8);
    assert.equal(st.layer[0].hit, undefined, 'accent over');
    assert.equal(laserLayersAt(cues, 6, 0.5, 8).active, 0);
    assert.equal(laserLayersAt(sanitizeCues([{ time: 0, action: 'pattern', value: 'fan' }]), 1, 0.5, 8), null, 'no laser cues = old behaviour');
    // the shared cue state ignores laser cues
    assert.deepEqual(cueStateAt(cues, 3, 0.5), { pattern: 'fan', hue: null, blackout: false, strobe: false });
});

test('hit / chase gates follow drum hits and the beat grid', () => {
    const hits = { kick: Float64Array.from([1, 2, 3]), kickStrength: Float32Array.from([1, 1, 1]), snare: Float64Array.from([2]), snareStrength: Float32Array.from([1]), hat: [], hatStrength: [] };
    assert.deepEqual([...kickOnly(hits).kick], [1, 3], 'kick on a snare beat is a snare');
    const m = { t: 1.0, beat: 4, beatInBar: 0, bar: 1, hits, beatSec: 0.5 };
    const L = normalizeLayer({ lasers: 'alle', hit: 'kick' }).layer;
    assert.ok(layerGate(L, 0, 4, m) > 0.9, 'bright right on the kick');
    assert.ok(layerGate(L, 0, 4, { ...m, t: 1.4 }) < 0.15, 'dark between kicks');
    assert.ok(layerGate(L, 0, 4, { ...m, t: 2.05 }) < 0.15, 'no flash on the snare beat');
    const S = normalizeLayer({ lasers: 'alle', hit: 'snare' }).layer;
    assert.ok(layerGate(S, 0, 4, { ...m, t: 2.02 }) > 0.8);
    const C = normalizeLayer({ lasers: 'alle', chase: 'beat', steps: 4 }).layer;
    const lit = beat => [0, 1, 2, 3].map(r => layerGate(C, r, 4, { ...m, beat }));
    assert.deepEqual(lit(4.2), [1, 0, 0, 0]);
    assert.deepEqual(lit(5.2), [0, 1, 0, 0]);
    assert.deepEqual(lit(7.9), [0, 0, 0, 1]);
    const off = normalizeLayer({ lasers: 'alle', hit: 'offbeat' }).layer;
    assert.ok(layerGate(off, 0, 4, { ...m, beat: 4.5 }) > 0.95 && layerGate(off, 0, 4, { ...m, beat: 4.1 }) < 0.3);
    const wave = normalizeLayer({ lasers: 'alle', hit: 'beat', stagger: 0.5 }).layer;
    assert.ok(layerGate(wave, 0, 3, { ...m, beat: 4.1 }) > 2 * layerGate(wave, 2, 3, { ...m, beat: 4.1 }), 'stagger delays the right end');
    assert.equal(eventClock('takt', { ...m, beat: 6.5, beatInBar: 2, bar: 1 }).n, 1);
    const dim = normalizeLayer({ lasers: 'alle', dim: 0 }).layer;
    assert.equal(layerGate(dim, 0, 4, m), 0);
    assert.equal(layerGate(normalizeLayer({ lasers: 'alle', color: 'rot' }).layer, 0, 4, m), null, 'colour only: no gate');
    assert.deepEqual(layerHsl(normalizeLayer({ lasers: 'alle', color: 'regenbogen' }).layer, 2, 4).slice(0, 1), [0.5]);
});

test('fitCtx runs a pattern across the group and restores the context', () => {
    const ctx = { wn: 0.9, norm2: 0.8, phaseOff: 5, lxp: 5, lyp: 3.5, lzp: 6.5, mb: 8, beat: 8, tAnim: 6.28, laserCount: 180 };
    const before = { ...ctx }, saved = {};
    fitCtx(ctx, { speed: 2, offset: 1 }, 0, 4, saved);
    assert.equal(ctx.wn, 0);
    assert.equal(ctx.laserCount, 4);
    assert.equal(ctx.mb, 15);
    restoreCtx(ctx, saved);
    assert.deepEqual(ctx, before);
});

test('show files keep laser cues; validator reports bad ones; old files unchanged', () => {
    const base = { format: 'laserrave-show', version: 1, song: { name: 'a.mp3', duration: 100, bpm: 120 } };
    const cues = [
        { time: 0, action: 'pattern', value: 'fan' },
        { time: 2, action: 'laser', value: { lasers: 'links', hit: 'kick', color: 'rot' } },
        { time: 3, action: 'laser', value: { lasers: 'mitte', dim: 0 }, beats: 4 },
    ];
    assert.deepEqual(validateShowFile({ ...base, cues }, { patternNames: ALL_PATTERN_NAMES }).errors, []);
    const errs = validateShowFile({ ...base, cues: [{ time: 1, action: 'laser', value: { lasers: 'oben', hit: 'bassdrum' } }] }, { patternNames: ALL_PATTERN_NAMES }).errors;
    assert.equal(errs.length, 2);
    assert.match(errs[0], /Cue 1 .*Laser-Gruppe "oben"/);
    const file = buildShowFile({ song: base.song, cues });
    assert.deepEqual(file.cues[1], { time: 2, action: 'laser', value: { lasers: 'links', hit: 'kick', color: 'rot' } });
    assert.equal(file.cues[2].beats, 4);
    const { show } = parseShowFile(JSON.parse(JSON.stringify(file)), { patternNames: ALL_PATTERN_NAMES });
    assert.equal(show.cues[1].value.lasers, 'links');
    assert.equal(show.cues[1].beats, null);
    assert.ok(CUE_ACTIONS.includes('laser'));
});

// Song map with a steady grid and a kick on 1 and 3, snare on 2 and 4.
function gridMap({ bpm = 120, bars = 32 } = {}) {
    const beatSec = 60 / bpm;
    const beats = [];
    for (let i = 0; i < bars * 4; i++) beats.push({ time: 0.5 + i * beatSec, index: i, beatInBar: i % 4, bar: Math.floor(i / 4), isDownbeat: i % 4 === 0, phraseBar: Math.floor(i / 4) % 8, isPhraseStart: i % 32 === 0, strength: 1 });
    const duration = 0.5 + bars * 4 * beatSec + 1;
    const hop = 0.01, N = Math.ceil(duration / hop);
    const kickMap = new Float32Array(N), snareMap = new Float32Array(N), hatMap = new Float32Array(N);
    for (const b of beats) {
        const f = Math.round(b.time / hop);
        const arr = b.beatInBar % 2 === 0 ? kickMap : snareMap;
        for (let k = 0; k < 6 && f + k < N; k++) arr[f + k] = Math.exp(-k * 0.6);
    }
    return { bpm, beats, duration, hopSec: hop, N, kickMap, snareMap, hatMap };
}

test('laser matrix: a show with laser cues makes lasers follow kick and snare separately', () => {
    const map = gridMap();
    const hits = { kick: Float64Array.from(map.beats.filter(b => b.beatInBar % 2 === 0).map(b => b.time)), snare: Float64Array.from(map.beats.filter(b => b.beatInBar % 2 === 1).map(b => b.time)) };
    const plain = [{ time: 0, action: 'pattern', value: 'fan' }];
    const layered = sanitizeCues([...plain,
        { time: 0, action: 'laser', value: { lasers: 'links', hit: 'kick' } },
        { time: 0, action: 'laser', value: { lasers: 'rechts', hit: 'snare' } }]);
    const a = simulateLaserMatrix(map, plain, { lasers: 8, fps: 50 });
    const b = simulateLaserMatrix(map, layered, { lasers: 8, fps: 50 });
    assert.equal(laserSpread(a), 0, 'fan: all lasers the same');
    assert.ok(laserSpread(b) > 0.1, String(laserSpread(b)));
    // drum hits as the app sees them (extractDrumHits) or our ideal ones: either way
    const kb = drumFollow(b, kickOnly(b.hits).kick.length ? kickOnly(b.hits).kick : hits.kick);
    const sb = drumFollow(b, b.hits.snare && b.hits.snare.length ? b.hits.snare : hits.snare);
    assert.ok(kb.perLaser.slice(0, 4).every(c => c > 0.5), `left follows kick ${kb.perLaser.map(c => c.toFixed(2))}`);
    assert.ok(kb.perLaser.slice(4).every(c => c < 0.2));
    assert.ok(sb.perLaser.slice(4).every(c => c > 0.5), `right follows snare ${sb.perLaser.map(c => c.toFixed(2))}`);
    assert.equal(drumFollow(a, hits.kick).share, 0);
});

test('generated shows get laser cues per part only when asked, and they validate', () => {
    const map = gridMap({ bars: 48 });
    const spec = [{ bar: 1, type: 'strophe' }, { bar: 17, type: 'buildup' }, { bar: 25, type: 'drop' }, { bar: 41, type: 'outro' }];
    const off = generateShow(map, { parts: spec });
    assert.equal(off.cues.filter(c => c.action === 'laser').length, 0, 'default: no change for existing callers');
    const on = generateShow(map, { parts: spec, lasers: true });
    const lc = on.cues.filter(c => c.action === 'laser');
    assert.ok(lc.length >= 6);
    assert.ok(lc.some(c => c.value.chase), 'build-up chase');
    assert.ok(lc.some(c => c.value.hit === 'kick' || c.value.hit === 'beat'));
    assert.ok(lc.some(c => c.value.reset), 'outro hands back to the show');
    const file = buildShowFile({ song: { name: 'x.wav', duration: map.duration, bpm: 120 }, cues: on.cues });
    assert.deepEqual(validateShowFile(file, { patternNames: ALL_PATTERN_NAMES }).errors, []);
    assert.equal(laserLayerCues(map, []).length, 0);
});

test('beam shaders read the per-laser cue colour', () => {
    for (const sh of [laserVertexShader, laserSpotsVertexShader]) {
        assert.match(sh, /attribute vec4 aCueColor;/);
        assert.match(sh, /aCueColor\.a > 0\.5/);
    }
    const src = readFileSync(new URL('../src/app/lasers.js', import.meta.url), 'utf8');
    assert.match(src, /setAttribute\('aCueColor'/);
});
