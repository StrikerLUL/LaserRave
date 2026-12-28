// ═══════════════════════════════════════════════════════════════════════
//  Show generator — writes a cue list for a song from its analysis
//
//  Input is the song map from MusicAnalysis.analyzeAudioData (beat grid with
//  downbeats/phrases, sections typed intro/strophe/buildup/drop/outro).
//  Output is a programmed show: patterns and colours per part, changing on
//  phrase boundaries, a strobe + blackout lead-in before every drop and a
//  drop hit on the first beat. Everything lands on the beat grid.
//
//  It is a first draft meant to be read and adjusted (by hand in the app's
//  cue list, or by editing the show file), not a black box.
// ═══════════════════════════════════════════════════════════════════════

import { laserLayerCues } from './ShowLaserLayers.js';
import { CUE_COLORS } from './Cues.js';
import { GENRES } from './ShowGenres.js';
import { barLevels, nearestBar } from './DropDetect.js';
import { tidyParts } from './PartCleanup.js';
import { refineForm } from './SongForm.js';

/**
 * Pattern pools per part type; every name must exist in ALL_PATTERN_NAMES.
 * Only looks a real laser rig can do and that stay readable: no random
 * per-beam jumps (random-hits), no per-beam flicker faster than 4/s
 * (starburst, sparkle, rain), no double bounce on every beat (heartbeat).
 * Checked with scripts/show-check.mjs (src/ShowRealism.js).
 */
export const POOLS = {
    intro: ['aurora-flow', 'ocean-wave', 'liquid', 'glacier', 'sine'],
    strophe: ['fan', 'sidesweep', 'wave', 'mirror-sweep', 'helix', 'dna', 'cascade', 'figure8', 'pingpong', 'cone'],
    break: ['liquid', 'aurora-flow', 'wave-carpet', 'wave', 'sine', 'eclipse', 'helix'],
    buildup: ['ladder', 'spiral-out', 'tunnel', 'tube', 'chase-fast', 'vortex', 'shutter'],
    drop: ['kick-snap', 'supernova', 'xcross', 'crown', 'scissors', 'salvo', 'quasar-spin', 'tunnel', 'mirror-sweep', 'bounce', 'grid', 'cone'],
    refrain: ['fan', 'crown', 'mirror-sweep', 'wave', 'helix', 'quasar-spin', 'supernova', 'wave-carpet', 'tube'],
    bridge: ['wave-carpet', 'eclipse', 'liquid', 'dna', 'glacier', 'sine'],
    outro: ['aurora-flow', 'glacier', 'eclipse', 'ocean-wave'],
};

/** Bars between look changes inside one part. */
const CHANGE_BARS = { intro: 16, strophe: 8, break: 8, buildup: 8, drop: 8, refrain: 8, bridge: 16, outro: 16 };

const COOL = ['blau', 'cyan', 'lila'];
const WARM = ['pink', 'rot', 'orange', 'gelb', 'grün'];
export const STYLES = ['ruhig', 'normal', 'wild'];

/** German names of the song parts. */
export const PART_LABELS = { intro: 'Intro', strophe: 'Strophe', break: 'Break', buildup: 'Build-up', drop: 'Drop', refrain: 'Refrain', bridge: 'Bridge', outro: 'Outro' };

