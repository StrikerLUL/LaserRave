// ── Weather over the open-air stages ─────────────────────────────────────────
// Pure logic for src/features/skyCycle.js and src/features/weather.js
// (tests/weatherMood.test.js). The rain drops live in src/WeatherEffects.js.

const clamp01 = v => Math.min(1, Math.max(0, v));
const hash = n => { const s = Math.sin(n * 91.7 + 47.3) * 43758.5453; return s - Math.floor(s); };

/** clouds: how much of the sky is covered, light: daylight left, haze: added to the slider "Nebel". */
export const WEATHER = {
    klar:     { label: 'Klar',                     clouds: 0,    light: 1,    haze: 0,    rain: false, snow: false, fog: 0,   lightning: false },
    wolken:   { label: 'Wolken ziehen durch',      clouds: 0.55, light: 0.8,  haze: 0,    rain: false, snow: false, fog: 0,   lightning: false },
    nebel:    { label: 'Bodennebel',               clouds: 0.3,  light: 0.75, haze: 0.18, rain: false, snow: false, fog: 1,   lightning: false },
    regen:    { label: 'Regen',                    clouds: 0.85, light: 0.6,  haze: 0.08, rain: true,  snow: false, fog: 0,   lightning: false },
    gewitter: { label: 'Gewitter mit Blitzen',     clouds: 1,    light: 0.45, haze: 0.1,  rain: true,  snow: false, fog: 0,   lightning: true },
    schnee:   { label: 'Schnee',                   clouds: 0.8,  light: 0.7,  haze: 0.05, rain: false, snow: true,  fog: 0.25, lightning: false },
};

export function weatherOf(key) { return WEATHER[key] || WEATHER.klar; }

/** Mixes the sky colours (skyAt in ShowExtras.js) with the weather. */
export function weatherSky(sky, w) {
    const k = w.clouds * 0.75;
    const grey = (sky.horizon[0] + sky.horizon[1] + sky.horizon[2]) / 3;
    const mix = (c, f) => c.map((v, i) => (v + (grey * f * [0.85, 0.95, 1.15][i] - v) * k));
    return { ...sky, top: mix(sky.top, 0.7), horizon: mix(sky.horizon, 0.85), light: sky.light * w.light };
}

const SLOT = 6;       // a strike at most every 6 seconds …
const SHARE = 0.6;    // … in 60 % of them

/** All strikes between two times: one per slot by chance, and one exactly on every drop. */
export function strikesNear(t, dropTimes = [], span = 1.2) {
    const out = [];
    for (let s = Math.floor((t - span) / SLOT); s <= Math.floor(t / SLOT); s++) {
        if (hash(s) >= SHARE) continue;
        const at = s * SLOT + 0.5 + hash(s + 0.5) * (SLOT - 1);
        // the strike on the drop stands alone
        if (dropTimes.some(d => Math.abs(d - at) < 4)) continue;
        if (at <= t && t - at < span) out.push({ at, side: hash(s + 0.25) * 2 - 1 });
    }
    for (const d of dropTimes) if (d <= t && t - d < span) out.push({ at: d, side: hash(d) * 1.4 - 0.7 });
    return out;
}

/**
 * Lightning at a time: {level 0..1, side -1..1, seed} (level 0 = dark).
 * A strike is a flash with one softer after-flash; `gentle` (Blitz-Schutz)
 * makes one slow glow of it without the hard edge.
 */
export function lightningAt(t, dropTimes = [], { gentle = false } = {}) {
    let best = { level: 0, side: 0, seed: 0 };
    for (const { at, side } of strikesNear(t, dropTimes)) {
        const x = t - at;
        const level = gentle
            ? 0.45 * Math.sin(Math.PI * clamp01(x / 1.1))
            : Math.max(Math.exp(-x * 14), x > 0.16 ? 0.55 * Math.exp(-(x - 0.16) * 7) : 0);
        if (level > best.level) best = { level: level < 0.01 ? 0 : level, side, seed: at };
    }
    return best;
}

/** Zigzag of a bolt from the clouds to the horizon: [[x, y], …] with y 1 → 0. */
export function boltPath(seed, steps = 14) {
    const out = [];
    let x = 0;
    for (let i = 0; i <= steps; i++) {
        out.push([x, 1 - i / steps]);
        x += (hash(seed * 13 + i) - 0.5) * 0.16;
    }
    return out;
}
