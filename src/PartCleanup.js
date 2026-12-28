// ═══════════════════════════════════════════════════════════════════════
//  Song parts that sound like parts: 4, 8, 16 bars instead of 3 or 7.
//
//  The analysis puts a border where the sound changes the most. That is
//  often a bar or two beside the musical border (a fill, a riser, a ringing
//  last chord), so shows got build-ups of 3 bars and verses of 7. Dance and
//  pop music counts in blocks of 4 bars from the drop, forwards and
//  backwards. Here every border that is not a drop start moves to the bar
//  that fits best: on a 4 / 8 bar count from the drops around it, close to
//  where it was, and where the music really changes. What is still shorter
//  than 4 bars joins its neighbour.
//
//  Drop starts and the short stop before a drop comes back („breath“) stay.
// ═══════════════════════════════════════════════════════════════════════

/** Shortest part that is kept (bars), except the stop before a drop returns. */
export const MIN_PART_BARS = 4;
const REACH = 3;        // bars a border may move
const MOVE = 0.22;      // cost per bar moved
const OFF_COUNT = 1.3;  // cost of a border that fits no 4-bar count
const HALF_COUNT = 0.3; // cost of a 4-bar count that is not an 8-bar count
const CHANGE = 3.2;     // how much a clear change in the music counts

const mod = (a, n) => ((a % n) + n) % n;

/** How strongly the sound changes at bar i (0-based), 0 … about 1. */
export function changeAt(levels, i) {
    if (!levels) return 0;
    const avg = (arr, a, b) => {
        let s = 0, n = 0;
        for (let k = Math.max(0, a); k < Math.min(arr.length, b); k++) { s += arr[k]; n++; }
        return n ? s / n : 0;
    };
    const d = arr => Math.abs(avg(arr, i, i + 2) - avg(arr, i - 2, i));
    return d(levels.low) + d(levels.energy);
}

function countCost(bar, anchors) {
    let best = OFF_COUNT;
    for (const a of anchors) {
        if (a === null) continue;
        if (mod(bar - a, 8) === 0) return 0;
        if (mod(bar - a, 4) === 0) best = HALF_COUNT;
    }
    return best;
}

/**
 * @param {Array<{bar:number, type:string, isDropStart?:boolean, breath?:boolean}>} parts  sorted, bar = 0-based start bar
 * @param {number} bars     bars in the song
 * @param {object|null} levels  barLevels() of the song ({ low, energy } per bar)
 * @returns {Array} new list with moved / merged parts
 */
export function tidyParts(parts, bars, levels = null) {
    let out = parts.map(p => ({ ...p }));
    const fixed = p => !!(p.isDropStart || p.breath);
    // 1. move the borders onto the count of the drops around them
    for (let i = 1; i < out.length; i++) {
        const p = out[i];
        if (fixed(p)) continue;
        let before = null, after = null;
        for (let k = i - 1; k >= 0; k--) if (out[k].isDropStart) { before = out[k].bar; break; }
        for (let k = i + 1; k < out.length; k++) if (out[k].isDropStart) { after = out[k].bar; break; }
        const anchors = before === null && after === null ? [0] : [before, after];
        const lo = out[i - 1].bar + 1, hi = (i + 1 < out.length ? out[i + 1].bar : bars) - 1;
        let best = p.bar, bestCost = Infinity;
        for (let b = Math.max(lo, p.bar - REACH); b <= Math.min(hi, p.bar + REACH); b++) {
            const cost = countCost(b, anchors) + Math.abs(b - p.bar) * MOVE - CHANGE * changeAt(levels, b);
            if (cost < bestCost - 1e-9) { best = b; bestCost = cost; }
        }
        p.bar = best;
    }
    // 2. short parts join a neighbour
    const len = i => (i + 1 < out.length ? out[i + 1].bar : bars) - out[i].bar;
    for (let guard = 0; guard < 200; guard++) {
        const i = out.findIndex((p, k) => len(k) < MIN_PART_BARS && !p.breath && !(p.isDropStart && len(k) >= 2) && out.length > 1 && !(k === out.length - 1 && p.type === 'outro'));
        if (i < 0) break;
        const p = out[i], prev = out[i - 1], next = out[i + 1];
        if (p.type === 'buildup' && next && next.isDropStart && prev && !fixed(p) && !prev.breath && len(i - 1) + len(i) >= 2 * MIN_PART_BARS) {
            p.bar = next.bar - MIN_PART_BARS; // a build-up of 2–3 bars started earlier than its loudest part
        } else if (i === 0) {
            if (fixed(next)) break;
            next.bar = p.bar; next.type = p.type === 'intro' ? 'intro' : next.type;
            out.splice(0, 1);
        } else if (next && !fixed(next) && next.type === p.type) {
            next.bar = p.bar; out.splice(i, 1);
        } else if (p.type === 'buildup' && next && next.isDropStart) {
            prev.type = prev.type === 'drop' ? 'drop' : 'buildup'; out.splice(i, 1);
        } else {
            out.splice(i, 1);                 // the part before simply goes on
        }
    }
    // 3. the same type twice in a row is one part
    out = out.filter((p, i) => i === 0 || fixed(p) || out[i - 1].breath || out[i - 1].type !== p.type);
    return out;
}
