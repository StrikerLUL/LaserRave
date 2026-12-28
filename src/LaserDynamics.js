// How hard the lasers hit the music: drum hits, brightness punch and the
// look of each song part. Pure functions, used by main.js every frame.
//
//  • extractDrumHits(map)  – times of kick / snare / hi-hat hits from the analysis maps
//  • hitEnvelope(times, t) – 1 right on a hit, fading out afterwards (survives seeking)
//  • warpBeat(x, accent)   – beat position that moves fast on the beat and slow in between
//  • partLook(...)         – brightness level, punch, width, share of beams, output gain per song part
//  • laserLevel(...)       – final brightness level 0..1 for this frame

import { findDrumHits } from './DrumPatterns.js';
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

/**
 * Onset strength of one band map: rise of the log level against the loudest
 * of the previous few frames (like SuperFlux). The log makes quiet and loud
 * parts comparable, the max over earlier frames ignores slow swells and bass
 * lines that only wobble, so mostly real attacks are left.
 */
export function onsetFlux(map, lookback = 3, gamma = 50) {
    const n = map ? map.length : 0;
    const out = new Float32Array(n);
    const lg = new Float32Array(n);
    for (let f = 0; f < n; f++) lg[f] = Math.log1p(gamma * Math.max(0, map[f]));
    for (let f = 1; f < n; f++) {
        let prev = 0;
        for (let k = 2; k <= lookback + 1 && f - k >= 0; k++) if (lg[f - k] > prev) prev = lg[f - k];
        if (f - 1 >= 0 && lg[f - 1] > prev) prev = Math.max(prev, lg[f - 1] * 0.98);
        const d = lg[f] - prev;
        out[f] = d > 0 ? d : 0;
    }
    return out;
}

function percentile(arr, p) {
    const a = Array.from(arr).filter(v => v > 0).sort((x, y) => x - y);
    if (!a.length) return 0;
    return a[Math.min(a.length - 1, Math.floor(p * a.length))];
}

/** Grid positions: beats subdivided `sub` times (1 = beats, 2 = 8ths, 4 = 16ths). */
export function gridTimes(beats, sub = 1) {
    const t = (beats || []).map(b => (typeof b === 'number' ? b : b.time)).filter(Number.isFinite);
    const out = [];
    for (let i = 0; i < t.length; i++) {
        out.push(t[i]);
        if (sub > 1 && i + 1 < t.length) {
            const d = (t[i + 1] - t[i]) / sub;
            for (let s = 1; s < sub; s++) out.push(t[i] + d * s);
        }
    }
    return out;
}

function nearestIndex(arr, t) {
    let lo = 0, hi = arr.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; }
    if (lo > 0 && Math.abs(arr[lo - 1] - t) <= Math.abs(arr[lo] - t)) return lo - 1;
    return lo;
}

/**
 * Drum hits of one band.
 *  1. onset flux of the band (onsetFlux)
 *  2. peaks that stand out locally (mean + k·std over ±0.5 s) AND globally
 *     (at least `absFrac` of the song's typical strong attack), so a quiet
 *     breakdown does not produce hits from noise
 *  3. with a beat grid: only peaks within `tol` seconds of a grid position
 *     count, and they are moved exactly onto it (one hit per position)
 * sensitivity 0..1 (0.5 = default) lowers / raises both thresholds.
 * @returns {{times: Float64Array, strength: Float32Array}}
 */
