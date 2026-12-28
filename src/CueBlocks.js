// ═══════════════════════════════════════════════════════════════════════
//  Cue blocks — copy a stretch of the show to another place in the song
//
//  „Drop 1 auf Drop 2 kopieren“: a block holds the cues of a stretch counted
//  in beats from its start, so it fits any place (and any song, see
//  ShowTemplates.js) with another tempo. Things that lead into the next part
//  (strobe and blackout right before the drop) are counted from the end.
//  A block also knows what was on at its start (pattern, colour, laser
//  layers …), else the copy would look different from the original. After the
//  copy, the show goes on with what was on there before.
// ═══════════════════════════════════════════════════════════════════════

import { makeCue } from './Cues.js';
import { PART_LABELS, songParts } from './ShowGenerator.js';

/** Cues that stay on until the next one of their kind. */
const HOLDS = ['pattern', 'color', 'led'];
/** This many beats at the end of a stretch belong to what comes next. */
export const TAIL_BEATS = 8;
const EPS = 1e-3;

/** Song parts with names: [{ start, end, type, label, n }] ("Drop 2"). */
export function namedParts(map) {
    if (!map || map.isPlaceholder) return [];
    const dur = map.duration || (map.N && map.hopSec ? map.N * map.hopSec : 0);
    let list = Array.isArray(map.showParts) && map.showParts.length ? map.showParts : null;
    if (!list) { try { list = songParts(map); } catch (_) { list = []; } }
    const total = {}, n = {};
    for (const p of list) total[p.type] = (total[p.type] || 0) + 1;
    return list.map((p, i) => {
        n[p.type] = (n[p.type] || 0) + 1;
        const name = PART_LABELS[p.type] || p.type;
        return {
            start: p.start, end: list[i + 1] ? list[i + 1].start : (Number.isFinite(p.end) ? p.end : dur || p.start + 30),
            type: p.type, n: n[p.type], label: total[p.type] > 1 ? `${name} ${n[p.type]}` : name,
        };
    }).filter(p => p.end > p.start + EPS);
}

/** Position of a time on the beat grid (fractional beat number, also outside the grid). */
export function beatAt(beats, t) {
    const n = beats.length;
    if (n < 2) return t * 2;
    if (t <= beats[0].time) return (t - beats[0].time) / (beats[1].time - beats[0].time);
    if (t >= beats[n - 1].time) return n - 1 + (t - beats[n - 1].time) / (beats[n - 1].time - beats[n - 2].time);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m].time <= t) lo = m; else hi = m; }
    return lo + (t - beats[lo].time) / (beats[lo + 1].time - beats[lo].time);
}

/** Time of a (fractional) beat number. */
export function timeOfBeat(beats, b) {
    const n = beats.length;
    if (n < 2) return b / 2;
    const i = Math.max(0, Math.min(n - 2, Math.floor(b)));
    return beats[i].time + (b - i) * (beats[i + 1].time - beats[i].time);
}

/** Cues that are on at time t (set before it): last pattern, colour, LED picture and laser layers. */
export function heldCues(cues, t) {
    const held = {};
    let lasers = [];
    for (const c of cues || []) {
        if (c.time >= t - EPS) break;
        if (HOLDS.includes(c.action)) held[c.action] = c;
        else if (c.action === 'laser' && !c.beats) {
            // a layer for the same lasers replaces the one before; "alle" replaces everything
            const key = JSON.stringify(c.value && c.value.lasers);
            lasers = c.value && c.value.lasers === 'alle' ? [c] : [...lasers.filter(l => JSON.stringify(l.value && l.value.lasers) !== key), c];
        }
    }
    return [...Object.values(held), ...lasers.filter(l => !(l.value && l.value.reset))];
}

const copy = c => ({ action: c.action, value: c.value && typeof c.value === 'object' ? { ...c.value } : c.value ?? null, beats: c.beats ?? null, ...(c.note ? { note: c.note } : {}) });

/**
 * The cues between two times as a block.
 * @returns {{length: number, items: object[]}} length in beats; items { at, action, value, beats, held?, tail? }
 */
export function copyBlock(cues, beats, from, to) {
    const b0 = beatAt(beats, from), length = Math.max(1, Math.round((beatAt(beats, to) - b0) * 4) / 4);
    const items = [];
    const inside = (cues || []).filter(c => c.time >= from - EPS && c.time < to - EPS);
    for (const c of heldCues(cues, from)) {
        if (HOLDS.includes(c.action) && inside.some(x => x.action === c.action && x.time < from + 0.05)) continue;
        items.push({ at: 0, ...copy(c), held: true });
    }
    for (const c of inside) {
        const at = Math.round((beatAt(beats, c.time) - b0) * 1000) / 1000;
        items.push({ at, ...copy(c), ...(length >= TAIL_BEATS * 1.5 && at >= length - TAIL_BEATS - EPS ? { tail: true } : {}) });
    }
    return { length, items };
}