function mulberry32(a) {
    return () => {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffled(list, rnd) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

/** Hands out a pool's patterns without repeats until the pool is used up. */
function makeDealer(rnd, pools = POOLS) {
    const decks = {};
    let last = null;
    return type => {
        const pool = pools[type] || pools.strophe;
        if (!decks[type] || !decks[type].length) decks[type] = shuffled(pool, rnd);
        let p = decks[type].shift();
        if (p === last && decks[type].length) { decks[type].push(p); p = decks[type].shift(); }
        last = p;
        return p;
    };
}

function songDuration(map) {
    if (Number.isFinite(map.duration) && map.duration > 0) return map.duration;
    if (map.N && map.hopSec) return map.N * map.hopSec;
    const s = map.sections || [];
    return s.length ? s[s.length - 1].endTime : 0;
}

/** Times of the downbeats; bar 1 is the first downbeat (a pickup before it is bar 0). */
export function downbeatTimes(map) {
    const d = (map.beats || []).filter(b => b.isDownbeat).map(b => b.time);
    return d.length ? d : (map.beats || []).filter((_, i) => i % 4 === 0).map(b => b.time);
}

/** Bar number (1-based) at time t. */
export function barAt(downbeats, t) {
    let n = 0;
    for (const d of downbeats) { if (d > t + 1e-3) break; n++; }
    return n;
}

/** Start time of bar n (1-based); past the end it continues the grid. */
export function barTime(downbeats, n, barSec) {
    if (!downbeats.length) return Math.max(0, (n - 1) * barSec);
    if (n >= 1 && n <= downbeats.length) return downbeats[n - 1];
    if (n < 1) return Math.max(0, downbeats[0] + (n - 1) * barSec);
    return downbeats[downbeats.length - 1] + (n - downbeats.length) * barSec;
}

function avgOver(arr, hopSec, a, b) {
    if (!arr || !arr.length) return 0;
    const f0 = Math.max(0, Math.floor(a / hopSec)), f1 = Math.min(arr.length, Math.max(f0 + 1, Math.floor(b / hopSec)));
    let s = 0;
    for (let f = f0; f < f1; f++) s += arr[f];
    return s / Math.max(1, f1 - f0);
}

/**
 * One row per bar: loudness, bass, kick, build-up (0..1) and the analysis'
 * part type. This is what a person (or Claude) reads to check where the
 * drops really are.
 */
export function barTable(map) {
    const downbeats = downbeatTimes(map);
    const dur = songDuration(map);
    const hop = map.hopSec || 0.023;
    const secs = map.sections || [];
    return downbeats.map((t, i) => {
        const end = i + 1 < downbeats.length ? downbeats[i + 1] : dur;
        const sec = secs.find(s => s.startTime <= t + 1e-3 && s.endTime > t + 1e-3);
        return {
            bar: i + 1, time: Math.round(t * 1000) / 1000,
            energy: Math.round(avgOver(map.energyMap, hop, t, end) * 100) / 100,
            bass: Math.round(avgOver(map.bassMap, hop, t, end) * 100) / 100,
            kick: Math.round(avgOver(map.kickMap, hop, t, end) * 100) / 100,
            buildUp: Math.round(avgOver(map.buildUpMap, hop, t, end) * 100) / 100,
            type: sec ? sec.type : '',
        };
    });
}

/**
 * Moves each drop start to the bar (within ±2) where bass and loudness jump
 * the most: the analysis' part boundaries can sit a bar off.
 */
function refineDropStart(table, bar) {
    if (!table.length) return bar;
    const lvl = r => r.bass * 0.6 + r.energy * 0.4 + r.kick * 0.3;
    let best = bar, bestJump = -Infinity;
    for (let b = Math.max(2, bar - 2); b <= Math.min(table.length, bar + 2); b++) {
        const jump = lvl(table[b - 1]) - lvl(table[b - 2]);
        if (jump > bestJump + 0.02 || (Math.abs(jump - bestJump) <= 0.02 && Math.abs(b - bar) < Math.abs(best - bar))) { best = b; bestJump = jump; }
    }
    return best;
}

/** Parses "1:intro,17:strophe,33:buildup,41:drop" (bar:type) into a list. */
export function parsePartsSpec(spec) {
    const out = [];
    for (const item of String(spec || '').split(/[,;\s]+/).filter(Boolean)) {
        const m = /^(\d+):([a-z-]+)$/i.exec(item);
        if (!m) throw new Error(`Teil "${item}" verstehe ich nicht (Form: Takt:typ, z. B. 41:drop)`);
        const type = m[2].toLowerCase();
        if (!POOLS[type]) throw new Error(`Unbekannter Teil-Typ "${type}" (erlaubt: ${Object.keys(POOLS).join(', ')})`);
        out.push({ bar: +m[1], type });
    }
    out.sort((a, b) => a.bar - b.bar);
    if (!out.length) throw new Error('Keine Teile angegeben.');
    return out;
}

/**
 * Song parts on the bar grid, with readable labels. Tiny parts (< 2 bars)
 * are merged into the one before.
 */
export function songParts(map, override = null) {
    if (override && override.length) return partsFromSpec(map, override);
    const parts = autoParts(map);
    // stray short build-ups that lead nowhere join the part after them
    for (let i = parts.length - 2; i >= 0; i--) {
        const p = parts[i], n = parts[i + 1];
        if (p.type === 'buildup' && !p.breath && !n.isDropStart && (n.start - p.start) < 4 * 4 * 60 / (map.bpm || 120) - 1e-3) {
            n.start = p.start; parts.splice(i, 1);
        } else if (p.type === 'buildup' && !p.breath && !n.isDropStart && (n.start - p.start) > 6 * 4 * 60 / (map.bpm || 120)) p.type = 'strophe'; // long and leading nowhere: a verse that grows
    }
    // drop starts onto the bar where the music really hits
    const downbeats = downbeatTimes(map), table = barTable(map);
    for (let i = 1; i < parts.length; i++) {
        const p = parts[i];
        if (!p.isDropStart || parts[i - 1].breath) continue;
        const bar = barAt(downbeats, p.start);
        const nb = refineDropStart(table, bar);
        if (nb !== bar) {
            const t = downbeats[nb - 1];
            if (t > parts[i - 1].start + 1e-3 && (i + 1 >= parts.length || t < parts[i + 1].start - 1e-3)) p.start = t;
        }
    }
    return finishParts(map, tidy(map, parts, downbeats));
}

/** Borders onto the 4 / 8 bar count, no scraps of 1–3 bars (src/PartCleanup.js), then chorus and bridge (src/SongForm.js). */
function tidy(map, parts, downbeats) {
    if (downbeats.length < 12) return parts;
    const inBars = parts.map((p, i) => ({ ...p, bar: i === 0 ? 0 : Math.max(0, barAt(downbeats, p.start + 0.05) - 1) }));
    const out = refineForm(map, tidyParts(inBars, downbeats.length, barLevels(map)), downbeats);
    return out.map((p, i) => ({ ...p, start: i === 0 ? 0 : downbeats[p.bar] }));
}

function partsFromSpec(map, spec) {
    const downbeats = downbeatTimes(map), barSec = 4 * 60 / (map.bpm || 120);
    const parts = [];
    for (const s of spec) {
        const start = parts.length ? barTime(downbeats, s.bar, barSec) : 0;
        const prev = parts[parts.length - 1];
        if (prev && start <= prev.start + 1e-3) continue;
        parts.push({ start, type: s.type, isDropStart: s.type === 'drop' && (!prev || prev.type !== 'drop'), energy: 0 });
    }
    return finishParts(map, parts);
}

/**
 * A break is really quiet: hardly any kick + bass, or little of it and below
 * the song's usual loudness. A verse after a drop that keeps going is a verse, not a break.
 */
function isQuiet(levels, s, prev) {
    if (!levels) return prev.type === 'drop' || prev.type === 'break';
    // at least 4 bars: the first ones after a drop often still ring out
    const a = nearestBar(levels.times, s.startTime), b = Math.max(a + 4, nearestBar(levels.times, s.endTime));
    const avg = arr => { const x = arr.slice(a, b); return x.reduce((q, v) => q + v, 0) / Math.max(1, x.length); };
    const low = avg(levels.low) / Math.max(0.02, levels.strong);
    return low < 0.35 || (low < 0.45 && avg(levels.energy) < levels.usualEnergy * 0.85);
}

function autoParts(map) {
    const beats = map.beats || [];
    const downbeats = beats.filter(b => b.isDownbeat).map(b => b.time);
    const beatTimes = beats.map(b => b.time);
    const barSec = 4 * 60 / (map.bpm || 120);
    const snap = t => {
        const pool = downbeats.length ? downbeats : beatTimes;
        if (!pool.length) return t;
        let best = pool[0];
        for (const x of pool) if (Math.abs(x - t) < Math.abs(best - t)) best = x;
        return Math.abs(best - t) <= barSec * 0.5 ? best : t;
    };
    const parts = [], levels = barLevels(map);
    for (const s of map.sections || []) {
        const start = parts.length ? snap(s.startTime) : 0;
        let type = s.type || 'strophe';
        const prev = parts[parts.length - 1];
        // kick and bass stop for a bar or two and come back: kept as it is
        if (prev && (s.breath || prev.breath)) { parts.push({ start, type, isDropStart: !!s.isDropStart, breath: !!s.breath, energy: s.avgEnergy || 0 }); continue; }
        if (type === 'strophe' && parts.some(p => p.type === 'drop') && isQuiet(levels, s, prev)) type = 'break';
        if (prev && start - prev.start < barSec * 1.9 && !(s.isDropStart && prev.type === 'buildup')) {
            // Too short to be its own part: merge. A drop start wins and keeps its
            // own time (it used to move to the start of the short part, bars early).
            if (s.isDropStart && prev.type !== 'drop') Object.assign(prev, { type: 'drop', isDropStart: true, start: parts.length > 1 ? start : prev.start });
            else if (s.isDropStart) prev.isDropStart = true;
            continue;
        }
        if (prev && prev.type === type && !s.isDropStart) continue; // same look continues
        parts.push({ start, type, isDropStart: !!s.isDropStart || (type === 'drop' && (!prev || prev.type !== 'drop')), energy: s.avgEnergy || 0 });
    }
    if (!parts.length) parts.push({ start: 0, type: 'strophe', isDropStart: false, energy: 0.5 });
    return parts;
}

function finishParts(map, parts) {
    const dur = songDuration(map);
    const barSec = 4 * 60 / (map.bpm || 120);
    const downbeats = downbeatTimes(map);
    for (let i = parts.length - 1; i > 0; i--) {
        if (parts[i].type === parts[i - 1].type && !parts[i].isDropStart) parts.splice(i, 1);
    }
    const counts = {};
    parts.forEach((p, i) => {
        p.end = i + 1 < parts.length ? parts[i + 1].start : dur;
        counts[p.type] = (counts[p.type] || 0) + 1;
        p.n = counts[p.type];
    });
    for (const p of parts) {
        const many = counts[p.type] > 1 && p.type !== 'intro' && p.type !== 'outro';
        p.label = many ? `${PART_LABELS[p.type]} ${p.n}` : PART_LABELS[p.type];
        p.bars = Math.max(1, Math.round((p.end - p.start) / barSec));
        p.bar = Math.max(1, barAt(downbeats, p.start + 1e-3));
    }
    return parts;
}

/**
 * Generates the cue list.
 * @param {object} map  analysed song map
 * @param {object} [opts]
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @param {number} [opts.seed]   change for a different draft of the same song
 * @param {boolean} [opts.lasers] also write "laser" cues (groups of lasers on kick / snare / …)
 * @param {number} [opts.changeScale] bars between looks × this (0.5 = twice as often)
 * @returns {{cues: object[], parts: object[]}}
 */
export function generateShow(map, { style = 'normal', seed = null, parts: override = null, genre = null, lasers = false, changeScale = 1 } = {}) {
    // genre (src/ShowGenres.js): own patterns, change rate, colours, strobe length; null = the old mix
    const g = (genre && GENRES[genre]) || null;
    const pools = g ? { ...POOLS, ...g.pools } : POOLS;
    const changeBars = g ? { ...CHANGE_BARS, ...(g.changeBars || {}) } : CHANGE_BARS;
    if (!map || !Array.isArray(map.beats) || map.beats.length < 2) throw new Error('Song-Analyse ohne Beat-Raster.');
    const beats = map.beats;
    const dur = songDuration(map);
    const beatSec = 60 / (map.bpm || 120);
    const rnd = mulberry32(seed ?? Math.round((map.bpm || 120) * 1000 + dur * 10));
    const deal = makeDealer(rnd, pools);
    const coolPal = shuffled(g ? g.cool : COOL, rnd), warmPal = shuffled(g ? g.warm : WARM, rnd);
    const hue = name => CUE_COLORS[name];
    const parts = songParts(map, override);
    const downbeats = downbeatTimes(map);
    const barNo = t => Math.max(1, barAt(downbeats, t + 1e-3));
    const cues = [];
    const add = (time, action, value = null, extra = {}) => {
        if (time < 0 || time > dur) return;
        cues.push({ time: Math.round(time * 1000) / 1000, action, ...(value !== null ? { value } : {}), ...extra });
    };
    const downbeatsIn = (a, b) => beats.filter(x => x.isDownbeat && x.time >= a - 1e-3 && x.time < b - 1e-3);

    let warmIdx = 0, coolIdx = 0;
    parts.forEach((p, pi) => {
        const next = parts[pi + 1];
        const every = Math.max(2, changeBars[p.type] * (style === 'ruhig' ? 2 : 1) * changeScale);
        const bars = downbeatsIn(p.start, p.end);
        const note = `${p.label} · Takt ${barNo(p.start)}`;
        // colour of the part
        let pal, idx;
        if (p.type === 'intro' || p.type === 'outro' || p.type === 'break' || p.type === 'bridge') { pal = coolPal; idx = coolIdx++; }
        else if (p.type === 'buildup') { pal = ['gelb', 'orange']; idx = p.n; }
        else { pal = warmPal; idx = warmIdx++; }
        add(p.start, 'color', hue(pal[idx % pal.length]), { note });
        add(p.start, 'pattern', deal(p.type), { note });
        if (p.isDropStart && p.start > 0) add(p.start, 'drop', null, { note });
        // look changes on phrase boundaries inside long parts
        let sinceChange = 0;
        for (let i = 1; i < bars.length; i++) {
            sinceChange++;
            const leadIn = next && next.isDropStart && p.type === 'buildup';
            if (leadIn && bars[i].time > p.end - 4 * 4 * beatSec - 1e-3) break; // keep the last bars before a drop steady
            if (sinceChange < every) continue;
            sinceChange = 0;
            const t = bars[i].time, n = `${p.label} · Takt ${barNo(t)}`;
            add(t, 'pattern', deal(p.type), { note: n });
            if (p.type === 'drop') add(t, 'color', hue(warmPal[warmIdx++ % warmPal.length]), { note: n });
            if (p.type === 'drop' && style === 'wild') add(t, 'drop', null, { note: n });
        }
        // lead-in to a drop: strobe on the last bar(s), one beat of darkness, then the hit
        if (next && next.isDropStart) {
            const dropT = next.start;
            const room = (dropT - p.start) / beatSec;
            if (style !== 'ruhig' && room >= 8) {
                const sb = g ? g.strobeBeats[style === 'wild' ? 1 : 0] : (style === 'wild' ? 7 : 3);
                if (sb > 0) add(dropT - (sb + 1) * beatSec, 'strobe', null, { beats: sb, note: `Vor ${next.label}` });
            }
            if (room >= 4) add(dropT - beatSec, 'blackout', null, { beats: 1, note: `Vor ${next.label}` });
        }
    });
    // end: dark after the last bar of music
    const lastBeat = beats[beats.length - 1].time;
    if (lastBeat + beatSec < dur - 0.05 && dur - lastBeat < 8) add(lastBeat + beatSec, 'blackout', null, { beats: 16, note: 'Ende' });

    // single lasers / groups play the instruments (src/ShowLaserLayers.js)
    if (lasers) {
        // the show's colour at a time: lanes pick contrasting hues around it
        const colorCues = cues.filter(c => c.action === 'color' && Number.isFinite(c.value)).sort((a, b) => a.time - b.time);
        const hueAt = t => { let h = null; for (const c of colorCues) { if (c.time > t) break; h = c.value; } return h; };
        for (const c of laserLayerCues(map, parts, { style, barNo, hueAt })) if (c.time >= 0 && c.time <= dur) cues.push(c);
    }

    cues.sort((a, b) => a.time - b.time);
    return {
        cues,
        parts: parts.map(p => ({ start: Math.round(p.start * 1000) / 1000, end: Math.round(p.end * 1000) / 1000, bar: p.bar, bars: p.bars, type: p.type, label: p.label })),
    };
}
