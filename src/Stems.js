// ═══════════════════════════════════════════════════════════════════════
//  Stems — the song taken apart into instrument tracks (offline analysis)
//
//  The old analysis measured a few filter bands of the whole mix. In a big
//  EDM drop the supersaws and the bass cover every band, so a snare looked
//  like a kick, every beat looked like a snare, and the melody was lost.
//
//  Here the song goes through a short-time spectrum (22 kHz, 46 ms window,
//  11.6 ms hop) on 96 log-spaced bands and is split by harmonic / percussive
//  separation (median filtering, Fitzgerald 2010): sounds that hold a pitch
//  (bass, lead, chords, vocals) are smooth along time, drum hits are smooth
//  along frequency. From the two parts:
//
//    kick   percussive  40–120 Hz          snare  percussive 160–350 Hz + 1–5 kHz
//    hat    percussive  6–11 kHz           bass   harmonic   40–250 Hz
//    lead   harmonic   500–5000 Hz (melody, pitch = strongest band 200–2000 Hz)
//    vocal  harmonic   300–3400 Hz, only where it wobbles in pitch (vibrato,
//           syllables) – synth leads hold a steady pitch
//
//  Each track gets a 0..1 level curve and onset times found with a local,
//  moving threshold (median + spread of the last 1.5 s), so quiet intros and
//  loud drops both give their real hits.
// ═══════════════════════════════════════════════════════════════════════

import { fft } from './Harmony.js';

export const STEM_NAMES = ['kick', 'snare', 'hat', 'bass', 'lead', 'vocal'];
const SR = 22050, NFFT = 1024, HOP = 256, BANDS = 96, FMIN = 30, FMAX = 11000;
/** Frame f describes the window centred at f·hop + T0 (an onset shows up there, not at the window start). */
export const STEM_T0 = NFFT / 2 / SR;

/** Mono at 22.05 kHz (box filter + linear resample, enough for analysis). */
export function resampleTo(mono, sr, target = SR) {
    if (sr === target) return mono;
    const ratio = sr / target;
    const n = Math.floor(mono.length / ratio);
    const out = new Float32Array(n);
    const w = Math.max(1, Math.round(ratio));
    for (let i = 0; i < n; i++) {
        const p = i * ratio, i0 = Math.floor(p);
        let s = 0, c = 0;
        for (let k = 0; k < w && i0 + k < mono.length; k++) { s += mono[i0 + k]; c++; }
        out[i] = c ? s / c : 0;
    }
    return out;
}

/** Band edges (Hz) of the log-spaced filter bank and the FFT bins of each band. */
export function bandLayout(nfft = NFFT, sr = SR, bands = BANDS, fmin = FMIN, fmax = FMAX) {
    const edges = [];
    for (let b = 0; b <= bands; b++) edges.push(fmin * Math.pow(fmax / fmin, b / bands));
    const binHz = sr / nfft;
    const lo = new Int32Array(bands), hi = new Int32Array(bands), centre = new Float32Array(bands);
    for (let b = 0; b < bands; b++) {
        lo[b] = Math.max(1, Math.floor(edges[b] / binHz));
        hi[b] = Math.max(lo[b] + 1, Math.ceil(edges[b + 1] / binHz));
        centre[b] = Math.sqrt(edges[b] * edges[b + 1]);
    }
    return { edges, lo, hi, centre };
}

