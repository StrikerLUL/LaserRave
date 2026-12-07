// ═══════════════════════════════════════════════════════════════════════
//  BeatSync — runtime helpers that keep the lasers on the music
//  (no DOM, no THREE: unit-tested in tests/beatSync.test.js)
// ═══════════════════════════════════════════════════════════════════════

// ── Beat grid lookups (binary search instead of filter() every frame) ──

/** Index of the last beat with time <= t, or -1 before the first beat. */
export function findBeatIndex(beats, t) {
    if (!beats || !beats.length || t < beats[0].time) return -1;
    let lo = 0, hi = beats.length - 1;
    while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (beats[m].time <= t) lo = m; else hi = m - 1;
    }
    return lo;
}

/** Number of beats with t0 <= time <= t1. */
export function countBeatsInRange(beats, t0, t1) {
    if (!beats || !beats.length || t1 < t0) return 0;
    const a = findBeatIndex(beats, t0 - 1e-9); // last beat strictly before t0
    const b = findBeatIndex(beats, t1);
    return Math.max(0, b - a);
}

/**
 * Continuous position in the grid at time t.
 * phase = beat index + fraction to the next beat; bar/beatInBar come from
 * the analysed downbeats (falls back to index % 4).
 */
export function getBeatInfo(beats, t, beatsPerBar = 4) {
    const i = findBeatIndex(beats, t);
    if (i < 0) {
        if (!beats || beats.length < 2) return { index: -1, phase: 0, frac: 0, beatInBar: 0, bar: 0, phraseBar: 0, barPhase: 0 };
        const p = beats[1].time - beats[0].time;
        const phase = (t - beats[0].time) / p; // negative before the first beat
        return { index: -1, phase, frac: phase - Math.floor(phase), beatInBar: 0, bar: -1, phraseBar: 0, barPhase: 0 };
    }
    const b0 = beats[i], b1 = beats[i + 1];
    const span = b1 ? (b1.time - b0.time) : (i > 0 ? b0.time - beats[i - 1].time : 0.5);
    const frac = span > 0 ? Math.min(1, Math.max(0, (t - b0.time) / span)) : 0;
    const beatInBar = b0.beatInBar !== undefined ? b0.beatInBar : i % beatsPerBar;
    const bar = b0.bar !== undefined ? b0.bar : Math.floor(i / beatsPerBar);
    return {
        index: i,
        phase: i + frac,
        frac,
        beatInBar,
        bar,
        phraseBar: b0.phraseBar !== undefined ? b0.phraseBar : 0,
        barPhase: (beatInBar + frac) / beatsPerBar, // 0..1 across the bar
    };
}

/**
 * Remembers the last beat index and reports which grid events were crossed
 * since the previous frame. Works at any frame rate and survives seeking.
 */
export class BeatCrossingTracker {
    constructor() { this.lastIndex = -2; }
    reset() { this.lastIndex = -2; }
    update(beats, t) {
        const idx = findBeatIndex(beats, t);
        const res = { beat: false, downbeat: false, phraseStart: false, index: idx, strength: 0 };
        if (this.lastIndex === -2 || idx < this.lastIndex || idx - this.lastIndex > 4) {
            // first frame or a seek: resync silently
            this.lastIndex = idx;
            return res;
        }
        if (idx > this.lastIndex && idx >= 0) {
            const b = beats[idx];
            res.beat = true;
            res.downbeat = !!(b.isDownbeat ?? (idx % 4 === 0));
            res.phraseStart = !!b.isPhraseStart;
            res.strength = b.strength ?? 1;
        }
        this.lastIndex = idx;
        return res;
    }
}

// ── Audio output latency ───────────────────────────────────────────

/**
 * Seconds between audioCtx.currentTime and the sound leaving the speakers.
 * Chrome/Firefox expose outputLatency (Bluetooth can be 0.15–0.3 s);
 * Safari only baseLatency.
 */
export function getOutputLatency(ctx) {
    if (!ctx) return 0;
    const out = Number(ctx.outputLatency);
    const base = Number(ctx.baseLatency);
    const lat = (Number.isFinite(out) && out > 0 ? out : 0) + (Number.isFinite(base) && base > 0 ? base : 0);
    return Math.min(lat, 1.0);
}

// ── Real-time FFT band mapping ─────────────────────────────────────

export const BAND_RANGES_HZ = {
    subBass: [20, 60],
    bass:    [20, 250],
    kick:    [45, 150],
    snare:   [180, 4000],
    mid:     [250, 3000],
    high:    [6000, 12000],
    hat:     [8000, 16000],
};

/** Converts the Hz ranges into analyser bin ranges for the real sample rate. */
export function computeBandBins(sampleRate, fftSize, ranges = BAND_RANGES_HZ) {
    const binHz = sampleRate / fftSize;
    const bins = fftSize / 2;
    const out = {};
    for (const [name, [lo, hi]] of Object.entries(ranges)) {
        let a = Math.max(0, Math.floor(lo / binHz));
        let b = Math.min(bins, Math.ceil(hi / binHz));
        if (b <= a) b = Math.min(bins, a + 1);
        out[name] = [a, b];
    }
    return out;
}

