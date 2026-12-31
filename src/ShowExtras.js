// ── Show extras: pure logic for the extra effects (no DOM, no three.js) ─────
// Used by the feature files in src/features/ (discoBall, crowdExtras,
// fireworks, skyCycle, ledWallInfo, flashGuard, setlistOrder, cueTimeline).
// Unit tests: tests/showExtras.test.js

const clamp01 = v => Math.min(1, Math.max(0, v));
const lerp = (a, b, k) => a + (b - a) * k;

// ── Switch settings (one localStorage entry for all the extra switches) ─────
export const EXTRAS_KEY = 'laserrave.extras.v1';

export const EXTRAS_DEFAULTS = {
    lasersOn: true,
    hazeOn: true,
    screensOn: true,
    stageWash: true,     // Scheinwerfer auf Mauern, Türme, Palmen … in der Show-Farbe
    discoBall: false,
    discoLevel: 1,
    halos: true,         // Lichthöfe an den Lampen (src/FixtureHalos.js)
    haloLevel: 1,
    phoneLights: true,
    crowdAmount: 1,      // Größe der Menge, 0.2 … 1 (src/Crowd.js)
    crowdPit: 'auto',    // Moshpit: src/Moshpit.js PIT_MODES
    tvCutaways: true,    // Publikum und Nahaufnahmen in TV-Modus und Kamerafahrt schneiden (src/Broadcast.js)
    cheer: false,
    cheerVolume: 0.5,
    fireworks: true,
    fwAllDrops: false,   // Feuerwerk bei jedem Drop, nicht nur beim größten
    fwOnBeat: true,      // Raketen platzen genau auf den Beats
    fwSize: 1,           // Größe der Bursts
    fwAmount: 1,         // Menge der Raketen
    fwHeight: 1,         // Steighöhe
    fwVolume: 0.8,       // Lautstärke (0 = stumm)
    fwStyle: 'mix',      // src/Fireworks.js SHELL_TYPES or 'mix'
    fwColors: 'bunt',    // src/Fireworks.js PALETTES
    pyroIntensity: 1,    // Stärke der Flammen (0 = aus)
    pyroFlames: true,
    pyroSparks: true,
    pyroVolume: 0.6,     // Lautstärke der Flammen (0 = stumm)
    confettiDrop: true,  // Konfetti beim Drop
    windX: 0,
    windY: 0,
    sky: true,
    skyMode: 'set',
    weather: 'klar',     // src/WeatherMood.js WEATHER
    ledTitle: true,
    ledCountdown: true,
    ledVisual: 'auto',   // src/LedVisuals.js VISUALS
    ledLogo: true,       // eigenes Logo (src/LedMedia.js)
    ledLogoPlace: 'mitte',
    ledLogoSize: 1,
    autoShowStyle: 'normal',  // „Show automatisch erstellen“ (src/features/autoShow.js)
    autoShowGenre: 'auto',    // src/ShowGenres.js
    autoShowEffects: true,
    autoShowCamera: false,
    flashGuard: false,
    autoSortSetlist: false,
    cueMarkers: true,
    cuePreview: true,         // Laser-Vorschau im Cue-Editor (src/features/cuePreview.js)
    lyricEffects: false,      // Wörter im Songtext lösen Effekte aus (src/LyricTriggers.js)
    lyricRules: '',           // eigene Regeln als JSON, leer = Standard
    musicService: 'spotify',  // „Musik finden“: Links öffnen bei (src/MusicSuggest.js SERVICES)
    musicAutoShow: true,      // … und Auto-Show erstellen, wenn der Song keine Show hat
    laserPreset: 'standard',  // Laser-Stil je Musikrichtung (src/LaserPresets.js)
};

export function loadExtras(store) {
    let saved = {};
    try { saved = JSON.parse((store && store.getItem(EXTRAS_KEY)) || '{}') || {}; } catch (e) { saved = {}; }
    const out = { ...EXTRAS_DEFAULTS };
    for (const k of Object.keys(EXTRAS_DEFAULTS)) {
        if (typeof saved[k] === typeof EXTRAS_DEFAULTS[k]) out[k] = saved[k];
    }
    return out;
}

export function saveExtras(store, cfg) {
    const out = {};
    for (const k of Object.keys(EXTRAS_DEFAULTS)) out[k] = cfg[k];
    try { store && store.setItem(EXTRAS_KEY, JSON.stringify(out)); } catch (e) { /* private mode */ }
}