/** Log-band magnitude spectrogram: Float32Array frames × BANDS. */
export function bandSpectrogram(x, layout) {
    const frames = Math.max(1, Math.floor((x.length - NFFT) / HOP) + 1);
    const S = new Float32Array(frames * BANDS);
    const win = new Float32Array(NFFT);
    for (let i = 0; i < NFFT; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT);
    const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
    const mag = new Float32Array(NFFT / 2);
    for (let f = 0; f < frames; f++) {
        const o = f * HOP;
        for (let i = 0; i < NFFT; i++) { re[i] = (x[o + i] || 0) * win[i]; im[i] = 0; }
        fft(re, im);
        for (let k = 0; k < NFFT / 2; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        for (let b = 0; b < BANDS; b++) {
            let s = 0;
            const h = Math.min(NFFT / 2, layout.hi[b]);
            for (let k = layout.lo[b]; k < h; k++) s += mag[k] * mag[k];
            S[f * BANDS + b] = Math.sqrt(s / Math.max(1, h - layout.lo[b]));
        }
    }
    return { S, frames };
}

function median(buf, n) {
    // insertion sort, n ≤ 21
    for (let i = 1; i < n; i++) { const v = buf[i]; let j = i - 1; while (j >= 0 && buf[j] > v) { buf[j + 1] = buf[j]; j--; } buf[j + 1] = v; }
    return n & 1 ? buf[n >> 1] : 0.5 * (buf[(n >> 1) - 1] + buf[n >> 1]);
}

/**
 * Harmonic / percussive split by median filtering. Returns soft-masked
 * harmonic H and percussive P spectrograms (same layout as S).
 */
export function hpss(S, frames, { timeLen = 17, freqLen = 9 } = {}) {
    const H = new Float32Array(S.length), P = new Float32Array(S.length);
    const buf = new Float32Array(Math.max(timeLen, freqLen));
    const th = timeLen >> 1, fh = freqLen >> 1;
    for (let f = 0; f < frames; f++) {
        for (let b = 0; b < BANDS; b++) {
            let n = 0;
            for (let k = -th; k <= th; k++) { const g = f + k; if (g >= 0 && g < frames) buf[n++] = S[g * BANDS + b]; }
            const h = median(buf, n);
            n = 0;
            for (let k = -fh; k <= fh; k++) { const c = b + k; if (c >= 0 && c < BANDS) buf[n++] = S[f * BANDS + c]; }
            const p = median(buf, n);
            const h2 = h * h, p2 = p * p, d = h2 + p2 + 1e-12, s = S[f * BANDS + b];
            H[f * BANDS + b] = s * h2 / d;
            P[f * BANDS + b] = s * p2 / d;
        }
    }
    return { H, P };
}

function bandRange(layout, f0, f1) {
    let a = -1, z = -1;
    for (let b = 0; b < layout.centre.length; b++) if (layout.centre[b] >= f0 && layout.centre[b] <= f1) { if (a < 0) a = b; z = b; }
    return [Math.max(0, a), Math.max(0, z)];
}

function bandEnergy(M, frames, [a, z]) {
    const out = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
        let s = 0;
        for (let b = a; b <= z; b++) { const v = M[f * BANDS + b]; s += v * v; }
        out[f] = Math.sqrt(s / (z - a + 1));
    }
    return out;
}

/** Scales to 0..1 by the 98th percentile (in place). */
function normalize(arr, pct = 0.98) {
    const s = Float32Array.from(arr).sort();
    const ref = s[Math.min(s.length - 1, Math.floor(s.length * pct))] || s[s.length - 1] || 1;
    for (let i = 0; i < arr.length; i++) arr[i] = Math.min(1, arr[i] / (ref || 1));
    return arr;
}

/** Half-wave rectified log flux of a level curve. */
export function fluxOf(env, lag = 2) {
    const out = new Float32Array(env.length);
    for (let f = lag; f < env.length; f++) {
        const d = Math.log1p(env[f] * 60) - Math.log1p(env[f - lag] * 60);
        out[f] = d > 0 ? d : 0;
    }
    return out;
}

/**
 * Onsets with a moving threshold: a frame is a hit when it is a local peak,
 * above median + k·spread of the surrounding `winSec` and above an absolute
 * floor. Returns { times, strength } (strength 0..1 relative to the song).
 */
export function pickOnsets(flux, hopSec, { k = 1.6, winSec = 1.5, minGapSec = 0.09, floor = 0.08, level = null, minLevel = 0.06, t0 = 0 } = {}) {
    const n = flux.length;
    const w = Math.max(3, Math.round(winSec / hopSec));
    const ref = Float32Array.from(flux).sort()[Math.floor(n * 0.995)] || 1;
    const times = [], strength = [];
    const win = new Float32Array(2 * w + 1);
    let last = -1e9;
    const step = Math.max(1, Math.round(0.05 / hopSec)); // recompute the threshold every 50 ms
    let thr = 0;
    for (let f = 1; f < n - 1; f++) {
        if (f % step === 1 || f === 1) {
            let m = 0;
            for (let g = Math.max(0, f - w); g <= Math.min(n - 1, f + w); g++) win[m++] = flux[g];
            const sub = win.subarray(0, m).sort();
            const med = sub[m >> 1], q = sub[Math.floor(m * 0.9)];
            thr = Math.max(floor * ref, med + k * (q - med) * 0.5);
        }
        const v = flux[f];
        if (v <= thr || v < flux[f - 1] || v < flux[f + 1]) continue;
        if (level && level[f] < minLevel && level[Math.min(n - 1, f + 2)] < minLevel) continue;
        const t = f * hopSec + t0;
        if (t - last < minGapSec) {
            if (strength.length && v / ref > strength[strength.length - 1]) { times[times.length - 1] = t; strength[strength.length - 1] = Math.min(1, v / ref); last = t; }
            continue;
        }
        times.push(t); strength.push(Math.min(1, v / ref)); last = t;
    }
    return { times: Float64Array.from(times), strength: Float32Array.from(strength) };
}

