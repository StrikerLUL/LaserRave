// ═══════════════════════════════════════════════════════════════════════
//  Correcting the beat grid by click
//
//  A pin says "a beat is exactly here". The grid is pulled so that its
//  nearest beat sits on the pin:
//   • between two pins the beats are spread evenly,
//   • the first pin of a song fixes a grid that slowly runs away: the start
//     of the song stays and the tempo is corrected all the way through
//     (a pin in the first bars moves the whole grid instead),
//   • after the last pin the small tempo correction goes on; a jump (a cut
//     in the song) only moves what comes after it.
//  A pin can also be the "1" of a bar: the bars are counted from there.
//  UI: src/features/gridEditor.js
// ═══════════════════════════════════════════════════════════════════════

import { buildBeatObjects } from './MusicAnalysis.js';
import { barRestarts, relabelBars } from './TempoMap.js';

const START_BEATS = 16;    // a pin this early moves the whole grid
const DRIFT = 0.006;       // up to this stretch it is a wrong tempo, above it a jump

/** Index of the beat nearest to time t. */
export function nearestBeat(beats, t) {
    let lo = 0, hi = beats.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (beats[m].time < t) lo = m + 1; else hi = m; }
    return lo > 0 && t - beats[lo - 1].time < beats[lo].time - t ? lo - 1 : lo;
}

/** Nearest clear drum hit within `reach` seconds, else t itself. */
export function snapToHit(t, hits, reach = 0.06) {
    let best = t, d = reach;
    for (const h of hits || []) { const x = Math.abs(h - t); if (x < d) { d = x; best = h; } else if (h > t + reach) break; }
    return best;
}

/**
 * @param {object[]} beats
 * @param {{index: number, time: number}[]} pins  beat index → time it has to be at
 * @returns {number[]} new time per beat
 */
export function warpTimes(beats, pins) {
    const list = [...pins].sort((a, b) => a.index - b.index).map(p => ({ i: p.index, off: p.time - beats[p.index].time, t: beats[p.index].time }));
    if (!list.length) return beats.map(b => b.time);
    // the start of the song holds still unless a pin sits in the first bars
    if (list[0].i >= START_BEATS) list.unshift({ i: 0, off: 0, t: beats[0].time });
    const last = list[list.length - 1], prev = list[list.length - 2];
    const slope = prev ? (last.off - prev.off) / Math.max(1e-6, last.t - prev.t) : 0;
    const goOn = Math.abs(slope) <= DRIFT ? slope : 0;
    let k = 0;
    return beats.map((b, i) => {
        if (i <= list[0].i) return b.time + list[0].off;
        if (i >= last.i) return b.time + last.off + (b.time - last.t) * goOn;
        while (list[k + 1].i < i) k++;
        const a = list[k], c = list[k + 1];
        return b.time + a.off + (c.off - a.off) * (b.time - a.t) / Math.max(1e-6, c.t - a.t);
    });
}

/**
 * Puts a pin and returns the corrected song values.
 * @param {object} map       song map: beats, hopSec, duration?, cues, sections, showParts, gridPins
 * @param {number} t         where the beat really is
 * @param {object} [o]       { one: it is the first beat of a bar, index: which beat (default: the nearest), duration }
 * @returns {{beats, gridPins, move: function(number): number}|null} move(time) = where a time on the old grid is now
 */
export function pinBeat(map, t, { one = false, index = null, duration = null } = {}) {
    const beats = map && map.beats;
    if (!Array.isArray(beats) || beats.length < 8 || !Number.isFinite(t)) return null;
    const i = index ?? nearestBeat(beats, t);
    // pins are kept as times: earlier corrections stay fixed
    const old = (map.gridPins || []).map(p => ({ index: nearestBeat(beats, p), time: p })).filter(p => p.index !== i);
    const times = warpTimes(beats, [...old, { index: i, time: t }]);
    for (let k = 1; k < times.length; k++) if (times[k] - times[k - 1] < 0.12) return null; // two pins fight each other
    const dur = duration ?? map.duration ?? Infinity;
    let first = 0, end = times.length;
    while (first < end && times[first] < 0) first++;
    while (end > first && times[end - 1] >= dur) end--;
    const list = times.slice(first, end);
    // fill the ends when the grid moved away from them
    const p0 = list[1] - list[0], p1 = list[list.length - 1] - list[list.length - 2];
    let added = 0;
    while (list[0] - p0 >= 0) { list.unshift(list[0] - p0); added++; }
    if (Number.isFinite(dur)) while (list[list.length - 1] + p1 < dur) list.push(list[list.length - 1] + p1);
    const at = j => j - first + added;
    const mod4 = x => ((x % 4) + 4) % 4;
    let first1 = mod4(at(Math.max(0, beats.findIndex(b => b.isDownbeat))));
    let ones = barRestarts(beats).map(at);
    if (one) {
        // without an earlier restart the whole song counts from here, else only what follows
        if (ones.some(x => x < at(i))) ones = [...ones.filter(x => x !== at(i)), at(i)];
        else first1 = mod4(at(i));
    }
    const out = buildBeatObjects(list, map.hopSec, null, first1, 0);
    const move = x => {
        if (x <= beats[0].time) return Math.max(0, x + times[0] - beats[0].time);
        const n = beats.length - 1;
        if (x >= beats[n].time) return x + times[n] - beats[n].time;
        let k = nearestBeat(beats, x);
        if (beats[k].time > x) k--;
        return times[k] + (x - beats[k].time) * (times[k + 1] - times[k]) / (beats[k + 1].time - beats[k].time);
    };
    return { beats: relabelBars(out, ones), gridPins: [...old.map(p => p.time), t].sort((a, b) => a - b), move };
}

/** Cues, song parts and the camera path go along with the corrected grid. */
export function moveSong(map, move) {
    for (const c of map.cues || []) c.time = move(c.time);
    for (const s of map.sections || []) {
        if (s.startTime > 0.05) s.startTime = move(s.startTime);
        s.endTime = Math.min(map.duration || Infinity, move(s.endTime));
        if (map.hopSec) { s.startFrame = Math.round(s.startTime / map.hopSec); s.endFrame = Math.round(s.endTime / map.hopSec); }
    }
    for (const p of map.showParts || []) { if (p.start > 0.05) p.start = move(p.start); if (Number.isFinite(p.end)) p.end = move(p.end); }
    for (const k of map.cameraPath || []) k.time = move(k.time);
    return map;
}