export function pickHits(map, hopSec, opts = {}) {
    const { minGapSec = 0.1, k = 1.5, absFrac = 0.35, beats = null, sub = 2, tol = 0.06, sensitivity = 0.5 } = opts;
    const empty = { times: new Float64Array(0), strength: new Float32Array(0) };
    if (!map || !map.length || !(hopSec > 0)) return empty;
    const n = map.length;
    const r = onsetFlux(map);
    const ref = percentile(r, 0.97) || 1e-6;
    const sens = Math.max(0, Math.min(1, sensitivity));
    const kk = k * (1.5 - sens);          // 0.5 → k, 1 → 0.5k, 0 → 1.5k
    const absMin = ref * absFrac * (1.6 - sens * 1.2);
    const w = Math.max(4, Math.round(0.5 / hopSec));
    const cs = new Float64Array(n + 1), cs2 = new Float64Array(n + 1);
    for (let f = 0; f < n; f++) { cs[f + 1] = cs[f] + r[f]; cs2[f + 1] = cs2[f] + r[f] * r[f]; }
    const cand = [];
    const gap = Math.max(1, Math.round(minGapSec / hopSec));
    let last = -1e9;
    for (let f = 1; f < n - 1; f++) {
        const v = r[f];
        if (v < absMin || v < r[f - 1] || v < r[f + 1]) continue;
        const a = Math.max(0, f - w), b = Math.min(n, f + w + 1), m = b - a;
        const mean = (cs[b] - cs[a]) / m;
        const sd = Math.sqrt(Math.max(0, (cs2[b] - cs2[a]) / m - mean * mean));
        if (v < mean + kk * sd) continue;
        if (f - last < gap) { // keep the stronger one of two close peaks
            if (cand.length && v > cand[cand.length - 1][1]) { cand[cand.length - 1] = [f * hopSec, v]; last = f; }
            continue;
        }
        cand.push([f * hopSec, v]);
        last = f;
    }
    const grid = beats ? gridTimes(beats, sub) : [];
    let picked;
    if (grid.length >= 8) {
        const best = new Map(); // grid index → strongest candidate
        for (const [t, v] of cand) {
            const gi = nearestIndex(grid, t);
            if (gi < 0 || Math.abs(grid[gi] - t) > tol) continue; // off the grid: not a drum hit we trust
            const cur = best.get(gi);
            if (!cur || v > cur) best.set(gi, v);
        }
        picked = [...best.entries()].sort((x, y) => x[0] - y[0]).map(([gi, v]) => [grid[gi], v]);
    } else {
        picked = cand;
    }
    return {
        times: Float64Array.from(picked.map(p => p[0])),
        strength: Float32Array.from(picked.map(p => Math.min(1, p[1] / ref))),
    };
}

const _stemHitCache = new WeakMap();
const _hitCache = new WeakMap();

/** Song-wide reference: 97th percentile of a flux curve (a typical strong attack). */
function normFlux(map) {
    const f = onsetFlux(map);
    const ref = percentile(f, 0.97) || 1e-6;
    for (let i = 0; i < f.length; i++) f[i] = Math.min(2, f[i] / ref);
    return f;
}

function peakNear(arr, t, hop, tol) {
    const a = Math.max(0, Math.floor((t - tol) / hop)), b = Math.min(arr.length - 1, Math.ceil((t + tol) / hop));
    let m = 0;
    for (let i = a; i <= b; i++) if (arr[i] > m) m = arr[i];
    return m;
}

/**
 * Drum hits of an analysed song, measured ON the beat grid (cached per song
 * map and sensitivity). Bass lines hide the kick in its own band, so a single
 * band was not reliable (real songs: only about half the "kicks" sat on a
 * beat). Now every grid position gets the attack strength of all drum bands
 * around it, and only clear attacks count:
 *   kick  – a strong attack on a beat (low band or the whole kit)
 *   snare – a strong snare-band attack on a beat, louder than the kick there
 *   hat   – a hi-hat attack on a 16th
 * Without a beat grid (live input) it falls back to plain peak picking.
 * sensitivity 0..1 (0.5 = default): higher = more hits.
 */