/** Pitch (0..1 over the song's own range) of the strongest band in [a, z] of H, NaN when quiet. */
function pitchCurve(H, frames, [a, z], level, minLevel = 0.12) {
    const raw = new Float32Array(frames).fill(NaN);
    for (let f = 0; f < frames; f++) {
        if (level[f] < minLevel) continue;
        let best = a, bv = -1;
        for (let b = a; b <= z; b++) { const v = H[f * BANDS + b]; if (v > bv) { bv = v; best = b; } }
        raw[f] = best;
    }
    const vals = Array.from(raw).filter(Number.isFinite).sort((p, q) => p - q);
    if (!vals.length) return raw;
    const lo = vals[Math.floor(vals.length * 0.05)], hi = vals[Math.floor(vals.length * 0.95)];
    const out = new Float32Array(frames).fill(NaN);
    // light smoothing: median of 5
    const buf = new Float32Array(5);
    for (let f = 0; f < frames; f++) {
        if (!Number.isFinite(raw[f])) continue;
        let n = 0;
        for (let k = -2; k <= 2; k++) { const v = raw[f + k]; if (Number.isFinite(v)) buf[n++] = v; }
        const m = median(buf, n);
        out[f] = hi > lo ? Math.min(1, Math.max(0, (m - lo) / (hi - lo))) : 0.5;
    }
    return out;
}

/** Onsets where a pitch curve jumps to a new note (≥ 1.5 bands) and holds it. */
function noteChanges(pitch, hopSec, level, { minGapSec = 0.09, t0 = 0 } = {}) {
    const times = [], strength = [];
    let last = -1e9, prev = NaN;
    for (let f = 2; f < pitch.length - 2; f++) {
        const p = pitch[f];
        if (!Number.isFinite(p)) { prev = NaN; continue; }
        const held = Number.isFinite(pitch[f + 2]) && Math.abs(pitch[f + 2] - p) < 0.04;
        const t = f * hopSec + t0;
        if (held && (!Number.isFinite(prev) || Math.abs(p - prev) > 0.06) && t - last >= minGapSec) {
            times.push(t); strength.push(Math.min(1, level[f] * 1.2)); last = t;
        }
        prev = p;
    }
    return { times, strength };
}

function mergeOnsets(a, b, gapSec = 0.06) {
    const all = [];
    for (let i = 0; i < a.times.length; i++) all.push([a.times[i], a.strength[i]]);
    for (let i = 0; i < b.times.length; i++) all.push([b.times[i], b.strength[i]]);
    all.sort((p, q) => p[0] - q[0]);
    const t = [], s = [];
    for (const [x, y] of all) {
        if (t.length && x - t[t.length - 1] < gapSec) { s[s.length - 1] = Math.max(s[s.length - 1], y); continue; }
        t.push(x); s.push(y);
    }
    return { times: Float64Array.from(t), strength: Float32Array.from(s) };
}

/**
 * Takes a song apart into instrument tracks.
 * @param {Float32Array} mono  samples
 * @param {number} sr          sample rate
 * @returns {{hopSec: number, N: number, env: Object<string, Float32Array>,
 *            onsets: Object<string, {times: Float64Array, strength: Float32Array}>,
 *            pitch: {lead: Float32Array, bass: Float32Array}}}
 */
