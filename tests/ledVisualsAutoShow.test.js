import test from 'node:test';
import assert from 'node:assert/strict';
import { VISUALS, AUTO_POOLS, pickVisual, partAt, makePalette, hitEnvelope, plasmaValue, drawVisual, hslToCss } from '../src/LedVisuals.js';
import { makeAutoShow, applyAutoShow, undoAutoShow, dropStarts } from '../src/AutoShow.js';
import { makeGridBeats } from '../src/MusicAnalysis.js';
import { sanitizeCues } from '../src/Cues.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { EXTRAS_DEFAULTS } from '../src/ShowExtras.js';

/** Canvas 2D stand-in that accepts every call and counts the drawing ones. */
function fakeCtx() {
    const calls = {};
    const img = { data: new Uint8ClampedArray(64 * 32 * 4) };
    return new Proxy({ calls }, {
        get(o, k) {
            if (k in o) return o[k];
            if (k === 'createImageData') return () => img;
            return (...a) => { calls[k] = (calls[k] || 0) + 1; return undefined; };
        },
        set(o, k, v) { o[k] = v; return true; },
    });
}
const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => fakeCtx() });

test('LED visuals: every visual draws, "klassisch" leaves it to the app', () => {
    for (const name of Object.keys(VISUALS)) {
        if (name === 'auto') continue;
        const ctx = fakeCtx();
        const drew = drawVisual(ctx, 512, 256, name, { t: 3.2, beat: 6.4, energy: 0.7, bass: 0.8, mid: 0.5, high: 0.3, hit: 0.9, drop: true, part: 'drop', palette: ['#ff0000', '#00ff00'] }, fakeCanvas());
        if (name === 'klassisch') { assert.equal(drew, false); continue; }
        assert.equal(drew, true, name);
        const n = (ctx.calls.fillRect || 0) + (ctx.calls.stroke || 0) + (ctx.calls.fill || 0) + (ctx.calls.strokeRect || 0) + (ctx.calls.drawImage || 0);
        assert.ok(n >= 1, `${name} draws something`);
    }
    assert.equal(drawVisual(fakeCtx(), 10, 10, 'gibtsnicht', {}), false);
});

test('LED visuals: auto picks per song part and changes every 8 bars', () => {
    assert.equal(pickVisual('auto', { part: 'buildup', beat: 0 }), 'tunnel');
    for (const [part, pool] of Object.entries(AUTO_POOLS)) {
        for (let beat = 0; beat < 200; beat += 16) assert.ok(pool.includes(pickVisual('auto', { part, beat })), part);
    }
    const a = pickVisual('auto', { part: 'drop', beat: 0 }), b = pickVisual('auto', { part: 'drop', beat: 32 });
    assert.notEqual(a, b, 'new look after 8 bars');
    assert.equal(pickVisual('auto', { part: 'drop', beat: 0 }), pickVisual('auto', { part: 'drop', beat: 31 }), 'steady inside 8 bars');
    assert.equal(pickVisual('plasma'), 'plasma');
    assert.equal(pickVisual('kaputt'), 'klassisch');
    assert.equal(EXTRAS_DEFAULTS.ledVisual, 'auto');
});

test('LED visuals: part lookup, palette, beat envelope, plasma range', () => {
    const secs = [{ startTime: 0, endTime: 10, type: 'intro' }, { startTime: 10, endTime: 20, type: 'drop' }];
    assert.deepEqual(partAt(secs, 15), { type: 'drop', index: 1, progress: 0.5 });
    assert.equal(partAt(secs, 2).type, 'intro');
    assert.equal(partAt(null, 2).type, 'strophe');
    assert.deepEqual(makePalette([0xff0000, 0x00ff00, 0x0000ff], null), ['#ff0000', '#00ff00', '#0000ff']);
    const dyn = makePalette([0xffffff], [0, 0, 120, 120, 240, 240]);
    assert.equal(dyn.length, 3);
    assert.equal(dyn[0], hslToCss(0));
    assert.equal(new Set(makePalette(null, [200, 200, 200])).size, 3, 'one laser colour still gives three wall colours');
    assert.ok(hitEnvelope(4.0) > 0.99 && hitEnvelope(4.9) < 0.02);
    for (let i = 0; i < 50; i++) { const v = plasmaValue(i, i % 32, 64, 32, i * 0.3); assert.ok(v >= 0 && v <= 1); }
});