// ── Blitz-Schutz: at most `maxHz` flashes per second ────────────────────────
// Guidelines for photosensitive viewers (WCAG 2.3.1, broadcast rules) allow
// at most three flashes in any one second.
export function createFlashGuard(maxHz = 3) {
    const minGap = 1 / maxHz;
    let lastFlash = -Infinity, out = false;
    return {
        /**
         * Strobe gate: light may come back on only minGap after the last
         * flash started; a held "on" (no strobe) passes once that time is up.
         */
        filter(on, t) {
            if (t < lastFlash - 1) lastFlash = -Infinity; // the clock was set back (video export ended)
            if (!on) out = false;
            else if (!out && t - lastFlash >= minGap) { lastFlash = t; out = true; }
            return out;
        },
        /** Single hits (blinders): true when a new hit is allowed now. */
        allow(t) {
            if (t < lastFlash - 1) lastFlash = -Infinity;
            if (t - lastFlash >= minGap) { lastFlash = t; return true; }
            return false;
        },
        reset() { lastFlash = -Infinity; out = false; },
    };
}

// ── Setlist order: tempo and key (Camelot wheel) ────────────────────────────
/** Camelot code of a key {tonic 0..11 (C=0), mode}: {num 1..12, letter 'A'|'B'}. */
export function camelot(key) {
    if (!key || !Number.isFinite(key.tonic)) return null;
    const minor = key.mode === 'minor';
    const num = (((key.tonic * 7) % 12) + (minor ? 4 : 7)) % 12 + 1;
    return { num, letter: minor ? 'A' : 'B', name: `${num}${minor ? 'A' : 'B'}` };
}

/** 0 = same key, 1 = neighbour on the wheel (mixes well), more = clashes. */
export function keyDistance(a, b) {
    const ca = camelot(a), cb = camelot(b);
    if (!ca || !cb) return 2;
    const ring = Math.min(Math.abs(ca.num - cb.num), 12 - Math.abs(ca.num - cb.num));
    return ring + (ca.letter === cb.letter ? 0 : 1);
}

/** Tempo difference in BPM, half/double time counts as the same tempo. */
export function bpmDistance(a, b) {
    if (!(a > 0) || !(b > 0)) return 20;
    return Math.min(Math.abs(a - b), Math.abs(a * 2 - b), Math.abs(a - b * 2));
}

export function transitionCost(a, b) {
    return keyDistance(a.key, b.key) + bpmDistance(a.bpm, b.bpm) / 4;
}

/**
 * Order for a list of {bpm, key, ...}: keeps the first `keepFirst` entries,
 * then always picks the cheapest next song. Songs without analysis go last,
 * in their old order. Returns the indices of the new order.
 */
export function orderSetlist(items, { keepFirst = 1 } = {}) {
    const n = items.length;
    const idx = [...Array(n).keys()];
    const fixed = idx.slice(0, Math.min(keepFirst, n));
    const known = idx.slice(fixed.length).filter(i => items[i] && items[i].bpm > 0);
    const unknown = idx.slice(fixed.length).filter(i => !(items[i] && items[i].bpm > 0));
    const out = [...fixed];
    let cur = out.length ? out[out.length - 1] : null;
    if (cur === null && known.length) {
        // start with the slowest song: sets usually build up
        known.sort((a, b) => items[a].bpm - items[b].bpm);
        cur = known.shift();
        out.push(cur);
    }
    while (known.length) {
        let best = 0, bestCost = Infinity;
        known.forEach((i, k) => {
            const from = items[cur] && items[cur].bpm > 0 ? items[cur] : items[i];
            const c = transitionCost(from, items[i]);
            if (c < bestCost - 1e-9) { bestCost = c; best = k; }
        });
        cur = known.splice(best, 1)[0];
        out.push(cur);
    }
    return out.concat(unknown);
}

// ── Sky over the open-air stage: sunset → night ─────────────────────────────
const SKY_KEYS = [
    // colours stay dark: the bloom pass makes anything brighter glow over the stage
    { at: 0.0, top: [0.07, 0.10, 0.22], horizon: [0.42, 0.18, 0.09], sun: 0.06, light: 0.55 },
    { at: 0.3, top: [0.04, 0.05, 0.15], horizon: [0.30, 0.10, 0.15], sun: -0.02, light: 0.32 },
    { at: 0.6, top: [0.015, 0.02, 0.06], horizon: [0.09, 0.05, 0.12], sun: -0.15, light: 0.12 },
    { at: 1.0, top: [0.004, 0.004, 0.02], horizon: [0.02, 0.02, 0.05], sun: -0.4, light: 0.0 },
];
export const SKY_MODES = ['set', 'evening', 'sunset', 'dusk', 'night', 'dawn'];
const FIXED_PROGRESS = { sunset: 0.05, dusk: 0.4, night: 1 };

