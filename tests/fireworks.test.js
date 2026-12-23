import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SHELL_TYPES, PALETTES, pickColors, pickType, burstStars, planShow, rocketCount, starCount, soundDelay, hslToRgb,
} from '../src/Fireworks.js';
import { fireworksTimeline, ROCKET_RISE } from '../src/EffectTimeline.js';
import { EXTRAS_DEFAULTS, loadExtras } from '../src/ShowExtras.js';

const seeded = (s = 1) => () => ((s = (s * 16807) % 2147483647) / 2147483647);

test('every shell type makes stars with finite velocities', () => {
    for (const type of Object.keys(SHELL_TYPES)) {
        const stars = burstStars(type, starCount(type, 1), 15, seeded(3));
        assert.ok(stars.length > 15, type);
        for (const s of stars) {
            assert.ok(s.v.every(Number.isFinite), type);
            assert.ok(s.life > 0.5 && s.life < 6, type);
            assert.ok(s.c === 0 || s.c === 1, type);
            assert.ok(Math.hypot(...s.v) <= 15 * 1.25, type);
        }
    }
});

test('kugel is round: all stars about the same speed', () => {
    const stars = burstStars('kugel', 200, 10, seeded(5));
    for (const s of stars) assert.ok(Math.abs(Math.hypot(...s.v) - 10) < 1);
});

test('size makes more stars, amount more rockets', () => {
    assert.ok(starCount('kugel', 2) > starCount('kugel', 0.5));
    assert.ok(rocketCount(2) > rocketCount(1));
    assert.ok(rocketCount(1, true) > rocketCount(1));
    assert.ok(rocketCount(0.1) >= 2);
});

test('colours come from the chosen palette', () => {
    for (const [key, pal] of Object.entries(PALETTES)) {
        const [a, b] = pickColors(key, seeded(7), 200);
        assert.equal(a.length, 3); assert.equal(b.length, 3);
        if (pal.colors.length) assert.ok(pal.colors.includes(a) && pal.colors.includes(b), key);
    }
    const [r] = hslToRgb(0, 1, 0.5);
    assert.ok(Math.abs(r - 1) < 1e-9);
    assert.equal(pickType('ring'), 'ring');
    assert.ok(SHELL_TYPES[pickType('mix', seeded(9))]);
});

test('on beat: every burst lands on a beat, launches are never in the past', () => {
    const beatSec = 0.5, toBeat = 0.2;
    const plan = planShow({ count: 9, rise: 1.6, beatSec, toBeat, onBeat: true });
    assert.equal(plan.length, 9);
    for (const p of plan) {
        assert.ok(p.launch >= 0);
        assert.ok(Math.abs(p.burst - p.launch - 1.6) < 1e-9);
        const k = (p.burst - toBeat) / (beatSec / 2);
        assert.ok(Math.abs(k - Math.round(k)) < 1e-9, 'on a beat or half beat');
    }
    // finale is faster than the start
    assert.ok(plan[8].burst - plan[7].burst < plan[1].burst - plan[0].burst);
});

test('without tempo the rockets still start one after another', () => {
    const plan = planShow({ count: 5, rise: 1.6, beatSec: 0, rnd: seeded(2) });
    assert.equal(plan[0].launch, 0);
    for (let i = 1; i < plan.length; i++) assert.ok(plan[i].launch > plan[i - 1].launch);
});

test('fireworks settings have defaults and survive a reload', () => {
    for (const k of ['fwSize', 'fwAmount', 'fwHeight', 'fwVolume', 'fwStyle', 'fwColors', 'fwOnBeat', 'fwAllDrops']) {
        assert.ok(k in EXTRAS_DEFAULTS, k);
    }
    const store = { v: JSON.stringify({ fwSize: 1.5, fwStyle: 'weide' }), getItem() { return this.v; } };
    const cfg = loadExtras(store);
    assert.equal(cfg.fwSize, 1.5);
    assert.equal(cfg.fwStyle, 'weide');
    assert.equal(cfg.fwVolume, EXTRAS_DEFAULTS.fwVolume);
});

// ── Fireworks in the song: planned ahead, bursts on the drop ─────────────────
const song = (cues = []) => {
    const beats = Array.from({ length: 256 }, (_, i) => ({ time: 0.5 + i * 0.5, isDownbeat: i % 4 === 0 }));
    return { bpm: 120, beats, cues, sections: [
        { type: 'buildup', startTime: 24.5, endTime: 32.5 },
        { type: 'drop', startTime: 32.5, endTime: 48.5, isDropStart: true, avgEnergy: 0.7 },
        { type: 'break', startTime: 48.5, endTime: 80.5 },
        { type: 'drop', startTime: 80.5, endTime: 96.5, isDropStart: true, avgEnergy: 0.9 },
    ] };
};

test('the first rockets burst exactly on the strongest drop, the others on the beats after it', () => {
    const plan = fireworksTimeline(song());
    assert.equal(plan.length, rocketCount(1));
    const bursts = plan.map(r => r.burst).sort((a, b) => a - b);
    assert.deepEqual(bursts.slice(0, 3), [80.5, 80.5, 80.5]);
    for (const r of plan) {
        assert.ok(Math.abs(r.burst - r.launch - ROCKET_RISE) < 1e-9);
        assert.ok(Math.abs(r.burst * 4 - Math.round(r.burst * 4)) < 1e-6, 'on a beat or half beat');
        assert.ok(SHELL_TYPES[r.type] && r.top > 20);
    }
    assert.deepEqual(fireworksTimeline(song()), plan, 'the same song gives the same fireworks');
});

test('fireworks cues decide when there are any; every drop on request', () => {
    const cued = fireworksTimeline(song([{ time: 32.5, action: 'fireworks', value: 'klein' }]));
    assert.ok(cued.length >= 2 && cued.length < rocketCount(1));
    assert.equal(Math.min(...cued.map(r => r.burst)), 32.5);
    const all = fireworksTimeline(song(), { allDrops: true });
    assert.ok(all.some(r => r.burst === 32.5) && all.some(r => r.burst === 80.5));
});

test('the finale is over before the song ends, at every tempo', () => {
    for (const bpm of [80, 90, 128, 175]) {
        const beatSec = 60 / bpm, beats = Array.from({ length: Math.floor(120 / beatSec) }, (_, i) => ({ time: i * beatSec, isDownbeat: i % 4 === 0 }));
        const plan = fireworksTimeline({ bpm, beats, sections: [], cues: [] }, { finale: true, duration: 120 });
        assert.equal(plan.length, rocketCount(1, true));
        const last = Math.max(...plan.map(r => r.burst));
        assert.ok(last <= 118.01 && last > 116, `${bpm} BPM: ${last}`);
    }
});

test('sound arrives later the further away the burst is', () => {
    assert.ok(Math.abs(soundDelay(343) - 1) < 1e-9);
    assert.equal(soundDelay(-5), 0);
});
