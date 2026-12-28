// ═══════════════════════════════════════════════════════════════════════
//  Song form — which parts are the chorus, which one is the bridge?
//
//  Loudness alone cannot tell a verse from a chorus. What makes a chorus is
//  that it is sung and comes back with the same notes later in the song;
//  the bridge is the one part in the second half that is found nowhere else.
//  So the song is cut into blocks of 8 bars and every block is compared with
//  every other one: which notes sound in bar 1, 2, … 8 (map.barChroma from
//  src/Harmony.js, minus the notes the whole song shares).
//
//  refineForm() renames parts the generator calls "strophe" / "break" to
//  "refrain" or "bridge" and splits long ones at the block borders. When
//  nothing comes back clearly, the parts stay as they are.
// ═══════════════════════════════════════════════════════════════════════

export const BLOCK_BARS = 8;
const SHIFTS = [0, -1, 1, -2, 2, -4, 4];
const SAME = 0.55;    // blocks this alike are the same music
const UNIQUE = 0.5;   // a bridge is less alike than this to every other block
const SUNG = 1.1;     // times the song's usual voice level

const TYPES_IN = new Set(['strophe', 'break']);

function meanBetween(arr, hop, t0, t1) {
    if (!arr || !hop) return 0;
    const a = Math.max(0, Math.floor(t0 / hop)), b = Math.min(arr.length, Math.ceil(t1 / hop));
    let s = 0;
    for (let i = a; i < b; i++) s += arr[i];
    return b > a ? s / (b - a) : 0;
}

const median = v => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

/** Chroma per bar without the song's average, so only what is special counts. */
function centredChroma(bars) {
    const avg = new Float64Array(12);
    let n = 0;
    for (const c of bars) if (c) { n++; for (let k = 0; k < 12; k++) avg[k] += c[k]; }
    return bars.map(c => {
        if (!c) return null;
        const v = new Float64Array(12);
        let len = 0;
        for (let k = 0; k < 12; k++) { v[k] = c[k] - avg[k] / n; len += v[k] * v[k]; }
        len = Math.sqrt(len) || 1;
        for (let k = 0; k < 12; k++) v[k] /= len;
        return v;
    });
}

/** Likeness of the bars from a and from b on, bar by bar (−1 … 1). */
export function blockLikeness(chroma, a, b, bars = BLOCK_BARS) {
    let s = 0, n = 0;
    for (let k = 0; k < bars; k++) {
        const x = chroma[a + k], y = chroma[b + k];
        if (!x || !y) continue;
        for (let i = 0; i < 12; i++) s += x[i] * y[i];
        n++;
    }
    return n >= bars / 2 ? s / n : 0;
}

/**
 * Blocks of 8 bars inside the parts, counted from each part's end (parts lead
 * into the next one), with voice level and the likeness to the other blocks.
 */
export function songBlocks(map, parts, downbeats) {
    const chroma = centredChroma(map.barChroma);
    const time = b => (b < downbeats.length ? downbeats[b] : map.duration || downbeats[downbeats.length - 1] + 2);
    const voice = map.stems && map.stems.env && map.stems.env.vocal
        ? (a, b) => meanBetween(map.stems.env.vocal, map.stems.hopSec, a, b)
        : (a, b) => meanBetween(map.vocalMap, map.hopSec, a, b);
    const blocks = [];
    parts.forEach((p, i) => {
        const end = i + 1 < parts.length ? parts[i + 1].bar : downbeats.length;
        const own = [];
        for (let b = end; b - p.bar >= BLOCK_BARS / 2; b -= BLOCK_BARS) own.unshift({ part: i, from: Math.max(p.bar, b - BLOCK_BARS), to: b });
        blocks.push(...own);
    });
    for (const b of blocks) {
        b.voice = voice(time(b.from), time(b.to));
        b.energy = meanBetween(map.energyMap, map.hopSec, time(b.from), time(b.to));
    }
    blocks.forEach((x, i) => {
        x.like = blocks.map((y, j) => {
            if (i === j) return 1;
            const n = Math.min(x.to - x.from, y.to - y.from);
            // the borders can sit a bar or two off: the best fit counts
            let best = -1;
            for (const s of SHIFTS) {
                if (y.to - n + s < 0 || y.to + s > chroma.length) continue;
                best = Math.max(best, blockLikeness(chroma, x.to - n, y.to - n + s, n));
            }
            return best;
        });
    });
    return blocks;
}

