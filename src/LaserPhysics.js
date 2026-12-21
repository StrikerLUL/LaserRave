// ═══════════════════════════════════════════════════════════════════════
//  Laser physics — what real laser projectors can and may do
//
//  The app's patterns are free maths; real lasers are scanners in a haze
//  room above an audience. These pure helpers keep the simulation honest:
//
//  - beams stay above the audience (no beam below the safe height inside
//    the audience zone, like a show without an audience-scanning permit)
//  - no per-frame random shake (a galvo scanner jittering at 12 Hz looks
//    like a fault, not like energy)
//  - aim that follows a melody glides between notes instead of jumping
// ═══════════════════════════════════════════════════════════════════════

/**
 * Steepest downward tilt (rad, > 0 = down) a beam from `height` may have so
 * that it is still `safeHeight` above the floor where the audience ends
 * (`far` m in front). A steeper beam would come down into the crowd.
 */
export function maxDownTilt(height, { safeHeight = 3, far = 40 } = {}) {
    if (!(height > safeHeight)) return 0;
    return Math.atan((height - safeHeight) / Math.max(1, far));
}

/**
 * Keeps a beam's tilt above the audience. Beams pointing up are untouched;
 * beams that would cut into the crowd are lifted to the safe angle with a
 * soft knee (so patterns keep their shape instead of flattening on a line).
 * @param {number} tilt   rad, > 0 = down
 * @param {number} limit  maxDownTilt
 */
export function clampTiltAboveCrowd(tilt, limit) {
    const knee = 0.12; // rad: start bending this far before the limit
    if (tilt <= limit - knee) return tilt;
    // tanh knee: limit - knee … limit (never crosses it)
    const x = tilt - (limit - knee);
    return limit - knee + knee * Math.tanh(x / knee);
}

/**
 * The shake the app used to add at peak drops (before Dec 21 2026):
 * sin(tAnim·45 + i·2.1) ≈ 12 Hz per laser. Kept only so the show check can
 * measure old shows the way they looked; the app no longer adds it.
 */
export function peakJitter({ tAnim = 0, energy = 0, isPeakDrop = false, kick = 0 } = {}, i = 0, legacy = false) {
    if (!legacy) return { pan: 0, tilt: 0 };
    const base = energy > 0.80 ? (energy - 0.80) * 5.0 * (isPeakDrop ? 3.0 : 0.6) : 0;
    const activity = isPeakDrop ? (0.4 + kick * 0.6) : kick;
    if (!(base > 0)) return { pan: 0, tilt: 0 };
    return {
        pan: Math.sin(tAnim * 45 + i * 2.1) * 0.8 * base * activity,
        tilt: Math.cos(tAnim * 53 + i * 2.7) * 0.5 * base * activity,
    };
}

/**
 * Mean of f(t) over the last `win` seconds (n samples): a pitch that steers
 * the beams glides instead of jumping on every note.
 */
export function glide(f, t, win = 0.35, n = 7) {
    let s = 0, c = 0;
    for (let k = 0; k < n; k++) {
        const v = f(t - win * k / (n - 1));
        if (Number.isFinite(v)) { s += v; c++; }
    }
    return c ? s / c : NaN;
}

/** Eases every key of `state` towards `target` by factor k (0..1). */
export function smoothAudio(state, target, k) {
    for (const key of Object.keys(target)) {
        const x = Number.isFinite(target[key]) ? target[key] : 0;
        state[key] = Number.isFinite(state[key]) ? state[key] + (x - state[key]) * k : x;
    }
    return state;
}
