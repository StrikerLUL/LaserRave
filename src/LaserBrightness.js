// Master brightness of the laser beams in the simulation.
// The beams are drawn additively, so many beams on top of each other quickly
// turn the picture white and hide the stage, the crowd and the LED walls.
// laserOutputGain() gives the factor the beam shaders multiply with:
//   brightness  – the "Laser-Helligkeit" slider (0 … 1.5, default 0.6)
//   autoLimit   – lowers it a bit more when there are a lot of beams
// It only changes the picture, not the DMX output to real lasers.

export const BRIGHTNESS_DEFAULTS = Object.freeze({
    laserBrightness: 0.6,
    laserGlow: 0.75,
    laserAutoLimit: true,
});

export const BRIGHTNESS_LIMITS = Object.freeze({
    brightness: [0, 1.5],
    glow: [0, 2],
});

/** Up to this many beams the auto limit does nothing. */
export const AUTO_LIMIT_REF_BEAMS = 32;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function laserOutputGain({ brightness = BRIGHTNESS_DEFAULTS.laserBrightness, autoLimit = true, beamCount = 1 } = {}) {
    const b = Number.isFinite(brightness) ? brightness : BRIGHTNESS_DEFAULTS.laserBrightness;
    let k = clamp(b, ...BRIGHTNESS_LIMITS.brightness);
    const n = Number.isFinite(beamCount) ? beamCount : 1;
    if (autoLimit !== false && n > AUTO_LIMIT_REF_BEAMS) {
        // gentle curve: 4× the beams → about 0.6×, not 0.25×
        k *= Math.pow(AUTO_LIMIT_REF_BEAMS / n, 0.35);
    }
    return k;
}

/** Cleans stored settings (localStorage) so a broken value can't black out the show. */
export function sanitizeBrightness(raw) {
    const d = BRIGHTNESS_DEFAULTS;
    const o = raw && typeof raw === 'object' ? raw : {};
    const num = (v, def, [lo, hi]) => (Number.isFinite(v) ? clamp(v, lo, hi) : def);
    return {
        laserBrightness: num(o.laserBrightness, d.laserBrightness, BRIGHTNESS_LIMITS.brightness),
        laserGlow: num(o.laserGlow, d.laserGlow, BRIGHTNESS_LIMITS.glow),
        laserAutoLimit: typeof o.laserAutoLimit === 'boolean' ? o.laserAutoLimit : d.laserAutoLimit,
    };
}

export const BRIGHTNESS_STORAGE_KEY = 'laserrave.laserBrightness';

export function loadBrightness(store) {
    try { return sanitizeBrightness(JSON.parse(store && store.getItem(BRIGHTNESS_STORAGE_KEY) || '{}')); }
    catch (_) { return sanitizeBrightness({}); }
}

export function saveBrightness(store, cfg) {
    try { store && store.setItem(BRIGHTNESS_STORAGE_KEY, JSON.stringify(sanitizeBrightness(cfg))); return true; }
    catch (_) { return false; }
}
