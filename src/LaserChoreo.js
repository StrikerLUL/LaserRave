// ═══════════════════════════════════════════════════════════════════════
//  Laser choreography — how the beams move through a song
//
//  The patterns (src/LaserPatterns.js) say what shape the beams draw. This
//  module says how big, how high, how fast and in which direction that shape
//  moves, from the song's parts and bars – like an operator would:
//
//    tempo    every part has its own range of speeds, always whole bars or
//             beats: intro / break 4–8 bars per movement, strophe 1–4 bars,
//             drop 2 beats – 2 bars. Build-ups double towards the drop.
//    height   intro low over the heads, build-up rises, drop opens upwards.
//             The pattern's up / down is fitted between "just above the
//             audience" and "up", instead of sticking to the lower limit.
//    size     grows over each 8-bar phrase and follows how loud the bars are;
//             the build-up closes the fan, the drop throws it open.
//    unison   all beams of a group share one speed, left and right mirror
//             each other; every second phrase the waves run the other way.
//    changes  a new look starts from where the beams are and glides over
//             (one beat, half a beat into a drop) instead of jumping.
//
//  Everything is a function of song time (seek-safe, same in the video
//  export); only the glide (PoseGlide) keeps the last pose per laser.
//  Used by src/app/laserAnimation.js and, for checks, src/ShowRealism.js.
// ═══════════════════════════════════════════════════════════════════════

import { maxDownTilt } from './LaserPhysics.js';

const DEG = Math.PI / 180;
const PHRASE_BEATS = 32;
const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = x => { const c = clamp01(x); return c * c * (3 - 2 * c); };
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Per part type:
 *   cyc     slowest / fastest movement in cycles per beat (1/32 = 8 bars, 1/2 = 2 beats)
 *   beat    speed of the beat-locked patterns (1 = as written, 0.25 = four times slower)
 *   size    pattern size at the start / end of the part (build-up) or phrase
 *   height  aim in degrees (> 0 = down) at the start / end of the part or phrase
 *   split   two layers of beams: every other laser aims this many degrees higher, the rest lower
 *   push    how much the motion pushes on the beat (× the slider)
 */
export const PART_MOTION = {
    intro:   { cyc: [1 / 32, 1 / 16], beat: 0.25, size: [0.5, 0.7],   height: [3, -3],   push: 0.3, split: 0 },
    break:   { cyc: [1 / 32, 1 / 16], beat: 0.25, size: [0.6, 0.8],   height: [0, -9],   push: 0.3, split: 3 },
    strophe: { cyc: [1 / 16, 1 / 8],  beat: 0.5,  size: [0.65, 0.85], height: [1, -4],   push: 1.2, split: 5 },
    refrain: { cyc: [1 / 16, 1 / 4],  beat: 0.5,  size: [0.8, 0.95],  height: [-2, -8],  push: 1.5, split: 8 },
    bridge:  { cyc: [1 / 32, 1 / 16], beat: 0.25, size: [0.55, 0.75], height: [2, -5],   push: 0.4, split: 3 },
    buildup: { cyc: [1 / 16, 1 / 8],  beat: 0.5,  size: [0.8, 0.35],  height: [4, -20],  push: 1.3, split: 2 },
    drop:    { cyc: [1 / 8, 1 / 4],   beat: 1,    size: [0.85, 1],    height: [-6, -11], push: 1.7, split: 11 },
    outro:   { cyc: [1 / 32, 1 / 16], beat: 0.25, size: [0.7, 0.45],  height: [-6, 3],   push: 0.2, split: 2 },
};

/** Highest aim (rad, < 0 = up) the choreography uses. */
export const MAX_UP = -38 * DEG;

/** Index of the last entry with .time ≤ t (0 if none). */
function lastAt(list, t) {
    let lo = 0, hi = list.length - 1, res = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].time <= t + 1e-6) { res = m; lo = m + 1; } else hi = m - 1; }
    return res;
}

