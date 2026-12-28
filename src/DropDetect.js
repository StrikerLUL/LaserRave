// ═══════════════════════════════════════════════════════════════════════
//  Drop check — second look at the drops classifySections() found.
//
//  The section borders come from "something changed here", and a part counted
//  as a drop as soon as its bass was clearly louder than the part before. So
//  a verse where the bass guitar comes in, or the second half of a running
//  drop, fired the drop effects too (Levels: 7 "drops", really 3).
//
//  Here every drop start is measured on the bar grid. A real one
//    • has POWER: kick + bass over the next 8 bars near the song's strongest
//    • is a HIT: clearly more of it (or clearly louder) than the 4 bars before
//  Without power the part is a verse. With power but no hit it belongs to the
//  drop already running (short gaps are closed), or it is a loud verse. A drop
//  that keeps its power lasts up to 16 bars, even if the look of the mix changes.
// ═══════════════════════════════════════════════════════════════════════

const POWER = 0.6;        // share of the song's strong level the next bars need
const LOW_RISE = 0.7;     // bars before must stay below this share of the bars after …
const ENERGY_RISE = 1.18; // … or the whole mix gets this much louder
const KEEP = 0.8;         // a part this strong still belongs to the drop before it
const LOOK_BARS = 8, BEFORE_BARS = 4, GAP_BARS = 4, DROP_BARS = 16;
// "breath": kick and bass stop for one or two bars, then the drop comes back
const BREATH_BARS = 2;
const BREATH_LOW = 0.5;   // the stop has at most this share of the bars before
const BACK = 0.75;        // … and the return at least this share of them

const mean = (a, from, to) => {
    const i0 = Math.max(0, from), i1 = Math.min(a.length, to);
    if (i1 <= i0) return 0;
    let s = 0;
    for (let i = i0; i < i1; i++) s += a[i];
    return s / (i1 - i0);
};

/** Level of `sorted` at share q (0…1). */
function quantile(values, q) {
    const v = [...values].sort((a, b) => a - b);
    return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * q))] : 0;
}

/**
 * Per bar: kick + bass level and loudness, plus the song's strong / usual level.
 * @returns {null | {times:number[], low:number[], energy:number[], strong:number, usualEnergy:number}}
 */
export function barLevels(map) {
    const times = (map.beats || []).filter(b => b.isDownbeat).map(b => b.time);
    if (times.length < 12 || !map.kickMap || !map.bassMap || !map.energyMap || !map.hopSec) return null;
    const hop = map.hopSec, end = map.energyMap.length;
    const at = t => Math.min(end, Math.max(0, Math.round(t / hop)));
    const low = [], energy = [];
    times.forEach((t, i) => {
        const a = at(t), b = i + 1 < times.length ? at(times[i + 1]) : end;
        low.push((mean(map.kickMap, a, b) + mean(map.bassMap, a, b)) / 2);
        energy.push(mean(map.energyMap, a, b));
    });
    return { times, low, energy, strong: quantile(low, 0.85), usualEnergy: quantile(energy, 0.5) };
}

/** Index of the bar that starts closest to time t. */
export function nearestBar(times, t) {
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - t) < Math.abs(times[best] - t)) best = i;
    return best;
}

/** What the bars around a possible drop at time t say. */
export function judgeDrop(levels, t) {
    // the border can sit a bar off: the bar with the clearest step counts
    const near = nearestBar(levels.times, t);
    const step = i => mean(levels.low, i, i + LOOK_BARS) - mean(levels.low, i - BEFORE_BARS, i);
    let bar = near;
    for (const i of [near - 1, near + 1, near + 2]) if (i >= 0 && i < levels.times.length && step(i) > step(bar) + 0.02) bar = i;
    const after = mean(levels.low, bar, bar + LOOK_BARS);
    const power = levels.strong > 0.02 && after >= levels.strong * POWER;
    if (bar === 0) return { bar, power, hit: true };
    const before = mean(levels.low, bar - BEFORE_BARS, bar);
    const eAfter = mean(levels.energy, bar, bar + LOOK_BARS), eBefore = mean(levels.energy, bar - BEFORE_BARS, bar);
    return { bar, power, hit: before <= after * LOW_RISE || eAfter >= eBefore * ENERGY_RISE };
}

/** A drop that keeps pounding goes on (up to 16 bars) instead of turning into a verse. */
function keepRunning(sections, levels, barSec) {
    const lowOf = s => { const a = nearestBar(levels.times, s.startTime); return mean(levels.low, a, Math.max(a + 1, nearestBar(levels.times, s.endTime))); };
    let start = -1, level = 0;
    for (let i = 0; i < sections.length; i++) {
        const s = sections[i];
        if (s.type === 'drop') {
            if (start < 0) { start = s.startTime; level = 0; }
            level = Math.max(level, lowOf(s));
        } else if (start >= 0 && s.type !== 'outro' && lowOf(s) >= level * KEEP && s.endTime - start <= (DROP_BARS + 0.5) * barSec) {
            s.type = 'drop';
        } else start = -1;
    }
}

