// ═══════════════════════════════════════════════════════════════════════
//  MusicAnalysis — offline song analysis (no DOM, no THREE)
//
//  Runs inside src/analysis-worker.js so long songs no longer freeze the UI,
//  and falls back to the main thread when workers are unavailable. Produces
//  the `songMap` the animation loop reads every frame:
//    • per-frame band envelopes (bass/mid/high/melody/energy + kick/snare/hat)
//    • an onset curve, a steady BPM beat grid with bar (downbeat) and
//      8-bar phrase positions
//    • sections whose borders sit on bar lines, classified as
//      intro / strophe / buildup / drop / outro
//    • a build-up curve that also reacts to risers and snare rolls
// ═══════════════════════════════════════════════════════════════════════

import { barRestarts, relabelBars, tempoMapGrid } from './TempoMap.js';
import { analyzeStems, entryDownbeatPhase, fitSteadyGrid, gridHitShare } from './Stems.js';
import { findDrumHits } from './DrumPatterns.js';
import { refineDrops } from './DropDetect.js';
import { analyzeHarmony, computeChroma, beatChangeScores } from './Harmony.js';

export const ANALYSIS_HOP_SEC = 0.023;
export const BEATS_PER_BAR = 4;
export const BARS_PER_PHRASE = 8;

// ── Direct-form biquad, processed sample by sample ───────────────────
export class FastBiquadFilter {
    constructor(type, freq, Q, sampleRate) {
        const w0 = 2 * Math.PI * Math.min(freq, sampleRate * 0.45) / sampleRate;
        const alpha = Math.sin(w0) / (2 * Q);
        const cosw0 = Math.cos(w0);
        let a0, a1, a2, b0, b1, b2;
        if (type === 'lowpass') {
            b0 = (1 - cosw0) / 2; b1 = 1 - cosw0; b2 = (1 - cosw0) / 2;
        } else if (type === 'highpass') {
            b0 = (1 + cosw0) / 2; b1 = -(1 + cosw0); b2 = (1 + cosw0) / 2;
        } else { // bandpass (constant 0 dB peak gain)
            b0 = alpha; b1 = 0; b2 = -alpha;
        }
        a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
        this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
        this.a1 = a1 / a0; this.a2 = a2 / a0;
        this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    }
    process(x) {
        const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
        this.x2 = this.x1; this.x1 = x;
        this.y2 = this.y1; this.y1 = y;
        return y;
    }
}

// ── Lissajous seeds from spectral fingerprint ────────────────────────
export function makeLissajous(seed) {
    const g = 0.618033, e = 0.271828, p = 0.141592;
    return {
        xf: 0.13 + ((seed * g) % 1) * 0.55,
        yf: 0.10 + ((seed * e) % 1) * 0.50,
        zf: 0.17 + ((seed * p) % 1) * 0.65,
        xp: (seed * 1.23) % (Math.PI * 2),
        yp: (seed * 2.45) % (Math.PI * 2),
        zp: (seed * 3.67) % (Math.PI * 2),
    };
}

// ── Section hue from spectral character ──────────────────────────────
export function sectionBaseHue(sec) {
    const { bassW, midW, trebleW, avgEnergy, seed } = sec;
    if (avgEnergy < 0.08) return (120 + (seed * 17 | 0) % 40) % 360;
    if (bassW > midW && bassW > trebleW) return ((seed * 47 | 0) + 360) % 55;   // bass → warm red/orange
    if (trebleW > bassW && trebleW > midW) return 180 + ((seed * 31 | 0) % 80); // treble → cyan/blue
    if (midW > bassW && midW > trebleW) return 90 + ((seed * 19 | 0) % 50);     // mid → green
    return 270 + ((seed * 23 | 0) % 70);                                          // mixed → purple/pink
}

// ── Base pattern per section (live decider can override it) ──────────
export function pickPattern(bass, mid, high, energy, idx) {
    if (energy < 0.15) return ['sidesweep', 'pulse', 'sine'][idx % 3];
    if (energy > 0.80) return ['scatter', 'strobe', 'sparkle', 'chase-fast', 'vortex'][idx % 5];
    if (bass > mid && bass > high) return ['fan', 'salvo', 'zigzag', 'wave'][idx % 4];
    if (high > bass && high > mid) return ['chase-fast', 'sparkle', 'zigzag', 'scatter'][idx % 4];
    return ['wave', 'tunnel', 'chase', 'sine', 'vortex'][idx % 5]; // mid-dominant
}

// ── Normalisation ────────────────────────────────────────────────────
/**
 * Scales an envelope so its `pct` percentile becomes 1 and clamps above.
 * Dividing by the absolute maximum (as before) let a single loud click
 * squash the whole song into the bottom of the range.
 */
export function robustNormalize(arr, pct = 0.98) {
    const n = arr.length;
    if (!n) return arr;
    const sorted = Float32Array.from(arr).sort();
    let ref = sorted[Math.min(n - 1, Math.floor(n * pct))];
    if (!(ref > 1e-9)) ref = sorted[n - 1];
    if (ref > 1e-9) for (let i = 0; i < n; i++) arr[i] = Math.min(1, arr[i] / ref);
    return arr;
}

function movingAverage(arr, radius) {
    const n = arr.length, out = new Float32Array(n);
    let sum = 0, cnt = 0;
    for (let i = 0; i < Math.min(n, radius); i++) { sum += arr[i]; cnt++; }
    for (let i = 0; i < n; i++) {
        const add = i + radius, rem = i - radius - 1;
        if (add < n) { sum += arr[add]; cnt++; }
        if (rem >= 0) { sum -= arr[rem]; cnt--; }
        out[i] = sum / Math.max(1, cnt);
    }
    return out;
}