/** Mean of a frame map between two times. */
function mean(arr, hop, a, b) {
    const f0 = Math.max(0, Math.floor(a / hop)), f1 = Math.min(arr.length, Math.max(f0 + 1, Math.floor(b / hop)));
    let s = 0;
    for (let f = f0; f < f1; f++) s += arr[f];
    return s / Math.max(1, f1 - f0);
}

const LABEL_TYPES = { intro: 'intro', strophe: 'strophe', break: 'break', 'build-up': 'buildup', drop: 'drop', refrain: 'refrain', bridge: 'bridge', outro: 'outro' };
/**
 * Song parts read from the notes of a generated show ("Drop 1 · Takt 13"), for
 * shows saved before the parts were stored with them. Empty if there are none.
 */
export function partsFromCueNotes(cues) {
    const out = [];
    for (const c of (cues || []).filter(x => x.action === 'pattern' && x.note).sort((a, b) => a.time - b.time)) {
        const m = /^(Intro|Strophe|Break|Build-up|Drop|Refrain|Bridge|Outro)(?: \d+)? · Takt/.exec(c.note);
        if (!m) continue;
        const label = c.note.split(' · ')[0];
        if (!out.length || out[out.length - 1].label !== label) out.push({ start: c.time, type: LABEL_TYPES[m[1].toLowerCase()], label });
    }
    return out.length >= 3 ? out : [];
}

/** Song map → parts of its live show (src/LiveShow.js), set while that one plays. */
export const liveParts = new WeakMap();

/**
 * Song parts for the motion: the show's own parts when it has them (they say
 * where the drops really are), else the live show's, else the analysis' sections.
 */
export function choreoParts(map) {
    let src = Array.isArray(map.showParts) ? map.showParts : [];
    if (!src.length) src = partsFromCueNotes(map.cues);
    if (!src.length) src = liveParts.get(map) || [];
    if (!src.length) src = map.sections || [];
    const parts = src
        .map(s => ({ start: s.startTime ?? s.start, end: s.endTime ?? s.end, type: PART_MOTION[s.type] ? s.type : 'strophe' }))
        .filter(p => Number.isFinite(p.start))
        .sort((a, b) => a.start - b.start);
    return parts.length ? parts : [{ start: 0, end: Infinity, type: 'strophe' }];
}

/**
 * Cuts the song into segments with constant speed: parts, 8-bar phrases
 * inside them, and the last 4 / 2 bars of a build-up (each twice as fast).
 */
export function buildMotionPlan(map) {
    const beats = map && map.beats;
    if (!Array.isArray(beats) || beats.length < 8) return null;
    const parts = choreoParts(map);
    const times = beats.map(b => b.time);
    const beatIdx = t => { // nearest beat
        const i = lastAt(beats, t);
        return i + 1 < times.length && times[i + 1] - t < t - times[i] ? i + 1 : i;
    };
    const energy = map.energyMap && map.hopSec ? map.energyMap : null;
    const segs = [];
    parts.forEach((p, pi) => {
        const b0 = pi === 0 ? 0 : beatIdx(p.start);
        const b1 = pi + 1 < parts.length ? beatIdx(parts[pi + 1].start) : beats.length;
        if (b1 <= b0) return;
        const prof = PART_MOTION[p.type];
        const cuts = [];
        if (p.type === 'buildup') {
            const len = b1 - b0;
            cuts.push([b0, 1]);
            if (len >= 24) cuts.push([b1 - 16, 2]);
            else if (len >= 12) cuts.push([b1 - 8, 2]);
            if (len >= 16) cuts.push([b1 - 4, 4]);
        } else {
            for (let b = b0; b < b1; b += PHRASE_BEATS) {
                // a rest shorter than 2 bars stays with the phrase before it
                if (b > b0 && b1 - b < 8) break;
                cuts.push([b, 1]);
            }
        }
        cuts.forEach(([b, mult], k) => {
            const e = k + 1 < cuts.length ? cuts[k + 1][0] : b1;
            segs.push({ id: segs.length, time: b === 0 ? -Infinity : times[b], beat0: b, beats: e - b, partBeat0: b0, partBeats: b1 - b0, type: p.type, prof, mult, phrase: k, isDrop: p.type === 'drop' && k === 0 });
        });
    });
    // loudness per bar against the song's loud bars: quiet bars move smaller
    const bars = [];
    if (energy) {
        for (let b = 0; b < beats.length; b += 4) bars.push(mean(energy, map.hopSec, times[b], times[Math.min(times.length - 1, b + 4)]));
        const ref = [...bars].sort((x, y) => x - y)[Math.floor(bars.length * 0.9)] || 1;
        for (let i = 0; i < bars.length; i++) bars[i] = Math.min(1.15, bars[i] / ref);
    }
    return { segs, bars, beats };
}

