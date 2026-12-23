import test from 'node:test';
import assert from 'node:assert/strict';
import { getPyroLayout, getEffectLayout } from '../src/StageLayouts.js';
import { getStagePlan, STAGE_BUILDERS } from '../src/stages/index.js';
import { pyroTimeline, co2Timeline, confettiTimeline, unitPulses, parsePyroValue, passed, timelineKey, PYRO_PATTERNS } from '../src/EffectTimeline.js';
import { sanitizeCues, EFFECT_CUE_VALUES } from '../src/Cues.js';
import { compileCustomStageLayout, getTemplateLayout } from '../src/StageBuilder.js';
import { effectsForShowFile } from '../src/AutoShow.js';
import { crowdLightLevel, EXTRAS_DEFAULTS } from '../src/ShowExtras.js';
import { limitPeaks } from '../src/VideoExport.js';

// ── Worker: what the flames do ───────────────────────────────────────────────
async function worker() {
    const posted = [];
    globalThis.self = { postMessage: m => posted.push(m) };
    await import('../src/pyro-worker.js?test=' + Math.random());
    const own = globalThis.self, send = own.onmessage;
    delete globalThis.self;
    return { send: (type, o) => {
        globalThis.self = own; // the worker answers through its global `self`
        try { send({ data: { type, id: 1, ...o } }); } finally { delete globalThis.self; }
        return posted.at(-1);
    } };
}
const flameCfg = { x: 0, y: 1, z: -12, type: 'flame', maxParticles: 300, emitDir: { x: 0, y: 1, z: 0 }, spread: 0.25, shared: false };
const tops = m => { let t = 0; for (let i = 0; i < m.arrays.size.length; i++) if (m.arrays.size[i] > 0) t = Math.max(t, m.arrays.pos[i * 3 + 1]); return t; };

test('flames stay below their height at every frame rate and go out', async () => {
    for (const fps of [30, 60, 144]) {
        const w = await worker();
        w.send('init', { config: flameCfg });
        const step = level => w.send('update', { data: { dt: 1 / fps, globalT: 0, level, height: 5, windX: 0, windY: 0 } });
        assert.equal(step(0).alive, 0, 'nothing burns at level 0');
        let top = 0, most = 0;
        for (let i = 0; i < fps * 1.5; i++) { const m = step(1); top = Math.max(top, tops(m)); most = Math.max(most, m.alive); }
        assert.ok(top <= 6.001 && top > 4.5, `${fps} fps: ${top.toFixed(1)} m`);
        assert.ok(most > 150 && most < 300, `${fps} fps: ${most} puffs, the pool must not run dry`);
        let last;
        for (let i = 0; i < fps * 1.1; i++) last = step(0);
        assert.equal(last.alive, 0);
    }
});

test('reset clears a burning flame at once', async () => {
    const w = await worker();
    w.send('init', { config: flameCfg });
    for (let i = 0; i < 20; i++) w.send('update', { data: { dt: 1 / 60, globalT: 0, level: 1, height: 5 } });
    w.send('reset', {});
    assert.equal(w.send('update', { data: { dt: 1 / 60, globalT: 0, level: 0, height: 5 } }).alive, 0);
});

// ── Positions ────────────────────────────────────────────────────────────────
test('flames, CO₂ and confetti fit into every stage', () => {
    for (const key of Object.keys(STAGE_BUILDERS)) {
        const plan = getStagePlan(key), pyro = getPyroLayout(key), fx = getEffectLayout(key);
        const roof = plan.shell ? plan.shell.h : Infinity;
        for (const u of [...pyro.flames, ...pyro.sparks]) assert.ok(u.height > 0.5 && u.maxHeight >= u.height && u.y + u.maxHeight < roof, `${key}: ${u.y} + ${u.maxHeight} under ${roof}`);
        assert.ok(fx.co2.length >= 2 && fx.cannons.length >= 2, key);
        for (const c of [...fx.co2, ...fx.cannons]) if (plan.shell) assert.ok(Math.abs(c.x) < plan.shell.w / 2, `${key}: inside the walls`);
        for (const c of fx.cannons) assert.ok(Math.abs(Math.hypot(...c.dir) - 1) < 1e-6, key);
    }
});

test('own stage: flames only from flame units, CO₂ jets give CO₂', () => {
    const own = compileCustomStageLayout(getTemplateLayout('Large Festival'));
    assert.equal(own.flames.length, 2);
    assert.deepEqual(getPyroLayout('custom', 'large', own).flames.map(f => f.x), own.flames.map(f => f.position.x));
    assert.deepEqual(getEffectLayout('custom', own).co2.map(c => c.x), [-6, 6]);
    assert.equal(getPyroLayout('custom', 'large', compileCustomStageLayout({ fixtures: [] })).flames.length, 0);
});

// ── When it fires ────────────────────────────────────────────────────────────
const song = (cues = []) => ({
    bpm: 120, cues, beats: Array.from({ length: 256 }, (_, i) => ({ time: i * 0.5, isDownbeat: i % 4 === 0 })),
    sections: [{ type: 'strophe', startTime: 0, endTime: 32 }, { type: 'drop', startTime: 32, endTime: 48, isDropStart: true, avgEnergy: 1 }, { type: 'drop', startTime: 48, endTime: 64, avgEnergy: 1 }, { type: 'outro', startTime: 64, endTime: 80 }],
});