function sampleAt(arr, pos) {
    if (pos < 0 || pos >= arr.length - 1) return 0;
    const i = Math.floor(pos), f = pos - i;
    return arr[i] * (1 - f) + arr[i + 1] * f;
}

// ── Onset strength (half-wave rectified log-energy flux) ─────────────
export function computeOnsetCurve(bands, weights) {
    const N = bands[0].length;
    const onset = new Float32Array(N);
    for (let b = 0; b < bands.length; b++) {
        const band = bands[b], w = weights[b];
        let prev = Math.log1p(band[0] * 100);
        for (let f = 1; f < N; f++) {
            const cur = Math.log1p(band[f] * 100);
            const d = cur - prev;
            if (d > 0) onset[f] += d * w;
            prev = cur;
        }
    }
    // Remove the slowly varying floor so only the hits remain
    const floor = movingAverage(onset, 8);
    for (let f = 0; f < N; f++) onset[f] = Math.max(0, onset[f] - floor[f]);
    return robustNormalize(onset, 0.99);
}

// ── Tempo estimation ─────────────────────────────────────────────────
/**
 * Autocorrelation of the onset curve with a log-normal tempo prior around
 * 125 BPM (avoids picking half/double tempo), then a fine search.
 * Returns BPM as a float.
 */
export function estimateTempo(onset, hopSec, minBpm = 70, maxBpm = 185) {
    const N = onset.length;
    if (N < 64) return 120;
    const acAt = (lag) => {
        let s = 0;
        const lim = N - Math.ceil(lag) - 1;
        for (let i = 0; i < lim; i++) s += onset[i] * sampleAt(onset, i + lag);
        return s / Math.max(1, lim);
    };
    const score = (bpm) => {
        const lag = 60 / bpm / hopSec;
        // Reward lags whose multiples also line up (bar-level periodicity)
        const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 125) / 0.8, 2));
        return (acAt(lag) + 0.5 * acAt(lag * 2) + 0.25 * acAt(lag * 4) + 0.25 * acAt(lag / 2)) * prior;
    };
    let best = 120, bestS = -Infinity;
    for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
        const s = score(bpm);
        if (s > bestS) { bestS = s; best = bpm; }
    }
    for (let bpm = best - 0.6; bpm <= best + 0.6; bpm += 0.02) {
        const s = score(bpm);
        if (s > bestS) { bestS = s; best = bpm; }
    }
    return best;
}

// ── Beat tracking (dynamic programming, Ellis 2007) ──────────────────
/**
 * Picks beat frames that sit on strong onsets while keeping the spacing
 * close to the tempo period. Handles slight drift and tempo changes better
 * than a fixed grid, and is then smoothed into an even grid locally.
 */
export function trackBeats(onset, period, tightness = 100) {
    const N = onset.length;
    const score = new Float32Array(N);
    const back = new Int32Array(N).fill(-1);
    const minL = Math.max(1, Math.round(period * 0.5));
    const maxL = Math.round(period * 2);
    for (let t = 0; t < N; t++) {
        let bestV = 0, bestP = -1;
        for (let l = minL; l <= maxL; l++) {
            const p = t - l;
            if (p < 0) break;
            const pen = Math.log(l / period);
            const v = score[p] - tightness * pen * pen;
            if (v > bestV || bestP === -1) { bestV = v; bestP = p; }
        }
        score[t] = onset[t] + (bestP >= 0 ? Math.max(0, bestV) : 0);
        back[t] = bestP >= 0 && bestV > 0 ? bestP : -1;
    }
    // Start from the best-scoring frame in the last period
    let end = N - 1, endV = -Infinity;
    for (let t = Math.max(0, N - maxL); t < N; t++) if (score[t] > endV) { endV = score[t]; end = t; }
    const frames = [];
    for (let t = end; t >= 0; t = back[t]) {
        frames.push(t);
        if (back[t] < 0) break;
    }
    frames.reverse();
    return frames;
}

/**
 * Turns raw tracked beat frames into an evenly spaced grid that follows the
 * music: each beat time is a local linear fit over its neighbours, and
 * missing beats before/after the tracked range are extrapolated.
 */
export function smoothBeatTimes(frames, hopSec, period, duration, radius = 8, onset = null) {
    const periodSec = period * hopSec;
    if (frames.length < 4) {
        const out = [];
        for (let t = 0; t < duration; t += periodSec) out.push(t);
        return out;
    }
    const raw = frames.map(f => f * hopSec);
    const n = raw.length;

    // Most club tracks keep one tempo: if nearly every tracked beat sits on a
    // single global grid, use that grid everywhere. This also keeps breaks
    // (where only off-beat hats play) on the real beat.
    let global = fitGlobalGrid(raw, periodSec);
    if (global && onset) global = refineGridToOnsets(onset, hopSec, global.offset, global.period, duration);
    if (global) {
        const out = [];
        let t = global.offset;
        while (t - global.period >= 0) t -= global.period;
        for (; t < duration; t += global.period) out.push(t);
        return out;
    }

    const fitted = new Array(n);
    for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - radius), b = Math.min(n - 1, i + radius);
        let sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0;
        for (let j = a; j <= b; j++) { sx += j; sy += raw[j]; sxx += j * j; sxy += j * raw[j]; c++; }
        const den = c * sxx - sx * sx;
        const slope = den > 1e-9 ? (c * sxy - sx * sy) / den : periodSec;
        const icpt = (sy - slope * sx) / c;
        fitted[i] = icpt + slope * i;
    }
    // Keep times strictly increasing
    for (let i = 1; i < n; i++) if (fitted[i] <= fitted[i - 1]) fitted[i] = fitted[i - 1] + periodSec * 0.5;
    const out = [];
    for (let t = fitted[0] - periodSec; t >= 0; t -= periodSec) out.unshift(t);
    for (const t of fitted) if (t >= 0 && t < duration) out.push(t);
    for (let t = fitted[n - 1] + periodSec; t < duration; t += periodSec) out.push(t);
    return out;
}

