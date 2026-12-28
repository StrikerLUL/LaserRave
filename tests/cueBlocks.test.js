import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatAt, blockOf, copyBlock, fitBlock, heldCues, namedParts, pasteBlock, shiftCues, timeOfBeat } from '../src/CueBlocks.js';
import { applyTemplate, loadTemplates, makeTemplate, parseTemplate, pickPart, removeTemplate, saveTemplate } from '../src/ShowTemplates.js';
import { makeCue } from '../src/Cues.js';

const grid = (bpm, n) => Array.from({ length: n }, (_, i) => ({ time: i * 60 / bpm }));
const beats = grid(120, 400); // 0.5 s
const cue = (beat, action, value = null, len = 4) => makeCue(beat * 0.5, action, value, len);
const at = (cues, t, action) => cues.filter(c => c.action === action && c.time <= t + 1e-6).pop()?.value;

test('beat positions work both ways, also outside the grid', () => {
    for (const t of [0, 3.3, 150, 260]) assert.ok(Math.abs(timeOfBeat(beats, beatAt(beats, t)) - t) < 1e-9);
});

const show = [
    cue(0, 'pattern', 'fan'), cue(0, 'color', '225'),
    cue(60, 'strobe', null, 3), cue(63, 'blackout', null, 1),
    cue(64, 'drop'), cue(64, 'pattern', 'supernova'), cue(80, 'pattern', 'crown'), cue(80, 'pyro', 'stoss'),
    cue(96, 'pattern', 'wave'), cue(160, 'pattern', 'tube'), cue(170, 'pyro', '1'), cue(192, 'co2'),
];

test('a copied part looks like the original and the show goes on as before', () => {
    const b = copyBlock(show, beats, 32, 48);
    assert.equal(b.length, 32);
    assert.ok(b.items.some(i => i.action === 'color' && i.held), 'the colour set in the intro comes along');
    const out = pasteBlock(show, beats, b, 80, { end: 96 });
    assert.equal(at(out, 80, 'pattern'), 'supernova');
    assert.equal(at(out, 88, 'pattern'), 'crown');
    assert.equal(at(out, 96, 'pattern'), 'tube', 'the pattern from before returns after the copy');
    assert.ok(!out.some(c => c.action === 'pyro' && c.time === 85), 'the old cues of the target are gone');
    assert.ok(out.some(c => c.action === 'co2' && c.time === 96), 'cues after the target stay');
    assert.equal(new Set(out.map(c => c.id)).size, out.length, 'own ids');
    assert.ok(out.every((c, i) => !i || c.time >= out[i - 1].time));
});

test('another length: the body repeats, the lead-in to the drop stays at the end', () => {
    const b = copyBlock(show, beats, 16, 32); // beats 32–64 with strobe on 60 and blackout on 63
    const long = fitBlock(b, 48), short = fitBlock(b, 20);
    for (const [items, len] of [[long, 48], [short, 20]]) {
        assert.equal(items.find(i => i.action === 'blackout').at, len - 1);
        assert.equal(items.filter(i => i.action === 'strobe').length, 1);
    }
});

test('selected cues: paste at the playhead adds, moving keeps the distances', () => {
    const b = blockOf([show[7], show[5]], beats);
    const out = pasteBlock(show, beats, b, 10);
    assert.equal(out.length, show.length + 2);
    assert.ok(out.some(c => c.time === 10 && c.value === 'supernova') && out.some(c => c.time === 18 && c.action === 'pyro'));
    const ids = [show[0].id, show[4].id];
    const moved = shiftCues(show, ids, -5);
    assert.equal(moved.find(c => c.id === ids[1]).time, 32, 'nothing moves before 0:00');
    assert.equal(shiftCues(show, ids, 2).find(c => c.id === ids[1]).time, 34);
});

test('laser layers: the last one per group counts, a copy ends with a reset', () => {
    const l = (beat, value) => ({ ...makeCue(beat * 0.5, 'laser', value), beats: null });
    const cues = [l(0, { lasers: 'links', dim: 0 }), l(4, { lasers: 'links', dim: 1 }), l(8, { lasers: 'rechts', hit: 'kick' })];
    assert.equal(heldCues(cues, 10).length, 2);
    const out = pasteBlock(cues.slice(0, 0), beats, copyBlock(cues, beats, 5, 10), 50, { end: 55 });
    assert.ok(out.some(c => c.time === 55 && c.value.reset));
});

const partsA = [['intro', 0, 32], ['buildup', 32, 64], ['drop', 64, 96], ['strophe', 96, 160], ['drop', 160, 192]].map(([type, a, b]) => ({ type, start: a * 0.5, end: b * 0.5 }));
const songA = { bpm: 120, beats, cues: show, showParts: partsA, duration: 96, cameraPath: [{ time: 32, view: { u: 0.5, v: 0.5, w: 0.5, lx: 0, ly: 0 }, fov: 50, ease: 'hold' }, { time: 40, view: { u: 0.2, v: 0.5, w: 0.5, lx: 0, ly: 0 }, fov: 50, ease: 'hold' }] };

test('names of the parts', () => {
    assert.deepEqual(namedParts(songA).map(p => p.label), ['Intro', 'Build-up', 'Drop 1', 'Strophe', 'Drop 2']);
});

test('a template fits a song with another tempo and other part lengths', () => {
    const tpl = parseTemplate(JSON.stringify(makeTemplate(songA, 'Mein Stil')));
    const b2 = grid(150, 600), T = b => b * 0.4;
    const songB = { bpm: 150, beats: b2, duration: 230, showParts: [['intro', 0], ['buildup', 64], ['drop', 80], ['refrain', 144], ['drop', 208], ['drop', 272]].map(([type, a]) => ({ type, start: T(a) })) };
    const { cues, cameraPath } = applyTemplate(songB, tpl);
    const black = cues.find(c => c.action === 'blackout');
    assert.ok(Math.abs(black.time - T(79)) < 1e-6, 'dark one beat before the drop');
    assert.equal(at(cues, T(80), 'pattern'), 'supernova');
    assert.equal(at(cues, T(208), 'pattern'), 'tube', 'the second drop looks like the second drop');
    assert.equal(at(cues, T(272), 'pattern'), 'supernova', 'the third starts over');
    assert.ok(Math.abs(cameraPath[0].time - T(80)) < 1e-6);
    assert.equal(pickPart(tpl.parts, 'refrain', 1).type, 'drop');
});

test('templates are stored, replaced by name and removed', () => {
    const mem = {}, store = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
    const tpl = makeTemplate(songA, 'A');
    let list = saveTemplate(store, loadTemplates(store), tpl);
    list = saveTemplate(store, list, { ...tpl, bpm: 1 });
    assert.equal(loadTemplates(store).length, 1);
    assert.equal(loadTemplates(store)[0].bpm, 1);
    assert.equal(removeTemplate(store, list, 'A').length, 0);
    assert.throws(() => parseTemplate({ cues: [] }), /keine LaserRave-Vorlage/);
    assert.throws(() => makeTemplate({ cues: [], beats }, 'x'), /noch keine Show/);
});
