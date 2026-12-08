// ═══════════════════════════════════════════════════════════════════════
//  Cues — a per-song cue list for programming a show by hand
//
//  A cue fires at a time in the song and either sets something until the
//  next cue of the same kind ("pattern", "color") or acts for a number of
//  beats ("blackout", "strobe") or once ("drop"). "auto" hands the kind
//  back to the automatic show.
// ═══════════════════════════════════════════════════════════════════════

export const CUE_ACTIONS = ['pattern', 'color', 'blackout', 'strobe', 'drop'];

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
        const cue = makeCue(+c.time, c.action, c.value ?? null, Number.isFinite(+c.beats) ? Math.max(1, Math.min(64, +c.beats)) : 4);
        out.push(cue);
    }
    return out.sort((a, b) => a.time - b.time);
}
