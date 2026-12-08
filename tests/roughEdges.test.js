import test from 'node:test';
import assert from 'node:assert/strict';
import { patchFixtures, pickEvenly, parseArtDmx } from '../src/ArtNet.js';
import { buildShowUniverses, describePatch, DMXOutput, DMX_DEFAULTS } from '../src/DMXOutput.js';
import { showKey, extractShow, applyShow, buildProject, parseProject, PROJECT_FORMAT } from '../src/ShowStore.js';
import { suggestDoubleTempo, makeGridBeats } from '../src/MusicAnalysis.js';

test('fixtures spill into the next universe without straddling it', () => {
    const p = patchFixtures(80, { universe: 2, startAddress: 1, profile: 'laser7' });
    // 73 × 7 = 511 → fixture 74 starts universe 3 at address 1
    assert.deepEqual(p[72], { universe: 2, address: 505 });
    assert.deepEqual(p[73], { universe: 3, address: 1 });
    assert.equal(p.length, 80);
});

test('pickEvenly spreads the selection over the rig', () => {
    const list = [...Array(10).keys()];
    assert.deepEqual(pickEvenly(list, 0), list);
    assert.deepEqual(pickEvenly(list, 3), [0, 5, 9]);
    assert.deepEqual(pickEvenly(list, 1), [5]);
    assert.deepEqual(pickEvenly(list, 20), list);
});

test('big rigs use several universes, limits shrink them to one', () => {
    const L = Array.from({ length: 180 }, () => ({ intensity: 1 }));
    const H = Array.from({ length: 120 }, () => ({ intensity: 1 }));
    const all = buildShowUniverses(L, H, { ...DMX_DEFAULTS });
    assert.deepEqual([...all.keys()], [0, 1, 2, 3, 4]);
    assert.equal(all.get(1)[0], 255);               // first laser of universe 1 (dimmer)
    const small = buildShowUniverses(L, H, { ...DMX_DEFAULTS, maxLasers: 8, maxHeads: 4 });
    assert.deepEqual([...small.keys()], [0]);
    const d = describePatch(180, 120, { ...DMX_DEFAULTS, maxLasers: 8, maxHeads: 4 });
    assert.equal(d.universes, 1);
    assert.equal(d.laserRange, 'U0/1 – U0/56');
    assert.equal(d.headRange, 'U0/57 – U0/92');
    const own = describePatch(2, 2, { ...DMX_DEFAULTS, mhStart: 101, mhUniverse: 3 });
    assert.equal(own.headRange, 'U3/101 – U3/118');
});

test('DMXOutput sends every universe and blacks all of them out', () => {
    const sent = [];
    class WS { constructor() { this.readyState = 1; this.bufferedAmount = 0; } send(m) { sent.push(m); } close() {} }
    const out = new DMXOutput(WS);
    const cfg = { ...DMX_DEFAULTS, enabled: true, universe: 5 };
    out.update(0, cfg, () => ({ lasers: [], heads: [] }));
    out.state = 'connected';
    out.update(1000, cfg, () => ({ lasers: Array.from({ length: 100 }, () => ({ intensity: 1 })), heads: [] }));
    assert.deepEqual(sent.map(m => m[0] | (m[1] << 8)), [5, 6]);
    sent.length = 0;
    out.blackout(5);
    assert.equal(sent.length, 2);
    assert.ok(sent.every(m => m.subarray(2).every(v => v === 0)));
    assert.equal(parseArtDmx(new Uint8Array(4)), null);
});

test('shows survive a new analysis version and keep user edits', () => {
    assert.equal(showKey('v3:1000:44100:abc'), '1000:44100:abc');
    assert.equal(showKey('v4:1000:44100:abc'), showKey('v3:1000:44100:abc'));
    assert.equal(extractShow({ cues: [], beats: [] }), null);
    const map = {
        fileName: 'a.mp3', bpm: 128, gridEdited: true,
        beats: [{ time: 0.5, index: 0 }, { time: 0.97, index: 1 }],
        sections: [{ start: 0, isDropStart: false }, { start: 30, isDropStart: true }],
        cues: [{ id: 'x', time: 4, action: 'drop' }],
    };
    const show = extractShow(map);
    assert.equal(show.name, 'a.mp3');
    assert.equal(show.cues.length, 1);
    assert.deepEqual(show.grid.drops, [30]);
    const fresh = { bpm: 64, beats: [{ time: 0 }], sections: [{ start: 0, isDropStart: true }, { start: 30, isDropStart: false }] };
    applyShow(fresh, show);
    assert.equal(fresh.bpm, 128);
    assert.equal(fresh.beats[0].time, 0.5);
    assert.equal(fresh.cues.length, 1);
    assert.deepEqual(fresh.sections.map(s => s.isDropStart), [false, true]);
    assert.equal(fresh.gridEdited, true);
});

test('project files round-trip and reject junk', () => {
    const proj = buildProject({ shows: { k: { name: 'n', cues: [{ id: 'c', time: 1, action: 'blackout', beats: 4 }], grid: null } }, patterns: [{ name: 'p' }], settings: { syncOffsetMs: 20 } });
    assert.equal(proj.format, PROJECT_FORMAT);
    const back = parseProject(JSON.parse(JSON.stringify(proj)));
    assert.equal(back.shows.k.cues.length, 1);
    assert.equal(back.patterns.length, 1);
    assert.equal(back.settings.syncOffsetMs, 20);
    assert.equal(parseProject({ cues: [] }), null);
    assert.equal(parseProject(null), null);
});

function fakeMap(bpm, midStrength) {
    const hopSec = 0.01, dur = 30;
    const N = Math.round(dur / hopSec);
    const beats = makeGridBeats(bpm, 0.2, dur, hopSec, 0);
    const onsetMap = new Float32Array(N);
    for (let i = 0; i + 1 < beats.length; i++) {
        const a = beats[i].time, b = beats[i + 1].time;
        onsetMap[Math.round(a / hopSec)] = 1;
        onsetMap[Math.round(((a + b) / 2) / hopSec)] = midStrength;
    }
    return { bpm, beats, onsetMap, hopSec };
}

test('half-time grids with strong offbeats get a ×2 suggestion', () => {
    assert.equal(suggestDoubleTempo(fakeMap(87, 0.9)).suggest, true);
    assert.equal(suggestDoubleTempo(fakeMap(87, 0.2)).suggest, false);
    assert.equal(suggestDoubleTempo(fakeMap(128, 0.9)).suggest, false); // fast enough already
    assert.equal(suggestDoubleTempo(null).suggest, false);
});