/** How far the set is: 0 at the start of the first song, 1 at the end of the last. */
export function setProgress({ index = 0, count = 1, time = 0, duration = 0 } = {}) {
    const n = Math.max(1, count);
    const i = Math.min(Math.max(0, index), n - 1);
    const inSong = duration > 0 ? clamp01(time / duration) : 0;
    return clamp01((i + inSong) / n);
}

/**
 * Where the "set" sky stands for a progress 0..1: it begins in the dusk, not in
 * the full sunset. Lasers need a dark sky, on the bright one the first drops
 * looked pale. The sunset itself stays available as a fixed time of day.
 */
export const SET_SKY_START = 0.7;
export function setSky(progress) {
    return SET_SKY_START + (1 - SET_SKY_START) * clamp01(progress);
}

/** Progress of the set (0..1) → place on the sky scale (0 = sunset, 1 = night) for the running modes. */
export function skyProgress(mode, progress) {
    const p = clamp01(progress);
    if (mode === 'evening') return p;
    if (mode === 'dawn') return 1 - 0.85 * p * p; // stays dark for long, then the sun comes up
    return setSky(p);
}

/** Sky colours for a progress 0..1 (or a fixed mode). light: how bright the scene is (0 = night). */
export function skyAt(progress, mode = 'set') {
    const p = mode in FIXED_PROGRESS ? FIXED_PROGRESS[mode] : clamp01(progress);
    let a = SKY_KEYS[0], b = SKY_KEYS[SKY_KEYS.length - 1];
    for (let i = 0; i < SKY_KEYS.length - 1; i++) {
        if (p >= SKY_KEYS[i].at && p <= SKY_KEYS[i + 1].at) { a = SKY_KEYS[i]; b = SKY_KEYS[i + 1]; break; }
    }
    const k = b.at > a.at ? (p - a.at) / (b.at - a.at) : 0;
    const mix = (x, y) => x.map((v, j) => lerp(v, y[j], k));
    return { progress: p, top: mix(a.top, b.top), horizon: mix(a.horizon, b.horizon), sun: lerp(a.sun, b.sun, k), light: lerp(a.light, b.light, k) };
}

/** Stages under the open sky (sunset, fireworks). */
export function isOutdoorStage(presetKey, ledPresets = {}) {
    if (presetKey === 'openair') return true;
    const p = ledPresets[presetKey];
    return !!(p && p.isIndoor === false);
}

// ── LED wall: song title and drop countdown ─────────────────────────────────
/** Opacity of the song title at a time in the song (fades in, stays, fades out). */
export function titleAlpha(t, { fadeIn = 0.6, hold = 5, fadeOut = 1.5 } = {}) {
    if (!(t >= 0)) return 0;
    if (t < fadeIn) return t / fadeIn;
    if (t < fadeIn + hold) return 1;
    return clamp01(1 - (t - fadeIn - hold) / fadeOut);
}

/**
 * Countdown before the next drop: {n: beats left (1..beats), frac: 0..1 inside
 * the beat} in the last `beats` beats, {n: 0} for one second after the drop
 * ("DROP"), null otherwise.
 */
export function dropCountdown(t, dropTimes, bpm, beats = 8) {
    if (!dropTimes || !dropTimes.length || !(bpm > 0)) return null;
    const period = 60 / bpm;
    for (const d of dropTimes) {
        if (t >= d && t < d + 1) return { n: 0, frac: (t - d) };
        const left = d - t;
        if (left > 0 && left <= beats * period) {
            const n = Math.ceil(left / period - 1e-6);
            return { n: Math.max(1, n), frac: 1 - (left / period - (n - 1)) };
        }
    }
    return null;
}

// ── Crowd: phone lights and cheering ────────────────────────────────────────
/** Share of the crowd holding up a phone light in a part of the song. */
export function phoneShare(part) {
    switch (part) {
        case 'calm': return 0.45;
        case 'silent': return 0.55;
        case 'idle': return 0.2;
        case 'build': return 0.12;
        case 'groove': return 0.06;
        case 'drop': return 0;
        default: return 0.1;
    }
}

/** Stable per-person number 0..1 (who holds a phone first). */
export function personRank(i) {
    const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
}

/** Cheer when the song goes into a drop from somewhere else. */
export function cheerOnPartChange(prev, part) {
    return part === 'drop' && prev !== 'drop' && prev !== 'idle' && prev !== undefined;
}

