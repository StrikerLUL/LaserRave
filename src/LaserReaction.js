// Settings for how the lasers react to the music ("Laser & Musik" in the
// sidebar). Plain values in CFG, kept in localStorage. Used by main.js
// (punch, beat push, drum moves, calm parts), LaserDynamics (sensitivity)
// and PatternDecider (variety).

export const REACTION_DEFAULTS = Object.freeze({
    laserPunch: 0.6,        // how much a drum hit brightens the beams (0 = no flashes)
    laserSensitivity: 0.35, // how easily a hit counts (higher = more hits); 0.35 measured on real songs
    laserBeatPush: 0.4,     // how much the motion pushes on the beat (0 = smooth)
    laserVariety: 0.5,      // how often the look changes (0 = every 16 bars, 1 = every 4)
    laserDrumMoves: true,   // kick / snare move the beams a little
    laserCalmShare: true,   // calm parts use only every 2nd laser
    laserLiveShow: true,    // songs without cues play the generator's looks (src/LiveShow.js)
    laserChoreo: true,      // speed, height and size of the motion follow the song parts (src/LaserChoreo.js)
    laserRealistic: true,   // beams stay above the audience, no audio shake (src/LaserPhysics.js)
});

export const REACTION_STORAGE_KEY = 'laserrave.laserReaction';

const clamp01 = v => Math.min(1, Math.max(0, v));

export function sanitizeReaction(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    for (const [k, def] of Object.entries(REACTION_DEFAULTS)) {
        if (typeof def === 'boolean') out[k] = typeof o[k] === 'boolean' ? o[k] : def;
        else out[k] = Number.isFinite(o[k]) ? clamp01(o[k]) : def;
    }
    return out;
}

export function loadReaction(store) {
    try { return sanitizeReaction(JSON.parse(store && store.getItem(REACTION_STORAGE_KEY) || '{}')); }
    catch (_) { return sanitizeReaction({}); }
}

export function saveReaction(store, cfg) {
    try { store && store.setItem(REACTION_STORAGE_KEY, JSON.stringify(sanitizeReaction(cfg))); return true; }
    catch (_) { return false; }
}

/** Bars per look for calm and energetic parts: variety 0 → 16/8, 0.5 → 8/4, 1 → 4/2. */
export function varietyBars(variety = 0.5) {
    const v = Number.isFinite(variety) ? clamp01(variety) : 0.5;
    const calm = Math.max(2, Math.round(16 / Math.pow(2, v * 2)));
    return { calm, hot: Math.max(2, Math.round(calm / 2)) };
}
