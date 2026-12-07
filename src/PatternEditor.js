// Custom laser patterns built in the pattern editor (Studio tab).
//
// A pattern is a small set of numbers, not code: a base shape, how wide and fast
// it moves, how the beams react to bass/mids, and an optional "gate" that switches
// beams on and off (chase, alternate, on the beat, sparkle). patternPose() turns
// that into a pan/tilt/brightness per laser, so the same definition drives the
// 3D view, the editor preview and the DMX output. Pure module: no DOM, no three.

export const CUSTOM_PREFIX = 'custom:';
export const PATTERNS_KEY = 'laserrave.patterns.v1';

export const PATTERN_SHAPES = {
    fan: 'Fächer',
    line: 'Linie (alle gleich)',
    circle: 'Kreis',
    wave: 'Welle',
    cross: 'Kreuz',
    random: 'Zufall',
};

export const PATTERN_GATES = {
    none: 'Immer an',
    chase: 'Lauflicht',
    alternate: 'Abwechselnd',
    beat: 'Auf den Beat',
    sparkle: 'Funkeln',
};

const LIMITS = {
    spread: [0, 2],
    size: [0, 2],
    speed: [0, 4],
    tilt: [-45, 45],      // degrees, added to the global tilt
    phaseSpread: [0, 1],
    gateRate: [0.25, 4],
    bassTilt: [0, 1],
    midPan: [0, 1],
};

const DEFAULTS = {
    name: 'Mein Muster',
    shape: 'fan',
    spread: 1,
    size: 1,
    speed: 1,
    tilt: 0,
    phaseSpread: 0.5,
    gate: 'none',
    gateRate: 1,
    bassTilt: 0.5,
    midPan: 0.3,
    beatLocked: true,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function slug(name) {
    const s = String(name || '').toLowerCase()
        .replace(/[äöüß]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }[c]))
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s || 'muster';
}

/** Cleans up a pattern from storage/import: unknown fields dropped, numbers clamped. */
export function sanitizePattern(p) {
    if (!p || typeof p !== 'object') return null;
    const out = { ...DEFAULTS };
    out.name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : DEFAULTS.name;
    out.shape = p.shape in PATTERN_SHAPES ? p.shape : DEFAULTS.shape;
    out.gate = p.gate in PATTERN_GATES ? p.gate : DEFAULTS.gate;
    for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
        const v = Number(p[k]);
        out[k] = Number.isFinite(v) ? clamp(v, lo, hi) : DEFAULTS[k];
    }
    out.beatLocked = p.beatLocked !== false;
    out.id = typeof p.id === 'string' && /^[a-z0-9-]{1,48}$/.test(p.id) ? p.id : slug(out.name);
    return out;
}

export function makePattern(overrides = {}) {
    return sanitizePattern({ ...DEFAULTS, ...overrides });
}

/** Adds or replaces (by id) a pattern; returns a new list. Ids stay unique. */
export function upsertPattern(list, pattern) {
    const p = sanitizePattern(pattern);
    if (!p) return list.slice();
    const idx = list.findIndex(x => x.id === p.id);
    if (idx >= 0) {
        const next = list.slice();
        next[idx] = p;
        return next;
    }
    return [...list, p];
}

/** Gives a new pattern an id no other pattern in the list uses. */
export function uniqueId(list, name) {
    const base = slug(name);
    let id = base, n = 2;
    while (list.some(p => p.id === id)) id = `${base}-${n++}`;
    return id;
}

export function loadPatterns(storage) {
    if (!storage) return [];
    try {
        const data = JSON.parse(storage.getItem(PATTERNS_KEY) || '[]');
        if (!Array.isArray(data)) return [];
        const out = [];
        for (const p of data) {
            const s = sanitizePattern(p);
            if (s && !out.some(x => x.id === s.id)) out.push(s);
        }
        return out;
    } catch (e) {
        return [];
    }
}

export function savePatterns(storage, list) {
    if (!storage) return false;
    try {
        storage.setItem(PATTERNS_KEY, JSON.stringify(list.map(sanitizePattern).filter(Boolean)));
        return true;
    } catch (e) {
        return false;
    }
}