// ── Fireworks: when to fire ─────────────────────────────────────────────────
/** Start time of the strongest drop of a song (highest average energy), or null. */
export function strongestDropTime(sections) {
    let best = null;
    for (const s of sections || []) {
        if (!s || !s.isDropStart || !(s.startTime > 0.5)) continue;
        if (!best || (s.avgEnergy || 0) > (best.avgEnergy || 0)) best = s;
    }
    return best ? best.startTime : null;
}

/** True once when playback crosses `at` (between prevT and t, played forward). */
export function crossed(prevT, t, at) {
    return at != null && prevT < at && t >= at && t - prevT < 1;
}

// ── Disco ball: where the reflected spots land ──────────────────────────────
/** Evenly spread directions on the lower half of a sphere (mirror tiles facing down/out). */
export function discoDirections(n = 90) {
    const out = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
        const y = -0.08 - (i / Math.max(1, n - 1)) * 0.9; // -0.08 … -0.98: always downwards
        const r = Math.sqrt(1 - y * y);
        const a = i * golden;
        out.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
    return out;
}

/** Spot on the floor for a direction rotated by `angle` around the vertical axis, or null if too far. */
export function discoSpot(ball, dir, angle, maxDist = 60) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const dx = dir[0] * c - dir[2] * s, dz = dir[0] * s + dir[2] * c, dy = dir[1];
    if (dy >= -1e-3) return null;
    const k = -ball[1] / dy;
    const x = ball[0] + dx * k, z = ball[2] + dz * k;
    if (Math.hypot(x - ball[0], z - ball[2]) > maxDist) return null;
    return [x, 0, z];
}

/** How bright the disco ball is in a part of the song (shines in calm parts, hides in drops). */
export function discoLevel(part) {
    switch (part) {
        case 'calm': case 'silent': return 1;
        case 'idle': return 0.6;
        case 'groove': return 0.55;
        case 'build': return 0.3;
        case 'drop': return 0.12;
        default: return 0.5;
    }
}

/**
 * Disco ball for a stage: [x, y, z, size, cable length]. Above the front of the
 * crowd; indoors the cable ends at the ceiling (or at a roof beam).
 */
export function discoBallPosition(presetKey) {
    switch (presetKey) {
        case 'berghain': return [0, 3.75, 2, 0.75, 0.45];
        case 'basement': return [0, 2.62, 0.75, 0.4, 0.16];
        case 'arena': return [0, 18, 0, 1.4, 6.2];
        case 'ledtunnel': return [0, 12, 8, 1, 14];
        case 'warehouse': return [0, 8.8, 2, 1.2, 2.8];
        case 'cathedral': return [0, 14, 7.6, 1.5, 9.8];
        default: return [0, 14, 12, 1, 14];
    }
}

// ── Cue markers on the timeline ─────────────────────────────────────────────
export const CUE_MARKER_COLORS = {
    pattern: '#5aa9ff', color: '#ff5fd2', blackout: '#9a9aa6', strobe: '#ffffff', drop: '#ff4d4d',
    pyro: '#ff8a1f', co2: '#bfe9ff', fireworks: '#ffd400', led: '#4dffa6', laser: '#b67bff',
};

/** Nearest beat time to t (or t itself when there is no grid). */
export function snapToBeat(t, beats) {
    if (!beats || !beats.length) return Math.max(0, t);
    let lo = 0, hi = beats.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (beats[mid].time < t) lo = mid + 1; else hi = mid;
    }
    const a = beats[Math.max(0, lo - 1)].time, b = beats[lo].time;
    return Math.abs(a - t) <= Math.abs(b - t) ? a : b;
}

// ── Scenery light (features/stageWash.js) ───────────────────────────────────
/** Brightness of the floodlights on the scenery for one light cue (see FloorLightShow.js). */
export function stageWashLevel(cue) {
    const base = { idle: 0.6, silent: 0.12, calm: 0.45, groove: 0.7, build: 0.6, drop: 1 }[cue.part] ?? 0.6;
    return base * (0.8 + 0.2 * cue.energy) * cue.master;
}

/** Light from the stage on the crowd for one light cue (features/crowdLight.js). */
export function crowdLightLevel(cue) {
    if (cue.strobe) return (cue.strobeOn ? 1.2 : 0.1) * cue.master;
    const base = { idle: 0.22, silent: 0.06, calm: 0.22, groove: 0.42, build: 0.5, drop: 0.85 }[cue.part] ?? 0.3;
    return base * (0.55 + 0.45 * cue.kick) * cue.master;
}