test('without cues: short shots on the bars of the drop, not one long fire', () => {
    const shots = pyroTimeline(song());
    assert.equal(shots[0].t, 32, 'the first one on the drop');
    assert.ok(shots.every(s => s.t >= 32 && s.t < 64 && Number.isInteger((s.t - 32) / 2)));
    // seconds in which any flame burns
    let on = 0;
    for (let t = 32; t < 64; t += 0.05) if (shots.some(s => unitPulses(s, [-12, -4, 4, 12]).flat().some(p => t >= s.t + p.at && t < s.t + p.at + p.dur))) on += 0.05;
    assert.ok(on / 32 < 0.5, `flames burn ${Math.round(on / 32 * 100)} % of the drop`);
    assert.ok(new Set(shots.map(s => s.pattern)).size >= 3);
    assert.deepEqual(co2Timeline(song()).map(c => [c.t, c.big]), [[32, true], [48, false]]);
    assert.deepEqual(confettiTimeline(song()).map(c => c.t), [32]);
});

test('pyro and CO₂ cues decide when a song has any; a drop cue fires everything', () => {
    const map = song([{ time: 10, action: 'pyro', value: 'welle' }, { time: 12, action: 'co2', value: 'gross' }, { time: 20, action: 'drop' }]);
    assert.deepEqual(pyroTimeline(map).map(s => [s.t, s.pattern]), [[10, 'welle']]);
    assert.deepEqual(co2Timeline(map), [{ t: 12, big: true }]);
    assert.ok(confettiTimeline(map).some(c => c.t === 20));
    assert.ok(pyroTimeline(song([{ time: 20, action: 'drop' }])).some(s => s.t === 20));
    assert.notEqual(timelineKey(map), timelineKey(song()));
});

test('patterns: the wave runs from left to right, backwards and from outside to inside', () => {
    const xs = [-12, -4, 4, 12], at = v => unitPulses(parsePyroValue(v, 0.5), xs).map(l => l[0].at);
    const up = at('welle'), down = at('zurueck'), inside = at('innen');
    for (let i = 1; i < 4; i++) assert.ok(up[i] > up[i - 1] && down[i] < down[i - 1]);
    assert.ok(inside[0] < inside[1] && inside[3] < inside[2]);
    const alt = unitPulses(parsePyroValue('wechsel', 0.5), xs);
    assert.deepEqual(alt[0].map(p => p.at), [0, 1]);
    assert.deepEqual(alt[3].map(p => p.at), [0.5, 1.5]);
    assert.equal(parsePyroValue('2').dur, 2);
    for (const v of Object.keys(PYRO_PATTERNS)) assert.ok(EFFECT_CUE_VALUES.pyro.some(([k]) => k === v), `${v} can be picked in the cue editor`);
    assert.equal(sanitizeCues([{ time: 1, action: 'pyro', value: 'welle' }])[0].value, 'welle');
});

test('a jump in the song fires nothing that lies between', () => {
    const list = [{ t: 1 }, { t: 2 }, { t: 30 }];
    assert.deepEqual(passed(list, 0.99, 1.01), [{ t: 1 }]);
    assert.deepEqual(passed(list, 0, 31), []);
    assert.deepEqual(passed(list, 31, 0), []);
});

test('effects for a finished show file: on its drops, fireworks at one of them', () => {
    const map = song();
    const file = { grid: { beats: map.beats, bpm: 120 }, sections: [{ type: 'intro', start: 0, end: 32, label: 'Intro' }, { type: 'drop', start: 32, end: 40, label: 'Drop 1' }, { type: 'break', start: 40, end: 64, label: 'Break' }, { type: 'drop', start: 64, end: 96, label: 'Drop 2' }] };
    const cues = effectsForShowFile(file, { genre: 'techno' });
    assert.ok(cues.every(c => ['pyro', 'co2', 'fireworks'].includes(c.action)));
    assert.deepEqual(cues.filter(c => c.action === 'fireworks').map(c => c.time), [64], 'the longer drop');
    for (const t of [32, 64]) assert.ok(cues.some(c => c.action === 'pyro' && c.time === t));
});

// ── Sound in the video, crowd, settings ──────────────────────────────────────
test('limiter: no clipping, quiet parts untouched', () => {
    const n = 48000, a = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * (i > 20000 && i < 24000 ? 1.9 : 0.4));
    const before = a.slice();
    limitPeaks([a]);
    assert.ok(a.every(v => Math.abs(v) <= 0.981));
    assert.deepEqual(a.slice(0, 15000), before.slice(0, 15000));
    assert.deepEqual(a.slice(44000), before.slice(44000));
    assert.ok(Math.max(...a.slice(20500, 23500)) > 0.9, 'loud parts stay loud');
});

test('crowd: brightest in the drop, dark in a blackout', () => {
    const l = (part, o = {}) => crowdLightLevel({ part, kick: 1, master: 1, ...o });
    assert.ok(l('drop') > l('groove') && l('groove') > l('calm') && l('calm') > 0.1);
    assert.equal(l('drop', { master: 0 }), 0);
    assert.ok(l('drop', { strobe: true, strobeOn: true }) > l('drop', { strobe: true }));
});

test('pyro settings are saved with the extras', () => {
    for (const k of ['pyroIntensity', 'pyroFlames', 'pyroSparks', 'pyroVolume', 'confettiDrop', 'windX', 'windY']) assert.ok(k in EXTRAS_DEFAULTS, k);
});
