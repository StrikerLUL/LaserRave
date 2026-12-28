// ═══════════════════════════════════════════════════════════════════════
//  Live show — a song without programmed cues gets the same looks as a
//  show file: src/ShowGenerator.js runs once on its analysis and the laser
//  cues (patterns, single-laser cues, colours, strobe before a drop) are
//  played as if they were programmed.
//
//  They are never written to the song: the cue list stays empty, nothing is
//  saved, and the first own pattern or laser cue switches the live show off.
//  Themes with their own look keep it (SIGNATURE_THEMES, colours).
// ═══════════════════════════════════════════════════════════════════════

import { generateShow } from './ShowGenerator.js';
import { resolveGenre } from './ShowGenres.js';

/** Themes whose pattern belongs to them (src/PatternDecider.js). */
export const SIGNATURE_THEMES = new Set([
    'ocean', 'synthwave', 'aurora', 'toxic', 'neoncity', 'cybertron', 'cosmic', 'eclipse', 'supernova',
    'phantom', 'quasar', 'glacier', 'hexagon', 'bloodmoon', 'starlight', 'inferno',
]);

const LOOK = new Set(['pattern', 'laser', 'color', 'strobe']);

/** Has the song looks of its own (then the live show stays out of it)? */
export const hasOwnLooks = map => !!(map && Array.isArray(map.cues) && map.cues.some(c => c.action === 'pattern' || c.action === 'laser'));

/** Bars between looks × this, from the slider "Abwechslung" (0…1, 0.5 = as written). */
export const changeScale = variety => {
    const v = Number.isFinite(variety) ? Math.min(1, Math.max(0, variety)) : 0.5;
    return v < 0.25 ? 2 : v > 0.75 ? 0.5 : 1;
};

/** A laser cue without its colours. */
function plain(cue) {
    if (cue.action !== 'laser' || !cue.value || cue.value.color === undefined) return cue;
    const { color, ...value } = cue.value;
    return { ...cue, value };
}

const _cache = new WeakMap(); // map → { sig, cues, parts, merged, own }

/**
 * The live show of a song: { cues, parts }, or null when it has none
 * (no beat grid, own looks). The arrays stay the same objects until the
 * song's analysis or the options change, so callers may cache by reference.
 */
export function liveShow(map, { theme = 'dynamic', genre = 'auto', variety = 0.5 } = {}) {
    if (!map || map.isPlaceholder || !Array.isArray(map.beats) || map.beats.length < 32 || hasOwnLooks(map)) return null;
    const signature = SIGNATURE_THEMES.has(theme), ownColours = theme !== 'dynamic';
    const key = `${resolveGenre(genre, map.bpm)}|${changeScale(variety)}|${signature}|${ownColours}`;
    let e = _cache.get(map);
    const drops = (map.sections || []).reduce((s, p) => s + (p.isDropStart ? p.startTime || 0 : 0), 0);
    if (!e || e.beats !== map.beats || e.key !== key || e.drops !== drops) {
        e = { beats: map.beats, key, drops, show: null, own: undefined };
        try {
            const { cues, parts } = generateShow(map, { genre: resolveGenre(genre, map.bpm), lasers: true, changeScale: changeScale(variety) });
            const list = cues
                .filter(c => LOOK.has(c.action) && !(signature && c.action === 'pattern') && !(ownColours && c.action === 'color'))
                .map(ownColours ? plain : c => c)
                .map((c, i) => ({ ...c, id: `live${i}` }));
            e.show = { cues: list, parts };
        } catch { /* a song the generator cannot read keeps the live decider */ }
        _cache.set(map, e);
    }
    if (!e.show) return null;
    // other own cues (pyro, CO₂, …) play along
    if (e.own !== map.cues) {
        e.own = map.cues;
        e.merged = map.cues && map.cues.length ? [...map.cues, ...e.show.cues].sort((a, b) => a.time - b.time) : e.show.cues;
        e.out = { cues: e.merged, parts: e.show.parts };
    }
    return e.out;
}

// ── Live input: what part of the song is this? ──────────────────────────
//  No analysis there, so the part is judged from the loudness so far.

const QUIET = 0.55, LOUD = 0.95; // share of the song's usual loud level

/** Follows a live signal and names the running part (types as in PART_MOTION). */
export class LivePart {
    constructor() { this.reset(); }
    reset() { this.now = 0; this.usual = 0; this.type = 'strophe'; this.since = 0; this.quietFor = 0; this.seg = { id: 'live0' }; this.n = 0; }
    /** @param {number} energy 0…1  @param {number} dt s  @param {boolean} [onTheOne] parts change on a downbeat */
    update(energy, dt, onTheOne = true) {
        const e = Number.isFinite(energy) ? energy : 0;
        if (!this.usual) { this.usual = this.now = Math.max(0.05, e); }
        this.now += (e - this.now) * (1 - Math.exp(-dt / 1.2));
        // the usual loud level: up within a few seconds, down over a minute
        this.usual += (this.now - this.usual) * (1 - Math.exp(-dt / (this.now > this.usual ? 6 : 60)));
        this.since += dt;
        const rel = this.now / Math.max(0.05, this.usual);
        this.quietFor = rel < QUIET ? this.quietFor + dt : Math.max(0, this.quietFor - dt * 0.5);
        let want = this.type;
        if (rel < QUIET) want = 'break';
        else if (rel > LOUD) want = this.type === 'break' || this.type === 'buildup' ? 'drop' : this.type === 'drop' && this.since < 30 ? 'drop' : 'refrain';
        else if (this.type === 'break' && rel > QUIET + 0.12) want = 'buildup';
        else if (this.type === 'refrain' || (this.type === 'drop' && this.since > 8)) want = rel < 0.8 ? 'strophe' : this.type;
        else if (this.type === 'buildup' && this.since > 20) want = 'strophe';
        // a drop may come at once, everything else stays for a while and waits for the "1"
        if (want !== this.type && (want === 'drop' ? this.since > 1 : this.since > 4 && onTheOne)) {
            this.type = want; this.since = 0; this.seg = { id: `live${++this.n}` };
        }
        return this.type;
    }
}