export function isCustomPattern(name) {
    return typeof name === 'string' && name.startsWith(CUSTOM_PREFIX);
}

export function findCustomPattern(list, name) {
    if (!isCustomPattern(name)) return null;
    const id = name.slice(CUSTOM_PREFIX.length);
    return list.find(p => p.id === id) || null;
}

// Deterministic 0..1 hash so "random" and "sparkle" look the same every frame
// for the same laser (and in the preview, the 3D view and on DMX).
function hash(a, b = 0) {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
}

/**
 * Pose of laser i (of n) at time t.
 * @param {object} p      sanitized pattern
 * @param {object} audio  { bass, mid, beatPos } — beatPos is the continuous beat
 *                        count (index + fraction) when a beat grid exists, else null
 * @returns {{pan:number, tilt:number, gate:number}} pan/tilt in radians (tilt is
 *          an offset to the global tilt, positive aims down), gate 0..1 brightness
 */
export function patternPose(p, i, n, t, audio = {}) {
    const u = n > 1 ? i / (n - 1) : 0.5;
    const c = u * 2 - 1;
    const bass = audio.bass || 0;
    const mid = audio.mid || 0;
    const hasBeat = p.beatLocked && Number.isFinite(audio.beatPos);
    // One movement cycle per bar at speed 1 when locked to the beat, else ~0.5 Hz.
    const cycles = hasBeat ? audio.beatPos / 4 * p.speed : t * 0.5 * p.speed;
    const ph = cycles * Math.PI * 2 + u * p.phaseSpread * Math.PI * 2;
    const sp = p.spread, sz = p.size;

    let pan = 0, tilt = 0;
    switch (p.shape) {
        case 'line':
            pan = Math.sin(ph) * sp * 0.8;
            tilt = Math.cos(ph * 0.5) * 0.08 * sz;
            break;
        case 'circle': {
            const a = ph + u * Math.PI * 2;
            pan = Math.sin(a) * sz * 0.5 + c * sp * 0.15;
            tilt = Math.cos(a) * sz * 0.3;
            break;
        }
        case 'wave':
            pan = c * sp * 0.8;
            tilt = Math.sin(ph - u * Math.PI * 3) * sz * 0.35;
            break;
        case 'cross': {
            const side = i % 2 === 0 ? 1 : -1;
            pan = side * Math.sin(ph) * sp * 0.8;
            tilt = 0.1 * sz + Math.cos(ph) * 0.1 * sz * side;
            break;
        }
        case 'random': {
            const h1 = hash(i, 1), h2 = hash(i, 2);
            pan = (h1 * 2 - 1) * sp * 0.8 + Math.sin(ph * 1.3 + h1 * 6.28) * 0.2 * sz;
            tilt = (h2 - 0.5) * 0.4 * sz + Math.cos(ph * 0.9 + h2 * 6.28) * 0.1 * sz;
            break;
        }
        case 'fan':
        default:
            pan = c * sp * 0.8 + Math.sin(ph) * 0.15 * sz;
            tilt = Math.sin(ph * 0.7) * 0.1 * sz;
            break;
    }
    tilt += p.tilt * Math.PI / 180 + bass * p.bassTilt * 0.3;
    pan += mid * p.midPan * 0.25 * (c === 0 ? 1 : Math.sign(c));

    const gcycles = hasBeat ? audio.beatPos * p.gateRate : t * 2 * p.gateRate;
    let gate = 1;
    switch (p.gate) {
        case 'chase': {
            const pos = (gcycles / 4) % 1;         // one sweep per bar at rate 1
            let d = Math.abs(u - pos);
            d = Math.min(d, 1 - d);
            gate = d < 0.15 ? 1 : 0;
            break;
        }
        case 'alternate':
            gate = (Math.floor(gcycles) % 2 === i % 2) ? 1 : 0;
            break;
        case 'beat': {
            const frac = gcycles - Math.floor(gcycles);
            gate = 0.1 + 0.9 * Math.exp(-frac * 4);
            break;
        }
        case 'sparkle':
            gate = hash(i, Math.floor(gcycles * 4)) > 0.65 ? 1 : 0;
            break;
        default:
            gate = 1;
    }
    return { pan, tilt, gate };
}
