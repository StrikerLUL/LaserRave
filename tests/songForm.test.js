import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refineForm, blockLikeness } from '../src/SongForm.js';
import { tidyParts } from '../src/PartCleanup.js';
import { findBreaths } from '../src/DropDetect.js';
import { POOLS } from '../src/ShowGenerator.js';
import { PART_MOTION } from '../src/LaserChoreo.js';
import { AUTO_POOLS } from '../src/LedVisuals.js';

// notes per bar: a four-chord loop, different for every kind of part
const chord = root => Array.from({ length: 12 }, (_, k) => ([0, 4, 7].includes((k - root + 12) % 12) ? 1 : 0.1));
const LOOPS = { a: [0, 5, 0, 5], b: [9, 5, 0, 7], c: [2, 11, 4, 1] };

/** song: list of [loop, bars, voice, energy, type] with 2 s bars. */
function fakeSong(form) {
    const barChroma = [], downbeats = [], parts = [], vocal = [], energyMap = [];
    for (const [loop, bars, voice, energy, type] of form) {
        parts.push({ bar: barChroma.length, type, isDropStart: false });
        for (let b = 0; b < bars; b++) {
            downbeats.push(barChroma.length * 2);
            barChroma.push(chord(LOOPS[loop][b % 4]));
            for (let i = 0; i < 20; i++) { vocal.push(voice); energyMap.push(energy); }
        }
    }
    return { map: { barChroma, duration: downbeats.length * 2, hopSec: 0.1, energyMap, stems: { hopSec: 0.1, env: { vocal } } }, parts, downbeats };
}

test('verse / chorus / bridge are told apart', () => {
    const { map, parts, downbeats } = fakeSong([
        ['a', 8, 0, 0.2, 'intro'], ['a', 8, 0.3, 0.4, 'strophe'], ['b', 8, 0.6, 0.7, 'strophe'],
        ['a', 8, 0.3, 0.4, 'strophe'], ['b', 8, 0.6, 0.7, 'strophe'], ['c', 8, 0.3, 0.3, 'break'],
        ['b', 8, 0.6, 0.8, 'strophe'], ['a', 4, 0, 0.1, 'outro'],
    ]);
    const types = refineForm(map, parts, downbeats).map(p => p.type);
    assert.deepEqual(types, ['intro', 'strophe', 'refrain', 'strophe', 'refrain', 'bridge', 'refrain', 'outro']);
});

test('one long sung part is split where the chorus begins', () => {
    const { map, parts, downbeats } = fakeSong([
        ['a', 8, 0, 0.2, 'intro'], ['a', 8, 0.3, 0.4, 'strophe'], ['b', 8, 0.6, 0.7, 'strophe'],
        ['a', 8, 0.3, 0.4, 'strophe'], ['b', 8, 0.6, 0.7, 'strophe'],
    ]);
    const merged = parts.filter(p => p.bar !== 16);
    const out = refineForm(map, merged, downbeats);
    assert.ok(out.some(p => p.bar === 16 && p.type === 'refrain'));
});

test('without notes per bar, or when nothing returns, the parts stay as they are', () => {
    const { map, parts, downbeats } = fakeSong([['a', 16, 0, 0.3, 'intro'], ['b', 16, 0, 0.6, 'strophe']]);
    assert.equal(refineForm(map, parts, downbeats), parts);
    assert.equal(refineForm({ ...map, barChroma: undefined }, parts, downbeats), parts);
});

test('bars without notes count as unlike', () => {
    assert.equal(blockLikeness([null, null, null, null], 0, 2, 2), 0);
});

test('every new part type has patterns, motion and LED pictures', () => {
    for (const t of ['refrain', 'bridge']) assert.ok(POOLS[t].length && PART_MOTION[t] && AUTO_POOLS[t].length, t);
});

test('scraps of three bars go, borders land on the count of the drop', () => {
    const parts = [{ bar: 0, type: 'intro' }, { bar: 13, type: 'strophe' }, { bar: 16, type: 'buildup' }, { bar: 19, type: 'break' }, { bar: 24, type: 'drop', isDropStart: true }];
    const out = tidyParts(parts, 40);
    const drop = out.find(p => p.type === 'drop');
    assert.equal(drop.bar, 24);
    out.forEach((p, i) => { if (i + 1 < out.length) assert.ok(out[i + 1].bar - p.bar >= 4, `${p.type} at ${p.bar}`); });
    out.forEach(p => assert.equal(p.bar % 4, 0));
});

test('a drop that stops for one bar and comes back is found, a calm bar in a verse is not', () => {
    const bars = [...Array(8).fill(0.2), ...Array(8).fill(1), 0.1, ...Array(8).fill(1), ...Array(8).fill(0.2)];
    assert.deepEqual(findBreaths({ low: bars, energy: bars, strong: 1 }), [{ from: 16, to: 17 }]);
    const calm = bars.map(v => v * 0.3);
    assert.deepEqual(findBreaths({ low: calm, energy: calm, strong: 1 }), []);
});
