// ── When the stage effects fire ──────────────────────────────────────────────
// Plain logic (no three.js, no DOM): turns the analysed song and its cues into
// lists of flame shots, CO₂ jets, confetti and fireworks in song time. Because
// the lists are known in advance, rockets can start early enough to burst on
// the drop, and the video export can mix in the sound before it draws a frame.

import { strongestDropTime } from './ShowExtras.js';
import { pickType, rocketCount } from './Fireworks.js';

/** Seconds from the launch of a rocket to its burst. */
export const ROCKET_RISE = 1.7;

/** Small seeded random generator: the same song gives the same fireworks. */
export function seededRandom(seed) {
    let a = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const cuesOf = (map, action) => (map && Array.isArray(map.cues) ? map.cues.filter(c => c && c.action === action) : []);
const beatSecOf = map => 60 / ((map && map.bpm) || 120);

/** Drops of a song as [{start, end}]; following drop parts belong to the same drop. */
export function dropRuns(map) {
    const out = [];
    for (const s of (map && map.sections) || []) {
        if (!s || s.type !== 'drop' || !Number.isFinite(s.startTime)) continue;
        const end = Number.isFinite(s.endTime) ? s.endTime : s.startTime + 8;
        const last = out[out.length - 1];
        const isStart = s.isDropStart !== undefined ? s.isDropStart : true;
        if (last && (!isStart || Math.abs(last.end - s.startTime) < 0.05)) last.end = Math.max(last.end, end);
        else out.push({ start: s.startTime, end });
    }
    return out;
}

/** Adds what a "drop" cue fires (`shot`) where nothing fires yet; sorted by time. */
function withDropCues(map, list, shot) {
    const out = [...list];
    for (const c of cuesOf(map, 'drop')) if (!out.some(s => Math.abs(s.t - c.time) < 1)) out.push({ t: c.time, ...shot });
    return out.sort((a, b) => a.t - b.t);
}

/** Adds the shots that the lyrics fire (events of src/LyricTriggers.js) where nothing else fires within a second. */
export function withLyrics(list, events, effect, shot) {
    const extra = (events || []).filter(e => e.effect === effect && !list.some(s => Math.abs(s.t - e.t) < 1));
    return extra.length ? [...list, ...extra.map(e => ({ t: e.t, ...shot }))].sort((a, b) => a.t - b.t) : list;
}

/** Start of every bar from `start` (included) to `end`. */
function barsIn(map, start, end) {
    const barSec = beatSecOf(map) * ((map && map.beatsPerBar) || 4);
    const grid = ((map && map.beats) || []).filter(b => b.isDownbeat && b.time > start + barSec * 0.4 && b.time < end - 0.05).map(b => b.time);
    if (grid.length) return [start, ...grid];
    const out = [];
    for (let t = start; t < end - 0.05; t += barSec) out.push(t);
    return out;
}

// ── Flames ───────────────────────────────────────────────────────────────────

/** Names of the flame patterns besides plain seconds (value of a pyro cue → label). */
export const PYRO_PATTERNS = {
    stoss: 'Kurzer Stoß',
    welle: 'Welle links → rechts',
    zurueck: 'Welle rechts → links',
    innen: 'Von außen nach innen',
    wechsel: 'Links/rechts im Takt',
};

/** A pyro cue value ("2" = two seconds, or a pattern name) as { pattern, dur, span }. */
export function parsePyroValue(value, beatSec = 0.5) {
    if (value === 'stoss') return { pattern: 'alle', dur: 0.3, span: 0 };
    if (Object.hasOwn(PYRO_PATTERNS, value)) return { pattern: value, dur: value === 'wechsel' ? beatSec * 0.45 : 0.35, span: beatSec * 4 };
    return { pattern: 'alle', dur: Math.max(0.2, Math.min(8, +value || 2)), span: 0 };
}

/**
 * Flame shots of a song: [{ t, pattern, dur, span }]. Pyro cues decide when the
 * song has any. Without them every drop gets short shots on the bars: all
 * flames on the drop, then hits, left/right on the beat and a wave.
 */
export function pyroTimeline(map) {
    const beatSec = beatSecOf(map);
    const cues = cuesOf(map, 'pyro');
    if (cues.length) return cues.map(c => ({ t: c.time, ...parsePyroValue(c.value, beatSec) })).sort((a, b) => a.t - b.t);
    const out = [];
    for (const d of dropRuns(map)) {
        barsIn(map, d.start, d.end).forEach((t, i) => {
            const k = i % 8;
            let v = null;
            if (i === 0) v = '1';
            else if (k === 0) v = '0.6';
            else if (k === 2 || k === 6) v = 'stoss';
            else if (k === 4) v = 'wechsel';
            else if (k === 7) v = Math.floor(i / 8) % 2 ? 'zurueck' : 'welle';
            if (v) out.push({ t, ...parsePyroValue(v, beatSec) });
        });
    }
    return withDropCues(map, out, parsePyroValue('1', beatSec));
}

/**
 * When each flame burns during a shot: for every unit a list of { at, dur }
 * (seconds from the start of the shot). xs = x position of every unit.
 */
export function unitPulses({ pattern = 'alle', dur = 1, span = 0 }, xs) {
    const max = Math.max(1e-6, ...xs.map(Math.abs));
    const lo = Math.min(...xs), hi = Math.max(...xs), width = Math.max(1e-6, hi - lo);
    const run = Math.max(0, span - dur);
    return xs.map(x => {
        switch (pattern) {
            case 'welle': return [{ at: (x - lo) / width * run, dur }];
            case 'zurueck': return [{ at: (hi - x) / width * run, dur }];
            case 'innen': return [{ at: (1 - Math.abs(x) / max) * run, dur }];
            case 'wechsel': return [0, 1, 2, 3].filter(b => (b % 2 === 0) === (x < 0)).map(b => ({ at: b * span / 4, dur }));
            default: return [{ at: 0, dur }];
        }
    });
}

// ── CO₂ and confetti ─────────────────────────────────────────────────────────

/** CO₂ jets: [{ t, big }]. CO₂ cues decide; without them each drop start and every 8 bars. */
export function co2Timeline(map) {
    const cues = cuesOf(map, 'co2');
    if (cues.length) return cues.map(c => ({ t: c.time, big: c.value === 'gross' })).sort((a, b) => a.t - b.t);
    const out = dropRuns(map).flatMap(d => barsIn(map, d.start, d.end).filter((_, i) => i % 8 === 0).map((t, i) => ({ t, big: i === 0 })));
    return withDropCues(map, out, { big: true });
}

/** Confetti: once at every drop and again after 16 bars. */
export function confettiTimeline(map) {
    return withDropCues(map, dropRuns(map).flatMap(d => barsIn(map, d.start, d.end).filter((_, i) => i % 16 === 0).map(t => ({ t }))), {});
}

// ── Fireworks ────────────────────────────────────────────────────────────────

/**
 * Times (s) at which `count` rockets burst from `at` on: a salvo of three
 * exactly on `at`, then one per beat, the last third two per beat.
 */
export function burstTimes(at, count, { beats = [], beatSec = 0.5, onBeat = true, rnd = Math.random } = {}) {
    const salvo = count >= 6 ? 3 : 1;
    const out = Array.from({ length: Math.min(count, salvo) }, () => at);
    const fastFrom = Math.floor(count * 0.66);
    if (!onBeat) {
        for (let t = at; out.length < count;) { t += out.length >= fastFrom ? 0.15 + rnd() * 0.15 : 0.3 + rnd() * 0.35; out.push(t); }
        return out;
    }
    const grid = beats.map(b => b.time).filter(t => t > at + beatSec * 0.5);
    const beat = k => (k < grid.length ? grid[k] : (grid.length ? grid[grid.length - 1] : at) + (k - grid.length + 1) * beatSec);
    for (let k = 0; out.length < count; k++) {
        out.push(beat(k));
        if (out.length >= fastFrom && out.length < count) out.push((beat(k) + beat(k + 1)) / 2);
    }
    return out;
}

/** Where a rocket goes: side to side over the stage, every fourth one mirrors the one before. */
export function rocketPlan(bursts, { style = 'mix', height = 1, rise = ROCKET_RISE, rnd = Math.random } = {}) {
    let prevX = 0;
    const salvo = bursts.filter(t => t === bursts[0]).length;
    return bursts.map((burst, i) => {
        let x = (rnd() - 0.5) * 74;
        if (i < salvo && salvo === 3) x = [0, -26, 26][i] + (rnd() - 0.5) * 6;
        else if (i % 4 === 3) x = -prevX;
        prevX = x;
        return {
            launch: burst - rise, burst, x, z: -44 - rnd() * 18, top: (44 + rnd() * 18) * height,
            type: pickType(style, rnd), seed: Math.floor(rnd() * 1e9),
        };
    });
}

/**
 * All rockets of a song: [{ launch, burst, x, z, top, type, seed }] by launch
 * time. Fireworks cues decide; without them the strongest drop (and with
 * allDrops a small one at the others). `finale`: 16 rockets that are done
 * before the song ends.
 */
export function fireworksTimeline(map, { amount = 1, onBeat = true, allDrops = false, finale = false, duration = 0, style = 'mix', height = 1, lyrics = [] } = {}) {
    if (!map) return [];
    const beatSec = beatSecOf(map), beats = map.beats || [];
    const events = [];
    const small = Math.max(2, Math.round(rocketCount(amount) / 3));
    const cues = cuesOf(map, 'fireworks');
    if (cues.length) for (const c of cues) events.push({ at: c.time, count: c.value === 'klein' ? small : rocketCount(amount) });
    else {
        const best = strongestDropTime(map.sections);
        if (best !== null) events.push({ at: best, count: rocketCount(amount) });
        if (allDrops) for (const d of dropRuns(map)) if (Math.abs(d.start - best) > 0.01 && d.start > 0.5) events.push({ at: d.start, count: small });
    }
    for (const e of lyrics) if (e.effect === 'fireworks' && !events.some(x => Math.abs(x.at - e.t) < 3)) events.push({ at: e.t, count: small });
    const out = [];
    const add = (at, count) => {
        const rnd = seededRandom(at * 1000 + count);
        out.push(...rocketPlan(burstTimes(at, count, { beats, beatSec, onBeat, rnd }), { style, height, rnd }));
    };
    for (const e of events) add(e.at, e.count);
    if (finale && duration > 20) {
        // work back from the end: the last burst fades out with the song
        const count = rocketCount(amount, true), end = duration - 2;
        const len = burstTimes(0, count, { beatSec, onBeat, rnd: () => 0.5 }).pop();
        let at = end - len;
        if (onBeat) { const b = beats.filter(x => x.time <= at); if (b.length) at = b[b.length - 1].time; }
        if (at > ROCKET_RISE) add(at, count);
    }
    return out.sort((a, b) => a.launch - b.launch);
}

/** Items whose time `key` was passed between prevT and t; nothing after a jump in the song. */
export function passed(list, prevT, t, key = 't') {
    if (!(t > prevT) || t - prevT > 1) return [];
    return list.filter(s => s[key] > prevT && s[key] <= t);
}

/** Cheap fingerprint of what the timelines depend on; changes when cues, drops or the grid change. */
export function timelineKey(map) {
    if (!map) return '';
    let h = 0;
    for (const s of map.sections || []) if (s && s.type === 'drop') h = (h * 31 + s.startTime * 7 + (s.endTime || 0) + (s.isDropStart ? 1 : 0)) % 1e9;
    let n = 0;
    for (const c of map.cues || []) {
        if (c.action !== 'pyro' && c.action !== 'co2' && c.action !== 'fireworks' && c.action !== 'drop') continue;
        const v = String(c.value ?? '');
        h = (h * 31 + c.time * 13 + c.action.length + v.length * 3 + (v.charCodeAt(0) || 0) + (v.charCodeAt(1) || 0)) % 1e9;
        n++;
    }
    const b = map.beats || [];
    return `${n}|${h}|${b.length}|${b.length ? b[0].time : 0}|${map.bpm}`;
}