/**
 * Fine-tunes a global grid directly against the onset curve: small changes
 * of period (±0.6 %) and offset (±40 ms) are tried and the grid that lands
 * on the most onset energy wins. Removes the slow drift a slightly wrong
 * period causes over a whole song.
 */
export function refineGridToOnsets(onset, hopSec, offset, period, duration) {
    const score = (off, per) => {
        let s = 0;
        let t = off;
        while (t - per >= 0) t -= per;
        for (; t < duration; t += per) s += sampleAt(onset, t / hopSec);
        return s;
    };
    let best = { offset, period }, bestS = score(offset, period);
    for (let dp = -0.006; dp <= 0.006 + 1e-9; dp += 0.0002) {
        const per = period * (1 + dp);
        for (let doff = -0.04; doff <= 0.04 + 1e-9; doff += 0.002) {
            const sc = score(offset + doff, per);
            if (sc > bestS) { bestS = sc; best = { offset: offset + doff, period: per }; }
        }
    }
    return best;
}

/**
 * Least-squares grid (offset + period) through the tracked beats. Returns
 * null when fewer than 60 % of the beats sit within 30 ms of it (tempo
 * changes, live drummers), in which case the local fit is used instead.
 */
export function fitGlobalGrid(times, periodSec) {
    const n = times.length;
    if (n < 8) return null;
    let period = periodSec;
    let offset = times[0];
    for (let iter = 0; iter < 3; iter++) {
        // Circular mean of the phase picks the offset robustly
        let cs = 0, sn = 0;
        for (const t of times) { const a = (t / period) * Math.PI * 2; cs += Math.cos(a); sn += Math.sin(a); }
        const phase = ((Math.atan2(sn, cs) / (Math.PI * 2)) + 1) % 1;
        offset = phase * period;
        // Refine the period from beats that fit
        let sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0;
        for (const t of times) {
            const k = Math.round((t - offset) / period);
            if (Math.abs(t - (offset + k * period)) > 0.03) continue;
            sx += k; sy += t; sxx += k * k; sxy += k * t; c++;
        }
        const den = c * sxx - sx * sx;
        if (c < 8 || den <= 1e-9) return null;
        period = (c * sxy - sx * sy) / den;
        offset = (sy - period * sx) / c;
    }
    let good = 0;
    for (const t of times) {
        const k = Math.round((t - offset) / period);
        if (Math.abs(t - (offset + k * period)) <= 0.03) good++;
    }
    return good >= n * 0.6 ? { offset, period } : null;
}

/** BPM of the final grid (median spacing), falling back to the estimate. */
export function gridBpm(beatTimes, fallback = 120) {
    if (beatTimes.length < 3) return fallback;
    const iv = [];
    for (let i = 1; i < beatTimes.length; i++) iv.push(beatTimes[i] - beatTimes[i - 1]);
    iv.sort((a, b) => a - b);
    const med = iv[iv.length >> 1];
    return med > 0 ? 60 / med : fallback;
}

/**
 * Picks which beat of the bar is "1". Downbeats tend to carry the strongest
 * low end plus the harmonic/cymbal changes (novelty, crash).
 */
export function findDownbeatOffset(beatTimes, hopSec, bassMap, noveltyMap, hatOnset) {
    const N = bassMap.length;
    const scores = new Float32Array(BEATS_PER_BAR);
    for (let i = 0; i < beatTimes.length; i++) {
        const f = Math.min(N - 1, Math.round(beatTimes[i] / hopSec));
        scores[i % BEATS_PER_BAR] += bassMap[f] + 2 * noveltyMap[f] + 0.5 * hatOnset[f];
    }
    let best = 0;
    for (let k = 1; k < BEATS_PER_BAR; k++) if (scores[k] > scores[best]) best = k;
    return best;
}

/** Which bar starts a phrase (8-bar groups): the one with most novelty. */
export function findPhraseOffset(downbeatFrames, noveltyMap) {
    const scores = new Float32Array(BARS_PER_PHRASE);
    for (let b = 0; b < downbeatFrames.length; b++) {
        scores[b % BARS_PER_PHRASE] += noveltyMap[downbeatFrames[b]] || 0;
    }
    let best = 0;
    for (let k = 1; k < BARS_PER_PHRASE; k++) if (scores[k] > scores[best]) best = k;
    return best;
}

/**
 * Builds the beat objects used everywhere at runtime.
 * Each beat: { frame, time, strength, index, beatInBar, bar, isDownbeat,
 *              phraseBar, isPhraseStart }
 */
