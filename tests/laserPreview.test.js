import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beamsAt, projectBeam, drawBeams, withDraft } from '../src/LaserPreview.js';
import { LASER_PRESETS, PRESET_CONTROLS, presetGenre, presetSteps } from '../src/LaserPresets.js';
import { GENRES } from '../src/ShowGenres.js';
import { cueText } from '../src/CueText.js';
import { PATTERN_LABELS } from '../src/PatternNames.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { readFileSync } from 'node:fs';

const beats = Array.from({ length: 128 }, (_, i) => ({ time: i * 0.5, index: i, beatInBar: i % 4, bar: i >> 2, isDownbeat: i % 4 === 0 }));
const map = { bpm: 120, duration: 64, beats, sections: [{ id: 0, startTime: 0, endTime: 64, type: 'drop' }] };

test('every pattern gives finite beams, also without a song', () => {
    for (const p of ALL_PATTERN_NAMES) for (const m of [map, null]) for (const t of [0, 3.3, 20]) {
        for (const b of beamsAt(m, [{ id: 'a', time: 0, action: 'pattern', value: p }], t)) {
            assert.ok([b.x, b.pan, b.tilt, b.op, ...b.hsl].every(Number.isFinite), `${p} @${t}`);
            assert.ok(projectBeam(b).flat().every(Number.isFinite));
        }
    }
});

test('the look changes with the draft, not only after saving', () => {
    const cues = [{ id: 'a', time: 0, action: 'pattern', value: 'fan' }, { id: 'b', time: 30, action: 'pattern', value: 'wave' }];
    const pans = d => beamsAt(map, withDraft(cues, d, 10), 12).map(b => b.pan.toFixed(3)).join();
    assert.notEqual(pans(null), pans({ action: 'pattern', value: 'grid' }));
    assert.equal(cues.length, 2);
    const red = beamsAt(map, withDraft(cues, { action: 'color', value: '0' }, 10), 12);
    assert.equal(red[0].hsl[0], 0);
    assert.ok(beamsAt(map, withDraft(cues, { action: 'blackout', beats: 4 }, 10), 10.5).every(b => b.op === 0));
});

test('single-laser cues show in the preview', () => {
    const b = beamsAt(map, [{ id: 'l', time: 0, action: 'laser', value: { lasers: 'aussen', dim: 0 } }], 5);
    assert.equal(b[0].op, 0);
    assert.ok(b[18].op > 0);
});

test('drawing works with a plain 2D context', () => {
    const calls = {};
    const g = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => { calls[k] = (calls[k] || 0) + 1; return { addColorStop() {} }; }), set: (o, k, v) => { o[k] = v; return true; } });
    drawBeams(g, 320, 150, beamsAt(map, [], 5));
    assert.ok(calls.stroke > 20);
});

test('laser presets: known genres, values inside the sliders, controls exist', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    for (const [key, p] of Object.entries(LASER_PRESETS)) {
        assert.ok(p.genre === 'auto' || GENRES[p.genre], key);
        for (const [id, v] of presetSteps(key)) {
            const m = html.match(new RegExp(`id="${id}" min="([^"]+)" max="([^"]+)"`));
            const [lo, hi] = m ? [+m[1], +m[2]] : [0, 100];
            assert.ok(v >= lo && v <= hi, `${key} ${id} ${v}`);
        }
    }
    assert.equal(presetSteps('techno').length, Object.keys(PRESET_CONTROLS).length);
    assert.ok(LASER_PRESETS.techno.spread < LASER_PRESETS.pop.spread && LASER_PRESETS.techno.thickness < LASER_PRESETS.pop.thickness);
    assert.equal(presetGenre('gibtsnicht'), 'auto');
});

test('cues are described in German', () => {
    for (const p of ALL_PATTERN_NAMES) assert.ok(PATTERN_LABELS[p], p);
    assert.equal(cueText({ action: 'pattern', value: 'mirror-sweep' }), 'Muster · Spiegel-Schwenk');
    assert.equal(cueText({ action: 'color', value: '0' }), 'Farbe · Rot');
    assert.equal(cueText({ action: 'strobe', beats: 3 }), 'Strobo · 3 Beats');
    assert.equal(cueText({ action: 'fireworks', value: 'gross' }), 'Feuerwerk · Groß');
});