export function analyzeStems(mono, sr) {
    const x = resampleTo(mono, sr, SR);
    const layout = bandLayout();
    const { S, frames } = bandSpectrogram(x, layout);
    const { H, P } = hpss(S, frames);
    const hopSec = HOP / SR;
    const R = (f0, f1) => bandRange(layout, f0, f1);
    const env = {
        kick: bandEnergy(P, frames, R(40, 120)),
        snare: (() => { const lo = bandEnergy(P, frames, R(160, 350)), hi = bandEnergy(P, frames, R(1000, 5000)); for (let f = 0; f < frames; f++) lo[f] = Math.sqrt(lo[f] * hi[f]); return lo; })(),
        hat: bandEnergy(P, frames, R(6000, 11000)),
        bass: bandEnergy(H, frames, R(40, 250)),
        lead: bandEnergy(H, frames, R(500, 5000)),
        vocal: bandEnergy(H, frames, R(300, 3400)),
    };
    // raw percussive bands for the drum pattern finder (src/DrumPatterns.js)
    const perc = { low: bandEnergy(P, frames, R(40, 120)), body: bandEnergy(P, frames, R(160, 350)), mid: bandEnergy(P, frames, R(1000, 5000)), high: bandEnergy(P, frames, R(6000, 11000)) };
    // a kick's tail rings in the harmonic bass band: only keep bass that is not just the kick
    for (let f = 0; f < frames; f++) env.bass[f] = Math.max(0, env.bass[f] - 0.6 * env.kick[f]);
    for (const k of STEM_NAMES) normalize(env[k]);

    const leadPitch = pitchCurve(H, frames, R(200, 2000), env.lead);
    const bassPitch = pitchCurve(H, frames, R(40, 250), env.bass, 0.15);
    // vocals: harmonic mid energy that wobbles in pitch (vibrato / syllables), synth leads hold still
    const wob = new Float32Array(frames);
    const ww = Math.round(0.25 / hopSec);
    for (let f = ww; f < frames - ww; f++) {
        let s = 0, c = 0, prev = NaN;
        for (let g = f - ww; g <= f + ww; g++) { const p = leadPitch[g]; if (Number.isFinite(p) && Number.isFinite(prev)) { const d = Math.abs(p - prev); if (d > 0.005 && d < 0.08) { s += 1; } c++; } prev = p; }
        wob[f] = c > 4 ? s / c : 0;
    }
    for (let f = 0; f < frames; f++) env.vocal[f] = env.vocal[f] * Math.min(1, wob[f] * 2.5);
    normalize(env.vocal);

    const T0 = STEM_T0;
    const onsets = {
        kick: pickOnsets(fluxOf(env.kick, 2), hopSec, { k: 1.4, minGapSec: 0.12, level: env.kick, minLevel: 0.12, t0: T0 }),
        snare: pickOnsets(fluxOf(env.snare, 2), hopSec, { k: 1.8, minGapSec: 0.1, level: env.snare, minLevel: 0.1, t0: T0 }),
        hat: pickOnsets(fluxOf(env.hat, 1), hopSec, { k: 1.4, minGapSec: 0.06, level: env.hat, minLevel: 0.08, t0: T0 }),
        bass: mergeOnsets(pickOnsets(fluxOf(env.bass, 3), hopSec, { k: 1.8, minGapSec: 0.12, level: env.bass, minLevel: 0.15, t0: T0 }), noteChanges(bassPitch, hopSec, env.bass, { minGapSec: 0.12, t0: T0 })),
        lead: mergeOnsets(pickOnsets(fluxOf(env.lead, 3), hopSec, { k: 1.8, minGapSec: 0.09, level: env.lead, minLevel: 0.15, t0: T0 }), noteChanges(leadPitch, hopSec, env.lead, { t0: T0 })),
        vocal: pickOnsets(fluxOf(env.vocal, 4), hopSec, { k: 1.8, minGapSec: 0.15, level: env.vocal, minLevel: 0.15, t0: T0 }),
    };
    return { hopSec, t0: STEM_T0, N: frames, env, onsets, pitch: { lead: leadPitch, bass: bassPitch }, perc };
}

/** Level of a stem at time t (0..1), linear between frames. */
export function stemLevel(stems, name, t) {
    const e = stems && stems.env && stems.env[name];
    if (!e) return 0;
    const p = (t - (stems.t0 || 0)) / stems.hopSec, i = Math.floor(p);
    if (i < 0 || i >= e.length - 1) return 0;
    return e[i] + (e[i + 1] - e[i]) * (p - i);
}

/** Pitch (0..1) of the lead / bass at time t, NaN when that track is quiet. */
export function stemPitch(stems, name, t) {
    const p = stems && stems.pitch && stems.pitch[name];
    if (!p) return NaN;
    const i = Math.round((t - (stems.t0 || 0)) / stems.hopSec);
    return i >= 0 && i < p.length ? p[i] : NaN;
}

/**
 * A constant-tempo grid fitted to the kicks, for songs played to a click
 * (EDM): searches tempo (±1.5 BPM around the estimate, 0.005 steps) and phase
 * for the most kicks within 35 ms of a beat. Returns null when the kicks do
 * not sit on one steady grid (live drums, tempo changes, too few kicks).
 * @returns {{bpm: number, anchor: number, onGrid: number}|null}  anchor = time of a beat
 */
