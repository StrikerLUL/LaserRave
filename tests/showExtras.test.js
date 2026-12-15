import test from 'node:test';
import assert from 'node:assert/strict';
import {
    loadExtras, saveExtras, EXTRAS_DEFAULTS, createFlashGuard, camelot, keyDistance, bpmDistance,
    orderSetlist, setProgress, skyAt, isOutdoorStage, titleAlpha, dropCountdown, phoneShare,
    cheerOnPartChange, strongestDropTime, crossed, discoDirections, discoSpot, discoLevel, snapToBeat,
} from '../src/ShowExtras.js';

const memStore = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('extras settings: defaults, round trip, wrong types ignored', () => {
    const s = memStore();
    assert.deepEqual(loadExtras(s), EXTRAS_DEFAULTS);
    saveExtras(s, { ...EXTRAS_DEFAULTS, discoBall: true, cheerVolume: 0.2 });
    assert.equal(loadExtras(s).discoBall, true);
    assert.equal(loadExtras(s).cheerVolume, 0.2);
    s.setItem('laserrave.extras.v1', JSON.stringify({ discoBall: 'yes', sky: false }));
    assert.equal(loadExtras(s).discoBall, false);
    assert.equal(loadExtras(s).sky, false);
    s.setItem('laserrave.extras.v1', '{broken');
    assert.deepEqual(loadExtras(s), EXTRAS_DEFAULTS);
});

test('flash guard: never more than 3 flashes per second', () => {
    const g = createFlashGuard(3);
    let flashes = 0, prev = false;
    // a 1/32 strobe at 140 BPM toggles ~19 times per second
    for (let f = 0; f < 600; f++) {
        const t = f / 120;
        const on = g.filter(Math.floor(t * 18.7) % 2 === 0, t);
        if (on && !prev) flashes++;
        prev = on;
    }
    assert.ok(flashes <= 16 && flashes >= 12, `5 s → ${flashes} flashes`);
    const h = createFlashGuard(3);
    assert.equal(h.allow(0), true);
    assert.equal(h.allow(0.2), false);
    assert.equal(h.allow(0.34), true);
});

test('camelot codes and key distance', () => {
    assert.equal(camelot({ tonic: 0, mode: 'major' }).name, '8B');   // C
    assert.equal(camelot({ tonic: 9, mode: 'minor' }).name, '8A');   // Am
    assert.equal(camelot({ tonic: 7, mode: 'major' }).name, '9B');   // G
    assert.equal(camelot({ tonic: 4, mode: 'minor' }).name, '9A');   // Em
    assert.equal(camelot({ tonic: 5, mode: 'major' }).name, '7B');   // F
    assert.equal(keyDistance({ tonic: 0, mode: 'major' }, { tonic: 9, mode: 'minor' }), 1);
    assert.equal(keyDistance({ tonic: 0, mode: 'major' }, { tonic: 7, mode: 'major' }), 1);
    assert.equal(keyDistance({ tonic: 0, mode: 'major' }, { tonic: 6, mode: 'major' }), 6);
    assert.equal(bpmDistance(87, 174), 0);
    assert.equal(bpmDistance(128, 124), 4);
});

test('setlist order: first song stays, neighbours in tempo and key follow', () => {
    const items = [
        { name: 'a', bpm: 124, key: { tonic: 9, mode: 'minor' } },
        { name: 'far', bpm: 174, key: { tonic: 3, mode: 'major' } },
        { name: 'unknown' },
        { name: 'close', bpm: 125, key: { tonic: 4, mode: 'minor' } },
        { name: 'mid', bpm: 128, key: { tonic: 4, mode: 'minor' } },
    ];
    const order = orderSetlist(items).map(i => items[i].name);
    assert.deepEqual(order, ['a', 'close', 'mid', 'far', 'unknown']);
    assert.equal(orderSetlist([]).length, 0);
    const free = orderSetlist(items, { keepFirst: 0 }).map(i => items[i].name);
    assert.equal(free[0], 'a'); // slowest first
});

test('sky: progress through the set, from sunset to night', () => {
    assert.equal(setProgress({ index: 0, count: 2, time: 0, duration: 100 }), 0);
    assert.equal(setProgress({ index: 1, count: 2, time: 50, duration: 100 }), 0.75);
    const start = skyAt(0), end = skyAt(1);
    assert.ok(start.light > 0.5 && end.light === 0);
    assert.ok(start.horizon[0] > end.horizon[0]);
    assert.equal(skyAt(0.2, 'night').light, 0);
    assert.ok(isOutdoorStage('openair'));
    assert.ok(!isOutdoorStage('berghain'));
    assert.ok(isOutdoorStage('ledwall', { ledwall: { isIndoor: false } }));
});

test('LED wall: title fades, countdown in the last 8 beats', () => {
    assert.equal(titleAlpha(0), 0);
    assert.equal(titleAlpha(3), 1);
    assert.equal(titleAlpha(20), 0);
    // 120 BPM → 0.5 s per beat, drop at 60 s
    assert.equal(dropCountdown(50, [60], 120), null);
    assert.equal(dropCountdown(56.1, [60], 120).n, 8);
    assert.equal(dropCountdown(59.8, [60], 120).n, 1);
    assert.equal(dropCountdown(60.3, [60], 120).n, 0);
    assert.equal(dropCountdown(62, [60], 120), null);
});

test('crowd: phones in calm parts, cheering into the drop', () => {
    assert.ok(phoneShare('calm') > phoneShare('groove'));
    assert.equal(phoneShare('drop'), 0);
    assert.ok(cheerOnPartChange('build', 'drop'));
    assert.ok(!cheerOnPartChange('drop', 'drop'));
    assert.ok(!cheerOnPartChange('idle', 'drop'));
});

test('fireworks: strongest drop, fires once when crossed', () => {
    const secs = [
        { isDropStart: true, startTime: 30, avgEnergy: 0.6 },
        { isDropStart: false, startTime: 50, avgEnergy: 0.9 },
        { isDropStart: true, startTime: 90, avgEnergy: 0.8 },
    ];
    assert.equal(strongestDropTime(secs), 90);
    assert.equal(strongestDropTime([]), null);
    assert.ok(crossed(89.98, 90.01, 90));
    assert.ok(!crossed(90.01, 90.03, 90));
    assert.ok(!crossed(10, 95, 90)); // a seek does not fire
});

test('disco ball: spots land on the floor around the ball', () => {
    const dirs = discoDirections(60);
    assert.equal(dirs.length, 60);
    assert.ok(dirs.every(d => d[1] < 0 && Math.abs(Math.hypot(...d) - 1) < 1e-9));
    const spot = discoSpot([0, 10, 0], [0, -1, 0], 0);
    assert.deepEqual(spot.map(v => Math.round(v * 1000) / 1000), [0, 0, 0]);
    const a = discoSpot([0, 10, 0], dirs[40], 0), b = discoSpot([0, 10, 0], dirs[40], Math.PI / 2);
    assert.ok(Math.abs(Math.hypot(a[0], a[2]) - Math.hypot(b[0], b[2])) < 1e-9);
    assert.equal(discoSpot([0, 10, 0], [1, -0.001, 0], 0, 60), null);
    assert.ok(discoLevel('calm') > discoLevel('drop'));
});

test('cue markers snap to the nearest beat', () => {
    const beats = [0, 0.5, 1, 1.5, 2].map(time => ({ time }));
    assert.equal(snapToBeat(0.7, beats), 0.5);
    assert.equal(snapToBeat(0.8, beats), 1);
    assert.equal(snapToBeat(5, beats), 2);
    assert.equal(snapToBeat(-1, []), 0);
});
