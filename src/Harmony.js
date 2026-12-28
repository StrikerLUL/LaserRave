// ═══════════════════════════════════════════════════════════════════════
//  Harmony — key, chords and vocal presence from the audio (no DOM)
//
//  A short-time FFT gives a 12-bin chroma (pitch classes). From it:
//    • the song key (Krumhansl–Schmuckler profiles, 24 keys)
//    • one chord per bar (major/minor triad templates)
//    • a vocal-presence curve (harmonic, mid-range, syllable-rate energy)
//  The lasers use the key for warm/cool colours and change hue on chord
//  changes; while someone sings the patterns get calmer.
// ═══════════════════════════════════════════════════════════════════════

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Krumhansl-Kessler key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** In-place iterative radix-2 FFT (re, im of length 2^k). */
export function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len;
        const wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k, b = a + len / 2;
                const xr = re[b] * cr - im[b] * ci;
                const xi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - xr; im[b] = im[a] - xi;
                re[a] += xr; im[a] += xi;
                const ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr; cr = ncr;
            }
        }
    }
}

function correlate(a, b) {
    let ma = 0, mb = 0;
    for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
    ma /= 12; mb /= 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) {
        const x = a[i] - ma, y = b[i] - mb;
        num += x * y; da += x * x; db += y * y;
    }
    return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

/** Best key for a 12-bin chroma: { tonic, mode: 'major'|'minor', name, confidence } */
export function detectKey(chroma) {
    let best = { tonic: 0, mode: 'major', score: -Infinity };
    for (let t = 0; t < 12; t++) {
        const rot = new Array(12);
        for (let i = 0; i < 12; i++) rot[i] = chroma[(i + t) % 12];
        const sMaj = correlate(rot, MAJOR_PROFILE);
        const sMin = correlate(rot, MINOR_PROFILE);
        if (sMaj > best.score) best = { tonic: t, mode: 'major', score: sMaj };
        if (sMin > best.score) best = { tonic: t, mode: 'minor', score: sMin };
    }
    return {
        tonic: best.tonic, mode: best.mode,
        name: NOTE_NAMES[best.tonic] + (best.mode === 'minor' ? 'm' : ''),
        confidence: Math.max(0, best.score),
    };
}

/** Best major/minor triad for a chroma: { root, minor, name, score } */
export function detectChord(chroma) {
    let best = { root: 0, minor: false, score: -Infinity };
    for (let r = 0; r < 12; r++) {
        for (const minor of [false, true]) {
            const tpl = new Array(12).fill(0);
            tpl[r] = 1; tpl[(r + (minor ? 3 : 4)) % 12] = 1; tpl[(r + 7) % 12] = 1;
            const s = correlate(chroma, tpl);
            if (s > best.score) best = { root: r, minor, score: s };
        }
    }
    return { ...best, name: NOTE_NAMES[best.root] + (best.minor ? 'm' : '') };
}

/** Short-time chroma + raw vocal cue. */
export function computeChroma(mono, sr) {
    const size = 4096;
    const step = Math.max(1, Math.round(sr * 0.093)); // ~11 chroma frames per second
    const frames = Math.max(0, Math.floor((mono.length - size) / step) + 1);
    const chromaFrames = new Array(frames);
    const vocalRaw = new Float32Array(frames);
    const re = new Float32Array(size), im = new Float32Array(size);
    const win = new Float32Array(size);
    for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));
    const binHz = sr / size;
    // pitch class for every bin between 80 Hz and 2.5 kHz
    const loBin = Math.ceil(80 / binHz), hiBin = Math.min(size / 2 - 1, Math.floor(2500 / binHz));
    const pcOf = new Int8Array(size / 2).fill(-1);
    for (let k = loBin; k <= hiBin; k++) {
        const midi = 69 + 12 * Math.log2((k * binHz) / 440);
        pcOf[k] = ((Math.round(midi) % 12) + 12) % 12;
    }
    const vLo = Math.ceil(300 / binHz), vHi = Math.floor(3400 / binHz);
    const mag = new Float32Array(size / 2);

    for (let f = 0; f < frames; f++) {
        const off = f * step;
        for (let i = 0; i < size; i++) { re[i] = mono[off + i] * win[i]; im[i] = 0; }
        fft(re, im);
        let total = 0;
        for (let k = 1; k < size / 2; k++) { mag[k] = Math.hypot(re[k], im[k]); total += mag[k]; }
        const c = new Float32Array(12);
        for (let k = loBin; k <= hiBin; k++) c[pcOf[k]] += mag[k];
        chromaFrames[f] = c;
        // Vocal cue: harmonic (peaky, low flatness) energy in the voice band
        let sum = 0, logSum = 0, cnt = 0;
        for (let k = vLo; k <= vHi; k++) { const m = mag[k] + 1e-9; sum += m; logSum += Math.log(m); cnt++; }
        const flatness = cnt ? Math.exp(logSum / cnt) / (sum / cnt) : 1;
        const share = total > 0 ? sum / total : 0;
        vocalRaw[f] = Math.max(0, 1 - flatness * 2.5) * share;
    }
    return { chromaFrames, vocalRaw, step, frames, size };
}

function chromaBetween(cd, sr, t0, t1) {
    const acc = new Float32Array(12);
    // frame f covers [f·step, f·step + size): use its centre as its time
    const half = (cd.size || 4096) / 2;
    const a = Math.max(0, Math.ceil((t0 * sr - half) / cd.step)), b = Math.min(cd.frames, Math.ceil((t1 * sr - half) / cd.step));
    let n = 0;
    for (let f = a; f < b; f++) { const c = cd.chromaFrames[f]; for (let k = 0; k < 12; k++) acc[k] += c[k]; n++; }
    return n ? acc : null;
}