export function fitSteadyGrid(kickTimes, bpmGuess, duration, { tol = 0.035, minShare = 0.6, strength = null } = {}) {
    let kicks = Array.from(kickTimes || []);
    if (strength && strength.length === kicks.length) {
        // only the clearer half of the kicks: offbeat bass notes leak into the kick band
        const sorted = Array.from(strength).sort((p, q) => p - q), med = sorted[sorted.length >> 1];
        kicks = kicks.filter((_, i) => strength[i] >= med);
    }
    if (kicks.length < 32 || !(bpmGuess > 0)) return null;
    let best = null;
    const score = (bpm, phase) => {
        const per = 60 / bpm;
        let hit = 0, err = 0;
        for (const t of kicks) {
            const d = ((t - phase) / per) - Math.round((t - phase) / per);
            const ds = Math.abs(d * per);
            if (ds < tol) { hit++; err += ds; }
        }
        return { hit, err };
    };
    for (let bpm = bpmGuess - 1.5; bpm <= bpmGuess + 1.5; bpm += 0.005) {
        const per = 60 / bpm;
        // phase from the circular mean of the kicks
        let cs = 0, sn = 0;
        for (const t of kicks) { const a = 2 * Math.PI * t / per; cs += Math.cos(a); sn += Math.sin(a); }
        const phase = ((Math.atan2(sn, cs) / (2 * Math.PI)) * per + per) % per;
        const r = Math.hypot(cs, sn) / kicks.length;
        if (!best || r > best.r) best = { bpm, phase, r };
    }
    // fine phase around the best tempo
    const per = 60 / best.bpm;
    let fine = null;
    for (let dp = -0.03; dp <= 0.03; dp += 0.002) {
        const s = score(best.bpm, best.phase + dp);
        if (!fine || s.hit > fine.hit || (s.hit === fine.hit && s.err < fine.err)) fine = { ...s, phase: best.phase + dp };
    }
    const share = fine.hit / kicks.length;
    if (share < minShare) return null;
    return { bpm: Math.round(best.bpm * 1000) / 1000, anchor: ((fine.phase % per) + per) % per, onGrid: share };
}

/** Share of kicks within tol of the nearest beat of a grid (beat objects or times). */
export function gridHitShare(beats, kickTimes, tol = 0.035) {
    const bt = (beats || []).map(b => (typeof b === 'number' ? b : b.time));
    if (bt.length < 2 || !kickTimes || !kickTimes.length) return 0;
    let hit = 0, j = 0;
    for (const t of kickTimes) {
        while (j < bt.length - 1 && bt[j + 1] <= t) j++;
        const d = Math.min(Math.abs(t - bt[j]), j + 1 < bt.length ? Math.abs(bt[j + 1] - t) : 1e9);
        if (d < tol) hit++;
    }
    return hit / kickTimes.length;
}

/**
 * Where the bar starts, from the big entries: a drop / a new part brings the
 * kick and bass in on the "1". For every beat the rise of kick + bass from
 * the bar before to the bar after is measured; the strongest rises vote for
 * their beat position (index mod 4).
 * @param {object} stems       analyzeStems result
 * @param {number[]} beatTimes
 * @returns {{phase: number, share: number}|null}  phase = beat index mod 4 of the downbeats, share = vote share
 */
export function entryDownbeatPhase(stems, beatTimes) {
    if (!stems || !stems.env || beatTimes.length < 24) return null;
    const lvl = (a, b) => {
        let s = 0;
        for (const k of ['kick', 'bass']) {
            const e = stems.env[k];
            const i0 = Math.max(0, Math.floor((a - stems.t0) / stems.hopSec)), i1 = Math.min(e.length, Math.ceil((b - stems.t0) / stems.hopSec));
            let m = 0;
            for (let i = i0; i < i1; i++) m += e[i];
            s += i1 > i0 ? m / (i1 - i0) : 0;
        }
        return s;
    };
    const jumps = [];
    for (let i = 4; i + 4 < beatTimes.length; i++) jumps.push({ i, j: lvl(beatTimes[i], beatTimes[i + 4]) - lvl(beatTimes[i - 4], beatTimes[i]) });
    const top = Math.max(...jumps.map(x => x.j));
    if (!(top > 0.15)) return null;
    // keep the clear entries; a rise spreads over neighbouring beats, so only local maxima count
    const strong = jumps.filter((x, k) => x.j >= 0.5 * top && x.j >= (jumps[k - 1]?.j ?? 0) && x.j >= (jumps[k + 1]?.j ?? 0));
    const votes = [0, 0, 0, 0];
    for (const x of strong) votes[x.i % 4] += x.j;
    const total = votes.reduce((a, b) => a + b, 0);
    let phase = 0;
    for (let k = 1; k < 4; k++) if (votes[k] > votes[phase]) phase = k;
    const second = Math.max(...votes.filter((_, k) => k !== phase));
    return { phase, share: total ? votes[phase] / total : 0, lead: second > 0 ? votes[phase] / second : 9, entries: strong.length };
}
