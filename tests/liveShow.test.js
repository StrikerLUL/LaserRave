import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveShow, hasOwnLooks, changeScale, LivePart, SIGNATURE_THEMES } from '../src/LiveShow.js';
import { liveParts, choreoParts, freeMotion } from '../src/LaserChoreo.js';
import { UNREAL, createPatternDeciderState, decidePattern } from '../src/PatternDecider.js';

function song(bars = 64) {
    const beats = Array.from({ length: bars * 4 }, (_, i) => ({ time: i * 0.5, index: i, beatInBar: i % 4, bar: i >> 2, isDownbeat: i % 4 === 0 }));
    const sec = (id, a, b, type, e) => ({ id, startTime: a * 2, endTime: b * 2, type, avgEnergy: e, isDropStart: type === 'drop' });
    return {
        bpm: 120, duration: bars * 2, beats, cues: [],
        sections: [sec(0, 0, 8, 'intro', 0.2), sec(1, 8, 24, 'strophe', 0.5), sec(2, 24, 32, 'buildup', 0.6), sec(3, 32, 48, 'drop', 0.9), sec(4, 48, 64, 'outro', 0.3)],
    };
}

test('a song without cues gets looks, single-laser cues and parts; the song itself stays untouched', () => {
    const map = song();
    const live = liveShow(map);
    assert.ok(live.cues.some(c => c.action === 'pattern') && live.cues.some(c => c.action === 'laser'));
    assert.ok(!live.cues.some(c => ['pyro', 'co2', 'fireworks', 'led', 'drop', 'blackout'].includes(c.action)));
    assert.ok(live.cues.every(c => c.action !== 'pattern' || !UNREAL.has(c.value)));
    assert.deepEqual(map.cues, []);
    assert.equal(map.showParts, undefined);
    assert.equal(liveShow(map).cues, live.cues, 'same array every frame');
});

test('own looks win, own effect cues play along', () => {
    const map = song();
    map.cues = [{ id: 'x', time: 3, action: 'pyro', value: 'stoss' }];
    const live = liveShow(map);
    assert.ok(live.cues.some(c => c.id === 'x') && live.cues.some(c => c.action === 'pattern'));
    map.cues = [{ id: 'y', time: 3, action: 'pattern', value: 'fan' }];
    assert.ok(hasOwnLooks(map));
    assert.equal(liveShow(map), null);
});

test('themes keep their pattern and colours', () => {
    const ocean = liveShow(song(), { theme: 'ocean' });
    assert.ok(SIGNATURE_THEMES.has('ocean'));
    assert.ok(!ocean.cues.some(c => c.action === 'pattern' || c.action === 'color' || (c.value && c.value.color !== undefined)));
    const other = liveShow(song(), { theme: 'fire' });
    assert.ok(other.cues.some(c => c.action === 'pattern') && !other.cues.some(c => c.action === 'color'));
});

test('no grid, placeholder or too short: no live show', () => {
    assert.equal(liveShow(null), null);
    assert.equal(liveShow({ beats: [] }), null);
    assert.equal(liveShow({ ...song(), isPlaceholder: true }), null);
});

test('"Abwechslung" changes how often the look changes', () => {
    assert.deepEqual([0, 0.5, 1, NaN].map(changeScale), [2, 1, 0.5, 1]);
    const n = v => liveShow(song(), { variety: v }).cues.filter(c => c.action === 'pattern').length;
    assert.ok(n(1) > n(0));
});

test('the motion follows the live show\'s parts', () => {
    const map = song(), live = liveShow(map);
    liveParts.set(map, live.parts);
    assert.deepEqual(choreoParts(map).map(p => p.start), live.parts.map(p => p.start));
});

test('live input: quiet, rising and loud passages are told apart', () => {
    const p = new LivePart(), seen = [];
    const run = (sec, level) => { for (let t = 0; t < sec; t += 0.1) { p.update(level(t / sec), 0.1, true); if (seen[seen.length - 1] !== p.type) seen.push(p.type); } };
    run(20, () => 0.7); run(16, () => 0.2); run(8, x => 0.35 + 0.2 * x); run(16, () => 0.75);
    const b = seen.indexOf('break');
    assert.ok(b >= 0, seen.join());
    assert.equal(seen[seen.length - 1] === 'drop' || seen.includes('drop'), true, seen.join());
    assert.ok(seen.indexOf('drop') > b, seen.join());
    const m = freeMotion(8, 8, { part: p, energy: 0.7 });
    assert.equal(m.seg, p.seg);
    assert.ok(Number.isFinite(m.height) && m.size > 0);
});

test('with "Wie echte Laser" no theme asks for random jumps', () => {
    for (const theme of ['dynamic', ...SIGNATURE_THEMES]) {
        const st = createPatternDeciderState();
        for (let i = 0; i < 900; i++) {
            const x = i / 900;
            const pat = decidePattern(st, { bass: x, mid: 1 - x, high: Math.abs(Math.sin(i)), energy: x, kick: x, buildUp: 0, melody: 0.5, drums: 0.5, section: { id: i >> 6, pattern: 'scatter' }, isPeakDrop: i % 200 > 150, isSilent: false, dt: 0.1, playing: true, realistic: true, theme });
            assert.ok(!UNREAL.has(pat), `${theme}: ${pat}`);
        }
    }
});