/**
 * @param {object} map    analysed song (barChroma, stems / vocalMap, energyMap)
 * @param {Array}  parts  [{ bar (0-based), type, … }]
 * @param {number[]} downbeats
 * @returns {Array} parts with "refrain" / "bridge" where the song says so
 */
export function refineForm(map, parts, downbeats) {
    if (!Array.isArray(map.barChroma) || map.barChroma.length < 24 || downbeats.length < 24) return parts;
    const blocks = songBlocks(map, parts, downbeats);
    if (blocks.length < 5) return parts;
    const usual = median(blocks.map(b => b.voice));
    const free = b => TYPES_IN.has(parts[b.part].type) && b.to - b.from >= 6;
    const sung = b => usual > 0.01 && b.voice >= usual * SUNG;
    // chorus: sung blocks that return later, not only as their own second half
    const label = blocks.map(() => null);
    let best = null;
    blocks.forEach((b, i) => {
        if (!free(b) || !sung(b)) return;
        const again = blocks.map((_, j) => j).filter(j => Math.abs(j - i) >= 2 && sung(blocks[j]) && b.like[j] >= SAME);
        if (!again.some(j => free(blocks[j]))) return;
        const group = [i, ...again.filter(j => free(blocks[j]))];
        // the chorus is the strongest of the parts that come back
        const score = group.reduce((s, j) => s + blocks[j].voice / usual + blocks[j].energy, 0) / group.length + 0.15 * again.length;
        if (!best || score > best.score) best = { score, group };
    });
    if (best) for (const j of best.group) label[j] = 'refrain';
    // bridge: one part in the second half that sounds like no other
    const bars = downbeats.length;
    let bridge = null;
    for (let i = 0; i < blocks.length; i++) {
        if (label[i] || !free(blocks[i])) continue;
        let to = i;
        while (to + 1 < blocks.length && to - i < 2 && !label[to + 1] && free(blocks[to + 1]) && blocks[i].like[to + 1] >= SAME) to++;
        const pos = blocks[i].from / bars;
        const before = blocks.slice(0, i).some((b, j) => label[j] === 'refrain' || parts[b.part].type === 'drop');
        if (pos < 0.38 || pos > 0.9 || !before) continue;
        let alike = -1;
        for (let k = i; k <= to; k++) for (let j = 0; j < blocks.length; j++) if (j < i || j > to) alike = Math.max(alike, blocks[k].like[j]);
        if (alike >= UNIQUE) continue;
        const score = alike - 0.3 * pos - (sung(blocks[i]) ? 0.1 : 0);
        if (!bridge || score < bridge.score) bridge = { score, from: i, to };
    }
    if (bridge) for (let k = bridge.from; k <= bridge.to; k++) label[k] = 'bridge';
    if (!label.some(Boolean)) return parts;
    // write the names back, splitting parts where the name changes
    const out = [];
    parts.forEach((p, i) => {
        const own = blocks.map((b, j) => ({ ...b, label: label[j] })).filter(b => b.part === i);
        if (!own.some(b => b.label)) { out.push(p); return; }
        let last = null;
        own.forEach((b, k) => {
            const type = b.label || p.type;
            if (type === last) return;
            last = type;
            out.push(k === 0 ? { ...p, type } : { ...p, bar: b.from, type, isDropStart: false });
        });
    });
    return out;
}