const _plans = new WeakMap();
/** Plan of a song map (cached until its grid or parts change). */
export function motionPlan(map) {
    if (!map) return null;
    let e = _plans.get(map);
    const parts = map.showParts || map.sections;
    // drops can be moved inside the same sections array (ShowStore.placeDrops)
    const sig = (parts || []).reduce((s, p) => s + (p.startTime ?? p.start ?? 0) * 3 + (p.type || '').length, 0);
    const live = liveParts.get(map);
    if (!e || e.live !== live || e.beats !== map.beats || e.parts !== parts || e.cues !== map.cues || e.sig !== sig) {
        e = { beats: map.beats, cues: map.cues, parts, sig, live, plan: buildMotionPlan(map) };
        _plans.set(map, e);
    }
    return e.plan;
}

const _state = {};
/**
 * Motion values at a beat position.
 * @param {object} plan   motionPlan
 * @param {number} phase  continuous beat index (getBeatInfo().phase)
 * @param {object} [out]  reused result
 * @returns {{seg, type, beats, mb, beat, cycLo, cycHi, size, height, push, flip, glideBeats}}
 */
export function motionAt(plan, phase, out = _state) {
    const { segs, bars } = plan;
    let lo = 0, hi = segs.length - 1, k = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (segs[m].beat0 <= phase + 1e-6) { k = m; lo = m + 1; } else hi = m - 1; }
    const s = segs[k], prof = s.prof;
    const beats = Math.max(0, phase - s.beat0); // since the segment's "1": every movement starts there
    // build-ups and outros go one way over the whole part, the others per phrase
    const oneWay = s.type === 'buildup' || s.type === 'outro';
    const x = oneWay ? (phase - s.partBeat0) / Math.max(1, s.partBeats) : beats / Math.max(8, s.beats);
    const p = oneWay ? clamp01(x) : smooth(x);
    let size = lerp(prof.size[0], prof.size[1], p);
    // the drop throws the fan open and settles over a bar
    if (s.isDrop) size *= 1 + 0.35 * Math.exp(-beats / 2.5);
    if (bars.length) {
        // loudness of this bar, blended into the next one so the size never steps
        const b = Math.max(0, phase) / 4, i = Math.min(bars.length - 1, Math.floor(b));
        const level = lerp(bars[i], bars[Math.min(bars.length - 1, i + 1)], smooth(b - i));
        size *= 0.75 + 0.25 * level;
    }
    out.seg = s; out.type = s.type; out.beats = beats;
    out.mb = beats;
    out.beat = beats * prof.beat * s.mult;
    out.cycLo = prof.cyc[0] * s.mult; out.cycHi = prof.cyc[1] * s.mult;
    out.size = size;
    // the drop starts high, where the build-up ended, and comes down over a bar
    out.height = (lerp(prof.height[0], prof.height[1], p) - (s.isDrop ? 12 * Math.exp(-beats / 4) : 0)) * DEG;
    out.split = prof.split * DEG;
    out.push = prof.push;
    out.flip = s.type !== 'buildup' && s.phrase % 2 === 1;
    out.glideBeats = s.isDrop && beats < 4 ? 0.5 : s.type === 'drop' || s.type === 'buildup' ? 1 : 2;
    return out;
}

/**
 * Fits a pattern's up / down movement between the highest aim and "just above
 * the audience" for a laser at this height. d is the offset from the centre:
 * small movements stay as they are, big ones ease into the limits.
 */