/** Average of byte FFT data in [lo, hi), scaled to 0..1. */
export function avgBins(arr, lo, hi) {
    if (!arr || hi <= lo) return 0;
    let s = 0;
    for (let i = lo; i < hi; i++) s += arr[i];
    return s / (hi - lo) / 255;
}

// ── Envelopes & auto gain ──────────────────────────────────────────

/** Fast attack / slow release follower, time-based (frame-rate independent). */
export class EnvelopeFollower {
    constructor(attackSec = 0.01, releaseSec = 0.15) {
        this.attack = attackSec; this.release = releaseSec; this.value = 0;
    }
    process(x, dt) {
        const tau = x > this.value ? this.attack : this.release;
        const k = tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
        this.value += (x - this.value) * k;
        return this.value;
    }
    reset() { this.value = 0; }
}

/**
 * Per-band automatic gain: tracks a slowly decaying peak so quiet and loud
 * songs (or quiet and loud parts) both use the full 0..1 range.
 */
export class AutoGain {
    constructor(decaySec = 8, floor = 0.08) {
        this.decay = decaySec; this.floor = floor; this.peak = floor;
    }
    process(x, dt) {
        if (x > this.peak) this.peak = x;
        else this.peak = Math.max(this.floor, this.peak * Math.exp(-dt / this.decay));
        return Math.min(1, x / this.peak);
    }
    reset() { this.peak = this.floor; }
}

/** Envelope + auto gain for one band. */
export class BandProcessor {
    constructor(attackSec, releaseSec, agcDecaySec = 8) {
        this.env = new EnvelopeFollower(attackSec, releaseSec);
        this.agc = new AutoGain(agcDecaySec);
        this.value = 0;
    }
    process(raw, dt) {
        this.value = this.agc.process(this.env.process(raw, dt), dt);
        return this.value;
    }
    reset() { this.env.reset(); this.agc.reset(); this.value = 0; }
}

// ── Real-time onset detector (used when no beat grid is available) ──

/**
 * Detects kicks from the rise of the kick band (spectral flux) against an
 * adaptive threshold (mean + k·deviation over ~1 s). The refractory time is
 * in seconds, so it behaves the same at 60 and 144 fps.
 */
export class LiveOnsetDetector {
    constructor({ windowSec = 1.0, sensitivity = 1.6, minIntervalSec = 0.2, floor = 0.02 } = {}) {
        this.windowSec = windowSec; this.k = sensitivity;
        this.minInterval = minIntervalSec; this.floor = floor;
        this.prev = 0; this.mean = 0; this.dev = 0; this.sinceLast = 1e9;
        this.lastOnsetTimes = [];
    }
    process(level, dt) {
        const flux = Math.max(0, level - this.prev);
        this.prev = level;
        const a = 1 - Math.exp(-dt / this.windowSec);
        const thr = this.mean + this.k * this.dev + this.floor;
        this.sinceLast += dt;
        const hit = flux > thr && this.sinceLast >= this.minInterval;
        this.mean += (flux - this.mean) * a;
        this.dev += (Math.abs(flux - this.mean) - this.dev) * a;
        if (hit) {
            this.lastOnsetTimes.push(this.sinceLast);
            if (this.lastOnsetTimes.length > 16) this.lastOnsetTimes.shift();
            this.sinceLast = 0;
        }
        return hit;
    }
    /** Rough live tempo from recent onset spacing (null if unsure). */
    estimateBpm() {
        const iv = this.lastOnsetTimes.filter(x => x > 0.25 && x < 1.5).sort((a, b) => a - b);
        if (iv.length < 4) return null;
        let bpm = 60 / iv[iv.length >> 1];
        while (bpm < 70) bpm *= 2;
        while (bpm > 185) bpm /= 2;
        return bpm;
    }
    reset() { this.prev = 0; this.mean = 0; this.dev = 0; this.sinceLast = 1e9; this.lastOnsetTimes = []; }
}

// ── Musical motion rate ────────────────────────────────────────────

/**
 * How many movement cycles per beat a pattern runs at. Only a few musical
 * values (½, 1, 2) so the motion always lands on the beat; energy picks the
 * value, and the caller only changes it on a downbeat.
 */
export function pickMotionRate(energy, isPeakDrop, buildUp) {
    if (isPeakDrop) return 2;
    if (buildUp > 0.7) return 2;
    if (energy > 0.55) return 1;
    return 0.5;
}

/**
 * Keeps a motion phase continuous when the rate changes: returns the offset
 * so that (beatPhase * newRate + newOffset) equals the current value.
 */
export function rephase(beatPhase, oldRate, oldOffset, newRate) {
    const current = beatPhase * oldRate + oldOffset;
    return current - beatPhase * newRate;
}

/**
 * Pre-drop blackout amount (0..1): ramps the lasers down over the last
 * `lengthSec` before a drop so the drop hits harder.
 */
export function preDropBlackout(dropTimes, t, lengthSec) {
    if (!dropTimes || !dropTimes.length || !(lengthSec > 0)) return 0;
    for (const d of dropTimes) {
        const dtTo = d - t;
        if (dtTo > 0 && dtTo <= lengthSec) {
            const x = 1 - dtTo / lengthSec; // 0 at start of window → 1 right before the drop
            return Math.min(1, x * 1.6);
        }
    }
    return 0;
}
