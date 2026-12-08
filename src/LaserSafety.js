// Publikums-Schutz: decides which laser beams may go out to real hardware.
// A beam is blanked (intensity 0) when it would cross the audience area below
// the safe height, points further down than the allowed angle, or falls into
// one of the user's no-go zones (pan/tilt rectangles in degrees).
// Pure functions; src/features/laserSafety.js applies them to the DMX output.

export const SAFETY_KEY = 'laserrave.safety.v1';

export const SAFETY_DEFAULTS = {
    enabled: true,
    safeHeight: 3.0,     // m above the floor: beams must stay above this over the audience
    audienceNear: 2.0,   // m in front of the laser where the audience starts
    audienceFar: 40.0,   // m where it ends
    maxDownDeg: 90,      // never tilt further down than this (90 = no extra limit)
    zones: [],           // [{panMin, panMax, tiltMin, tiltMax}] degrees, tilt > 0 = down
    showInSim: true,     // draw the safe height as a red plane over the audience
};

const DEG = 180 / Math.PI;

export function normalizeSafety(cfg) {
    const c = { ...SAFETY_DEFAULTS, ...(cfg || {}) };
    const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    c.enabled = c.enabled !== false;
    c.showInSim = c.showInSim !== false;
    c.safeHeight = num(c.safeHeight, 3, 0, 20);
    c.audienceNear = num(c.audienceNear, 2, 0, 200);
    c.audienceFar = Math.max(c.audienceNear, num(c.audienceFar, 40, 0, 500));
    c.maxDownDeg = num(c.maxDownDeg, 90, -90, 90);
    c.zones = (Array.isArray(c.zones) ? c.zones : []).map(z => ({
        panMin: num(z.panMin, 0, -360, 360), panMax: num(z.panMax, 0, -360, 360),
        tiltMin: num(z.tiltMin, 0, -180, 180), tiltMax: num(z.tiltMax, 0, -180, 180),
    })).filter(z => z.panMax > z.panMin && z.tiltMax > z.tiltMin).slice(0, 32);
    return c;
}

/**
 * @param {{pan:number, tilt:number, height?:number}} beam  radians; tilt > 0 = down; height in m
 * @returns {{safe:boolean, reason?:string}}
 */
export function checkBeam(beam, cfg) {
    if (!cfg || cfg.enabled === false) return { safe: true };
    const tilt = beam.tilt || 0, pan = beam.pan || 0;
    const tiltDeg = tilt * DEG, panDeg = pan * DEG;
    if (tiltDeg > cfg.maxDownDeg) return { safe: false, reason: 'angle' };
    for (const z of cfg.zones || []) {
        if (panDeg >= z.panMin && panDeg <= z.panMax && tiltDeg >= z.tiltMin && tiltDeg <= z.tiltMax) return { safe: false, reason: 'zone' };
    }
    if (Number.isFinite(beam.height)) {
        // Height along the beam is linear in the distance, so the two ends of
        // the audience area are enough to check.
        const slope = Math.tan(Math.max(-1.55, Math.min(1.55, tilt)));
        const hNear = beam.height - cfg.audienceNear * slope;
        const hFar = beam.height - cfg.audienceFar * slope;
        if (hNear < cfg.safeHeight || hFar < cfg.safeHeight) return { safe: false, reason: 'height' };
    }
    return { safe: true };
}

/** Sets intensity 0 on unsafe lasers in place; returns how many were blanked. */
export function applySafety(lasers, cfg) {
    if (!cfg || cfg.enabled === false) return 0;
    let n = 0;
    for (const f of lasers || []) {
        if ((f.intensity || 0) <= 0) continue;
        if (!checkBeam(f, cfg).safe) { f.intensity = 0; n++; }
    }
    return n;
}

export function loadSafety(storage) {
    try { return normalizeSafety(JSON.parse((storage && storage.getItem(SAFETY_KEY)) || 'null')); } catch (_) { return normalizeSafety(null); }
}
export function saveSafety(storage, cfg) {
    try { storage && storage.setItem(SAFETY_KEY, JSON.stringify(normalizeSafety(cfg))); return true; } catch (_) { return false; }
}