export function fitTilt(center, d, limit, up = MAX_UP) {
    const c = Math.min(center, limit - 5 * DEG); // room to move down as well, also for low lasers
    const D = limit - c, U = c - up;
    return d >= 0 ? c + D * Math.tanh(d / D) : c - U * Math.tanh(-d / U);
}

/** fitTilt for a laser at height y (m). */
export function fitTiltAt(center, d, y) {
    return fitTilt(center, d, maxDownTilt(y));
}

/**
 * Mirrored position of a laser: the right half plays the left half's part.
 * @returns {{wn: number, flip: boolean}} position to use, and whether the pan is mirrored
 */
export function mirrorPos(wn, zone = 'front') {
    if (zone === 'side-left') return { wn, flip: false };
    if (zone === 'side-right') return { wn, flip: true };
    return wn > 0.5 ? { wn: 1 - wn, flip: true } : { wn, flip: false };
}

/** Looks whose point is that all beams swing the same way: not mirrored. */
export const PARALLEL_PATTERNS = new Set(['pingpong', 'sidesweep']);

/** Audio level (0..1) as a gentle ± around the middle, so loud parts don't push the aim off centre. */
export const centred = x => ((Number.isFinite(x) ? x : 0.5) - 0.5) * 0.5;

/** Shared speeds for all beams (they used to differ per laser, so neighbours drifted apart). */
export const UNISON = Object.freeze({ lxf: 0.55, lyf: 0.5, lzf: 0.6 });

/**
 * Glide between looks: when a laser's look changes, the difference to where
 * the beam was is kept and faded out, so the new look starts from the old
 * aim. Inside a look nothing is smoothed – snaps on the beat stay sharp.
 */
export class PoseGlide {
    constructor() { this.n = 0; }
    resize(n) {
        this.n = n;
        this.key = new Array(n).fill(null); this.key2 = new Array(n).fill(null);
        for (const k of ['pan', 'tilt', 'dPan', 'dTilt', 't0', 'dur']) this[k] = new Float64Array(n);
        this.lastT = NaN;
    }
    /** Call once per frame before the lasers; jumps in time (seek) drop the glide. */
    frame(n, t) {
        if (n !== this.n) this.resize(n);
        const dt = t - this.lastT;
        if (!(dt >= 0 && dt < 0.5)) this.key.fill(null);
        this.lastT = t;
    }
    /**
     * @param {number} i laser
     * @param {*} key    identity of the shared look (compared with ===, not null)
     * @param {*} key2   the laser's own layer or null
     * @param {{pan, tilt}} pose  changed in place
     * @param {number} t   song time (s)
     * @param {number} dur glide length (s)
     */
    apply(i, key, key2, pose, t, dur) {
        if (this.key[i] !== key || this.key2[i] !== key2) {
            if (this.key[i] !== null) {
                this.dPan[i] = this.pan[i] - pose.pan; this.dTilt[i] = this.tilt[i] - pose.tilt;
                this.t0[i] = t; this.dur[i] = dur;
            } else this.dur[i] = 0;
            this.key[i] = key; this.key2[i] = key2;
        }
        if (this.dur[i] > 0) {
            const x = (t - this.t0[i]) / this.dur[i];
            if (x >= 1) this.dur[i] = 0;
            else {
                const k = 1 - smooth(x);
                pose.pan += this.dPan[i] * k; pose.tilt += this.dTilt[i] * k;
            }
        }
        this.pan[i] = pose.pan; this.tilt[i] = pose.tilt;
        return pose;
    }
}

const _free = { seg: null, type: 'strophe', flip: false, glideBeats: 1 };
/**
 * Motion without a song plan (live input, idle): the running phase as it is,
 * with the same height and size rules.
 */