export function extractDrumHits(map, sensitivity = 0.5) {
    if (!map || typeof map !== 'object') return null;
    // Songs analysed with instrument tracks (src/Stems.js): drum hits from the
    // percussive part, read as a pattern on the grid (src/DrumPatterns.js).
    // Recomputed when the grid changes (grid editor, show file grid).
    if (map.stems && map.stems.perc && Array.isArray(map.beats) && map.beats.length >= 8) {
        let e = _stemHitCache.get(map);
        if (!e || e.beats !== map.beats) {
            const drums = (map.stems.drums && map.stems.drumsBeats === map.beats) ? map.stems.drums : findDrumHits(map.stems, map.beats);
            e = { beats: map.beats, hits: drums };
            _stemHitCache.set(map, e);
        }
        if (e.hits) return e.hits;
    }
    const key = Math.round(sensitivity * 20);
    let per = _hitCache.get(map);
    if (per && per.has(key)) return per.get(key);
    if (!per) { per = new Map(); _hitCache.set(map, per); }
    const hop = map.hopSec, beats = map.beats;
    let hits;
    if (Array.isArray(beats) && beats.length >= 8 && map.kickMap && hop > 0) {
        const fk = normFlux(map.kickMap), fs = normFlux(map.snareMap || map.kickMap), fh = normFlux(map.hatMap || map.kickMap);
        const sens = Math.max(0, Math.min(1, sensitivity));
        const thr = 0.42 * (1.5 - sens);       // 0.5 → 0.42 of a typical strong attack
        const out = { kick: [], kickS: [], snare: [], snareS: [], hat: [], hatS: [] };
        const beatT = gridTimes(beats, 1), sixteenth = gridTimes(beats, 4);
        for (const t of beatT) {
            const k = peakNear(fk, t, hop, 0.05), sn = peakNear(fs, t, hop, 0.05), h = peakNear(fh, t, hop, 0.04);
            const all = Math.max(k, 0.85 * sn, 0.6 * h);
            if (all >= thr) { out.kick.push(t); out.kickS.push(Math.min(1, all)); }
        }
        // snares sit on beats (2 and 4); on the 8ths in between hi-hats leak
        // into the snare band and gave false snares
        for (const t of beatT) {
            const k = peakNear(fk, t, hop, 0.05), sn = peakNear(fs, t, hop, 0.05);
            if (sn >= thr * 1.15 && sn >= k * 0.8) { out.snare.push(t); out.snareS.push(Math.min(1, sn)); }
        }
        for (const t of sixteenth) {
            const h = peakNear(fh, t, hop, 0.03);
            if (h >= thr * 1.1) { out.hat.push(t); out.hatS.push(Math.min(1, h)); }
        }
        hits = {
            kick: Float64Array.from(out.kick), kickStrength: Float32Array.from(out.kickS),
            snare: Float64Array.from(out.snare), snareStrength: Float32Array.from(out.snareS),
            hat: Float64Array.from(out.hat), hatStrength: Float32Array.from(out.hatS),
        };
    } else {
        const kick = pickHits(map.kickMap, hop, { minGapSec: 0.15, k: 1.3, absFrac: 0.3, sensitivity });
        const snare = pickHits(map.snareMap, hop, { minGapSec: 0.12, k: 1.8, absFrac: 0.4, sensitivity });
        const hat = pickHits(map.hatMap, hop, { minGapSec: 0.06, k: 1.5, absFrac: 0.35, sensitivity });
        hits = {
            kick: kick.times, kickStrength: kick.strength,
            snare: snare.times, snareStrength: snare.strength,
            hat: hat.times, hatStrength: hat.strength,
        };
    }
    per.set(key, hits);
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
 * 1 right on a hit (times its strength, if given), then exp decay with time
 * constant tau (s). A short look-ahead (lead, s) lets the flash start a hair
 * early, which reads as "on time" on screens with a frame of delay.
 */
export function hitEnvelope(times, t, tau = 0.12, lead = 0.01, strength = null) {
    if (!times || !times.length) return 0;
    const i = lastIndex(times, t + lead);
    if (i < 0) return 0;
    const dt = Math.max(0, t - times[i]);
    const s = strength && strength.length > i ? 0.35 + 0.65 * strength[i] : 1;
    return s * Math.exp(-dt / tau);
}

/**
 * How much brighter the beams are drawn in a drop than in a verse. The level
 * (laserLevel) is already near 1 on every kick of a verse, so without this the
 * drop had no headroom and looked weaker than the calm start of the song.
 */
export const DROP_GAIN = 1.8;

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
    if (!playing) return { base: 0.85, punch: 0, width: 1, share: 1, accent: 0, gain: 1 };
    if (isSilent) return { base: 0.2, punch: 0, width: 0.6, share: 0.5, accent: 0, gain: 0.8 };
    if (isPeakDrop || sectionType === 'drop') return { base: 0.6, punch: 0.4, width: 1.25, share: 1, accent: 0.85, gain: DROP_GAIN };
    if (sectionType === 'buildup' || buildUp > 0.45) {
        const b = Math.min(1, Math.max(0, buildUp));
        return { base: 0.22 + b * 0.3, punch: 0.45, width: 1 - b * 0.35, share: 0.5 + b * 0.5, accent: 0.5 + b * 0.4, gain: 0.95 + b * 0.25 };
    }
    if (sectionType === 'intro' || sectionType === 'outro' || energy < 0.3) {
        return { base: 0.16, punch: 0.45, width: 0.65, share: 0.5, accent: 0.35, gain: 0.85 };
    }
    // normal parts: grow with the energy
    const e = Math.min(1, Math.max(0, (energy - 0.3) / 0.55));
    if (sectionType === 'refrain') return { base: 0.36 + e * 0.14, punch: 0.5, width: 1 + e * 0.15, share: 1, accent: 0.7 + e * 0.15, gain: 1.05 + e * 0.1 };
    return { base: 0.2 + e * 0.2, punch: 0.6, width: 0.8 + e * 0.3, share: e > 0.5 ? 1 : 0.5, accent: 0.55 + e * 0.25, gain: 0.95 + e * 0.1 };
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