/**
 * Corrects type / isDropStart of the sections in place and returns them.
 * Leaves them alone when the song is too short to judge or when not a single
 * drop would remain.
 */
export function refineDrops(sections, map) {
    const levels = barLevels(map);
    if (!levels || !sections.some(s => s.isDropStart)) return sections;
    const verdict = sections.map(s => (s.isDropStart ? judgeDrop(levels, s.startTime) : null));
    if (!verdict.some(v => v && v.power && v.hit)) return sections;
    const barSec = (levels.times[levels.times.length - 1] - levels.times[0]) / (levels.times.length - 1);
    const types = sections.map(s => s.type);

    let lastDrop = -1; // last section that is still a drop
    for (let i = 0; i < sections.length; i++) {
        const v = verdict[i];
        if (sections[i].type !== 'drop') continue;
        if (!v || (v.power && v.hit)) { lastDrop = i; continue; }
        // the whole run of drop sections shares the verdict of its first one
        let to = i;
        while (to + 1 < sections.length && sections[to + 1].type === 'drop' && !verdict[to + 1]) to++;
        const gap = lastDrop >= 0 ? sections[i].startTime - sections[lastDrop].endTime : Infinity;
        if (v.power && gap <= GAP_BARS * barSec + 0.05) {
            for (let k = lastDrop + 1; k < i; k++) sections[k].type = 'drop'; // one drop with a short breather
            lastDrop = to;
        } else {
            for (let k = i; k <= to; k++) sections[k].type = 'strophe';
        }
        i = to;
    }
    keepRunning(sections, levels, barSec);
    // a "build-up" only leads somewhere if a drop follows
    for (let i = 0; i < sections.length; i++) {
        const s = sections[i], next = sections[i + 1];
        if (next && next.type === 'drop' && s.type !== 'drop' && i > 0) s.type = 'buildup';
        else if (types[i] === 'buildup' && s.type === 'buildup' && map.buildUpMap && mean(map.buildUpMap, s.startFrame, s.endFrame) <= 0.38) s.type = 'strophe';
    }
    sections.forEach((s, i) => { s.isDropStart = s.type === 'drop' && (i === 0 || sections[i - 1].type !== 'drop'); });
    splitBreaths(sections, levels);
    return sections;
}

/**
 * Bars where kick and bass stop for a moment and then hit again:
 * [{ from, to }] = first bar of the stop, bar of the return (0-based).
 */
export function findBreaths(levels) {
    const { low, energy, strong } = levels, out = [];
    for (let i = 4; i < low.length - 4; i++) {
        const before = mean(low, i - 4, i), eBefore = mean(energy, i - 4, i);
        if (before < strong * POWER || low[i] > before * BREATH_LOW || low[i - 1] < before * BACK) continue;
        let to = i + 1;
        while (to - i < BREATH_BARS && low[to] <= before * BREATH_LOW) to++;
        if (low[to] < before * BACK || mean(low, to, to + 4) < before * BACK || mean(energy, to, to + 4) < eBefore * 0.95) continue;
        out.push({ from: i, to });
        i = to + 3;
    }
    return out;
}

/** Splits a running drop at its breaths: drop | short build-up | drop with a new hit. */
function splitBreaths(sections, levels) {
    for (const { from, to } of findBreaths(levels)) {
        const a = levels.times[from], b = levels.times[to];
        const holding = t => sections.findIndex(s => s.startTime <= t + 0.05 && s.endTime > t + 0.05);
        const k0 = holding(a), k1 = holding(b);
        if (k0 < 0 || k1 < 0 || sections.slice(k0, k1 + 1).some(s => s.type !== 'drop')) continue;
        const first = sections[k0], last = sections[k1];
        if (a - first.startTime < 0.05 && first.isDropStart) continue; // that would leave nothing of the drop
        const at = (s, t) => Math.round(s.startFrame + (t - s.startTime) * (s.endFrame - s.startFrame) / Math.max(1e-6, s.endTime - s.startTime));
        const fa = at(first, a), fb = at(last, b);
        const stop = { ...first, type: 'buildup', breath: true, isDropStart: false, startTime: a, endTime: b, startFrame: fa, endFrame: fb };
        const back = { ...last, isDropStart: true, startTime: b, startFrame: fb };
        const head = a - first.startTime < 0.05 ? [] : [{ ...first, endTime: a, endFrame: fa }];
        sections.splice(k0, k1 - k0 + 1, ...head, stop, back);
    }
    sections.forEach((s, i) => { if ('id' in s) s.id = i; });
}