/** Selected cues as a block that starts at the first of them. */
export function blockOf(cues, beats) {
    const list = [...cues].sort((a, b) => a.time - b.time);
    if (!list.length) return null;
    const b0 = beatAt(beats, list[0].time);
    const items = list.map(c => ({ at: Math.round((beatAt(beats, c.time) - b0) * 1000) / 1000, ...copy(c) }));
    return { length: items[items.length - 1].at + 1, items };
}

/** Items of a block laid out over `length` beats: repeated or cut in the body, the lead-out at the end. */
export function fitBlock(block, length) {
    const hasTail = block.items.some(i => i.tail) && length >= TAIL_BEATS * 1.5;
    const body = hasTail ? block.length - TAIL_BEATS : block.length;
    const space = hasTail ? length - TAIL_BEATS : length;
    const out = [];
    for (let round = 0; round * body < space - EPS; round++) {
        for (const i of block.items) {
            if (i.tail && hasTail) continue;
            // what was on at the start is needed once per round, single shots repeat with the music
            const at = round * body + i.at;
            if (at < space - EPS) out.push({ ...i, at });
        }
        if (body <= 0) break;
    }
    if (hasTail) for (const i of block.items) if (i.tail) out.push({ ...i, at: length - (block.length - i.at) });
    return out;
}

/**
 * Puts a block into a cue list.
 * @param {object[]} cues
 * @param {object[]} beats
 * @param {{length, items}} block
 * @param {number} to      start time
 * @param {object} [o]     { end: fill this stretch exactly, replace: remove what was there }
 * @returns {object[]} new cue list
 */
export function pasteBlock(cues, beats, block, to, { end = null, replace = end !== null } = {}) {
    const b0 = beatAt(beats, to);
    const length = end !== null ? Math.max(1, Math.round((beatAt(beats, end) - b0) * 4) / 4) : block.length;
    const stop = end !== null ? end : timeOfBeat(beats, b0 + length);
    const items = end !== null ? fitBlock(block, length) : block.items;
    const old = cues || [];
    const fresh = items.map(i => {
        const c = makeCue(timeOfBeat(beats, b0 + i.at), i.action, i.value && typeof i.value === 'object' ? { ...i.value } : i.value, i.beats);
        if (i.note) c.note = i.note;
        return c;
    });
    if (!replace) return [...old, ...fresh].sort((a, b) => a.time - b.time);
    const rest = old.filter(c => c.time < to - EPS || c.time >= stop - EPS);
    // the show after the copy looks as it did before
    const back = [];
    if (rest.some(c => c.time >= stop - EPS) || stop < (beats.length ? beats[beats.length - 1].time : 0)) {
        const next = rest.filter(c => Math.abs(c.time - stop) < 0.05);
        const lasers = fresh.some(c => c.action === 'laser' && !c.beats);
        for (const c of heldCues(old, stop)) {
            if (c.action === 'laser') { if (lasers && !next.some(x => x.action === 'laser')) back.push(c); }
            else if (fresh.some(f => f.action === c.action) && !next.some(x => x.action === c.action)) back.push(c);
        }
        if (lasers && !back.some(c => c.action === 'laser') && !next.some(x => x.action === 'laser')) back.push({ action: 'laser', value: { lasers: 'alle', reset: true }, beats: null });
        // a colour or picture of the copy that nothing had set before ends with it
        for (const a of HOLDS) if (fresh.some(f => f.action === a) && !back.some(c => c.action === a) && !next.some(x => x.action === a)) back.push({ action: a, value: 'auto', beats: null });
    }
    return [...rest, ...fresh, ...back.map(c => makeCue(stop, c.action, c.value, c.beats))].sort((a, b) => a.time - b.time);
}

/** Moves the chosen cues by a time difference (never before the start of the song). */
export function shiftCues(cues, ids, dt, duration = Infinity) {
    const set = new Set(ids), chosen = cues.filter(c => set.has(c.id));
    if (!chosen.length) return cues;
    const first = Math.min(...chosen.map(c => c.time)), last = Math.max(...chosen.map(c => c.time));
    const d = Math.max(-first, Math.min(dt, Math.max(0, duration - 0.05 - last)));
    return cues.map(c => (set.has(c.id) ? { ...c, time: c.time + d } : c)).sort((a, b) => a.time - b.time);
}
