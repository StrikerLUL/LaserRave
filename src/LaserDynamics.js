// How hard the lasers hit the music: drum hits, brightness punch and the
// look of each song part. Pure functions, used by main.js every frame.
//
//  • extractDrumHits(map)  – times of kick / snare / hi-hat hits from the analysis maps
//  • hitEnvelope(times, t) – 1 right on a hit, fading out afterwards (survives seeking)
//  • warpBeat(x, accent)   – beat position that moves fast on the beat and slow in between
//  • partLook(...)         – brightness level, punch, width, share of beams per song part
//  • laserLevel(...)       – final brightness level 0..1 for this frame

const TAU = Math.PI * 2;

/**
 * Beat position with a push on every beat: speed is 1 + accent·cos(2π·x), so
 * motion is fastest right on the beat and almost stops halfway. The average
 * speed stays 1, so tempo and bar alignment do not change. accent 0..0.95.
 */
export function warpBeat(x, accent = 0) {
    const a = Math.max(0, Math.min(0.95, accent || 0));
    return x + a * Math.sin(TAU * x) / TAU;
}

/** Rectified rise of a band map (how much louder than the frame before). */
function rise(map, f) {
    const d = map[f] - (f > 0 ? map[f - 1] : 0);
    return d > 0 ? d : 0;
}

/**
 * Peak picking on one band map: local maxima of the rise that stand out
 * against the surrounding second (mean + k·std), with a minimum gap.
 * @returns {Float64Array} hit times in seconds, sorted
 */
export function pickHits(map, hopSec, { minGapSec = 0.1, k = 1.5, floor = 0.04 } = {}) {
    if (!map || !map.length || !(hopSec > 0)) return new Float64Array(0);
    const n = map.length;
    const r = new Float32Array(n);
    for (let f = 0; f < n; f++) r[f] = rise(map, f);
    const w = Math.max(4, Math.round(0.5 / hopSec)); // ±0.5 s window
    // running sums for mean / std
    const cs = new Float64Array(n + 1), cs2 = new Float64Array(n + 1);
    for (let f = 0; f < n; f++) { cs[f + 1] = cs[f] + r[f]; cs2[f + 1] = cs2[f] + r[f] * r[f]; }
    const out = [];
    const gap = Math.max(1, Math.round(minGapSec / hopSec));
    let last = -1e9;
    for (let f = 1; f < n - 1; f++) {
        const v = r[f];
        if (v < floor || v < r[f - 1] || v < r[f + 1]) continue;
        const a = Math.max(0, f - w), b = Math.min(n, f + w + 1), m = b - a;
        const mean = (cs[b] - cs[a]) / m;
        const sd = Math.sqrt(Math.max(0, (cs2[b] - cs2[a]) / m - mean * mean));
        if (v < mean + k * sd) continue;
        if (f - last < gap) continue;
        out.push(f * hopSec);
        last = f;
    }
    return Float64Array.from(out);
}

const _hitCache = new WeakMap();

/** Kick, snare and hi-hat hit times of an analysed song (cached per song map). */
export function extractDrumHits(map) {
    if (!map || typeof map !== 'object') return null;
    if (_hitCache.has(map)) return _hitCache.get(map);
    const hop = map.hopSec;
    const hits = {
        kick: pickHits(map.kickMap, hop, { minGapSec: 0.18, k: 1.2 }),
        snare: pickHits(map.snareMap, hop, { minGapSec: 0.14, k: 2.4 }), // strict: hi-hats leak into the snare band
        hat: pickHits(map.hatMap, hop, { minGapSec: 0.07, k: 1.4 }),
    };
    _hitCache.set(map, hits);
    return hits;
}

/** Index of the last time ≤ t (binary search), -1 if none. */
function lastIndex(times, t) {
    let lo = 0, hi = times.length - 1, res = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= t) { res = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return res;
}

/**
 * 1 right on a hit, then exp decay with time constant tau (s). A short
 * look-ahead (lead, s) lets the flash start a hair early, which reads as
 * "on time" on screens with a frame of delay.
 */
export function hitEnvelope(times, t, tau = 0.12, lead = 0.01) {
    if (!times || !times.length) return 0;
    const i = lastIndex(times, t + lead);
    if (i < 0) return 0;
    const dt = Math.max(0, t - times[i]);
    return Math.exp(-dt / tau);
}

/**
 * Look of each song part (pro rule: calm parts small and dark, build-ups
 * tighten and speed up, the drop releases everything).
 * @returns {{base, punch, width, share, accent}}
 *   base   – brightness between hits
 *   punch  – how much a kick adds on top
 *   width  – multiplier for the beam spread
 *   share  – share of the lasers that are on (1 = all)
 *   accent – how strongly motion pushes on the beat (warpBeat)
 */
export function partLook({ sectionType = '', energy = 0.5, buildUp = 0, isPeakDrop = false, playing = true, isSilent = false } = {}) {
    if (!playing) return { base: 0.85, punch: 0, width: 1, share: 1, accent: 0 };
    if (isSilent) return { base: 0.2, punch: 0, width: 0.6, share: 0.34, accent: 0 };
    if (isPeakDrop || sectionType === 'drop') return { base: 0.5, punch: 0.5, width: 1.25, share: 1, accent: 0.85 };
    if (sectionType === 'buildup' || buildUp > 0.45) {
        const b = Math.min(1, Math.max(0, buildUp));
        return { base: 0.22 + b * 0.3, punch: 0.45, width: 1 - b * 0.35, share: 0.5 + b * 0.5, accent: 0.5 + b * 0.4 };
    }
    if (sectionType === 'intro' || sectionType === 'outro' || energy < 0.3) {
        return { base: 0.14, punch: 0.45, width: 0.55, share: 0.34, accent: 0.35 };
    }
    // normal parts: grow with the energy
    const e = Math.min(1, Math.max(0, (energy - 0.3) / 0.55));
    return { base: 0.2 + e * 0.2, punch: 0.6, width: 0.8 + e * 0.3, share: e > 0.5 ? 1 : 0.5, accent: 0.55 + e * 0.25 };
}

/**
 * Brightness level 0..1 for this frame: base of the part, plus a punch on the
 * kick and a smaller one on the snare. intensity is the "Grundpegel" slider.
 */
export function laserLevel(look, { kick = 0, snare = 0, intensity = 1 } = {}) {
    const base = Math.min(1, look.base * Math.max(0, intensity));
    const hit = Math.min(1, kick + snare * 0.5);
    return Math.min(1, base + hit * look.punch);
}

/** Is laser i on, given the share of lasers that should be on (every 2nd, 3rd …)? */
export function laserInShare(i, share) {
    if (!(share < 0.99)) return true;
    const step = Math.max(1, Math.round(1 / Math.max(0.05, share)));
    return i % step === 0;
}
