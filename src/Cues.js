// ═══════════════════════════════════════════════════════════════════════
//  Cues — a per-song cue list for programming a show by hand
//
//  A cue fires at a time in the song and either sets something until the
//  next cue of the same kind ("pattern", "color") or acts for a number of
//  beats ("blackout", "strobe") or once ("drop"). "auto" hands the kind
//  back to the automatic show.
//  Effect cues fire once when the playhead passes them: "pyro" (flames,
//  value = seconds or a pattern like "welle"), "co2" (CO₂ jets), "fireworks" (value "gross"/"klein",
//  open-air stages only). "led" sets the LED-wall picture until the next
//  "led" cue (value = a name from src/LedVisuals.js, "auto" = automatic).
//  "laser" steers single lasers or groups (value = object, see
//  src/LaserLayers.js): own pattern, colour, aim, hits per group.
// ═══════════════════════════════════════════════════════════════════════

import { VISUALS } from './LedVisuals.js';
import { PYRO_PATTERNS } from './EffectTimeline.js';

export const CUE_ACTIONS = ['pattern', 'color', 'blackout', 'strobe', 'drop', 'pyro', 'co2', 'fireworks', 'led', 'laser'];

/** German names for the cue list, timeline markers and menus. */
export const CUE_LABELS = {
    pattern: 'Muster', color: 'Farbe', blackout: 'Blackout', strobe: 'Strobo', drop: 'Drop',
    pyro: 'Pyro', co2: 'CO₂', fireworks: 'Feuerwerk', led: 'LED-Wand', laser: 'Laser einzeln',
};

/** Value choices of the effect cues: [value, label]. pattern/color are built in the editor. */
export const EFFECT_CUE_VALUES = {
    pyro: [...Object.entries(PYRO_PATTERNS), ['1', '1 s'], ['2', '2 s'], ['4', '4 s']],
    fireworks: [['gross', 'Groß'], ['klein', 'Klein']],
    led: Object.entries(VISUALS),
};

/** The LED-wall picture a "led" cue set at time t, or null (no led cue yet / "auto"). */
export function ledCueAt(cues, t) {
    let v = null;
    if (!cues) return null;
    for (const c of cues) {
        if (c.time > t) break;
        if (c.action === 'led') v = (c.value && c.value !== 'auto' && VISUALS[c.value]) ? c.value : null;
    }
    return v;
}

export const CUE_COLORS = {
    rot: 0, orange: 30, gelb: 55, grün: 120, cyan: 180, blau: 225, lila: 275, pink: 315,
};

let _cueId = 0;
export function makeCue(time, action, value = null, beats = 4) {
    if (!CUE_ACTIONS.includes(action)) throw new Error(`unknown cue action ${action}`);
    return { id: `cue${Date.now().toString(36)}${(_cueId++).toString(36)}`, time: Math.max(0, +time || 0), action, value, beats };
}

export function addCue(cues, cue) {
    const out = (cues || []).filter(c => c.id !== cue.id);
    out.push(cue);
    out.sort((a, b) => a.time - b.time);
    return out;
}

export function removeCue(cues, id) {
    return (cues || []).filter(c => c.id !== id);
}

/** Changes one cue (id stays) and keeps the list in time order. */
export function updateCue(cues, id, patch) {
    return (cues || []).map(c => (c.id === id ? { ...c, ...patch, id: c.id } : c)).sort((a, b) => a.time - b.time);
}

/** "1:23.45" for 83.45 s. */
export function formatCueTime(t, digits = 1) {
    const unit = 10 ** digits, r = Math.round(Math.max(0, +t || 0) * unit) / unit;
    const m = Math.floor(r / 60);
    return `${m}:${(r - m * 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}`;
}

/** Seconds from "1:23.4", "1:23,4" or "83.4"; null when it is no time. */
export function parseCueTime(text) {
    const m = /^\s*(?:(\d{1,3}):)?(\d{1,5}(?:[.,]\d+)?)\s*$/.exec(String(text ?? ''));
    if (!m) return null;
    const sec = parseFloat(m[2].replace(',', '.'));
    if (m[1] !== undefined && sec >= 60) return null;
    return (m[1] ? +m[1] * 60 : 0) + sec;
}

/**
 * State of the cue list at time t.
 * @param {Array} cues      sorted cue list
 * @param {number} t        song time (s)
 * @param {number} beatSec  length of one beat (s), for timed cues
 * @returns {{pattern: string|null, hue: number|null, blackout: boolean, strobe: boolean}}
 */
export function cueStateAt(cues, t, beatSec = 0.5) {
    const st = { pattern: null, hue: null, blackout: false, strobe: false };
    if (!cues || !cues.length) return st;
    for (const c of cues) {
        if (c.time > t) break;
        const until = c.time + (c.beats || 4) * beatSec;
        if (c.action === 'pattern') st.pattern = (c.value && c.value !== 'auto') ? c.value : null;
        else if (c.action === 'color') st.hue = (c.value === null || c.value === 'auto' || c.value === undefined) ? null : +c.value;
        else if (c.action === 'blackout' && t < until) st.blackout = true;
        else if (c.action === 'strobe' && t < until) st.strobe = true;
    }
    return st;
}

/** Cues whose time lies in (t0, t1] — the ones to fire this frame. */
export function cuesCrossed(cues, t0, t1) {
    if (!cues || !cues.length || !(t1 > t0) || t1 - t0 > 1) return [];
    return cues.filter(c => c.time > t0 && c.time <= t1);
}

/** Validates an imported cue list (JSON), dropping anything malformed. */
export function sanitizeCues(data) {
    if (!Array.isArray(data)) return [];
    const out = [];
    for (const c of data) {
        if (!c || typeof c !== 'object' || !CUE_ACTIONS.includes(c.action) || !Number.isFinite(+c.time)) continue;
        const hasBeats = c.beats !== undefined && c.beats !== null && Number.isFinite(+c.beats);
        const beats = hasBeats ? Math.max(1, Math.min(64, +c.beats)) : 4;
        const cue = makeCue(+c.time, c.action, c.value ?? null, beats);
        // laser cues without "beats" hold until the next laser cue (no time limit)
        if (c.action === 'laser') {
            if (!c.value || typeof c.value !== 'object') continue;
            cue.value = { ...c.value };
            if (!hasBeats) cue.beats = null;
        }
        out.push(cue);
    }
    return out.sort((a, b) => a.time - b.time);
}