export function freeMotion(mb, beat, { isPeakDrop = false, energy = 0.5, buildUp = 0, part = null } = {}) {
    const e = clamp01(energy);
    const prof = part && PART_MOTION[part.type];
    if (prof) { // live input with a known part (LivePart in src/LiveShow.js)
        _free.type = part.type; _free.seg = part.seg;
        _free.mb = mb; _free.beat = beat * prof.beat; _free.beats = 0;
        _free.cycLo = prof.cyc[0]; _free.cycHi = prof.cyc[1];
        const x = smooth(part.since / 16);
        _free.size = lerp(prof.size[0], prof.size[1], x) * (0.75 + 0.25 * e);
        _free.height = lerp(prof.height[0], prof.height[1], x) * DEG;
        _free.push = prof.push; _free.split = prof.split * DEG;
        _free.glideBeats = part.type === 'drop' ? 0.5 : 2;
        return _free;
    }
    _free.seg = null; _free.glideBeats = 1;
    _free.type = isPeakDrop ? 'drop' : 'strophe';
    _free.mb = mb; _free.beat = beat; _free.beats = 0;
    _free.cycLo = 1 / 16; _free.cycHi = 1 / 4;
    _free.size = (0.55 + 0.45 * e) * (1 - 0.4 * clamp01(buildUp));
    _free.height = (-2 - 8 * e - 10 * clamp01(buildUp)) * DEG;
    _free.push = 1; _free.split = (isPeakDrop ? 11 : 5) * DEG;
    return _free;
}

/**
 * Writes the frame's motion into a pattern context (LaserPatterns.js).
 * @param {object} ctx   pattern context
 * @param {object} m     motionAt / freeMotion
 * @param {object} o     { mb: warped motion beats, spread, bass, mid, high, kick, energy, isPeakDrop }
 */
export function choreoCtx(ctx, m, o) {
    ctx.unison = true;
    ctx.realistic = true;
    ctx.dir = m.flip ? -1 : 1;
    ctx.cycLo = m.cycLo; ctx.cycHi = m.cycHi;
    ctx.mb = o.mb; ctx.beat = m.beat; ctx.tAnim = o.mb * Math.PI * 2 / 8;
    ctx.sp = o.spread * m.size;
    ctx.tiltRad = 0;        // the height comes from fitTilt
    ctx.buConverge = 0;     // the build-up closes the fan through its size
    ctx.buildUp = 0;
    ctx.isPeakDrop = false; // the drop's size and speed are in the plan
    ctx.bass = centred(o.bass); ctx.mid = centred(o.mid); ctx.high = centred(o.high); ctx.kick = centred(o.kick);
    ctx.energy = Number.isFinite(o.energy) ? o.energy : 0.5;
    const slow = Math.PI * 2 * o.mb * m.cycLo * ctx.dir;
    ctx.salvoX = Math.sin(slow) * 0.35; ctx.salvoZ = Math.cos(slow) * 0.3;
    ctx.tunnelOmega = Math.PI * 2 * o.mb * m.cycHi * ctx.dir;
    ctx.vOff = 0; ctx.freqBias = 0;
    ctx.lxf = UNISON.lxf; ctx.lyf = UNISON.lyf; ctx.lzf = UNISON.lzf;
    return ctx;
}

/**
 * Per-laser part of the context for the shared look.
 * @param {number} rank  left → right rank in the rig, n = lasers in the rig
 * @param {number} wn    position along its truss (0..1)
 * @returns {boolean} true when the pan has to be mirrored
 */
export function placeLaser(ctx, pat, rank, n, wn, zone) {
    let flip = false;
    if (!PARALLEL_PATTERNS.has(pat)) {
        const m = mirrorPos(wn, zone);
        flip = m.flip; wn = m.wn;
        rank = Math.min(rank, n - 1 - rank);
    }
    ctx.i = rank; ctx.wn = wn; ctx.norm2 = wn * 2 - 1;
    ctx.iPhase = rank % 2 === 0 ? 1 : -1;
    ctx.phaseOff = wn * Math.PI * 2;
    ctx.lxp = ctx.phaseOff; ctx.lyp = ctx.phaseOff * 0.7; ctx.lzp = ctx.phaseOff * 1.3;
    return flip;
}