export function buildBeatObjects(beatTimes, hopSec, onset, downbeatOffset = 0, phraseOffset = 0) {
    const N = onset ? onset.length : 0;
    const beats = [];
    for (let i = 0; i < beatTimes.length; i++) {
        const time = beatTimes[i];
        const frame = Math.round(time / hopSec);
        const rel = i - downbeatOffset;
        const beatInBar = ((rel % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
        const bar = Math.floor(rel / BEATS_PER_BAR);
        const phraseBar = (((bar - phraseOffset) % BARS_PER_PHRASE) + BARS_PER_PHRASE) % BARS_PER_PHRASE;
        let strength = 1;
        if (N) {
            const f = Math.min(N - 1, Math.max(0, frame));
            strength = Math.max(onset[f], f > 0 ? onset[f - 1] : 0, f < N - 1 ? onset[f + 1] : 0);
        }
        beats.push({
            frame, time, strength, index: i,
            beatInBar, bar, isDownbeat: beatInBar === 0,
            phraseBar, isPhraseStart: beatInBar === 0 && phraseBar === 0,
        });
    }
    return beats;
}

/** Evenly spaced grid for a manual (tap) BPM, keeping bar positions. */
export function makeGridBeats(bpm, anchorTime, duration, hopSec, downbeatAnchorIndex = 0) {
    const interval = 60 / bpm;
    let t = anchorTime;
    let idx = 0;
    while (t - interval >= 0) { t -= interval; idx--; }
    const times = [];
    while (t < duration) { times.push(t); t += interval; }
    // idx is the (negative) index of the first beat relative to the anchor
    const offset = ((downbeatAnchorIndex - idx) % BEATS_PER_BAR + BEATS_PER_BAR) % BEATS_PER_BAR;
    return buildBeatObjects(times, hopSec, null, offset, 0);
}

/** Nearest downbeat frame (or phrase start if one is within `phraseSnapBars`). */
export function snapFrameToBar(frame, downbeatFrames, phraseFrames, period, phraseSnapBars = 1) {
    if (!downbeatFrames.length) return frame;
    const nearest = (list) => {
        let lo = 0, hi = list.length - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (list[m] < frame) lo = m + 1; else hi = m; }
        let best = list[lo];
        if (lo > 0 && Math.abs(list[lo - 1] - frame) < Math.abs(best - frame)) best = list[lo - 1];
        return best;
    };
    if (phraseFrames.length) {
        const p = nearest(phraseFrames);
        if (Math.abs(p - frame) <= period * BEATS_PER_BAR * phraseSnapBars) return p;
    }
    return nearest(downbeatFrames);
}

// ── Full analysis ────────────────────────────────────────────────────
/**
 * @param {Float32Array} mono   downmixed samples
 * @param {number} sr           sample rate
 * @param {object} [opts]       { onProgress(pct,label) }
 */
export function analyzeAudioData(mono, sr, opts = {}) {
    const onProgress = opts.onProgress || (() => {});
    const len = mono.length;
    const hopSec = ANALYSIS_HOP_SEC;
    const hop = Math.round(sr * hopSec);
    const N = Math.max(1, Math.floor(len / hop));
    const duration = len / sr;

    onProgress(15, 'Klang wird gemessen');

    const lpBass  = new FastBiquadFilter('lowpass', 220, 0.707, sr);
    const lpKick1 = new FastBiquadFilter('lowpass', 120, 0.707, sr);
    const lpKick2 = new FastBiquadFilter('lowpass', 120, 0.707, sr);
    const bpMid   = new FastBiquadFilter('bandpass', 1500, 0.8, sr);
    const bpSnare = new FastBiquadFilter('bandpass', 2500, 0.9, sr);
    const hpHigh  = new FastBiquadFilter('highpass', 3500, 0.707, sr);
    const hpHat1  = new FastBiquadFilter('highpass', 7000, 0.707, sr);
    const hpHat2  = new FastBiquadFilter('highpass', 7000, 0.707, sr);
    const bpMel   = new FastBiquadFilter('bandpass', 2800, 1.2, sr);

    const bassMap = new Float32Array(N), midMap = new Float32Array(N), highMap = new Float32Array(N);
    const melodyMap = new Float32Array(N), energyMap = new Float32Array(N);
    const kickMap = new Float32Array(N), snareMap = new Float32Array(N), hatMap = new Float32Array(N);

    for (let f = 0; f < N; f++) {
        const s = f * hop, e = Math.min(s + hop, len), cnt = Math.max(1, e - s);
        let sB = 0, sM = 0, sH = 0, sMel = 0, sE = 0, sK = 0, sS = 0, sHat = 0;
        for (let i = s; i < e; i++) {
            const x = mono[i];
            const b = lpBass.process(x), m = bpMid.process(x), h = hpHigh.process(x), mel = bpMel.process(x);
            const k = lpKick2.process(lpKick1.process(x));
            const sn = bpSnare.process(x);
            const ht = hpHat2.process(hpHat1.process(x));
            sB += b * b; sM += m * m; sH += h * h; sMel += mel * mel; sE += x * x;
            sK += k * k; sS += sn * sn; sHat += ht * ht;
        }
        bassMap[f] = Math.sqrt(sB / cnt); midMap[f] = Math.sqrt(sM / cnt); highMap[f] = Math.sqrt(sH / cnt);
        melodyMap[f] = Math.sqrt(sMel / cnt); energyMap[f] = Math.sqrt(sE / cnt);
        kickMap[f] = Math.sqrt(sK / cnt); snareMap[f] = Math.sqrt(sS / cnt); hatMap[f] = Math.sqrt(sHat / cnt);
    }
    [bassMap, midMap, highMap, melodyMap, energyMap, kickMap, snareMap, hatMap].forEach(a => robustNormalize(a));

    // ── Onsets ───────────────────────────────────────────────────────
    onProgress(40, 'Beats und Tempo werden gesucht');
    const onsetMap = computeOnsetCurve([kickMap, snareMap, hatMap, midMap], [1.0, 0.6, 0.3, 0.3]);
    const kickOnset = computeOnsetCurve([kickMap], [1]);
    const snareOnset = computeOnsetCurve([snareMap], [1]);
    const hatOnset = computeOnsetCurve([hatMap], [1]);

    // ── Tempo + beat grid ────────────────────────────────────────────
    // Tempo is judged mostly on the kick: off-beat hats otherwise pull it
    // towards 2/3 or 3/2 of the real tempo.
    const tempoOnset = new Float32Array(N);
    for (let f = 0; f < N; f++) tempoOnset[f] = kickOnset[f] + 0.3 * onsetMap[f];
    const tempoEstimate = estimateTempo(tempoOnset, hopSec);
    const period = 60 / tempoEstimate / hopSec;
    const tracked = trackBeats(tempoOnset, period);
    let beatTimes = smoothBeatTimes(tracked, hopSec, period, duration, 8, tempoOnset);
    let bpmFloat = gridBpm(beatTimes, tempoEstimate);

    // ── Instrument tracks (src/Stems.js) + a steady grid fitted to the kicks ──
    // Dance music runs to a click: a constant grid through the kicks is far
    // tighter than the tracked beats (those drifted up to a beat in real songs).
    let stems = null, tempoMap = null;
    if (opts.stems !== false) {
        onProgress(50, 'Instrumente werden getrennt');
        try {
            stems = analyzeStems(mono, sr);
            const k = stems.onsets.kick;
            const fit = fitSteadyGrid(k.times, bpmFloat, duration, { strength: k.strength });
            if (fit) {
                const strong = Array.from(k.times).filter((_, i) => k.strength[i] >= 0.5);
                const times = [];
                for (let t = fit.anchor; t < duration; t += 60 / fit.bpm) times.push(t);
                if (gridHitShare(times, strong) >= gridHitShare(beatTimes, strong) + 0.1) {
                    beatTimes = times;
                    bpmFloat = fit.bpm;
                    stems.gridFit = { bpm: fit.bpm, onGrid: Math.round(fit.onGrid * 100) / 100 };
                }
            }
            // a song that changes its tempo gets one steady grid per stretch (src/TempoMap.js)
            const strongKicks = Array.from(k.times).filter((_, i) => k.strength[i] >= 0.5);
            tempoMap = tempoMapGrid(tempoOnset, hopSec, bpmFloat, duration, strongKicks);
            if (tempoMap && gridHitShare(tempoMap.times, strongKicks) >= gridHitShare(beatTimes, strongKicks) + 0.08) {
                beatTimes = tempoMap.times;
                bpmFloat = gridBpm(beatTimes, bpmFloat);
                stems.gridFit = null;
            } else tempoMap = null;
        } catch (e) { stems = null; }
    }

    // ── Novelty (for downbeats + section borders) ────────────────────
    onProgress(60, 'Songteile werden gesucht');
    const nw = Math.max(1, Math.round(0.3 / hopSec));
    const novelty = new Float32Array(N);
    for (let f = nw; f < N; f++) {
        novelty[f] = Math.abs(bassMap[f] - bassMap[f - nw])
                   + Math.abs(midMap[f] - midMap[f - nw])
                   + Math.abs(highMap[f] - highMap[f - nw]);
    }
    const noveltyNorm = robustNormalize(Float32Array.from(novelty), 0.99);

    let downbeatOffset = findDownbeatOffset(beatTimes, hopSec, bassMap, noveltyNorm, hatOnset);
    let beats = buildBeatObjects(beatTimes, hopSec, onsetMap, downbeatOffset, 0);
    let downbeatFrames = beats.filter(b => b.isDownbeat).map(b => Math.min(N - 1, b.frame));
    const phraseOffsetRaw = findPhraseOffset(downbeatFrames, noveltyNorm);
    // bar numbers start at 0 on the first downbeat, so the phrase offset is in bars
    beats = buildBeatObjects(beatTimes, hopSec, onsetMap, downbeatOffset, phraseOffsetRaw);

    // Harmony: chords usually change on the "1". If the chroma clearly
    // changes on another beat of the bar, move the downbeat there.
    let chromaData = null;
    if (opts.harmony !== false) {
        try {
            chromaData = computeChroma(mono, sr);
            const hs = beatChangeScores(chromaData, sr, beats);
            let bestK = 0;
            for (let k = 1; k < BEATS_PER_BAR; k++) if (hs[k] > hs[bestK]) bestK = k;
            if (bestK !== 0 && hs[bestK] > hs[0] * 1.5) {
                downbeatOffset = (downbeatOffset + bestK) % BEATS_PER_BAR;
                beats = buildBeatObjects(beatTimes, hopSec, onsetMap, downbeatOffset, 0);
                downbeatFrames = beats.filter(b => b.isDownbeat).map(b => Math.min(N - 1, b.frame));
                beats = buildBeatObjects(beatTimes, hopSec, onsetMap, downbeatOffset, findPhraseOffset(downbeatFrames, noveltyNorm));
            }
        } catch (e) { chromaData = null; }
    }
    // Big entries (drop: kick + bass come in) land on the "1": when they
    // clearly agree on another beat of the bar, they win over the guesses above.
    if (stems && stems.gridFit) {
        const entry = entryDownbeatPhase(stems, beatTimes);
        if (entry && entry.entries >= 2 && (entry.share >= 0.7 || (entry.share >= 0.5 && entry.lead >= 1.6)) && entry.phase !== ((downbeatOffset % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR) {
            downbeatOffset = entry.phase;
            beats = buildBeatObjects(beatTimes, hopSec, onsetMap, downbeatOffset, 0);
            downbeatFrames = beats.filter(b => b.isDownbeat).map(b => Math.min(N - 1, b.frame));
            beats = buildBeatObjects(beatTimes, hopSec, onsetMap, downbeatOffset, findPhraseOffset(downbeatFrames, noveltyNorm));
            stems.gridFit.downbeatFromEntries = true;
        }
    }
    if (tempoMap) {
        // every tempo has its own "1"
        const ones = [0, ...tempoMap.starts].map((from, i, all) => {
            const part = beatTimes.slice(from, all[i + 1] ?? beatTimes.length);
            const entry = entryDownbeatPhase(stems, part);
            return from + (entry && entry.share >= 0.6 ? entry.phase : findDownbeatOffset(part, hopSec, bassMap, noveltyNorm, hatOnset));
        });
        beats = relabelBars(beats, ones);
        downbeatFrames = beats.filter(b => b.isDownbeat).map(b => Math.min(N - 1, b.frame));
    }
    const phraseFrames = beats.filter(b => b.isPhraseStart).map(b => b.frame);

    // ── Build-up curve: energy rising + risers + snare rolls ─────────
    const buildUpMap = new Float32Array(N);
    const buw = Math.max(1, Math.round(3.5 / hopSec));
    for (let f = buw; f < N - buw; f++) {
        let ahead = 0, behind = 0;
        for (let k = 0; k < buw; k++) { behind += energyMap[f - k]; ahead += energyMap[f + k + 1]; }
        buildUpMap[f] = Math.max(0, (ahead - behind) / buw);
    }
    robustNormalize(buildUpMap, 0.995);

    // Riser: high band climbing over the last ~4 s while bass stays down
    const riserMap = new Float32Array(N);
    const rw = Math.max(1, Math.round(4 / hopSec));
    const highSmooth = movingAverage(highMap, Math.round(0.25 / hopSec));
    const bassSmooth = movingAverage(bassMap, Math.round(0.5 / hopSec));
    // Snare/clap density: onsets per second over 2 s, compared with 4 s earlier
    const dw = Math.max(1, Math.round(2 / hopSec));
    const snareHits = new Float32Array(N);
    for (let f = 1; f < N - 1; f++) {
        if (snareOnset[f] > 0.3 && snareOnset[f] >= snareOnset[f - 1] && snareOnset[f] >= snareOnset[f + 1]) snareHits[f] = 1;
    }
    const density = movingAverage(snareHits, dw);
    for (let f = rw; f < N; f++) {
        const slope = highSmooth[f] - highSmooth[f - rw];
        const densRise = density[f] - density[f - rw];
        const bassDip = 1 - Math.min(1, bassSmooth[f] * 1.4);
        riserMap[f] = Math.max(0, slope) * 1.5 + Math.max(0, densRise) * 6 * (0.4 + bassDip * 0.6);
    }
    robustNormalize(riserMap, 0.995);
    for (let f = 0; f < N; f++) buildUpMap[f] = Math.min(1, Math.max(buildUpMap[f], riserMap[f] * 0.9));

    // ── Section borders (novelty peaks snapped to bars) ──────────────
    const minSF = Math.round(3.0 / hopSec);
    const rawBounds = [];
    let lastB = 0;
    for (let f = minSF; f < N - minSF; f++) {
        if (f - lastB < minSF) continue;
        const v = novelty[f]; let ok = true;
        for (let k = 1; k <= 20; k++) {
            if ((f + k < N && novelty[f + k] >= v) || novelty[f - k] >= v) { ok = false; break; }
        }
        if (ok && v > 0.08) { rawBounds.push(f); lastB = f; }
    }
    const bounds = [0];
    for (const f of rawBounds) {
        const snapped = snapFrameToBar(f, downbeatFrames, phraseFrames, period);
        if (snapped > bounds[bounds.length - 1] + minSF * 0.5 && snapped < N - minSF * 0.5) bounds.push(snapped);
    }
    bounds.push(N);

    // ── Sections ─────────────────────────────────────────────────────
    const sections = [];
    for (let si = 0; si < bounds.length - 1; si++) {
        const sf = bounds[si], ef = bounds[si + 1], n = Math.max(1, ef - sf);
        let nb = 0, nm = 0, nh = 0, ne = 0;
        for (let f = sf; f < ef; f++) { nb += bassMap[f]; nm += midMap[f]; nh += highMap[f]; ne += energyMap[f]; }
        const aB = nb / n, aM = nm / n, aH = nh / n, aE = ne / n, tot = aB + aM + aH + 1e-6;
        const seed = aB * 137.5 + aM * 97.4 + aH * 53.1 + si * 41.0;
        const secObj = { bassW: aB / tot, midW: aM / tot, trebleW: aH / tot, avgEnergy: aE, seed };
        sections.push({
            startFrame: sf, endFrame: ef,
            startTime: sf * hopSec, endTime: ef * hopSec,
            avgBass: aB, avgMid: aM, avgHigh: aH, avgEnergy: aE,
            bassW: aB / tot, midW: aM / tot, trebleW: aH / tot,
            seed, id: si,
            baseHue: sectionBaseHue(secObj),
            pattern: pickPattern(aB, aM, aH, aE, si),
            liss: makeLissajous(seed),
            speedScale: 0.6 + aE * 1.4,
            spreadMod: 0.4 + aH * 1.2,
        });
    }
    classifySections(sections, buildUpMap, N * hopSec);
    refineDrops(sections, { beats, kickMap, bassMap, energyMap, buildUpMap, hopSec });

    onProgress(80, 'Tonart, Akkorde und Gesang werden gesucht');
    let harmony = { key: null, chords: [], vocalMap: new Float32Array(N) };
    if (opts.harmony !== false) {
        try { harmony = analyzeHarmony(mono, sr, beats, N, hopSec, chromaData); } catch (e) { /* keep defaults */ }
    }

    onProgress(90, 'Gleich fertig');
    if (stems) stems.drums = findDrumHits(stems, beats);
    return {
        stems,
        bassMap, midMap, highMap, melodyMap, energyMap, buildUpMap,
        kickMap, snareMap, hatMap, onsetMap, riserMap,
        vocalMap: harmony.vocalMap, key: harmony.key, chords: harmony.chords, barChroma: harmony.barChroma || [],
        songLyrics: [],
        beats, sections, hopSec, hop, N, tempoMap: tempoMap ? tempoMap.stretches : null,
        bpm: Math.round(bpmFloat * 10) / 10,
        beatsPerBar: BEATS_PER_BAR, barsPerPhrase: BARS_PER_PHRASE,
    };
}

/**
 * Section types. A drop is a loud section — or one where the bass comes
 * back hard after a quieter part — and gets `isDropStart` when the part
 * before it was not already a drop (that is the moment to fire effects).
 */
export function classifySections(sections, buildUpMap, songDuration) {
    let maxSecEnergy = 0;
    for (const s of sections) if (s.avgEnergy > maxSecEnergy) maxSecEnergy = s.avgEnergy;
    // The energy curve is normalised per song, so absolute thresholds made
    // almost every part of a real song a "drop" (every look was the drop look).
    // A drop now has to stand out from the song's typical level.
    const sortedE = sections.map(x => x.avgEnergy).sort((a, b) => a - b);
    const medE = sortedE.length ? sortedE[Math.floor(sortedE.length / 2)] : 0;
    const range = maxSecEnergy - medE;
    const dropLine = medE + 0.5 * range;

    for (let si = 0; si < sections.length; si++) {
        const s = sections[si];
        const prev = sections[si - 1];
        let type = 'strophe';
        const loud = sections.length < 3
            ? (s.avgEnergy > 0.48 || s.avgEnergy > maxSecEnergy * 0.72)
            : (range > 0.06 && s.avgEnergy >= dropLine && s.avgEnergy > maxSecEnergy * 0.8);
        const bassReturn = prev && s.avgBass > Math.max(0.15, prev.avgBass * 1.6) && s.avgEnergy > maxSecEnergy * 0.55;
        if (si === 0 && !loud) type = 'intro';
        else if (si === sections.length - 1 && sections.length > 1 && !loud) type = 'outro';
        else if (loud || bassReturn) type = 'drop';
        else if (s.avgEnergy < 0.20) {
            // Only quiet parts before anything else happened count as intro
            if (s.startTime < 35 && (si === 0 || sections[si - 1].type === 'intro')) type = 'intro';
            else if (s.endTime > songDuration - 35) type = 'outro';
        }
        s.type = type;
    }
    // An "outro" with a drop after it is really a break
    for (let si = 0; si < sections.length; si++) {
        if (sections[si].type === 'outro' && sections.slice(si + 1).some(x => x.type === 'drop')) sections[si].type = 'strophe';
    }
    for (let si = 0; si < sections.length; si++) {
        const s = sections[si];
        if (s.type === 'drop') continue;
        const next = sections[si + 1];
        // Whatever leads straight into a drop is its build-up (except the very first part)
        if (si > 0 && next && next.type === 'drop') { s.type = 'buildup'; continue; }
        if (s.type !== 'strophe') continue;
        let bu = 0;
        for (let f = s.startFrame; f < s.endFrame; f++) bu += buildUpMap[f] || 0;
        bu /= Math.max(1, s.endFrame - s.startFrame);
        if (bu > 0.38) s.type = 'buildup'; // was 0.22: half of every real song became a build-up
    }
    for (let si = 0; si < sections.length; si++) {
        const s = sections[si];
        s.isDropStart = s.type === 'drop' && (si === 0 || sections[si - 1].type !== 'drop');
    }
    return sections;
}

/** Times (s) at which a drop starts, for pre-drop blackout / triggers. */
export function getDropStartTimes(songMap) {
    if (!songMap || !songMap.sections) return [];
    return songMap.sections.filter(s => s.isDropStart && s.startTime > 0.5).map(s => s.startTime);
}

/**
 * Safe placeholder map used while the real analysis runs or when it fails:
 * one section, a 120 BPM grid so beat-locked motion still works.
 */
export function makeFallbackSongMap(duration = 10, type = 'strophe') {
    const hopSec = 0.1;
    const dur = duration > 0 && Number.isFinite(duration) ? duration : 10;
    const N = Math.max(1, Math.floor(dur / hopSec));
    const beats = makeGridBeats(120, 0, dur, hopSec, 0);
    return {
        bpm: 120,
        beats,
        sections: [{
            startFrame: 0, endFrame: N, startTime: 0, endTime: dur,
            avgBass: 0.5, avgMid: 0.5, avgHigh: 0.5, avgEnergy: 0.5,
            bassW: 0.33, midW: 0.33, trebleW: 0.33,
            seed: 0, id: 0, type, isDropStart: false,
            baseHue: 0, pattern: 'sidesweep',
            liss: { xf: 0.13, yf: 0.1, zf: 0.17, xp: 0, yp: 0, zp: 0 },
            speedScale: 1, spreadMod: 1,
        }],
        bassMap: new Float32Array(N), midMap: new Float32Array(N), highMap: new Float32Array(N),
        melodyMap: new Float32Array(N), energyMap: new Float32Array(N), buildUpMap: new Float32Array(N),
        kickMap: new Float32Array(N), snareMap: new Float32Array(N), hatMap: new Float32Array(N),
        onsetMap: new Float32Array(N), riserMap: new Float32Array(N),
        vocalMap: new Float32Array(N), key: null, chords: [],
        songLyrics: [],
        hopSec, hop: 4410, N,
        beatsPerBar: BEATS_PER_BAR, barsPerPhrase: BARS_PER_PHRASE,
        isPlaceholder: true,
    };
}

// ── Manual grid corrections (beat editor on the timeline) ────────────

function firstDownbeatIndex(beats) {
    const i = beats.findIndex(b => b.isDownbeat);
    return i < 0 ? 0 : i;
}

/** Moves the whole grid by `sec` (positive = later), refilling the ends. */
export function shiftBeatGrid(beats, sec, duration, hopSec) {
    if (!beats.length) return beats;
    const d0 = firstDownbeatIndex(beats);
    const period = beats.length > 1 ? (beats[beats.length - 1].time - beats[0].time) / (beats.length - 1) : 0.5;
    let times = beats.map(b => b.time + sec);
    let offset = d0, moved = 0;
    while (times.length && times[0] - period >= 0) { times.unshift(times[0] - period); offset++; moved++; }
    while (times.length && times[0] < 0) { times.shift(); offset--; moved--; }
    while (times.length && times[times.length - 1] + period < duration) times.push(times[times.length - 1] + period);
    times = times.filter(t => t < duration);
    return relabelBars(buildBeatObjects(times, hopSec, null, ((offset % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR, 0), barRestarts(beats).map(i => i + moved));
}

/** Moves the bar "1" by `steps` beats. */
export function rotateDownbeat(beats, steps, hopSec) {
    const d0 = firstDownbeatIndex(beats);
    const off = (((d0 + steps) % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
    return relabelBars(buildBeatObjects(beats.map(b => b.time), hopSec, null, off, 0), barRestarts(beats).map(i => i + steps));
}

/** Doubles (factor 2) or halves (factor 0.5) the tempo, keeping the bar "1". */
export function scaleBeatGrid(beats, factor, hopSec) {
    if (beats.length < 2) return beats;
    const d0 = firstDownbeatIndex(beats);
    const times = beats.map(b => b.time);
    let out, off, ones = barRestarts(beats);
    if (factor >= 2) {
        out = [];
        for (let i = 0; i < times.length; i++) {
            out.push(times[i]);
            if (i + 1 < times.length) out.push((times[i] + times[i + 1]) / 2);
        }
        off = (d0 * 2) % BEATS_PER_BAR;
        ones = ones.map(i => i * 2);
    } else {
        out = times.filter((_, i) => ((i - d0) % 2 + 2) % 2 === 0);
        off = Math.floor(d0 / 2) % BEATS_PER_BAR;
        ones = ones.map(i => Math.floor((i - (d0 % 2)) / 2));
    }
    return relabelBars(buildBeatObjects(out, hopSec, null, off, 0), ones);
}

/** Turns the section at time t into a drop (or back), updating drop starts. */
export function toggleDropAt(sections, t) {
    const s = sections.find(x => x.startTime <= t && x.endTime > t);
    if (!s) return null;
    s.type = s.type === 'drop' ? 'strophe' : 'drop';
    for (let i = 0; i < sections.length; i++) {
        sections[i].isDropStart = sections[i].type === 'drop' && (i === 0 || sections[i - 1].type !== 'drop');
    }
    return s;
}

/** BPM from a beat list (median spacing). */
export function beatsBpm(beats) {
    return Math.round(gridBpm(beats.map(b => b.time), 120) * 10) / 10;
}

/**
 * Detects a grid that runs at half the real tempo (typical for drum & bass:
 * 174 BPM found as 87). If the onsets halfway between the beats are about as
 * strong as the ones on the beats, the grid is probably too slow.
 * @returns {{suggest: boolean, ratio: number, bpm: number}}
 */
export function suggestDoubleTempo(map) {
    const out = { suggest: false, ratio: 0, bpm: map && map.bpm || 0 };
    if (!map || !Array.isArray(map.beats) || map.beats.length < 16 || !map.onsetMap || !map.hopSec) return out;
    if (!(map.bpm > 0 && map.bpm < 100)) return out;
    const on = map.onsetMap, hop = map.hopSec;
    const peak = t => {
        const f = Math.round(t / hop);
        let m = 0;
        for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < on.length && on[k] > m) m = on[k];
        return m;
    };
    let sb = 0, sm = 0, n = 0;
    for (let i = 0; i + 1 < map.beats.length; i++) {
        const a = map.beats[i].time, b = map.beats[i + 1].time;
        sb += peak(a);
        sm += peak((a + b) / 2);
        n++;
    }
    if (!n || sb <= 0) return out;
    out.ratio = sm / sb;
    out.suggest = out.ratio > 0.6;
    return out;
}

/**
 * Drum & bass at 87 instead of 174: decides whether to double the grid by
 * itself. Stricter than suggestDoubleTempo (which only shows a hint): the
 * tempo must be in the typical half-time range and either the off-beats are
 * nearly as strong as the beats, or the snare sits on the off-beats (at
 * half-time the 2 and 4 of a DnB bar fall between the found beats).
 * @returns {{double: boolean, reason: string, ratio: number, snareRatio: number}}
 */
export function shouldAutoDoubleTempo(map) {
    const out = { double: false, reason: '', ratio: 0, snareRatio: 0 };
    if (!map || map.tempoAuto || map.gridEdited) return out;
    if (!(map.bpm >= 78 && map.bpm <= 95)) return out;
    const hint = suggestDoubleTempo(map);
    out.ratio = hint.ratio;
    const sn = map.snareMap, hop = map.hopSec;
    if (sn && sn.length && hop && Array.isArray(map.beats) && map.beats.length >= 16) {
        const peak = t => {
            const f = Math.round(t / hop);
            let m = 0;
            for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < sn.length && sn[k] > m) m = sn[k];
            return m;
        };
        let on = 0, mid = 0;
        for (let i = 0; i + 1 < map.beats.length; i++) {
            on += peak(map.beats[i].time);
            mid += peak((map.beats[i].time + map.beats[i + 1].time) / 2);
        }
        out.snareRatio = on > 0 ? mid / on : (mid > 0 ? 9 : 0);
    }
    if (hint.ratio >= 0.85) { out.double = true; out.reason = 'offbeats'; }
    else if (hint.suggest && out.snareRatio >= 1.3) { out.double = true; out.reason = 'snare'; }
    return out;
}

/** Doubles the grid in place when shouldAutoDoubleTempo says so. Returns the decision. */
export function applyAutoDoubleTempo(map) {
    const d = shouldAutoDoubleTempo(map);
    if (!d.double) return d;
    const from = map.bpm;
    map.beats = scaleBeatGrid(map.beats, 2, map.hopSec);
    map.bpm = beatsBpm(map.beats);
    map.tempoAuto = { from, to: map.bpm, reason: d.reason };
    map.tempoHint = null;
    return d;
}