const HOP = 0.023;
function fakeSong() {
    const bpm = 128, bar = 240 / bpm, first = 0.4;
    const plan = [['intro', 8], ['strophe', 16], ['buildup', 8], ['drop', 16], ['outro', 8]];
    const total = plan.reduce((a, p) => a + p[1], 0);
    const duration = first + total * bar + 1;
    const beats = makeGridBeats(bpm, first, duration, HOP, 0);
    const N = Math.ceil(duration / HOP);
    const energyMap = new Float32Array(N), bassMap = new Float32Array(N), kickMap = new Float32Array(N), buildUpMap = new Float32Array(N);
    const sections = [];
    let b0 = 0;
    for (const [type, n] of plan) {
        const st = first + b0 * bar, en = first + (b0 + n) * bar;
        const lvl = { intro: 0.15, strophe: 0.35, buildup: 0.45, drop: 0.9, outro: 0.15 }[type];
        for (let f = Math.floor(st / HOP); f < Math.min(N, en / HOP); f++) { energyMap[f] = lvl; bassMap[f] = type === 'drop' ? 0.9 : lvl * 0.5; kickMap[f] = type === 'drop' ? 0.8 : 0.1; if (type === 'buildup') buildUpMap[f] = 0.7; }
        sections.push({ startTime: b0 === 0 ? 0 : st, endTime: en, startFrame: Math.round(st / HOP), endFrame: Math.round(en / HOP), type, avgEnergy: lvl, isDropStart: type === 'drop' });
        b0 += n;
    }
    return { bpm, beats, sections, energyMap, bassMap, kickMap, buildUpMap, hopSec: HOP, N, duration, dropAt: first + 32 * bar };
}

test('auto show: whole show on the loaded song, styles and drafts differ', () => {
    const map = fakeSong();
    const show = makeAutoShow(map, { style: 'normal', duration: map.duration });
    assert.ok(show.cues.length > 5);
    assert.equal(show.drops.length, 1);
    assert.ok(Math.abs(show.drops[0] - map.dropAt) < 0.05);
    assert.match(show.summary, /Cues, 1 Drop · Intro → Strophe → Build-up → Drop → Outro/);
    for (const c of show.cues) if (c.action === 'pattern') assert.ok(ALL_PATTERN_NAMES.includes(c.value), c.value);
    assert.ok(!makeAutoShow(map, { style: 'ruhig' }).cues.some(c => c.action === 'strobe'));
    const other = makeAutoShow(map, { style: 'normal', seed: 7932 });
    assert.notDeepEqual(other.cues.map(c => c.value), show.cues.map(c => c.value), 'another draft');
    assert.throws(() => makeAutoShow({ isPlaceholder: true }), /Song laden/);
    assert.deepEqual(dropStarts([{ type: 'intro', start: 0 }, { type: 'drop', start: 5 }, { type: 'drop', start: 9 }, { type: 'break', start: 12 }, { type: 'drop', start: 20 }]), [5, 20]);
});

test('auto show: apply puts cues on the map, undo brings the old ones back', () => {
    const map = fakeSong();
    map.cues = sanitizeCues([{ time: 3, action: 'blackout', beats: 4 }]);
    const before = JSON.stringify({ cues: map.cues, sections: map.sections });
    const show = makeAutoShow(map, { duration: map.duration });
    const undo = applyAutoShow(map, show, sanitizeCues);
    assert.equal(map.cues.length, show.cues.length);
    assert.ok(map.cues.every(c => c.id), 'cues get ids for the cue list');
    undoAutoShow(map, undo);
    assert.equal(JSON.stringify({ cues: map.cues, sections: map.sections }), before);
});