/**
 * How much the harmony changes at each beat-of-bar position (index =
 * beatInBar). Chords usually change on the "1", so this helps pick the
 * downbeat when the drums alone are ambiguous.
 */
export function beatChangeScores(cd, sr, beats) {
    const scores = new Float32Array(4);
    for (let i = 1; i < beats.length - 1; i++) {
        const before = chromaBetween(cd, sr, beats[i - 1].time, beats[i].time);
        const after = chromaBetween(cd, sr, beats[i].time, beats[i + 1].time);
        if (!before || !after) continue;
        let eb = 0, ea = 0;
        for (let k = 0; k < 12; k++) { eb += before[k]; ea += after[k]; }
        // Count new harmonic content, not a chord dying away
        const rising = ea >= eb * 0.8 ? 1 : 0.2;
        const d = (1 - Math.max(0, correlate(before, after))) * rising;
        scores[(beats[i].beatInBar ?? i % 4) % 4] += d;
    }
    return scores;
}

/**
 * @param {Float32Array} mono
 * @param {number} sr
 * @param {Array} beats   beat objects (with time, isDownbeat)
 * @param {number} N      analysis frames (hopSec grid)
 * @param {number} hopSec
 * @param {object} [cd]   precomputed computeChroma() result
 */
export function analyzeHarmony(mono, sr, beats, N, hopSec, cd = null) {
    if (!cd) cd = computeChroma(mono, sr);
    const { chromaFrames, vocalRaw, step, frames } = cd;

    // ── Key over the whole song ─────────────────────────────────────
    const songChroma = new Float32Array(12);
    for (const c of chromaFrames) {
        let mx = 0; for (let i = 0; i < 12; i++) if (c[i] > mx) mx = c[i];
        if (mx > 0) for (let i = 0; i < 12; i++) songChroma[i] += c[i] / mx;
    }
    const key = detectKey(songChroma);

    // ── One chord per bar ───────────────────────────────────────────
    const chords = [];
    const barChroma = []; // per bar: which notes sound (loudest = 1); src/SongForm.js compares parts with it
    const downbeats = beats.filter(b => b.isDownbeat);
    for (let i = 0; i < downbeats.length; i++) {
        const t0 = downbeats[i].time;
        const t1 = i + 1 < downbeats.length ? downbeats[i + 1].time : t0 + 2;
        const acc = chromaBetween(cd, sr, t0, t1);
        let top = 0; if (acc) for (let k = 0; k < 12; k++) top = Math.max(top, acc[k]);
        barChroma.push(top > 1e-6 ? Array.from(acc, x => Math.round(x / top * 100) / 100) : null);
        if (!acc) continue;
        let energy = 0; for (let k = 0; k < 12; k++) energy += acc[k];
        if (energy <= 1e-6) continue;
        const ch = detectChord(acc);
        if (ch.score < 0.5) continue; // no clear chord (drums only)
        const prev = chords[chords.length - 1];
        if (prev && prev.root === ch.root && prev.minor === ch.minor) continue;
        chords.push({ time: t0, root: ch.root, minor: ch.minor, name: ch.name });
    }

    // ── Vocal curve on the analysis grid ────────────────────────────
    const vocalMap = new Float32Array(N);
    for (let f = 0; f < N; f++) {
        const cf = Math.min(frames - 1, Math.floor((f * hopSec * sr - (cd.size || 4096) / 2) / step));
        vocalMap[f] = cf >= 0 ? vocalRaw[cf] : 0;
    }
    // smooth ~0.5 s, then scale so the loudest 5 % sit at 1
    const r = Math.max(1, Math.round(0.25 / hopSec));
    const sm = new Float32Array(N);
    let s = 0, c = 0;
    for (let i = 0; i < Math.min(N, r); i++) { s += vocalMap[i]; c++; }
    for (let i = 0; i < N; i++) {
        if (i + r < N) { s += vocalMap[i + r]; c++; }
        if (i - r - 1 >= 0) { s -= vocalMap[i - r - 1]; c--; }
        sm[i] = s / Math.max(1, c);
    }
    const sorted = Float32Array.from(sm).sort();
    const ref = sorted[Math.floor(N * 0.95)] || 0;
    const floor = sorted[Math.floor(N * 0.3)] || 0;
    for (let i = 0; i < N; i++) vocalMap[i] = ref > floor ? Math.min(1, Math.max(0, (sm[i] - floor) / (ref - floor))) : 0;

    return { key, chords, vocalMap, barChroma };
}

/** Last chord at time t (binary search), or null. */
export function chordAt(chords, t) {
    if (!chords || !chords.length || t < chords[0].time) return null;
    let lo = 0, hi = chords.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (chords[m].time <= t) lo = m; else hi = m - 1; }
    return chords[lo];
}

/**
 * Small hue offset for a chord relative to the key: chords further round
 * the circle of fifths from the tonic move the colour further (±48°),
 * minor chords lean 12° towards blue.
 */
export function chordHueOffset(chord, key = null) {
    if (!chord) return 0;
    const tonic = key ? key.tonic : 0;
    let d = (((chord.root - tonic) * 7) % 12 + 12) % 12; // steps on the circle of fifths
    if (d > 6) d -= 12;                                   // -5 … +6
    return d * 8 + (chord.minor ? 12 : 0);
}

/** Major keys pull the palette warm, minor keys cool (hue shift in degrees). */
export function keyMoodShift(key) {
    if (!key) return 0;
    return key.mode === 'minor' ? 40 : -25;
}
