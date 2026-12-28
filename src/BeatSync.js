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
    if (buildUp > 0.88) return 4;  // last bars before the drop: double again
    if (buildUp > 0.7) return 2;
    if (energy > 0.55) return 1;
    if (energy < 0.15) return 0.25; // breakdowns / intros: slow and wide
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

// ── Live tempo / bar tracker (live input) ──────────────────────────

/**
 * Builds a beat grid on the fly from the live signal: the onset strength of
 * the last ~10 s is resampled to 100 Hz, autocorrelated for the tempo and
 * comb-matched for the phase. A phase-locked loop keeps the beat phase
 * smooth, the bar "1" is the beat position with the most low end, and a
 * drop is reported when the kick comes back hard after a break.
 */
export class LiveTempoTracker {
    constructor({ historySec = 10, rate = 100 } = {}) {
        this.rate = rate;
        this.len = Math.round(historySec * rate);
        this.buf = new Float32Array(this.len);
        this.bassBuf = new Float32Array(this.len);
        this.reset();
    }
    reset() {
        this.buf.fill(0); this.bassBuf.fill(0);
        this.write = 0; this.filled = 0; this.acc = 0;
        this.time = 0; this.prevKick = 0; this.prevHat = 0;
        this.bpm = 0; this.period = 0.5; this.phase = 0; this.confident = false;
        this.sinceEstimate = 0; this.bpmHistory = []; this.locked = false; this.doubt = 0;
        this.lastBeatIndex = Math.floor(this.phase);
        this.barScores = new Float32Array(4); this.downbeatOffset = 0; this.barMeasure = null; this.pendingOnset = 0; this.noKick = 0;
        this.energySlow = 0; this.energyLong = 0; this.quietTime = 0; this.dropCooldown = 0;
    }
    _push(onset, bass) {
        this.buf[this.write] = onset; this.bassBuf[this.write] = bass;
        this.write = (this.write + 1) % this.len;
        this.filled = Math.min(this.len, this.filled + 1);
    }
    _at(arr, i) { // i = 0 oldest … filled-1 newest
        return arr[(this.write - this.filled + i + this.len * 2) % this.len];
    }
    _estimate() {
        const n = this.filled;
        if (n < this.rate * 5) return;
        const series = new Float32Array(n);
        let mean = 0;
        for (let i = 0; i < n; i++) { series[i] = this._at(this.buf, i); mean += series[i]; }
        mean /= n;
        for (let i = 0; i < n; i++) series[i] = Math.max(0, series[i] - mean);
        const ac = (lag) => {
            let s = 0; const l0 = Math.floor(lag), fr = lag - l0;
            for (let i = 0; i + l0 + 1 < n; i++) s += series[i] * (series[i + l0] * (1 - fr) + series[i + l0 + 1] * fr);
            return s / (n - l0);
        };
        let best = 0, bestS = 0, total = 0, cnt = 0;
        for (let bpm = 70; bpm <= 185; bpm += 0.5) {
            const lag = 60 / bpm * this.rate;
            const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 125) / 0.8, 2));
            const sc = (ac(lag) + 0.5 * ac(lag * 2) + 0.25 * ac(lag / 2)) * prior;
            total += sc; cnt++;
            if (sc > bestS) { bestS = sc; best = bpm; }
        }
        if (!best || bestS <= 0) return;
        for (let bpm = best - 0.5; bpm <= best + 0.5; bpm += 0.05) {
            const lag = 60 / bpm * this.rate;
            const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 125) / 0.8, 2));
            const sc = (ac(lag) + 0.5 * ac(lag * 2) + 0.25 * ac(lag / 2)) * prior;
            if (sc > bestS) { bestS = sc; best = bpm; }
        }
        this.confident = bestS > (total / cnt) * 1.8;
        this.bpmHistory.push(best);
        if (this.bpmHistory.length > 5) this.bpmHistory.shift();
        const sorted = [...this.bpmHistory].sort((a, b) => a - b);
        const bpm = sorted[sorted.length >> 1];
        this._lock(series, bpm);
    }
    /** Fits a steady pulse (tempo and phase together) to the last seconds and steers the running beat to it. */
    _lock(series, bpm) {
        const n = series.length, cur = this.phase - Math.floor(this.phase);
        // a hit may sit a little beside the pulse
        const soft = new Float32Array(n);
        for (let i = 0; i < n; i++) soft[i] = Math.sqrt(series[i]) + 0.6 * Math.sqrt(Math.max(series[i - 1] || 0, series[i + 1] || 0)) + 0.25 * Math.sqrt(Math.max(series[i - 2] || 0, series[i + 2] || 0));
        const fit = (from, to, step) => {
            let best = { s: -1 };
            for (let b = from; b <= to; b += step) {
                const P = 60 / b * this.rate, steer = this.locked && Math.abs(b / this.bpm - 1) < 0.03;
                for (let ph = 0; ph < P; ph += 1) {
                    let s = 0, w = 1, sum = 0;
                    for (let pos = n - 1 - ph; pos >= 0; pos -= P) { s += w * soft[Math.round(pos)]; sum += w; w *= 0.95; }
                    s /= sum;
                    // between a beat and its off-beat the running count decides
                    if (steer) s *= 1 + 0.12 * Math.cos(2 * Math.PI * (ph / P - cur));
                    if (s > best.s) best = { s, bpm: b, ph: ph / P };
                }
            }
            return best;
        };
        let f = fit(bpm * 0.985, bpm * 1.015, bpm * 0.0015);
        if (this.locked) {
            // the tempo found so far stays until another one fits clearly better for a while
            const keep = fit(this.bpm * 0.992, this.bpm * 1.008, this.bpm * 0.001);
            if (Math.abs(bpm / this.bpm - 1) < 0.015 || f.s < keep.s * 1.12) { this.doubt = Math.max(0, this.doubt - 1); f = keep; }
            else if (++this.doubt < 4) f = keep;
            else { this.doubt = 0; this.locked = false; }
        }
        if (!this.bpm || !this.locked) { this.bpm = f.bpm; this.period = 60 / f.bpm; }
        if (!this.confident) return;
        let err = f.ph - cur;
        err -= Math.round(err);
        if (this.locked) {
            this.phase += err * 0.5; // PLL: pull half-way each estimate
            this.bpm += (f.bpm - this.bpm) * 0.25;
            this.period = 60 / this.bpm;
        } else { this.phase += err; this.locked = true; this.doubt = 0; }
    }
    /**
     * @param {number} kick   kick band level 0..1
     * @param {number} hat    high band level 0..1
     * @param {number} bass   bass level 0..1 (for the bar "1")
     * @param {number} energy overall level 0..1 (for drops)
     * @param {number} dt     seconds since last call
     */
    update(kick, hat, bass, energy, dt) {
        this.time += dt;
        const onset = Math.max(0, kick - this.prevKick) + 0.3 * Math.max(0, hat - this.prevHat);
        this.prevKick = kick; this.prevHat = hat;
        // resample to the fixed rate
        // (keep the strongest onset between samples so fast frame rates lose none)
        this.pendingOnset = Math.max(this.pendingOnset || 0, onset);
        this.acc += dt * this.rate;
        while (this.acc >= 1) { this._push(this.pendingOnset, bass); this.pendingOnset = 0; this.acc -= 1; }
        this.sinceEstimate += dt;
        if (this.sinceEstimate >= 1) { this.sinceEstimate = 0; this._estimate(); }

        const res = { beat: false, downbeat: false, drop: false, phase: this.phase, bpm: this.bpm, confident: this.confident, beatInBar: 0 };
        if (!this.bpm) return res;
        this.phase += dt / this.period;
        const idx = Math.floor(this.phase);
        if (idx !== this.lastBeatIndex) {
            this.lastBeatIndex = idx;
            if (this.confident) {
                res.beat = true;
                // bar "1": beat position with the most bass (measured over the
                // ±¼ beat around it), with a decaying memory
                this.barMeasure = { pos: ((idx % 4) + 4) % 4, max: 0, left: this.period * 0.25 };
                res.downbeat = ((idx - this.downbeatOffset) % 4 + 4) % 4 === 0;
                if (this.dropCooldown > 0) this.dropCooldown--;
            }
        }
        if (this.barMeasure) {
            this.barMeasure.max = Math.max(this.barMeasure.max, bass);
            this.barMeasure.left -= dt;
            if (this.barMeasure.left <= 0) {
                for (let k = 0; k < 4; k++) this.barScores[k] *= 0.97;
                this.barScores[this.barMeasure.pos] += this.barMeasure.max;
                let bestK = 0;
                for (let k = 1; k < 4; k++) if (this.barScores[k] > this.barScores[bestK]) bestK = k;
                this.downbeatOffset = bestK;
                this.barMeasure = null;
            }
        }
        res.beatInBar = ((idx - this.downbeatOffset) % 4 + 4) % 4;
        res.phase = this.phase;

        // The kick comes back on a "1" after two bars or more without it
        if (kick < 0.3) this.noKick += dt;
        else if (kick > 0.5) {
            if (this.noKick > this.period * 7 && this.confident) {
                const back = ((Math.round(this.phase) % 4) + 4) % 4;
                for (let k = 0; k < 4; k++) this.barScores[k] *= 0.5;
                this.barScores[back] += 12;
                this.downbeatOffset = back;
            }
            this.noKick = 0;
        }

        // Drop: after ≥ 2 bars of quiet low end the energy jumps back up
        const a = 1 - Math.exp(-dt / 0.6), b = 1 - Math.exp(-dt / 12);
        this.energySlow += (energy - this.energySlow) * a;
        this.energyLong += (energy - this.energyLong) * b;
        if (kick < 0.25 && this.energySlow < this.energyLong * 0.85) this.quietTime += dt;
        else if (this.energySlow > this.energyLong * 1.25 && kick > 0.5 && this.quietTime > this.period * 8 && this.dropCooldown === 0) {
            res.drop = true;
            this.quietTime = 0;
            this.dropCooldown = 32;
        } else if (kick > 0.5) this.quietTime = Math.max(0, this.quietTime - dt * 2);
        return res;
    }
}

// ── Beat-matched crossfade ─────────────────────────────────────────

/**
 * When to start the next song so its first bar "1" lands on a bar "1" of
 * the current song. Returns ctx-time `startAt` and the `offset` into the
 * new song, plus the old-song time of that downbeat.
 */
export function computeCrossfadeStart(oldBeats, oldTimeNow, ctxNow, newBeats, minLeadSec = 0.3) {
    let oldDown = null;
    if (oldBeats && oldBeats.length) {
        for (const b of oldBeats) {
            if (b.time >= oldTimeNow + minLeadSec && (b.isDownbeat ?? true)) { oldDown = b.time; break; }
        }
    }
    const lead = oldDown === null ? minLeadSec : oldDown - oldTimeNow;
    let offset = 0;
    if (newBeats && newBeats.length) {
        const first = newBeats.find(b => b.isDownbeat ?? true);
        if (first && first.time < 8) offset = first.time;
    }
    return { startAt: ctxNow + lead, offset, oldDownbeat: oldDown };
}
